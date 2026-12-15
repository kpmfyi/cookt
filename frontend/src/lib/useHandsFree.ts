import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { durationSpans } from "./durations";
import {
  askCookAssistant,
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
} from "./handsFree";
import { useCookAssistant, useTtsVoice, useUnits, useVoiceMode } from "./prefs";
import { matchStepIngredients } from "./stepIngredients";
import { startTimer } from "./timers";
import type { Recipe } from "./types";
import { displayLine } from "./units";

export interface FlatStep {
  id: string;
  text: string;
  number: number;
  section?: string | null;
}

interface UseHandsFreeOptions {
  recipe: Recipe;
  steps: FlatStep[];
  stepIndex: number;
  maxStepIndex: number;
  factor: number;
  timerMode: "cook" | "read";
  onStepChange: (nextIndex: number) => void;
}

export function useHandsFree({
  recipe,
  steps,
  stepIndex,
  maxStepIndex,
  factor,
  timerMode,
  onStepChange,
}: UseHandsFreeOptions) {
  const units = useUnits();
  const voiceMode = useVoiceMode();
  const ttsVoice = useTtsVoice();
  const cookAssistantPref = useCookAssistant();
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const askHistoryRef = useRef<CookAskTurn[]>([]);
  const askingRef = useRef(false);

  useEffect(() => {
    api<VoiceStatus>("/api/voice/status").then(setVoiceStatus).catch(() => undefined);
  }, []);

  useEffect(() => () => stopSpeaking(), []);

  const activeVoiceMode = voiceStatus?.local_tts ? voiceMode : "browser";
  const activeTtsVoice = ttsVoice || voiceStatus?.tts_voice || undefined;
  const assistantEnabled = Boolean(voiceStatus?.cook_assistant && cookAssistantPref);

  const readStep = useCallback(
    (idx: number) => {
      const s = steps[idx];
      if (!s) {
        speakText("All steps done.", activeVoiceMode, activeTtsVoice);
        return;
      }
      speakText(`Step ${s.number}. ${s.text}`, activeVoiceMode, activeTtsVoice);
    },
    [steps, activeVoiceMode, activeTtsVoice],
  );

  // Prefetch current and next step audio while Hands-Free is active so step advances are instant.
  useEffect(() => {
    if (!handsFree || activeVoiceMode !== "local") return;
    const curStep = steps[stepIndex];
    if (curStep) prefetchSpeech(`Step ${curStep.number}. ${curStep.text}`, "local", activeTtsVoice);
    const nextStep = steps[stepIndex + 1];
    if (nextStep) prefetchSpeech(`Step ${nextStep.number}. ${nextStep.text}`, "local", activeTtsVoice);
  }, [handsFree, activeVoiceMode, activeTtsVoice, stepIndex, steps]);

  const indexRef = useRef(stepIndex);
  indexRef.current = stepIndex;
  const factorRef = useRef(factor);
  factorRef.current = factor;
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;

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
      if (isSpeaking()) {
        const stopCmd = parseVoiceCommand(transcript, { hasAssistant: assistantEnabled });
        if (stopCmd?.type !== "stop") return;
      }
      const cmd = parseVoiceCommand(transcript, { hasAssistant: assistantEnabled });
      const cur = indexRef.current;
      if (cmd?.type === "next") {
        const nextIdx = Math.min(maxStepIndex, cur + 1);
        onStepChangeRef.current(nextIdx);
        playChime("step");
        setVoiceNote("Next step");
        readStep(nextIdx);
      } else if (cmd?.type === "prev") {
        const prevIdx = Math.max(0, cur - 1);
        onStepChangeRef.current(prevIdx);
        playChime("step");
        setVoiceNote("Previous step");
        readStep(prevIdx);
      } else if (cmd?.type === "read") {
        setVoiceNote("Reading step");
        readStep(cur);
      } else if (cmd?.type === "ingredients") {
        const s = steps[cur];
        const ings = s ? matchStepIngredients(s.text, recipe.document.ingredient_sections) : [];
        if (ings.length > 0) {
          const spoken = ings.map((ing) => displayLine(ing, factorRef.current, unitsRef.current)).join(". ");
          setVoiceNote(`Reading ${ings.length} ingredients`);
          speakText(spoken, activeVoiceMode, activeTtsVoice);
        } else {
          setVoiceNote("No specific ingredients in this step");
          speakText("No specific ingredients mentioned in this step.", activeVoiceMode, activeTtsVoice);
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
            mode: timerMode,
          });
          playChime("timer");
          setVoiceNote(`Started timer: ${span.text}`);
          speakText(`Started timer for ${span.text}.`, activeVoiceMode, activeTtsVoice);
        } else {
          setVoiceNote("No timer found in this step");
          speakText("No timer in this step.", activeVoiceMode, activeTtsVoice);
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
            speakText(answer, activeVoiceMode, activeTtsVoice);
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
  }, [
    handsFree,
    maxStepIndex,
    readStep,
    recipe.document.ingredient_sections,
    recipe.id,
    recipe.slug,
    recipe.title,
    steps,
    timerMode,
    activeVoiceMode,
    activeTtsVoice,
    assistantEnabled,
  ]);

  const toggleHandsFree = useCallback(() => {
    setHandsFree((wasOn) => {
      if (wasOn) {
        stopSpeaking();
        setVoiceNote("");
      }
      return !wasOn;
    });
  }, []);

  const stopHandsFree = useCallback(() => {
    stopSpeaking();
    setHandsFree(false);
    setVoiceNote("");
  }, []);

  return {
    handsFree,
    voiceNote,
    activeVoiceMode,
    activeTtsVoice,
    assistantEnabled,
    readStep,
    toggleHandsFree,
    stopHandsFree,
  };
}
