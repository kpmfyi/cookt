// History-API router: a path store + link helper. Routes are matched in App.tsx.
import { flushSync } from "react-dom";
import { createStore, useStore } from "./store";

type ViewTransitionDoc = Document & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> };
};

function withViewTransition(fn: () => void): void {
  const doc = document as ViewTransitionDoc;
  if (
    typeof doc.startViewTransition !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    fn();
    return;
  }
  doc.startViewTransition(() => {
    flushSync(fn);
  });
}

const location = createStore(window.location.pathname + window.location.search);

// Pages restore their own scroll (the Recipes list puts its top row back where it was). The browser's
// automatic restore runs before a page has rendered its rows and would fight that.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

/** Called just before the current page is left, while it is still on screen and scrolled. */
const leaveListeners = new Set<(path: string) => void>();
export function onLeave(fn: (path: string) => void): () => void {
  leaveListeners.add(fn);
  return () => leaveListeners.delete(fn);
}
function leave(): void {
  const from = location.get();
  leaveListeners.forEach((fn) => fn(from));
}

window.addEventListener("popstate", () => {
  leave();
  withViewTransition(() => {
    location.set(window.location.pathname + window.location.search);
    window.scrollTo(0, 0);
  });
});

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === location.get()) return;
  leave();
  // Each entry records the in-app path it was opened from, so back() knows when history.back() is safe.
  if (options.replace) history.replaceState({ from: history.state?.from ?? null }, "", to);
  else history.pushState({ from: location.get() }, "", to);
  withViewTransition(() => {
    location.set(to);
    if (!options.replace) window.scrollTo(0, 0);
  });
}

/** Go to `fallback` the way a back button should: pop history when that is where we came from (so the
    stack doesn't grow and swipe-back stays sensible), otherwise push it (e.g. a recipe opened by link). */
export function back(fallback: string): void {
  if (history.state?.from === fallback) history.back();
  else navigate(fallback);
}

export function useLocation(): { path: string; query: URLSearchParams } {
  const full = useStore(location);
  const [path, search = ""] = full.split("?");
  return { path, query: new URLSearchParams(search) };
}

export function linkProps(to: string) {
  return {
    href: to,
    onClick(event: React.MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      navigate(to);
    },
  };
}
