// Per-device preferences: who's cooking, theme, unit mode.
import { createStore, readLocal, useStore, writeLocal } from "./store";
import type { UnitMode } from "./units";

export type Theme = "system" | "light" | "dark";
export type VoiceMode = "browser" | "local";

export const personStore = createStore<string>(readLocal("cookt:person", ""));
export const themeStore = createStore<Theme>(readLocal("cookt:theme", "system"));
export const unitStore = createStore<UnitMode>(readLocal("cookt:units", "original"));
/** Show the "-free" diet marks (gluten-free, dairy-free) on dishes. Off by default: they are absences, not features. */
export const restrictionStore = createStore<boolean>(readLocal("cookt:restrictions", false));
/** Hands-free voice engine: browser built-in by default; opt-in local neural TTS when configured. */
export const voiceModeStore = createStore<VoiceMode>(readLocal("cookt:voice", "browser"));
/** Optional per-device voice override for local neural TTS (empty = server default). */
export const ttsVoiceStore = createStore<string>(readLocal("cookt:ttsVoice", ""));
/** Hands-free recipe-aware Q&A assistant (active when server configures COOKT_COOK_ASSISTANT_MODEL). */
export const cookAssistantStore = createStore<boolean>(readLocal("cookt:cookAssistant", true));

personStore.subscribe(() => writeLocal("cookt:person", personStore.get()));
unitStore.subscribe(() => writeLocal("cookt:units", unitStore.get()));
restrictionStore.subscribe(() => writeLocal("cookt:restrictions", restrictionStore.get()));
voiceModeStore.subscribe(() => writeLocal("cookt:voice", voiceModeStore.get()));
ttsVoiceStore.subscribe(() => writeLocal("cookt:ttsVoice", ttsVoiceStore.get()));
cookAssistantStore.subscribe(() => writeLocal("cookt:cookAssistant", cookAssistantStore.get()));
themeStore.subscribe(() => {
  const theme = themeStore.get();
  writeLocal("cookt:theme", theme);
  applyTheme(theme);
});

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = theme;
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#000000" : "#ffffff");
}

export const usePerson = () => useStore(personStore);
export const useTheme = () => useStore(themeStore);
export const useUnits = () => useStore(unitStore);
export const useRestrictions = () => useStore(restrictionStore);
export const useVoiceMode = () => useStore(voiceModeStore);
export const useTtsVoice = () => useStore(ttsVoiceStore);
export const useCookAssistant = () => useStore(cookAssistantStore);
