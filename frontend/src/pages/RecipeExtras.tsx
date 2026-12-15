import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { api, del, post } from "../lib/api";
import { archiveToastStore, refreshCatalog, removeRecipe } from "../lib/catalog";
import { linkProps, navigate } from "../lib/router";
import { closeTab, openTab, useTabs } from "../lib/tabs";
import type { Recipe } from "../lib/types";
import styles from "./Recipe.module.css";
import extra from "./RecipeExtras.module.css";

export interface CookEntry { id: string; cooked_on: string; person?: string | null; make_again?: number | null; note?: string | null }
export interface Revision { id: string; version: number; reason: string; created_at: string }
export interface BreakdownLine {
  ingredient_id: string;
  source_text: string;
  food?: string | null;
  fdc_id?: number | null;
  grams?: number | null;
  kcal?: number | null;
  confidence?: string | null;
  excluded?: boolean;
  reason?: string | null;
}
export interface RecipeDetail {
  id: string;
  cook_log: CookEntry[];
  revisions: Revision[];
  tags: { kind: string; value: string; source: string; confidence?: number | null; evidence?: string | null }[];
  nutrition: {
    source: string;
    confidence?: string | null;
    per_serving: Record<string, number | null>;
    breakdown?: { lines?: BreakdownLine[]; mass_matched_pct?: number | null; servings_assumed?: boolean } | null;
    servings?: number | null;
  } | null;
  aliases: { alias: string; system: string }[];
}

interface Pairing { id: string; slug: string; title: string; course?: string; reason: string }
interface Pairings { build_a_meal: Pairing[]; more_like_this: Pairing[] }

/* key, label, unit */
const NUTRIENTS: [string, string, string][] = [
  ["kcal", "Calories", ""],
  ["protein_g", "Protein", "g"],
  ["carbs_g", "Carbs", "g"],
  ["fat_g", "Fat", "g"],
  ["fiber_g", "Fiber", "g"],
  ["sodium_mg", "Sodium", "mg"],
];

function formatDay(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "2-digit" });
}

/**
 * Everything below the recipe itself, quiet and short: cook log, nutrition in one line, three
 * pairings each, the description, and history when asked for from the menu. Actions (plan, shop,
 * edit, tagging, history) live in RecipeMenu, not on the page.
 */
