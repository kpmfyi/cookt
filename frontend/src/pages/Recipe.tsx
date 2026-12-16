import { useCallback, useEffect, useMemo, useState } from "react";
import { CookedDialog } from "../components/CookedDialog";
import { Icon } from "../components/Icon";
import { IngredientList } from "../components/IngredientList";
import { PhotoViewer } from "../components/PhotoViewer";
import { ScaleControl, UnitsSelect } from "../components/ScaleControl";
import { StepText } from "../components/StepText";
import { api, del, post } from "../lib/api";
import { findRecipe, patchRecipe, refreshCatalog, useCatalog } from "../lib/catalog";
import { durationSpans, formatMinutes } from "../lib/durations";
import { cuisineRegion } from "../lib/globeData";
import { canSpeak, getSpeechRecognition } from "../lib/handsFree";
import { usePerson, useUnits } from "../lib/prefs";
import { loadProgress, saveProgress } from "../lib/progress";
import { back, linkProps, navigate } from "../lib/router";
import { findSubRecipes } from "../lib/subRecipes";
import { type FlatStep, useHandsFree } from "../lib/useHandsFree";
import type { Recipe as RecipeT } from "../lib/types";
import { RecipeExtras, RecipeMenu, type RecipeDetail } from "./RecipeExtras";
import styles from "./Recipe.module.css";

export function useRecipeDetail(id: string | undefined) {
  const [detail, setDetail] = useState<RecipeDetail | null>(null);
  const reload = useCallback(() => {
    if (!id) return;
    api<RecipeDetail>(`/api/recipes/${id}`).then(setDetail).catch(() => undefined);
  }, [id]);
  useEffect(reload, [reload]);
  return { detail, reload };
}

export function Recipe({ slug }: { slug: string }) {
  const state = useCatalog();
  const recipe = findRecipe(state, slug);
  if (state.status === "loading") return null;
  if (!recipe) return <MissingRecipe slug={slug} />;
  return <RecipeView key={recipe.id} recipe={recipe} catalog={state.catalog?.recipes ?? []} />;
}

function MissingRecipe({ slug }: { slug: string }) {
  const [resolved, setResolved] = useState<string | null>(null);
  useEffect(() => {
    // Old recipe-table / cookt2 ids resolve through the alias table.
    api<{ slug: string }>(`/api/recipes/${slug}`)
      .then((r) => (r.slug !== slug ? navigate(`/r/${r.slug}`, { replace: true }) : setResolved("missing")))
      .catch(() => setResolved("missing"));
  }, [slug]);
  if (!resolved) return null;
  return (
    <div className={styles.missing}>
      <h1>Recipe not found</h1>
      <p><a {...linkProps("/")}>Back to the library</a></p>
    </div>
  );
}

const PLAIN_YIELD = /^\s*(serves|servings?|yield)?\s*:?\s*\d+(\s*(-|to)\s*\d+)?\s*(servings?(\(s\))?|people|portions)?\s*$/i;

/**
 * A photo earns the full-width band only when it has the pixels for it: a phone draws a 375pt-wide
 * band with at least 2 device pixels per point. Smaller files (many imports are 280px) show as a
 * sharp inset beside the title instead of a soft band. Detail lives in the full-screen viewer.
 */
const BAND_MIN_WIDTH = 750;
/** Past this many characters a title steps down one size on iPad, so it stays within 3–4 lines. */
const LONG_TITLE = 34;

