import { useRestrictions } from "../lib/prefs";
import styles from "./Marks.module.css";

/*
 * What a dish is, in words: cuisine, course, protein, diet, equipment, as one quiet line
 * ("Italian, main, chicken"). The app uses no emoji or picture marks; words are faster to read
 * and say the same thing to everyone.
 */

/** The tag values that describe a dish, in reading order. "-free" diets only when the household wants them. */
export function dishWords(tags: Partial<Record<string, string[] | undefined>>, showRestrictions: boolean): string[] {
  const words = [
    tags.cuisine?.[0],
    tags.course?.[0],
    ...(tags.protein ?? []).filter((p) => p !== "none"),
    ...(tags.diet ?? []).filter((d) => showRestrictions || !d.endsWith("-free")),
    ...(tags.equipment ?? []),
  ].filter((w): w is string => Boolean(w));
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w));
}

export function DishMarks({ tags, className }: { tags: Partial<Record<string, string[] | undefined>>; className?: string }) {
  const words = dishWords(tags, useRestrictions());
  if (!words.length) return null;
  return <span className={[styles.words, className].filter(Boolean).join(" ")}>{words.join(", ")}</span>;
}
