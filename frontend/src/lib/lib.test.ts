import { describe, expect, it } from "vitest";
import { diffWords } from "./diff";
import { durationSpans, formatRemaining } from "./durations";
import { ingredientBlocks, stepBlocks, toIngredientSections, toInstructionSections } from "./editing";
import { formatQuantity, parseQuantity, scaleText } from "./fractions";
import { applyLibrary, emptyQuery, rrf } from "./library";
import { groupRecipesByPlace, placesForRecipe } from "./globeData";
import { parseVoiceCommand } from "./handsFree";
import { matchStepIngredients } from "./stepIngredients";
import { findSubRecipes } from "./subRecipes";
import { buildTasteMap } from "./tasteMap";
import type { Recipe, RecipeDocument } from "./types";
import { amountAndRest, convertTemps, displayLine } from "./units";

describe("fractions", () => {
  it("parses and formats", () => {
    expect(parseQuantity("1 1/2")).toBe(1.5);
    expect(parseQuantity("1½")).toBe(1.5);
    expect(formatQuantity(0.75)).toBe("¾");
    expect(formatQuantity(2.5)).toBe("2½");
    expect(scaleText("1 ½ cups flour", 2)).toBe("3 cups flour");
    expect(scaleText("2-3 cloves garlic", 2)).toBe("4-6 cloves garlic");
  });
});

describe("durations", () => {
  it("finds tappable timers in step text", () => {
    const spans = durationSpans("Simmer 20 minutes, then rest 1 hour. Bake 10-12 mins.");
    expect(spans.map((s) => s.seconds)).toEqual([1200, 3600, 720]);
    expect(formatRemaining(3725)).toBe("1:02:05");
  });
});

describe("units", () => {
  const item = (source_text: string) => ({ id: "x", source_text });
  it("converts US volume and mass to metric", () => {
    expect(displayLine(item("1 cup milk"), 1, "metric")).toBe("235 ml milk");
    expect(displayLine(item("1 lb ground beef"), 1, "metric")).toBe("455 g ground beef");
    expect(displayLine(item("2 tbsp butter"), 2, "metric")).toBe("60 ml butter");
  });
  it("converts metric to US and keeps unconvertible lines", () => {
    expect(displayLine(item("500 g flour"), 1, "us")).toBe("1 lb flour");
    expect(displayLine(item("3 eggs"), 2, "us")).toBe("6 eggs");
    expect(displayLine(item("salt to taste"), 2, "metric")).toBe("salt to taste");
  });
  it("splits amount into its own column", () => {
    expect(amountAndRest("1 ½ cups flour, sifted")).toEqual(["1 ½ cups", "flour, sifted"]);
    expect(amountAndRest("Salt")).toEqual(["", "Salt"]);
  });
  it("converts oven temperatures", () => {
    expect(convertTemps("Heat oven to 425°F.", "metric")).toBe("Heat oven to 220°C.");
    expect(convertTemps("Bake at 180°C", "us")).toBe("Bake at 355°F");
  });
});

const doc: RecipeDocument = {
  schema_version: 2,
  title: "T",
  notes: [],
  ingredient_sections: [{ id: "ing", ingredients: [{ id: "a", source_text: "1 egg" }, { id: "b", source_text: "salt" }] }],
  instruction_sections: [{ id: "ins", steps: [{ id: "s1", text: "Beat." }, { id: "s2", text: "Cook." }] }],
};

describe("editing", () => {
  it("round-trips and keeps ids for unchanged lines", () => {
    const ing = ingredientBlocks(doc);
    ing[0].text = "1 egg\n2 tbsp milk\nsalt";
    const sections = toIngredientSections(ing, doc);
    expect(sections[0].ingredients.map((i) => i.id).filter((id) => id === "a" || id === "b")).toEqual(["a", "b"]);
    expect(sections[0].ingredients).toHaveLength(3);
    const steps = stepBlocks(doc);
    steps[0].text = "Beat.\n\nCook\nuntil set.";
    const out = toInstructionSections(steps, doc);
    expect(out[0].steps[0].id).toBe("s1");
    expect(out[0].steps[1].text).toBe("Cook until set.");
  });
});

function recipe(id: string, tags: Recipe["tags"], extra: Partial<Recipe> = {}): Recipe {
  return {
    id, slug: id, title: id, image: null, step_images: [], tags, favorites: [], cooked: null, next_time: [],
    nutrition: null, created_at: `2026-01-0${id.length}`, updated_at: "", version: 1, document: doc, ...extra,
  } as Recipe;
}

