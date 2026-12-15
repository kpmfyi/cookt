import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CookedDialog } from "../components/CookedDialog";
import { Icon } from "../components/Icon";
import { IngredientList } from "../components/IngredientList";
import { RecipeTabs } from "../components/RecipeTabs";
import { StepStrip } from "../components/StepStrip";
import { StepText } from "../components/StepText";
import { Ticket } from "../components/Ticket";
import { TimerStrip } from "../components/TimerStrip";
import { api } from "../lib/api";
import { findRecipe, useCatalog } from "../lib/catalog";
import { durationSpans } from "../lib/durations";
import { formatQuantity } from "../lib/fractions";
import {
  askCookAssistant,
  canSpeak,
  getSpeechRecognition,
  isSpeaking,
  parseVoiceCommand,
  playChime,
  prefetchSpeech,
  speakText,
  stopSpeaking,
  type CookAskTurn,
  type SpeechRecognitionLike,
  type VoiceStatus,
} from "../lib/handsFree";
import { useCookAssistant, useUnits, useVoiceMode } from "../lib/prefs";
import { clearProgress, loadProgress, saveProgress } from "../lib/progress";
import { linkProps, navigate } from "../lib/router";
import { matchStepIngredients } from "../lib/stepIngredients";
import { startTimer } from "../lib/timers";
import type { Recipe } from "../lib/types";
import { amountAndRest, displayLine } from "../lib/units";
import styles from "./Cook.module.css";

interface WakeLockSentinelLike { release: () => Promise<void>; released?: boolean }

/** Keep the screen on while cooking; re-acquire when the page becomes visible again. */
function useWakeLock(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let sentinel: WakeLockSentinelLike | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };
    const acquire = async () => {
      if (!nav.wakeLock || document.visibilityState !== "visible") return;
      try {
        sentinel = await nav.wakeLock.request("screen");
        setHeld(true);
      } catch {
        setHeld(false);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
      else setHeld(false);
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);
  return held;
}

export function Cook({ slug }: { slug: string }) {
  const state = useCatalog();
  const recipe = findRecipe(state, slug);
  if (state.status === "loading") return null;
  if (!recipe) {
    navigate(`/r/${slug}`, { replace: true });
    return null;
  }
  return <CookRail key={recipe.id} recipe={recipe} />;
}

interface FlatStep { id: string; text: string; number: number; section?: string | null }

