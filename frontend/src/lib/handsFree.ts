/**
 * Hands-free kitchen helpers: on-device Web Speech recognition, step read-aloud,
 * and gentle synthesized Web Audio chimes. Zero external assets or network calls.
 */

export type VoiceCommand =
  | { type: "next" }
  | { type: "prev" }
  | { type: "read" }
  | { type: "timer" }
  | { type: "ingredients" }
  | { type: "stop" };

export function parseVoiceCommand(raw: string, opts?: { hasAssistant?: boolean }): VoiceCommand | null {
  const t = raw.trim().toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  if (!t) return null;
  if (/\b(stop listening|turn off|mute|be quiet|quiet)\b/.test(t)) return { type: "stop" };
  if (/\b(start timer|set timer|run timer)\b/.test(t) || t === "timer") return { type: "timer" };
  if (opts?.hasAssistant) {
    if (/^(ingredient|ingredients|step ingredients|read ingredients|list ingredients)$/.test(t)) {
      return { type: "ingredients" };
    }
    if (/^(read|repeat|say again|again|read step|read that|repeat step)$/.test(t)) return { type: "read" };
    if (/^(back|previous|go back|last step|previous step)$/.test(t)) return { type: "prev" };
    if (/^(next|continue|forward|done|next step)$/.test(t)) return { type: "next" };
    return null;
  }
  if (/\b(ingredient|ingredients|how much|what do i need)\b/.test(t)) return { type: "ingredients" };
  if (/\b(read|repeat|say again|again)\b/.test(t)) return { type: "read" };
  if (/\b(back|previous|go back|last step)\b/.test(t)) return { type: "prev" };
  if (/\b(next|continue|forward|done)\b/.test(t)) return { type: "next" };
  return null;
}

let audioCtx: AudioContext | null = null;

export function playChime(kind: "step" | "timer" | "listen"): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes = kind === "timer" ? [660, 880] : kind === "listen" ? [523.25, 659.25] : [587.33];
    notes.forEach((freq, i) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.0001, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.08 + 0.22);
      osc.connect(gain);
      gain.connect(audioCtx!.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.24);
    });
  } catch {
    // AudioContext blocked or unavailable
  }
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && ("speechSynthesis" in window || typeof Audio !== "undefined");
}

let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let speakingUntil = 0;
let speakingNow = false;
let speechSeq = 0;

const MAX_CACHE = 16;
const audioCache = new Map<string, Blob>();
const inflightSpeech = new Map<string, Promise<Blob>>();

function cachePut(key: string, blob: Blob): void {
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, blob);
  if (audioCache.size > MAX_CACHE) {
    const oldest = audioCache.keys().next().value;
    if (oldest !== undefined) audioCache.delete(oldest);
  }
}

function fetchLocalSpeech(text: string, voice?: string): Promise<Blob> {
  const clean = text.trim();
  const v = voice?.trim() || "";
  const key = `${v}::${clean}`;
  const hit = audioCache.get(key);
  if (hit) return Promise.resolve(hit);
  const existing = inflightSpeech.get(key);
  if (existing) return existing;
  const req = fetch("/api/voice/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(v ? { text: clean, voice: v } : { text: clean }),
  })
    .then((res) => {
      if (!res.ok) throw new Error("local voice unavailable");
      return res.blob();
    })
    .then((blob) => {
      cachePut(key, blob);
      return blob;
    })
    .finally(() => {
      inflightSpeech.delete(key);
    });
  inflightSpeech.set(key, req);
  return req;
}

export function prefetchSpeech(text: string, mode: "browser" | "local" = "browser", voice?: string): void {
  if (mode !== "local" || !navigator.onLine) return;
  const clean = text.trim();
  const key = `${voice?.trim() || ""}::${clean}`;
  if (!clean || audioCache.has(key) || inflightSpeech.has(key)) return;
  void fetchLocalSpeech(clean, voice).catch(() => undefined);
}

export function isSpeaking(): boolean {
  if (speakingNow || Date.now() < speakingUntil) return true;
  if (typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis.speaking) {
    return true;
  }
  return false;
}

function stopLocalAudio(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  speakingNow = false;
}

function speakBrowser(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.rate = 0.98;
    utt.onstart = () => {
      speakingNow = true;
    };
    utt.onend = () => {
      speakingNow = false;
      speakingUntil = Date.now() + 450;
    };
    utt.onerror = () => {
      speakingNow = false;
    };
    window.speechSynthesis.speak(utt);
  } catch {
    // Ignore speech errors
  }
}

export function speakText(text: string, mode: "browser" | "local" = "browser", voice?: string): void {
  const seq = ++speechSeq;
  stopSpeaking();
  if (mode === "local" && navigator.onLine) {
    speakingNow = true;
    void fetchLocalSpeech(text, voice)
      .then((blob) => {
        if (seq !== speechSeq) return;
        stopLocalAudio();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        activeAudio = audio;
        activeAudioUrl = url;
        speakingNow = true;
        audio.onended = () => {
          stopLocalAudio();
          speakingUntil = Date.now() + 450;
        };
        audio.onerror = () => {
          stopLocalAudio();
          speakBrowser(text);
        };
        return audio.play();
      })
      .catch(() => {
        if (seq !== speechSeq) return;
        speakingNow = false;
        speakBrowser(text);
      });
    return;
  }
  speakBrowser(text);
}

export function stopSpeaking(): void {
  stopLocalAudio();
  speakingUntil = 0;
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

export interface VoiceStatus {
  local_tts: boolean;
  tts_model: string | null;
  tts_voice: string | null;
  tts_voices?: string[];
  cook_assistant: boolean;
  cook_assistant_model: string | null;
}

export interface CookAskTurn {
  role: "user" | "assistant";
  content: string;
}

export async function askCookAssistant(params: {
  recipeKey: string;
  question: string;
  stepIndex: number;
  scale: number;
  history: CookAskTurn[];
}): Promise<string> {
  const res = await fetch("/api/voice/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipe_key: params.recipeKey,
      question: params.question,
      step_index: params.stepIndex,
      scale: params.scale,
      history: params.history.slice(-6),
    }),
  });
  if (!res.ok) throw new Error(`cook assistant failed (${res.status})`);
  const data = (await res.json()) as { answer: string };
  return data.answer;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
