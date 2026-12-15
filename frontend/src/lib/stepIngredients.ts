import type { Ingredient, IngredientSection } from "./types";

const STOP = new Set([
  "a", "an", "and", "or", "the", "of", "to", "in", "for", "with", "on", "at", "by", "as", "into",
  "fresh", "freshly", "dried", "dry", "ground", "grated", "chopped", "finely", "roughly", "thinly",
  "minced", "diced", "sliced", "crushed", "peeled", "seeded", "drained", "rinsed", "cooked",
  "uncooked", "raw", "frozen", "thawed", "melted", "softened", "warm", "cold", "hot", "room",
  "temperature", "boiling", "chilled", "large", "medium", "small", "whole", "half", "halved",
  "quartered", "extra", "virgin", "unsalted", "salted", "kosher", "fine", "coarse", "sea",
  "black", "white", "red", "green", "yellow", "brown", "dark", "light", "sweet", "unsweetened",
  "packed", "loosely", "firmly", "divided", "optional", "plus", "more", "about", "needed",
  "taste", "serving", "serve", "garnish", "each", "cut", "trimmed", "beaten", "whisked",
  "can", "cans", "jar", "bottle", "package", "pkg", "bag", "box", "bunch", "clove", "cloves",
  "sprig", "sprigs", "stalk", "stalks", "slice", "slices", "piece", "pieces", "head", "pinch",
  "dash", "handful", "cup", "cups", "tbsp", "tablespoon", "tablespoons", "tsp", "teaspoon",
  "teaspoons", "oz", "ounce", "ounces", "lb", "lbs", "pound", "pounds", "g", "gram", "grams",
  "kg", "ml", "l", "liter", "liters", "quart", "quarts", "pint", "pints", "stick", "sticks",
]);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(haystack: string, term: string): boolean {
  if (!term) return false;
  // Match singular or simple plural (onion/onions, tomato/tomatoes, berry/berries)
  const pattern = term.endsWith("ies") && term.length > 4
    ? `${escapeRe(term.slice(0, -3))}(?:y|ies)`
    : term.endsWith("es") && term.length > 4
      ? `${escapeRe(term.slice(0, -2))}(?:e|es)?`
      : term.endsWith("s") && term.length > 3
        ? `${escapeRe(term.slice(0, -1))}s?`
        : `${escapeRe(term)}(?:e?s)?`;
  return new RegExp(`\\b${pattern}\\b`).test(haystack);
}

function ingredientTerms(item: Ingredient): string[] {
  const raw = item.name?.trim() || item.source_text.split(",")[0];
  const clean = normalize(raw);
  if (!clean) return [];
  const words = clean.split(" ").filter((w) => w.length >= 3 && !/^\d/.test(w) && !STOP.has(w));
  const terms: string[] = [];
  if (words.length >= 2) terms.push(words.join(" "));
  // Include meaningful individual words (4+ chars, or "oil"/"egg"/"soy"/"ham"/"cod"/"gin"/"rum")
  const shortFood = new Set(["oil", "egg", "soy", "ham", "cod", "pea", "yam", "fig", "oat", "rye", "tea", "ice"]);
  for (const w of words) {
    if (w.length >= 4 || shortFood.has(w)) terms.push(w);
  }
  return terms;
}

/**
 * Find ingredients from the recipe that are mentioned in a given step's text.
 * Used in Cook mode to surface scaled amounts inline without leaving the step.
 */
export function matchStepIngredients(stepText: string, sections: IngredientSection[]): Ingredient[] {
  const hay = normalize(stepText);
  if (!hay) return [];
  const matched: Ingredient[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    for (const item of section.ingredients) {
      if (seen.has(item.id)) continue;
      const terms = ingredientTerms(item);
      if (terms.some((term) => hasTerm(hay, term))) {
        seen.add(item.id);
        matched.push(item);
      }
    }
  }
  return matched;
}