function CookRail({ recipe }: { recipe: Recipe }) {
  const units = useUnits();
  const voiceMode = useVoiceMode();
  const cookAssistantPref = useCookAssistant();
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const wake = useWakeLock();
  const [progress, setProgress] = useState(() => loadProgress(recipe.id));
  const [miseOpen, setMiseOpen] = useState(false);
  const [cookedOpen, setCookedOpen] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const askHistoryRef = useRef<CookAskTurn[]>([]);
  const askingRef = useRef(false);

  useEffect(() => {
    api<VoiceStatus>("/api/voice/status").then(setVoiceStatus).catch(() => undefined);
  }, []);

  const activeVoiceMode = voiceStatus?.local_tts ? voiceMode : "browser";
  const assistantEnabled = Boolean(voiceStatus?.cook_assistant && cookAssistantPref);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState({ wrap: 0, card: 0, gap: 12 });
  // No slide on open: when cooking resumes at step 4 the rail is placed there, not animated from step 1.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!geometry.card || settled) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [geometry.card, settled]);

  const steps: FlatStep[] = useMemo(() => {
    let n = 0;
    return recipe.document.instruction_sections.flatMap((section) =>
      section.steps.map((step) => ({ id: step.id, text: step.text, number: ++n, section: section.heading })),
    );
  }, [recipe]);
  const stepIngredients = useMemo(
    () => steps.map((step) => matchStepIngredients(step.text, recipe.document.ingredient_sections)),
    [steps, recipe.document.ingredient_sections],
  );
  const lastIndex = steps.length; // index == steps.length is the "finish" ticket
  const index = Math.min(progress.step, lastIndex);
  const checked = new Set(progress.checked);
  const totalIngredients = recipe.document.ingredient_sections.reduce((n, s) => n + s.ingredients.length, 0);

  const update = useCallback(
    (patch: Partial<typeof progress>) => {
      setProgress((prev) => {
        const next = { ...prev, ...patch };
        saveProgress(recipe.id, next);
        return next;
      });
    },
    [recipe.id],
  );
  const go = useCallback((to: number) => update({ step: Math.max(0, Math.min(lastIndex, to)) }), [update, lastIndex]);
  const toggleIngredient = useCallback(
    (id: string) =>
      update({ checked: checked.has(id) ? progress.checked.filter((x) => x !== id) : [...progress.checked, id] }),
    [update, checked, progress.checked],
  );

  useEffect(() => {
    document.title = `Cooking · ${recipe.title}`;
    return () => {
      stopSpeaking();
      document.title = "cookt";
    };
  }, [recipe.title]);

  const readCurrentStep = useCallback(
    (stepIdx: number) => {
      const s = steps[stepIdx];
      if (!s) {
        speakText("All steps done.", activeVoiceMode);
        return;
      }
      speakText(`Step ${s.number}. ${s.text}`, activeVoiceMode);
    },
    [steps, activeVoiceMode],
  );

  // Prefetch the current and next step's local neural audio while Hands-Free is active
  // so saying "next" or "read" plays with zero wait.
  useEffect(() => {
    if (!handsFree || activeVoiceMode !== "local") return;
    const curStep = steps[index];
    if (curStep) prefetchSpeech(`Step ${curStep.number}. ${curStep.text}`, "local");
    const nextStep = steps[index + 1];
    if (nextStep) prefetchSpeech(`Step ${nextStep.number}. ${nextStep.text}`, "local");
  }, [handsFree, activeVoiceMode, index, steps]);

  // Hands-free voice recognition loop (on-device Web Speech API)
  const indexRef = useRef(index);
  indexRef.current = index;
  const stepIngsRef = useRef(stepIngredients);
  stepIngsRef.current = stepIngredients;
  const factorRef = useRef(progress.factor);
  factorRef.current = progress.factor;
  const unitsRef = useRef(units);
  unitsRef.current = units;

  useEffect(() => {
    if (!handsFree) return;
    const Rec = getSpeechRecognition();
    if (!Rec) {
      setVoiceNote("Voice commands aren't supported in this browser.");
      setHandsFree(false);
      return;
    }
    let active = true;
    const rec: SpeechRecognitionLike = new Rec();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = navigator.language || "en-US";

    rec.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      if (!last?.isFinal) return;
      const transcript = (last[0]?.transcript ?? "").trim();
      if (!transcript) return;
      // Ignore our own TTS output bleeding back into the microphone.
      if (isSpeaking()) {
        const stopCmd = parseVoiceCommand(transcript, { hasAssistant: assistantEnabled });
        if (stopCmd?.type !== "stop") return;
      }
      const cmd = parseVoiceCommand(transcript, { hasAssistant: assistantEnabled });
      const cur = indexRef.current;
      if (cmd?.type === "next") {
        const nextIdx = Math.min(lastIndex, cur + 1);
        go(nextIdx);
        playChime("step");
        setVoiceNote("Next step");
        readCurrentStep(nextIdx);
      } else if (cmd?.type === "prev") {
        const prevIdx = Math.max(0, cur - 1);
        go(prevIdx);
        playChime("step");
        setVoiceNote("Previous step");
        readCurrentStep(prevIdx);
      } else if (cmd?.type === "read") {
        setVoiceNote("Reading step");
        readCurrentStep(cur);
      } else if (cmd?.type === "ingredients") {
        const ings = stepIngsRef.current[cur] ?? [];
        if (ings.length > 0) {
          const spoken = ings.map((ing) => displayLine(ing, factorRef.current, unitsRef.current)).join(". ");
          setVoiceNote(`Reading ${ings.length} ingredients`);
          speakText(spoken, activeVoiceMode);
        } else {
          setVoiceNote("No specific ingredients in this step");
          speakText("No specific ingredients mentioned in this step.", activeVoiceMode);
        }
      } else if (cmd?.type === "timer") {
        const s = steps[cur];
        const span = s ? durationSpans(s.text)[0] : null;
        if (span) {
          startTimer({
            label: `Step ${s.number}`,
            seconds: span.seconds,
            recipeId: recipe.id,
            recipeTitle: recipe.title,
            mode: "cook",
          });
          playChime("timer");
          setVoiceNote(`Started timer: ${span.text}`);
          speakText(`Started timer for ${span.text}.`, activeVoiceMode);
        } else {
          setVoiceNote("No timer found in this step");
          speakText("No timer in this step.", activeVoiceMode);
        }
      } else if (cmd?.type === "stop") {
        stopSpeaking();
        setHandsFree(false);
        setVoiceNote("");
      } else if (assistantEnabled && !askingRef.current && transcript.split(/\s+/).length >= 2) {
        askingRef.current = true;
        playChime("step");
        setVoiceNote(`“${transcript}” · thinking…`);
        void askCookAssistant({
          recipeKey: recipe.slug,
          question: transcript,
          stepIndex: cur,
          scale: factorRef.current,
          history: askHistoryRef.current,
        })
          .then((answer) => {
            if (!active) return;
            askHistoryRef.current = [
              ...askHistoryRef.current.slice(-4),
              { role: "user", content: transcript },
              { role: "assistant", content: answer },
            ];
            setVoiceNote(answer);
            speakText(answer, activeVoiceMode);
          })
          .catch(() => {
            if (!active) return;
            setVoiceNote("Assistant couldn't answer right now.");
          })
          .finally(() => {
            askingRef.current = false;
          });
      }
    };

    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setVoiceNote("Microphone permission denied.");
        setHandsFree(false);
      }
    };

    rec.onend = () => {
      if (active) {
        try { rec.start(); } catch { /* ignore restart race */ }
      }
    };

    playChime("listen");
    setVoiceNote(
      assistantEnabled
        ? "Listening · say “next”, “back”, “read”, “start timer”, or ask anything about the recipe"
        : "Listening · say “next”, “back”, “read”, “ingredients”, or “start timer”",
    );
    try { rec.start(); } catch { /* ignore */ }

    return () => {
      active = false;
      try { rec.stop(); } catch { /* ignore */ }
    };
  }, [handsFree, go, lastIndex, readCurrentStep, recipe.id, recipe.slug, recipe.title, steps, activeVoiceMode, assistantEnabled]);

  // Arrow keys, Page Up/Down and Space work from a keyboard or a foot pedal.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (cookedOpen || (event.target as HTMLElement).closest("input, textarea, select, dialog")) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) {
        if (event.key === "Enter" && (event.target as HTMLElement).tagName === "BUTTON") return;
        event.preventDefault();
        go(index + 1);
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) {
        event.preventDefault();
        go(index - 1);
      } else if (event.key === "Escape") {
        navigate(`/r/${recipe.slug}`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index, cookedOpen, recipe.slug]);

  useLayoutEffect(() => {
    const measure = () => {
      const wrap = wrapRef.current;
      const card = railRef.current?.firstElementChild as HTMLElement | null;
      if (!wrap || !card) return;
      const gap = parseFloat(getComputedStyle(railRef.current!).columnGap) || 12;
      setGeometry({ wrap: wrap.clientWidth, card: card.offsetWidth, gap });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (wrapRef.current) observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, []);

  // Swipe: horizontal drag moves the rail; vertical stays with the ticket's own scroll.
  const start = useRef<{ x: number; y: number; id: number; locked: boolean | null } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, locked: null };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== event.pointerId) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    if (s.locked === null && Math.hypot(dx, dy) > 8) s.locked = Math.abs(dx) > Math.abs(dy);
    if (s.locked) {
      setDragging(true);
      setDrag(dx);
    }
  };
  const justDragged = useRef(false);
  const onPointerUp = (event: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s || !s.locked) return;
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 50);
    const dx = event.clientX - s.x;
    setDragging(false);
    setDrag(0);
    const threshold = Math.min(90, geometry.card * 0.18);
    if (dx < -threshold) go(index + 1);
    else if (dx > threshold) go(index - 1);
  };

  // Phone (little spare width): the card is centred on the page margins and its neighbours stay
  // off-screen. Wider: the previous ticket peeks by a sliver; most spare width previews the next.
  const spare = geometry.wrap - geometry.card;
  const offset = geometry.wrap <= 0 ? 0 : spare < 64 ? spare / 2 : Math.min(36, spare * 0.15);
  const translate = offset - index * (geometry.card + geometry.gap) + drag;

  function finish() {
    setCookedOpen(true);
  }

  return (
    <div className={styles.cook}>
      <header className={styles.top}>
        <a className={styles.exit} {...linkProps(`/r/${recipe.slug}`)} aria-label="Leave cook mode"><Icon name="close" /></a>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>{recipe.title}</h1>
          <p className={styles.counter}>
            {index < lastIndex ? <>Step <b>{index + 1}</b> of <b>{steps.length}</b></> : <>All <b>{steps.length}</b> steps done</>}
            {progress.factor !== 1 && <> · <b>{formatQuantity(progress.factor)}×</b></>}
            {wake && <span className={styles.wake}> · screen stays on</span>}
          </p>
        </div>
        {canSpeak() && (
          <button
            type="button"
            className={styles.voiceBtn}
            onClick={() => readCurrentStep(index)}
            aria-label="Read current step aloud"
            title="Read step aloud"
          >
            <Icon name="volume" size={18} />
          </button>
        )}
        {getSpeechRecognition() && (
          <button
            type="button"
            className={styles.voiceBtn}
            aria-pressed={handsFree}
            onClick={() => {
              if (handsFree) {
                stopSpeaking();
                setHandsFree(false);
                setVoiceNote("");
              } else {
                setHandsFree(true);
              }
            }}
            aria-label={handsFree ? "Stop hands-free voice control" : "Start hands-free voice control"}
            title="Hands-free voice control"
          >
            <Icon name="mic" size={18} />
            <span className={styles.voiceLabel}>{handsFree ? "Listening" : "Hands-free"}</span>
          </button>
        )}
        <button type="button" className={styles.mise} aria-expanded={miseOpen} onClick={() => setMiseOpen(!miseOpen)}>
          <Icon name="book" size={18} /> {checked.size}/{totalIngredients}
        </button>
      </header>

      <div className={styles.tabs}>
        {voiceNote && (
          <div className={styles.voiceBanner} data-active={handsFree || undefined} role="status" aria-live="polite">
            <span className={styles.voiceDot} aria-hidden="true" />
            <span>{voiceNote}</span>
          </div>
        )}
        <RecipeTabs variant="cook" />
        <div className={styles.strip}><StepStrip steps={steps} recipeId={recipe.id} index={index} /></div>
      </div>

      <div className={styles.body}>
        <aside className={`${styles.ingredients} ${miseOpen ? styles.ingredientsOpen : ""}`} aria-label="Ingredients">
          <Ticket className={styles.ingredientTicket}>
            <div className={styles.ingredientHead}>
              <h2>Ingredients</h2>
              <span>{checked.size} of {totalIngredients} ready</span>
            </div>
            <div className={styles.ingredientScroll}>
              <IngredientList
                inline
                sections={recipe.document.ingredient_sections}
                factor={progress.factor}
                units={units}
                checked={checked}
                onToggle={(id) => update({ checked: checked.has(id) ? progress.checked.filter((x) => x !== id) : [...progress.checked, id] })}
              />
            </div>
          </Ticket>
        </aside>

        <div
          ref={wrapRef}
          className={styles.railWrap}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div
            ref={railRef}
            className={`${styles.rail} ${dragging || !settled ? styles.dragging : ""}`}
            style={{ transform: `translate3d(${translate}px, 0, 0)` }}
            aria-live="polite"
          >
            {steps.map((step, i) => {
              return (
                <Ticket
                  key={step.id}
                  as="section"
                  className={`${styles.ticket} ${i === index ? styles.current : ""} ${i < index ? styles.doneTicket : ""}`}
                  aria-current={i === index ? "step" : undefined}
                  aria-hidden={Math.abs(i - index) > 1 ? true : undefined}
                  aria-label={`Step ${step.number}`}
                  onClick={i !== index ? () => !justDragged.current && go(i) : undefined}
                >
                  <div className={styles.ticketInner}>
                    {i === 0 && recipe.next_time.length > 0 && (
                      <div className={styles.nextTime}>
                        <b>For next time</b>
                        {recipe.next_time.map((note) => <p key={note.id}>{note.text}</p>)}
                      </div>
                    )}
                    <div className={styles.stepHead}>
                      <span className={styles.num}>{step.number}</span>
                      <span className={styles.stepMeta}>{step.section ?? `of ${steps.length}`}</span>
                    </div>
                    {stepIngredients[i].length > 0 && (
                      <div className={styles.stepIngs} aria-label="Ingredients in this step">
                        <span className={styles.stepIngLabel}>
                          In this step{progress.factor !== 1 ? ` · ${formatQuantity(progress.factor)}×` : ""}
                        </span>
                        <div className={styles.stepIngChips}>
                          {stepIngredients[i].map((ing) => {
                            const [amount, rest] = amountAndRest(displayLine(ing, progress.factor, units));
                            const done = checked.has(ing.id);
                            return (
                              <button
                                key={ing.id}
                                type="button"
                                role="checkbox"
                                aria-checked={done}
                                className={`${styles.stepIngChip} ${done ? styles.stepIngDone : ""}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleIngredient(ing.id);
                                }}
                              >
                                {amount && <b>{amount}</b>}
                                {amount ? " " : null}
                                <span>{rest}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <p className={styles.text}>
                      <StepText text={step.text} units={units} recipeId={recipe.id} recipeTitle={recipe.title} stepLabel={`Step ${step.number}`} />
                    </p>
                  </div>
                </Ticket>
              );
            })}
            <Ticket
              as="section"
              className={`${styles.ticket} ${index === lastIndex ? styles.current : ""}`}
              aria-label="Finish"
              onClick={index !== lastIndex ? () => go(lastIndex) : undefined}
            >
              <div className={`${styles.ticketInner} ${styles.finish}`}>
                <h2>Done cooking</h2>
                <div>
                  <button type="button" className={`${styles.nav} ${styles.primary}`} onClick={finish}>
                    <Icon name="check" /> Save how it went
                  </button>
                </div>
              </div>
            </Ticket>
          </div>
        </div>
      </div>

      <footer className={styles.bottom}>
        <button type="button" className={styles.nav} onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous step">
          <Icon name="back" /> <span className={styles.label}>Back</span>
        </button>
        <div className={styles.timers}><TimerStrip inline /></div>
        {index < lastIndex ? (
          <button type="button" className={`${styles.nav} ${styles.primary}`} onClick={() => go(index + 1)} aria-label="Next step">
            <span className={styles.label}>{index === lastIndex - 1 ? "Finish" : "Next"}</span> <Icon name="next" />
          </button>
        ) : (
          <button type="button" className={`${styles.nav} ${styles.primary}`} onClick={finish}>
            <Icon name="check" /> <span className={styles.label}>Done</span>
          </button>
        )}
      </footer>

      <CookedDialog
        recipeId={recipe.id}
        open={cookedOpen}
        onClose={() => setCookedOpen(false)}
        onSaved={() => {
          clearProgress(recipe.id);
          navigate(`/r/${recipe.slug}`, { replace: true });
        }}
      />
    </div>
  );
}
