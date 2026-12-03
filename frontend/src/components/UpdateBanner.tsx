import { useEffect, useState } from "react";
import { loadCatalog } from "../lib/catalog";
import styles from "./UpdateBanner.module.css";

let updateRequested = false;

/** "Update available" prompt from the service worker, plus an offline notice. */
export function UpdateBanner() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [serverUp, setServerUp] = useState(true);

  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const heard = (event: MessageEvent) => {
      if (event.data?.type === "server") setServerUp(Boolean(event.data.up));
    };
    sw.addEventListener("message", heard);
    return () => sw.removeEventListener("message", heard);
  }, []);

  // Notice when the server comes back without needing a reload.
  useEffect(() => {
    if (serverUp) return;
    const timer = setInterval(() => void loadCatalog(), 15_000);
    return () => clearInterval(timer);
  }, [serverUp]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const sw = navigator.serviceWorker;
    if (sw) {
      void sw.getRegistration().then((registration) => {
        if (!registration) return;
        if (registration.waiting && sw.controller) setWaiting(registration.waiting);
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed" && sw.controller) setWaiting(installing);
          });
        });
      });
      // Reload only when the user asked for the update; the first install (clients.claim)
      // also fires controllerchange and must not reload the page.
      sw.addEventListener("controllerchange", () => {
        if (updateRequested) window.location.reload();
      });
    }
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  if (waiting) {
    return (
      <div className={styles.banner} role="status">
        A new version of cookt is ready.
        <button
          type="button"
          onClick={() => {
            updateRequested = true;
            waiting.postMessage({ type: "skip-waiting" });
          }}
        >
          Update
        </button>
      </div>
    );
  }
  if (!online) {
    return <div className={`${styles.banner} ${styles.offline}`} role="status">Offline. Saved recipes still work.</div>;
  }
  if (!serverUp) {
    return (
      <div className={`${styles.banner} ${styles.offline}`} role="status">
        Kitchen server is off. Saved recipes still work; most changes won&rsquo;t save.
      </div>
    );
  }
  return null;
}