function RecipeView({ recipe, catalog }: { recipe: RecipeT; catalog: RecipeT[] }) {
  const units = useUnits();
  const person = usePerson();
  const subRecipes = useMemo(() => findSubRecipes(recipe, catalog), [recipe, catalog]);
  const [progress, setProgress] = useState(() => loadProgress(recipe.id));
  const [cookedOpen, setCookedOpen] = useState(false);
  const [justCooked, setJustCooked] = useState(false);
  const [cookingBusy, setCookingBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { detail, reload } = useRecipeDetail(recipe.id);
  const checked = new Set(progress.checked);
  const favorite = recipe.favorites.includes(person) || (!person && recipe.favorites.length > 0);

  const image = recipe.image;

  const photo = !image ? null : (image.width ?? 0) >= BAND_MIN_WIDTH ? "band" : "inset";

  useEffect(() => {
    document.title = `${recipe.title} · cookt`;
    // The bar shows the title once the big title has gone under it.
    const threshold = photo === "band" ? Math.min(window.innerWidth, 560) * (2 / 3) + 90 : 90;
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.title = "cookt";
    };
  }, [recipe.title, photo]);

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
  const toggle = (id: string) =>
    update({ checked: checked.has(id) ? progress.checked.filter((x) => x !== id) : [...progress.checked, id] });

  const flatSteps: FlatStep[] = useMemo(() => {
    let n = 0;
    return recipe.document.instruction_sections.flatMap((section) =>
      section.steps.map((step) => ({ id: step.id, text: step.text, number: ++n, section: section.heading })),
    );
  }, [recipe]);
  const activeStepIdx = Math.max(0, Math.min(Math.max(0, flatSteps.length - 1), progress.step));
  const onVoiceStep = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(Math.max(0, flatSteps.length - 1), nextIdx));
      update({ step: clamped });
      const target = flatSteps[clamped];
      if (target) {
        requestAnimationFrame(() => {
          document.getElementById(`recipe-step-${target.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    },
    [flatSteps, update],
  );
  const { handsFree, voiceNote, readStep, toggleHandsFree, stopHandsFree } = useHandsFree({
    recipe,
    steps: flatSteps,
    stepIndex: activeStepIdx,
    maxStepIndex: Math.max(0, flatSteps.length - 1),
    factor: progress.factor,
    timerMode: "read",
    onStepChange: onVoiceStep,
  });

  async function toggleFavorite() {
    const on = !favorite;
    patchRecipe(recipe.id, {
      favorites: on ? [...recipe.favorites, person] : recipe.favorites.filter((p) => p !== person && (person || p !== "")),
    });
    try {
      if (!on && !person) {
        await Promise.all(recipe.favorites.map((p) => post(`/api/recipes/${recipe.id}/favorite`, { person_id: p, on: false })));
      } else {
        await post(`/api/recipes/${recipe.id}/favorite`, { person_id: person, on });
      }
    } finally {
      refreshCatalog();
    }
  }

  async function quickCooked() {
    if (recipe.cooked) {
      setCookedOpen(true);
      return;
    }
    if (cookingBusy) return;
    setCookingBusy(true);
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    patchRecipe(recipe.id, { cooked: { count: 1, last: today } });
    try {
      await post(`/api/recipes/${recipe.id}/cooked`, {
        person_id: person || null,
        cooked_on: today,
        make_again: true,
        note: null,
        next_time: null,
      });
      setJustCooked(true);
      reload();
      refreshCatalog();
    } catch {
      patchRecipe(recipe.id, { cooked: null });
    } finally {
      setCookingBusy(false);
    }
  }

  async function resolveNote(id: string) {
    patchRecipe(recipe.id, { next_time: recipe.next_time.filter((n) => n.id !== id) });
    await del(`/api/notes/${id}`).catch(() => undefined);
    refreshCatalog();
  }

  const doc = recipe.document;
  const total = recipe.total_minutes ?? ((recipe.prep_minutes ?? 0) + (recipe.cook_minutes ?? 0) || null);
  const steps = doc.instruction_sections.flatMap((s) => s.steps);
  const timed = steps.filter((step) => durationSpans(step.text).length > 0).length;
  const author = recipe.source_author ?? recipe.credit ?? null;
  const site = recipe.source_site ?? (recipe.source_url ? hostname(recipe.source_url) : null);
  const byline = [author, site && site !== author ? site : null].filter(Boolean).join(", ");
  const cuisine = recipe.tags.cuisine?.[0];
  const course = recipe.tags.course?.[0];
  const region = cuisineRegion(cuisine);
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const resume = progress.step > 0 && progress.step < steps.length ? progress.step + 1 : null;
  const cookLabel = resume ? `Resume at step ${resume}` : "Cook";
  let stepNumber = 0;

  return (
    <article className={styles.page} data-photo={photo ?? undefined}>
      <div className={styles.topbar}>
        <div className={styles.topbarInner}>
          <a
            className={styles.backButton}
            href="/"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              back("/");
            }}
            aria-label="Back to recipes"
          >
            <Icon name="back" size={18} />
            <span className={styles.backLabel}>Recipes</span>
          </a>
          <span className={styles.topTitle} data-shown={scrolled}>{recipe.title}</span>
          <div className={styles.topActions}>
            {getSpeechRecognition() && (
              <button
                type="button"
                className={styles.voicePill}
                aria-pressed={handsFree}
                onClick={toggleHandsFree}
                aria-label={handsFree ? "Stop hands-free voice mode" : "Start hands-free voice mode"}
                title="Hands-free voice mode"
              >
                <Icon name="mic" size={16} />
                <span className={styles.voicePillLabel}>{handsFree ? "Listening" : "Hands-free"}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.cookedPill}
              aria-pressed={Boolean(recipe.cooked)}
              aria-label={recipe.cooked ? `Cooked ${recipe.cooked.count} times` : "Mark cooked it"}
              disabled={cookingBusy}
              onClick={quickCooked}
            >
              <Icon name="check" size={16} />
              <span className={styles.cookedPillLabel}>
                {recipe.cooked ? (recipe.cooked.count > 1 ? `Cooked ${recipe.cooked.count}×` : "Cooked") : "Cooked it"}
              </span>
            </button>
            <button type="button" className={styles.iconButton} aria-pressed={favorite} aria-label={favorite ? "Remove favorite" : "Add favorite"} onClick={toggleFavorite}>
              <Icon name="heart" size={19} filled={favorite} />
            </button>
            <button type="button" className={styles.iconButton} aria-haspopup="dialog" aria-label="More actions" onClick={() => setMenuOpen(true)}>
              <Icon name="more" size={20} />
            </button>
            <a className={`${styles.cook} ${styles.cookTop}`} {...linkProps(`/r/${recipe.slug}/cook`)}>{cookLabel}</a>
          </div>
        </div>
      </div>

      {voiceNote && (
        <div className={styles.voiceBanner} data-active={handsFree || undefined} role="status" aria-live="polite">
          <div className={styles.voiceBannerInner}>
            <span className={styles.voiceDot} aria-hidden="true" />
            <span className={styles.voiceText}>{voiceNote}</span>
            {canSpeak() && flatSteps.length > 0 && (
              <button
                type="button"
                className={styles.voiceBannerBtn}
                onClick={() => readStep(activeStepIdx)}
                title={`Read step ${activeStepIdx + 1}`}
              >
                <Icon name="volume" size={15} />
                <span>Step {activeStepIdx + 1}</span>
              </button>
            )}
            {handsFree && (
              <button type="button" className={styles.voiceBannerBtn} onClick={stopHandsFree} aria-label="Stop hands-free">
                Stop
              </button>
            )}
          </div>
        </div>
      )}

      <div className={styles.layout}>
        <header className={styles.head}>
          {image && photo && (
            <button type="button" className={styles.photo} data-kind={photo} onClick={() => setViewerOpen(true)} aria-label="View photo full screen">
              <img src={image.src} alt="" decoding="async" width={image.width ?? undefined} height={image.height ?? undefined} />
            </button>
          )}
          <h1 className={styles.title} data-long={recipe.title.length > LONG_TITLE || undefined}>{recipe.title}</h1>
          <div className={styles.facts}>
            {cuisine && (
              <span className={styles.cuisinePill} data-region={region}>
                <span className={styles.cuisineDot} aria-hidden="true" />
                {cap(cuisine)}
              </span>
            )}
            {course && <span className={styles.dishTag}>{cap(course)}</span>}
            {total && (
              <span className={styles.time}>
                <Icon name="clock" size={15} />
                {formatMinutes(total)}
              </span>
            )}
            {recipe.servings ? (
              <ScaleControl quiet factor={progress.factor} servings={recipe.servings} onFactor={(factor) => update({ factor })} />
            ) : (
              doc.yield_text && <span>{doc.yield_text}</span>
            )}
          </div>
          {(recipe.source_url || byline) && (
            <p className={styles.byline}>
              {recipe.source_url ? (
                <a className={styles.sourceLink} href={recipe.source_url} target="_blank" rel="noreferrer">
                  <Icon name="link" size={13} />
                  <span>{byline || hostname(recipe.source_url) || "Original recipe"}</span>
                  <Icon name="external" size={12} />
                </a>
              ) : (
                <span className={styles.sourceBadge}>
                  <Icon name="book" size={13} />
                  <span>{byline}</span>
                </span>
              )}
            </p>
          )}
          {justCooked && (
            <div className={styles.cookedToast} role="status">
              <span>Flagged as cooked. Want to add a note for next time?</span>
              <div className={styles.cookedToastActions}>
                <button type="button" className={styles.textButton} onClick={() => { setJustCooked(false); setCookedOpen(true); }}>Add note</button>
                <button type="button" className={styles.textButton} onClick={() => setJustCooked(false)} aria-label="Dismiss">Done</button>
              </div>
            </div>
          )}
        </header>

        <div className={styles.sheet}>
          <section className={`${styles.panel} ${styles.ingredientsPanel}`} aria-labelledby="ing-h">
            <div className={styles.ingredientsScroll}>
            <div className={styles.panelHead}>
              <h2 id="ing-h">Ingredients</h2>
              <UnitsSelect />
            </div>
            {doc.yield_text && recipe.servings && !PLAIN_YIELD.test(doc.yield_text) && <p className={styles.yield}>{doc.yield_text}</p>}
            {!recipe.servings && (
              <div className={styles.scaleRow}>
                <ScaleControl quiet factor={progress.factor} servings={null} onFactor={(factor) => update({ factor })} />
              </div>
            )}
            <IngredientList
              inline
              sections={doc.ingredient_sections}
              factor={progress.factor}
              units={units}
              checked={checked}
              onToggle={toggle}
              subRecipes={subRecipes}
            />
            {progress.checked.length > 0 && (
              <button type="button" className={styles.textButton} onClick={() => update({ checked: [] })}>Clear checks</button>
            )}
            </div>
          </section>

          <section className={`${styles.panel} ${styles.methodPanel}`} aria-labelledby="method-h">
            <div className={styles.panelHead}>
              <h2 id="method-h">Method</h2>
              {steps.length > 1 && (
                <span className={styles.meta}>
                  {steps.length} steps{timed > 0 && <>, <span className={styles.timed}>{timed} {timed === 1 ? "timer" : "timers"}</span></>}
                </span>
              )}
            </div>
            {recipe.next_time.length > 0 && (
              <aside className={styles.nextTime} aria-labelledby="next-h">
                <h3 id="next-h">Next time</h3>
                <ul>
                  {recipe.next_time.map((note) => (
                    <li key={note.id}>
                      <span>{note.text}</span>
                      <button type="button" className={styles.textButton} onClick={() => resolveNote(note.id)}>Done</button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}
            {doc.instruction_sections.map((section) => (
              <section key={section.id} className={styles.stepSection}>
                {section.heading && <h3 className={styles.stepHeading}>{section.heading}</h3>}
                <ol className={styles.steps}>
                  {section.steps.map((step) => {
                    stepNumber += 1;
                    const idx = stepNumber - 1;
                    const isCurrent = handsFree && idx === activeStepIdx;
                    return (
                      <li
                        key={step.id}
                        id={`recipe-step-${step.id}`}
                        className={styles.step}
                        data-active={isCurrent || undefined}
                        onClick={handsFree ? () => update({ step: idx }) : undefined}
                      >
                        <span className={styles.num} aria-hidden="true">{stepNumber}</span>
                        <div className={styles.stepText}>
                          <StepText text={step.text} units={units} recipeId={recipe.id} recipeTitle={recipe.title} stepLabel={`Step ${stepNumber}`} />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
            {doc.notes.length > 0 && (
              <div className={styles.notes}>
                <h3>Notes</h3>
                {doc.notes.map((note, i) => <p key={i}>{note}</p>)}
              </div>
            )}
            <div className={styles.cooked}>
              <p>Made it? Log it and leave a note for next time.</p>
              <button type="button" className={styles.outlineButton} onClick={() => setCookedOpen(true)}>
                <Icon name="check" size={18} /> I cooked this
              </button>
            </div>
          </section>
        </div>

        <RecipeExtras recipe={recipe} detail={detail} reload={reload} historyOpen={historyOpen} />
      </div>

      <div className={styles.dock}>
        <a className={styles.cook} {...linkProps(`/r/${recipe.slug}/cook`)}>{cookLabel}</a>
      </div>

      <RecipeMenu
        recipe={recipe}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        historyCount={detail?.revisions.length ?? null}
        onHistory={() => {
          setHistoryOpen(true);
          setMenuOpen(false);
          requestAnimationFrame(() => document.getElementById("history")?.scrollIntoView({ behavior: "smooth", block: "start" }));
        }}
      />
      {image && <PhotoViewer src={image.src} title={recipe.title} open={viewerOpen} onClose={() => setViewerOpen(false)} />}
      <CookedDialog recipeId={recipe.id} open={cookedOpen} onClose={() => setCookedOpen(false)} onSaved={reload} />
    </article>
  );
}

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
