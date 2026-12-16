import { Icon } from "./Icon";
import { linkProps } from "../lib/router";
import { amountAndRest, displayLine, type UnitMode } from "../lib/units";
import type { IngredientSection, Recipe } from "../lib/types";
import styles from "./IngredientList.module.css";

interface Props {
  sections: IngredientSection[];
  factor: number;
  units: UnitMode;
  checked: Set<string>;
  onToggle: (id: string) => void;
  big?: boolean;
  /** Recipe page: the amount leads the line in bold and wrapped lines hang under the first word. */
  inline?: boolean;
  /** Optional map of ingredient ID -> matching building-block recipe in the household library. */
  subRecipes?: Map<string, Recipe>;
}

/** The mise card: quantities in a fixed tabular column so amounts align like a prep list. */
export function IngredientList({ sections, factor, units, checked, onToggle, big, inline, subRecipes }: Props) {
  return (
    <div className={[big && styles.big, inline && styles.inline].filter(Boolean).join(" ") || undefined}>
      {sections.map((section) => (
        <section key={section.id} className={styles.section} aria-label={section.heading ?? "Ingredients"}>
          {section.heading && <h3 className={styles.heading}>{section.heading}</h3>}
          <ul className={`${styles.list} ${section.ingredients.some((item) => amountAndRest(displayLine(item, factor, units))[0]) ? "" : styles.noAmounts}`}>
            {section.ingredients.map((item) => {
              const [amount, rest] = amountAndRest(displayLine(item, factor, units));
              const done = checked.has(item.id);
              const sub = subRecipes?.get(item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    className={`${styles.item} ${done ? styles.checked : ""}`}
                    onClick={() => onToggle(item.id)}
                  >
                    {(amount || !inline) && <span className={styles.amount}>{amount}</span>}
                    {inline && amount ? " " : null}
                    <span className={styles.text}>{rest}</span>
                  </button>
                  {sub && (
                    <div className={styles.subRow}>
                      <a className={styles.subLink} {...linkProps(`/r/${sub.slug}`)}>
                        <Icon name="link" size={12} />
                        <span>{sub.title}</span>
                      </a>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
