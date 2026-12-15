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

export function parseVoiceCommand(raw: string): VoiceCommand | null {
  const t = raw.trim().toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  if (!t) return null;
  if (/\b(stop listening|turn off|mute|be quiet|quiet)\b/.test(t)) return { type: "stop" };
  if (/\b(start timer|set timer|run timer|timer)\b/.test(t)) return { type: "timer" };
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
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speakText(text: string): void {
  if (!canSpeak()) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.rate = 0.98;
    window.speechSynthesis.speak(utt);
  } catch {
    // Ignore speech errors
  }
}

export function stopSpeaking(): void {
  if (!canSpeak()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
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