describe("library facets", () => {
  const all = [
    recipe("a", { course: ["main"], cuisine: ["Mexican"] }),
    recipe("bb", { course: ["main"], cuisine: ["Italian"] }, { favorites: [""] }),
    recipe("ccc", { course: ["side"], cuisine: ["Mexican"] }, { cooked: { count: 2, last: "2026-09-01" } }),
  ];
  it("ORs within a group, ANDs across groups, and counts ignore the group's own selection", () => {
    const q = { ...emptyQuery, selected: { ...emptyQuery.selected, course: ["main"], cuisine: [] } };
    const r = applyLibrary(all, q, null);
    expect(r.recipes.map((x) => x.id).sort()).toEqual(["a", "bb"]);
    expect(r.counts.course.find((c) => c.value === "side")?.count).toBe(1);
    expect(r.counts.cuisine.find((c) => c.value === "Mexican")?.count).toBe(1);
    const both = applyLibrary(all, { ...q, selected: { ...q.selected, cuisine: ["Mexican", "Italian"] } }, null);
    expect(both.recipes).toHaveLength(2);
  });
  it("favorites, cooked, never-cooked and ranking", () => {
    expect(applyLibrary(all, { ...emptyQuery, favorites: true }, null).recipes.map((r) => r.id)).toEqual(["bb"]);
    expect(applyLibrary(all, { ...emptyQuery, cooked: true }, null).recipes.map((r) => r.id)).toEqual(["ccc"]);
    expect(applyLibrary(all, { ...emptyQuery, sort: "never-cooked" }, null).recipes.map((r) => r.id)).not.toContain("ccc");
    expect(applyLibrary(all, { ...emptyQuery, sort: "relevance" }, ["ccc", "a"]).recipes.map((r) => r.id)).toEqual(["ccc", "a"]);
    const withUntagged = [...all, recipe("dddd", { course: ["main"] })];
    expect(applyLibrary(withUntagged, { ...emptyQuery, sort: "cuisine" }, null).recipes.map((r) => r.id)).toEqual(["bb", "a", "ccc", "dddd"]);
  });
  it("RRF merges lexical and semantic rankings", () => {
    expect(rrf([["a", "b", "c"], ["c", "a"]])[0]).toBe("a");
  });
});

describe("diff", () => {
  it("marks word-level insertions and deletions", () => {
    const parts = diffWords("2 tbsp. Kerrygold butter", "2 tablespoons unsalted butter");
    expect(parts.filter((p) => p.type === "del").map((p) => p.text).join("")).toContain("Kerrygold");
    expect(parts.filter((p) => p.type === "ins").map((p) => p.text).join("")).toContain("unsalted");
    expect(parts[0]).toEqual({ type: "same", text: "2 " });
    expect(parts.filter((p) => p.type !== "ins").map((p) => p.text).join("")).toBe("2 tbsp. Kerrygold butter");
    expect(parts.filter((p) => p.type !== "del").map((p) => p.text).join("")).toBe("2 tablespoons unsalted butter");
  });
  it("returns one same part for identical text", () => {
    expect(diffWords("Cook until golden.", "Cook until golden.")).toEqual([{ type: "same", text: "Cook until golden." }]);
  });
});

describe("stepIngredients", () => {
  const sections = [
    {
      id: "s1",
      ingredients: [
        { id: "i1", source_text: "3 tablespoons neutral oil", name: "neutral oil" },
        { id: "i2", source_text: "4 garlic cloves, minced", name: "garlic" },
        { id: "i3", source_text: "1 tablespoon grated fresh ginger", name: "fresh ginger" },
        { id: "i4", source_text: "2 teaspoons garam masala", name: "garam masala" },
        { id: "i5", source_text: "1 large onion, finely chopped", name: "onion" },
      ],
    },
  ];
  it("matches ingredients mentioned in a step including plurals", () => {
    const matched = matchStepIngredients("Stir in the garlic, ginger, and garam masala for 1 minute.", sections);
    expect(matched.map((i) => i.id)).toEqual(["i2", "i3", "i4"]);
    const onionStep = matchStepIngredients("Cook the onions in oil until golden.", sections);
    expect(onionStep.map((i) => i.id)).toEqual(["i1", "i5"]);
  });
  it("returns empty when a step mentions no ingredients", () => {
    expect(matchStepIngredients("Let rest 5 minutes before serving.", sections)).toEqual([]);
  });
  it("uses step-specific partial amounts instead of full recipe totals", () => {
    const batterSections = [
      {
        id: "b1",
        ingredients: [
          { id: "f1", source_text: "1½ cups all-purpose flour", name: "all-purpose flour" },
          { id: "s1", source_text: "Kosher salt", name: "kosher salt" },
          { id: "b1", source_text: "4 tablespoons unsalted butter", name: "unsalted butter" },
        ],
      },
    ];
    const step1 = matchStepIngredients(
      "Whisk together 1 cup of the flour and 2 teaspoons salt in a large bowl.",
      batterSections,
    );
    expect(step1.find((i) => i.id === "f1")?.source_text).toBe("1 cup all-purpose flour");
    expect(step1.find((i) => i.id === "s1")?.source_text).toBe("2 teaspoons Kosher salt");

    const step2 = matchStepIngredients("Dredge the fish in the remaining flour and half the butter.", batterSections);
    expect(step2.find((i) => i.id === "f1")?.source_text).toBe("Remaining all-purpose flour");
    expect(step2.find((i) => i.id === "b1")?.source_text).toBe("2 tablespoons unsalted butter");
  });
});

