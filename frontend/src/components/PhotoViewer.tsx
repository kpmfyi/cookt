import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import styles from "./PhotoViewer.module.css";

/**
 * Full screen, on black. The page shows a photo at a size that keeps the recipe usable; this is
 * where you look at detail. Tap the photo to switch between fitting the screen and its real size
 * (then drag to pan). Esc or the close button returns to the recipe.
 */
export function PhotoViewer({ src, title, open, onClose }: { src: string; title: string; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [actual, setActual] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setActual(false);
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className={styles.viewer} onClose={onClose} aria-label={`Photo: ${title}`}>
      <div className={styles.frame} data-actual={actual || undefined}>
        <img src={src} alt={title} onClick={() => setActual(!actual)} />
      </div>
      <button type="button" className={styles.close} onClick={onClose} aria-label="Close photo">
        <Icon name="close" size={22} />
      </button>
    </dialog>
  );
}
