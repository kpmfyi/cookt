import type { Recipe } from "./types";

const BASE_COURSES = new Set(["sauce/condiment", "bread"]);

const BASE_TITLE_CUES = [
  "stock",
  "broth",
  "sauce",
  "oil",
  "butter",
  "paste",
  "dough",
  "crust",
  "pickle",
  "pickled",
  "salsa",
  "chutney",
  "aioli",
  "mayo",
  "mayonnaise",
  "vinaigrette",
  "dressing",
  "glaze",
  "syrup",
  "rub",
  "seasoning",
  "marinade",
  "crisp",
  "kimchi",
  "pesto",
  "hummus",
  "tzatziki",
  "chimichurri",
  "romesco",
  "ponzu",
  "tare",
  "dashi",
  "ghee",
  "curd",
  "jam",
  "compote",
  "gravy",
  "crouton",
  "tortilla",
  "naan",
  "pita",
  "flatbread",
  "biscuit",
  "focaccia",
];

const SPECIALTY_SINGLE_WORDS = new Set([
  "chimichurri",
  "romesco",
  "tzatziki",
  "dashi",
  "kimchi",
  "toum",
  "pesto",
  "hummus",
  "ponzu",
  "ghee",
  "aioli",
  "salsa",
  "tahini",
  "harissa",
  "chermoula",
  "guacamole",
  "teriyaki",
  "focaccia",
  "naan",
  "pita",
  "tortillas",
]);

const STRIP_PREFIX = /^(?:the\s+)?(?:best|easy|quick|simple|basic|classic|homemade|ultimate|perfect|fresh|spicy|rich|crispy|super|everyday|my|kenji'?s|serious\s+eats'?)\s+/i;

function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function candidatePhrases(recipe: Recipe): string[] {
  const courses = (recipe.tags.course ?? []).map((c) => c.toLowerCase());
  const norm = normalizePhrase(recipe.title);
  if (!norm) return [];
  const hasCue =
    courses.some((c) => BASE_COURSES.has(c)) ||
    BASE_TITLE_CUES.some((cue) => norm.includes(cue));
  if (!hasCue) return [];

  const phrases = new Set<string>();
  let stripped = norm;
  for (let i = 0; i < 3; i++) {
    const next = stripped.replace(STRIP_PREFIX, "").trim();
    if (next === stripped) break;
    stripped = next;
  }

  for (const p of [norm, stripped]) {
    const words = p.split(" ").filter(Boolean);
    if (words.length >= 2 && words.length <= 5) {
      phrases.add(p);
    } else if (words.length === 1 && SPECIALTY_SINGLE_WORDS.has(words[0])) {
      phrases.add(p);
    }
  }
  return [...phrases];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find building-block recipes in the household catalog referenced by a recipe's ingredients.
 * Returns a Map from ingredient ID -> matched sub-recipe.
 */
export function findSubRecipes(recipe: Recipe, catalog: Recipe[]): Map<string, Recipe> {
  const result = new Map<string, Recipe>();
  if (catalog.length === 0) return result;

  const candidates: { phrase: string; regex: RegExp; recipe: Recipe }[] = [];
  for (const other of catalog) {
    if (other.id === recipe.id) continue;
    for (const phrase of candidatePhrases(other)) {
      candidates.push({
        phrase,
        regex: new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i"),
        recipe: other,
      });
    }
  }
  if (candidates.length === 0) return result;

  // Prefer longer, more specific matches first (e.g. "homemade chicken stock" over "chicken stock")
  candidates.sort((a, b) => b.phrase.length - a.phrase.length);

  for (const section of recipe.document.ingredient_sections) {
    for (const ing of section.ingredients) {
      const hay = normalizePhrase(`${ing.name ?? ""} ${ing.source_text}`);
      if (!hay) continue;
      for (const cand of candidates) {
        if (cand.regex.test(hay)) {
          result.set(ing.id, cand.recipe);
          break;
        }
      }
    }
  }
  return result;
}
