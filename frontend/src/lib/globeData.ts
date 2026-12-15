import type { Recipe } from "./types";

export interface GlobePlace {
  id: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
}

export interface GlobePin {
  place: GlobePlace;
  recipes: Recipe[];
  /** Distinct cuisine tag labels represented at this pin. */
  cuisines: string[];
}

export const PLACES: Record<string, GlobePlace> = {
  us: { id: "us", name: "United States", region: "North America", lat: 39.5, lon: -98.5 },
  us_south: { id: "us_south", name: "US South & Gulf", region: "North America", lat: 31.2, lon: -90.0 },
  hawaii: { id: "hawaii", name: "Hawaii", region: "Pacific", lat: 20.8, lon: -156.3 },
  canada: { id: "canada", name: "Canada", region: "North America", lat: 52.0, lon: -96.0 },
  mexico: { id: "mexico", name: "Mexico", region: "Latin America", lat: 22.5, lon: -102.0 },
  caribbean: { id: "caribbean", name: "Caribbean", region: "Latin America", lat: 19.5, lon: -74.5 },
  peru: { id: "peru", name: "Peru", region: "South America", lat: -10.5, lon: -75.5 },
  brazil: { id: "brazil", name: "Brazil", region: "South America", lat: -14.0, lon: -51.0 },
  argentina: { id: "argentina", name: "Argentina", region: "South America", lat: -35.5, lon: -64.0 },
  uk: { id: "uk", name: "United Kingdom & Ireland", region: "Europe", lat: 54.0, lon: -2.5 },
  france: { id: "france", name: "France", region: "Europe", lat: 46.6, lon: 2.3 },
  spain: { id: "spain", name: "Spain & Portugal", region: "Europe", lat: 40.2, lon: -4.2 },
  italy: { id: "italy", name: "Italy", region: "Europe", lat: 42.8, lon: 12.6 },
  germany: { id: "germany", name: "Central Europe", region: "Europe", lat: 50.8, lon: 11.5 },
  nordic: { id: "nordic", name: "Scandinavia", region: "Europe", lat: 60.5, lon: 15.0 },
  eastern_europe: { id: "eastern_europe", name: "Eastern Europe", region: "Europe", lat: 52.0, lon: 24.0 },
  greece: { id: "greece", name: "Greece", region: "Mediterranean", lat: 38.5, lon: 23.0 },
  turkey: { id: "turkey", name: "Turkey", region: "Middle East", lat: 39.0, lon: 35.0 },
  levant: { id: "levant", name: "Levant & Middle East", region: "Middle East", lat: 33.2, lon: 36.2 },
  iran: { id: "iran", name: "Persia / Iran", region: "Middle East", lat: 32.5, lon: 53.5 },
  morocco: { id: "morocco", name: "North Africa", region: "Africa", lat: 31.8, lon: -6.5 },
  west_africa: { id: "west_africa", name: "West Africa", region: "Africa", lat: 8.5, lon: -1.5 },
  ethiopia: { id: "ethiopia", name: "Ethiopia & East Africa", region: "Africa", lat: 9.0, lon: 39.5 },
  india: { id: "india", name: "India", region: "South Asia", lat: 21.5, lon: 78.5 },
  sichuan: { id: "sichuan", name: "Sichuan & West China", region: "East Asia", lat: 30.6, lon: 104.0 },
  china: { id: "china", name: "China", region: "East Asia", lat: 33.5, lon: 114.5 },
  taiwan: { id: "taiwan", name: "Taiwan", region: "East Asia", lat: 23.7, lon: 121.0 },
  korea: { id: "korea", name: "Korea", region: "East Asia", lat: 36.5, lon: 127.8 },
  japan: { id: "japan", name: "Japan", region: "East Asia", lat: 36.2, lon: 138.2 },
  thailand: { id: "thailand", name: "Thailand", region: "Southeast Asia", lat: 15.2, lon: 100.8 },
  vietnam: { id: "vietnam", name: "Vietnam", region: "Southeast Asia", lat: 16.0, lon: 107.8 },
  philippines: { id: "philippines", name: "Philippines", region: "Southeast Asia", lat: 12.8, lon: 122.0 },
  maritime_sea: { id: "maritime_sea", name: "Malaysia & Indonesia", region: "Southeast Asia", lat: 1.5, lon: 109.0 },
  australia: { id: "australia", name: "Australia & NZ", region: "Oceania", lat: -27.0, lon: 136.0 },
};