export function RecipeExtras({ recipe, detail, reload, historyOpen }: { recipe: Recipe; detail: RecipeDetail | null; reload: () => void; historyOpen: boolean }) {
  const [pairings, setPairings] = useState<Pairings | null>(null);

  useEffect(() => {
    api<Pairings>(`/api/recipes/${recipe.id}/pairings`).then(setPairings).catch(() => setPairings(null));
  }, [recipe.id]);

  async function restore(revision: Revision) {
    if (!confirm(`Restore the version from ${new Date(revision.created_at).toLocaleString()}? The current version stays in history.`)) return;
    await post(`/api/recipes/${recipe.id}/revisions/${revision.id}/restore`, {});
    refreshCatalog();
    reload();
  }

  async function removeCook(entry: CookEntry) {
    if (!confirm("Remove this cook-log entry?")) return;
    await del(`/api/cooklog/${entry.id}`);
    refreshCatalog();
    reload();
  }

  const nutrition = detail?.nutrition;
  const kcal = nutrition?.per_serving.kcal;
  const nutrientBits = nutrition
    ? NUTRIENTS.filter(([key]) => nutrition.per_serving[key] != null).map(([key, label, unit]) => (
        <span key={key}>{label} <b>{Math.round(nutrition.per_serving[key] as number)}{unit}</b></span>
      ))
    : [];

  return (
    <div className={styles.more}>
      {detail && detail.cook_log.length > 0 && (
        <section className={styles.block} aria-labelledby="log-h">
          <h2 id="log-h">Cooked {detail.cook_log.length === 1 ? "once" : `${detail.cook_log.length} times`}</h2>
          <ul className={styles.log}>
            {detail.cook_log.map((entry) => (
              <li key={entry.id}>
                <time dateTime={entry.cooked_on}>{formatDay(entry.cooked_on)}</time>
                <span>
                  {entry.person ?? "Household"}
                  {entry.make_again === 1 && ", would make again"}
                  {entry.make_again === 0 && ", would not make again"}
                  {entry.note && <><br /><span className={styles.muted}>{entry.note}</span></>}
                </span>
                <button type="button" className={styles.textButton} onClick={() => removeCook(entry)} aria-label="Remove entry">Remove</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pairings && pairings.build_a_meal.length > 0 && (
        <PairingList id="pair" title="Goes with" items={pairings.build_a_meal} />
      )}
      {pairings && pairings.more_like_this.length > 0 && (
        <PairingList id="like" title="Similar" items={pairings.more_like_this} />
      )}

      {nutrition && nutrientBits.length > 0 && (
        <section className={styles.block} aria-labelledby="nut-h">
          <h2 id="nut-h">Nutrition</h2>
          <details className={`${extra.details} ${extra.nutrition}`}>
            <summary>
              <span>{kcal != null ? <><b>{Math.round(kcal)}</b> calories per serving</> : "Per serving"}</span>
              <Icon name="next" size={16} />
            </summary>
            <p className={extra.nutrients}>{nutrientBits}</p>
            <p className={styles.muted}>
              {nutrition.servings ? `Based on ${nutrition.servings} servings` : "Servings unknown"}
              {nutrition.breakdown?.servings_assumed ? " (assumed)" : ""}
              {nutrition.source === "publisher" ? ", from the source." : `, ${nutrition.confidence ?? "low"} confidence.`}
            </p>
            {(nutrition.breakdown?.lines?.length ?? 0) > 0 && (
              <details className={extra.details}>
                <summary>Per ingredient<Icon name="next" size={16} /></summary>
                <NutritionBreakdown recipeId={recipe.id} lines={nutrition.breakdown!.lines!} onChanged={reload} />
              </details>
            )}
          </details>
        </section>
      )}

      {recipe.description && (
        <section className={styles.block} aria-labelledby="about-h">
          <h2 id="about-h">About</h2>
          <p className={extra.description}>{recipe.description}</p>
        </section>
      )}

      {historyOpen && detail && (
        <section className={styles.block} aria-labelledby="history-h" id="history">
          <h2 id="history-h">History</h2>
          {detail.revisions.length === 0 ? (
            <p className={styles.muted}>No earlier versions.</p>
          ) : (
            <ul className={styles.log}>
              {detail.revisions.map((revision) => (
                <li key={revision.id}>
                  <time dateTime={revision.created_at}>Version {revision.version}</time>
                  <span>{revision.reason}<br /><span className={styles.muted}>{new Date(revision.created_at).toLocaleDateString()}</span></span>
                  <button type="button" className={styles.textButton} onClick={() => restore(revision)}>Restore</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

const PAIRINGS_SHOWN = 3;

function PairingList({ id, title, items }: { id: string; title: string; items: Pairing[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, PAIRINGS_SHOWN);
  return (
    <section className={styles.block} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{title}</h2>
      <ul className={extra.links}>
        {shown.map((p) => (
          <li key={p.id}><a {...linkProps(`/r/${p.slug}`)}>{p.title}</a></li>
        ))}
      </ul>
      {items.length > PAIRINGS_SHOWN && (
        <button type="button" className={styles.textButton} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </section>
  );
}

/** The ⋯ menu: everything you do to a recipe other than cook it. A sheet on phone, a panel on iPad. */
export function RecipeMenu({ recipe, open, onClose, historyCount, onHistory }: {
  recipe: Recipe;
  open: boolean;
  onClose: () => void;
  historyCount: number | null;
  onHistory: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const kept = useTabs().some((t) => t.id === recipe.id);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setMessage("");
      dialog.showModal();
      body.current?.focus(); // not the date field: that would raise the keyboard
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  async function retag() {
    await post(`/api/recipes/${recipe.id}/enrich`, {})
      .then(() => setMessage("Tags, pairings and nutrition will refresh in a minute or two."))
      .catch(() => setMessage("Couldn't reach the server."));
  }

  async function archive() {
    if (!confirm(`Remove “${recipe.title}”? You can undo this right away.`)) return;
    try {
      await del(`/api/recipes/${recipe.id}`);
      closeTab(recipe.id);
      removeRecipe(recipe.id);
      archiveToastStore.set({ id: recipe.id, title: recipe.title });
      refreshCatalog();
      onClose();
      navigate("/");
    } catch {
      setMessage("Couldn't reach the server.");
    }
  }

  return (
    <dialog
      ref={ref}
      className={extra.menu}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Recipe actions"
    >
      <div className={extra.menuBody} ref={body} tabIndex={-1}>
        <p className={extra.menuTitle}>{recipe.title}</p>
        <PlanShopRow recipeId={recipe.id} onMessage={setMessage} />
        <ul className={extra.menuList}>
          <li>
            <button type="button" onClick={() => { if (kept) closeTab(recipe.id); else openTab(recipe.id, "read"); onClose(); }}>
              <Icon name="pin" size={20} />{kept ? "Close this recipe's tab" : "Keep open in a tab"}
            </button>
          </li>
          <li><a {...linkProps(`/r/${recipe.slug}/edit`)} onClick={onClose}><Icon name="edit" size={20} />Edit recipe</a></li>
          <li>
            <button type="button" onClick={onHistory}>
              <Icon name="history" size={20} />History{historyCount ? <span className={extra.count}>{historyCount}</span> : null}
            </button>
          </li>
          <li><button type="button" onClick={retag}><Icon name="spark" size={20} />Refresh tags and nutrition</button></li>
          <li><button type="button" onClick={archive}><Icon name="trash" size={20} />Remove recipe</button></li>
        </ul>
        {message && <p className={extra.menuMessage} role="status">{message}</p>}
        <button type="button" className={extra.menuClose} onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}

function NutritionBreakdown({ recipeId, lines, onChanged }: { recipeId: string; lines: BreakdownLine[]; onChanged: () => void }) {
  async function exclude(line: BreakdownLine) {
    await post(`/api/recipes/${recipeId}/nutrition/override`, { ingredient_id: line.ingredient_id, fdc_id: null });
    onChanged();
  }
  async function change(line: BreakdownLine) {
    const query = prompt(`Match “${line.source_text}” to which food? (e.g. “butter, unsalted”)`, line.food ?? "");
    if (!query) return;
    const { results } = await api<{ results: { fdc_id: number; description: string }[] }>(`/api/fdc/search?q=${encodeURIComponent(query)}`);
    if (!results.length) return alert("No USDA food matched that.");
    const pick = results[0];
    const grams = prompt(`Grams of “${pick.description}” in this line?`, line.grams ? String(Math.round(line.grams)) : "");
    await post(`/api/recipes/${recipeId}/nutrition/override`, {
      ingredient_id: line.ingredient_id,
      fdc_id: pick.fdc_id,
      grams: grams ? Number(grams) : null,
    });
    onChanged();
  }
  return (
    <ul className={extra.breakdown}>
      {lines.map((line) => (
        <li key={line.ingredient_id} data-excluded={line.excluded || undefined}>
          <span className={extra.lineText}>{line.source_text}</span>
          <span className={extra.lineMatch}>
            {line.excluded ? <em>excluded{line.reason ? ` — ${line.reason}` : ""}</em> : line.food}
          </span>
          <span className={extra.lineNums}>
            {line.grams != null && !line.excluded && <span>{Math.round(line.grams)} g</span>}
            {line.kcal != null && !line.excluded && <span>{Math.round(line.kcal)} kcal</span>}
            <span className={extra.rowActions}>
              <button type="button" onClick={() => change(line)}>change</button>
              {!line.excluded && <button type="button" onClick={() => exclude(line)}>exclude</button>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function PlanShopRow({ recipeId, onMessage }: { recipeId: string; onMessage: (message: string) => void }) {
  const [day, setDay] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  async function plan() {
    await post("/api/plan", { day, recipe_id: recipeId })
      .then(() => onMessage(`Planned for ${new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}.`))
      .catch(() => onMessage("Couldn't reach the server."));
  }
  async function shop() {
    await post<{ added: number; merged: number }>("/api/shopping/from-recipes", { recipe_ids: [recipeId] })
      .then((r) => onMessage(`Shopping list: ${r.added} added, ${r.merged} merged.`))
      .catch(() => onMessage("Couldn't reach the server."));
  }
  return (
    <div className={extra.planRow}>
      <label className={extra.planDay}>
        <span className={extra.srOnly}>Day to plan</span>
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={extra.dateInput} />
      </label>
      <button type="button" className={extra.planButton} onClick={plan}>Add to plan</button>
      <button type="button" className={extra.shopButton} onClick={shop}><Icon name="cart" size={20} />Add ingredients to shopping list</button>
    </div>
  );
}
