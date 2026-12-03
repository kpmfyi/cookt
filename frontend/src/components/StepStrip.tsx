import { durationSpans } from "../lib/durations";
import { remainingOf, useNow, useTimers } from "../lib/timers";
import type { Step } from "../lib/types";
import styles from "./StepStrip.module.css";

/**
 * One equal block per step; a dot marks steps with a timer. Widths do not stand for time: only half
 * of the household's steps state one, so a scaled timeline would mislead.
 * With `index` it is cook-mode progress. A running timer fills its own block.
 */
export function StepStrip({ steps, recipeId, index }: { steps: Step[]; recipeId: string; index?: number }) {
  const timers = useTimers().filter((timer) => timer.recipeId === recipeId && !timer.done);
  const now = useNow(timers.some((timer) => timer.endsAt));
  if (steps.length < 2) return null;
  const timed = steps.map((step) => durationSpans(step.text).length > 0);
  const count = timed.filter(Boolean).length;
  const label = index === undefined
    ? `${steps.length} steps, ${count} with timers`
    : index < steps.length ? `Step ${index + 1} of ${steps.length}` : "All steps done";
  return (
    <div className={styles.strip} role="img" aria-label={label}>
      {steps.map((step, i) => {
        const timer = timers.find((t) => t.label.startsWith(`Step ${i + 1} ·`));
        const fill = timer ? Math.max(0.04, 1 - remainingOf(timer, now) / Math.max(1, timer.seconds)) : 0;
        const state = index === undefined ? undefined : i < index ? "done" : i === index ? "now" : undefined;
        return (
          <span key={step.id} className={styles.block} data-state={state}>
            <span className={styles.bar}>
              {timer && <span className={styles.fill} style={{ width: `${Math.min(1, fill) * 100}%` }} />}
            </span>
            <span className={styles.dot} data-on={timed[i] || undefined} />
          </span>
        );
      })}
    </div>
  );
}