/**
 * Map a cuisine string (case-insensitive) to one OR MORE globe places.
 * Fusion and regional-hybrid cuisines intentionally map to multiple pins.
 */
const CUISINE_TO_PLACES: Record<string, string[]> = {
  american: ["us"],
  "new american": ["us"],
  southern: ["us_south"],
  cajun: ["us_south", "france"],
  creole: ["us_south", "france", "caribbean"],
  "tex-mex": ["us", "mexico"],
  texmex: ["us", "mexico"],
  southwestern: ["us", "mexico"],
  "chinese-american": ["china", "us"],
  "chinese american": ["china", "us"],
  "american chinese": ["china", "us"],
  "italian-american": ["italy", "us"],
  "italian american": ["italy", "us"],
  "korean-american": ["korea", "us"],
  "japanese-american": ["japan", "us"],
  hawaiian: ["hawaii"],
  canadian: ["canada"],
  mexican: ["mexico"],
  oaxacan: ["mexico"],
  yucatecan: ["mexico"],
  caribbean: ["caribbean"],
  cuban: ["caribbean"],
  jamaican: ["caribbean"],
  "puerto rican": ["caribbean"],
  peruvian: ["peru"],
  nikkei: ["peru", "japan"],
  "japanese-peruvian": ["peru", "japan"],
  brazilian: ["brazil"],
  argentine: ["argentina"],
  argentinian: ["argentina"],
  "latin american": ["mexico", "peru"],
  "south american": ["peru", "argentina"],
  british: ["uk"],
  english: ["uk"],
  irish: ["uk"],
  scottish: ["uk"],
  french: ["france"],
  spanish: ["spain"],
  portuguese: ["spain"],
  italian: ["italy"],
  sicilian: ["italy"],
  german: ["germany"],
  austrian: ["germany"],
  swiss: ["germany"],
  dutch: ["germany"],
  scandinavian: ["nordic"],
  nordic: ["nordic"],
  swedish: ["nordic"],
  danish: ["nordic"],
  norwegian: ["nordic"],
  polish: ["eastern_europe"],
  russian: ["eastern_europe"],
  ukrainian: ["eastern_europe"],
  hungarian: ["eastern_europe"],
  "eastern european": ["eastern_europe"],
  greek: ["greece"],
  mediterranean: ["greece", "italy", "levant"],
  turkish: ["turkey"],
  "middle eastern": ["levant"],
  lebanese: ["levant"],
  syrian: ["levant"],
  israeli: ["levant"],
  palestinian: ["levant"],
  levantine: ["levant"],
  persian: ["iran"],
  iranian: ["iran"],
  moroccan: ["morocco"],
  "north african": ["morocco"],
  tunisian: ["morocco"],
  egyptian: ["morocco"],
  "west african": ["west_africa"],
  nigerian: ["west_africa"],
  ghanaian: ["west_africa"],
  ethiopian: ["ethiopia"],
  eritrean: ["ethiopia"],
  african: ["morocco", "west_africa", "ethiopia"],
  indian: ["india"],
  "south indian": ["india"],
  "north indian": ["india"],
  punjabi: ["india"],
  pakistani: ["india"],
  "sri lankan": ["india"],
  nepali: ["india"],
  "indo-chinese": ["india", "china"],
  chinese: ["china"],
  cantonese: ["china"],
  hunan: ["china"],
  shanghai: ["china"],
  xinjiang: ["china"],
  sichuan: ["sichuan"],
  szechuan: ["sichuan"],
  taiwanese: ["taiwan"],
  korean: ["korea"],
  japanese: ["japan"],
  thai: ["thailand"],
  vietnamese: ["vietnam"],
  filipino: ["philippines"],
  indonesian: ["maritime_sea"],
  malaysian: ["maritime_sea"],
  singaporean: ["maritime_sea"],
  "southeast asian": ["thailand", "vietnam", "maritime_sea"],
  asian: ["china", "japan", "thailand"],
  "asian fusion": ["japan", "china", "us"],
  "pan-asian": ["china", "japan", "thailand"],
  australian: ["australia"],
  "new zealand": ["australia"],
};