describe("globeData", () => {
  it("maps fusion and multi-cuisine recipes to multiple globe regions", () => {
    const texMex = recipe("tm", { cuisine: ["Tex-Mex"] });
    expect(placesForRecipe(texMex).sort()).toEqual(["mexico", "us"]);

    const multi = recipe("m", { cuisine: ["Japanese", "Peruvian"] });
    expect(placesForRecipe(multi).sort()).toEqual(["japan", "peru"]);

    const chineseAm = recipe("ca", { cuisine: ["Chinese"] }, { title: "Chinese American Kung Pao Chicken" });
    expect(placesForRecipe(chineseAm).sort()).toEqual(["china", "us"]);

    const untagged = recipe("u", {});
    const { pins, unmapped } = groupRecipesByPlace([texMex, multi, untagged]);
    expect(unmapped).toBe(1);
    expect(pins.map((p) => p.place.id).sort()).toEqual(["japan", "mexico", "peru", "us"]);
  });
});

describe("handsFree & tasteMap", () => {
  it("parses natural kitchen voice commands", () => {
    expect(parseVoiceCommand("next step please")).toEqual({ type: "next" });
    expect(parseVoiceCommand("go back")).toEqual({ type: "prev" });
    expect(parseVoiceCommand("start timer")).toEqual({ type: "timer" });
    expect(parseVoiceCommand("what do I need")).toEqual({ type: "ingredients" });
    expect(parseVoiceCommand("what do I need", { hasAssistant: true })).toBeNull();
    expect(parseVoiceCommand("next step", { hasAssistant: true })).toEqual({ type: "next" });
    expect(parseVoiceCommand("repeat")).toEqual({ type: "read" });
    expect(parseVoiceCommand("stop listening")).toEqual({ type: "stop" });
  });

  it("clusters similar recipes with shared edges on the taste map", () => {
    const r1 = recipe("r1", { cuisine: ["Chinese"], protein: ["tofu"] });
    const r2 = recipe("r2", { cuisine: ["Chinese"], protein: ["tofu"] });
    const r3 = recipe("r3", { cuisine: ["Italian"], protein: ["beef"] });
    const map = buildTasteMap([r1, r2, r3]);
    expect(map.nodes).toHaveLength(3);
    expect(map.edges.some((e) => (e.from === 0 && e.to === 1) || (e.from === 1 && e.to === 0))).toBe(true);
  });
});

describe("subRecipes", () => {
  it("matches building-block recipes in ingredient lines without false positives", () => {
    const stock = recipe("stock", { course: ["sauce/condiment"] }, { title: "Homemade Chicken Stock" });
    const crisp = recipe("crisp", { course: ["sauce/condiment"] }, { title: "Sichuan Chili Crisp" });
    const chimichurri = recipe("chimi", { course: ["sauce/condiment"] }, { title: "Chimichurri" });
    const garlicOil = recipe("goil", { course: ["sauce/condiment"] }, { title: "Garlic Oil" });
    const main = recipe("main", { course: ["main"] }, {
      title: "Steak with Noodles",
      document: {
        schema_version: 2,
        title: "Steak with Noodles",
        notes: [],
        ingredient_sections: [{
          id: "s1",
          heading: null,
          ingredients: [
            { id: "i1", source_text: "2 cups chicken stock", name: "chicken stock" },
            { id: "i2", source_text: "2 tbsp olive oil", name: "olive oil" },
            { id: "i3", source_text: "3 tbsp chimichurri, for serving", name: "chimichurri" },
            { id: "i4", source_text: "1 tbsp Sichuan chili crisp", name: "Sichuan chili crisp" },
          ],
        }],
        instruction_sections: [{ id: "m1", heading: null, steps: [{ id: "st1", text: "Cook." }] }],
      },
    });
    const matches = findSubRecipes(main, [main, stock, crisp, chimichurri, garlicOil]);
    expect(matches.get("i1")?.id).toBe("stock");
    expect(matches.has("i2")).toBe(false);
    expect(matches.get("i3")?.id).toBe("chimi");
    expect(matches.get("i4")?.id).toBe("crisp");
  });
});