function resolveCuisineTag(raw: string): string[] {
  const key = raw.trim().toLowerCase();
  if (!key) return [];
  if (CUISINE_TO_PLACES[key]) return CUISINE_TO_PLACES[key];

  // Handle slash or hyphenated fusion tags like "Korean/Mexican" or "Thai-French"
  const parts = key.split(/[/,&+]|(?:\s+and\s+)|-/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const combined: string[] = [];
    for (const part of parts) {
      if (CUISINE_TO_PLACES[part]) combined.push(...CUISINE_TO_PLACES[part]);
    }
    if (combined.length > 0) return [...new Set(combined)];
  }

  // Substring fallback (e.g. "Northern Italian" -> italy)
  for (const [known, ids] of Object.entries(CUISINE_TO_PLACES)) {
    if (known.length >= 4 && key.includes(known)) return ids;
  }
  return [];
}

/** Return all globe place IDs a recipe belongs to (supports multi-cuisine & fusion). */
export function placesForRecipe(recipe: Recipe): string[] {
  const cuisines = recipe.tags.cuisine ?? [];
  const ids = new Set<string>();
  for (const c of cuisines) {
    for (const id of resolveCuisineTag(c)) ids.add(id);
  }
  // Also catch explicit fusion hints in the title when a recipe has a single tag like "Chinese" + "Chinese-American"
  const titleLower = recipe.title.toLowerCase();
  if (titleLower.includes("chinese american") || titleLower.includes("chinese-american")) {
    ids.add("china");
    ids.add("us");
  } else if (titleLower.includes("tex-mex")) {
    ids.add("us");
    ids.add("mexico");
  } else if (titleLower.includes("sichuan") || titleLower.includes("szechuan")) {
    ids.add("sichuan");
  }
  return [...ids];
}

export function groupRecipesByPlace(recipes: Recipe[]): { pins: GlobePin[]; unmapped: number } {
  const byPlace = new Map<string, { recipes: Recipe[]; cuisines: Set<string> }>();
  let unmapped = 0;

  for (const recipe of recipes) {
    const placeIds = placesForRecipe(recipe);
    if (placeIds.length === 0) {
      unmapped += 1;
      continue;
    }
    for (const id of placeIds) {
      if (!PLACES[id]) continue;
      let bucket = byPlace.get(id);
      if (!bucket) {
        bucket = { recipes: [], cuisines: new Set() };
        byPlace.set(id, bucket);
      }
      bucket.recipes.push(recipe);
      for (const c of recipe.tags.cuisine ?? []) bucket.cuisines.add(c);
    }
  }

  const pins: GlobePin[] = [...byPlace.entries()]
    .map(([id, bucket]) => ({
      place: PLACES[id],
      recipes: bucket.recipes,
      cuisines: [...bucket.cuisines].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => b.recipes.length - a.recipes.length || a.place.name.localeCompare(b.place.name));

  return { pins, unmapped };
}

export type CuisineRegion = "east" | "sea" | "south" | "med" | "lat" | "west" | "neutral";

const PLACE_REGION: Record<string, CuisineRegion> = {
  china: "east",
  sichuan: "east",
  taiwan: "east",
  japan: "east",
  korea: "east",
  thailand: "sea",
  vietnam: "sea",
  philippines: "sea",
  maritime_sea: "sea",
  india: "south",
  italy: "med",
  greece: "med",
  spain: "med",
  france: "med",
  turkey: "med",
  levant: "med",
  iran: "med",
  morocco: "med",
  mexico: "lat",
  peru: "lat",
  brazil: "lat",
  argentina: "lat",
  caribbean: "lat",
  us: "west",
  us_south: "west",
  hawaii: "west",
  canada: "west",
  uk: "west",
  germany: "west",
  nordic: "west",
  eastern_europe: "west",
  australia: "west",
  west_africa: "south",
  ethiopia: "south",
};

/** Map a cuisine tag to one of six muted editorial regional color groups. */
export function cuisineRegion(cuisine: string | undefined): CuisineRegion {
  if (!cuisine) return "neutral";
  const ids = resolveCuisineTag(cuisine);
  for (const id of ids) {
    if (PLACE_REGION[id]) return PLACE_REGION[id];
  }
  return "neutral";
}
