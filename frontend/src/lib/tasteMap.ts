import { cuisineRegion, type CuisineRegion } from "./globeData";
import type { Recipe } from "./types";

export interface TasteNode {
  recipe: Recipe;
  region: CuisineRegion;
  x: number;
  y: number;
  tokens: Set<string>;
}

export interface TasteEdge {
  from: number;
  to: number;
  weight: number;
  shared: string[];
}

export interface TasteCluster {
  region: CuisineRegion;
  label: string;
  x: number;
  y: number;
  count: number;
}

export interface TasteMapData {
  nodes: TasteNode[];
  edges: TasteEdge[];
  clusters: TasteCluster[];
}

const REGION_ANCHORS: Record<CuisineRegion, { x: number; y: number; label: string }> = {
  east: { x: -0.58, y: -0.34, label: "East Asian" },
  sea: { x: -0.52, y: 0.36, label: "Southeast Asian" },
  south: { x: 0.0, y: 0.56, label: "South Asian & Spiced" },
  med: { x: 0.56, y: 0.28, label: "Mediterranean" },
  lat: { x: 0.48, y: -0.44, label: "Latin & Bright" },
  west: { x: 0.02, y: -0.54, label: "Comfort & Western" },
  neutral: { x: 0.0, y: 0.0, label: "Eclectic" },
};

const STOP = new Set([
  "water", "salt", "pepper", "oil", "sugar", "flour", "kosher", "black", "white", "fresh", "large",
  "small", "medium", "chopped", "minced", "diced", "sliced", "ground", "grated", "whole", "warm",
  "cold", "hot", "extra", "virgin", "unsalted", "salted", "dry", "dried", "optional", "taste",
  "cups", "cup", "tbsp", "tsp", "tablespoon", "tablespoons", "teaspoon", "teaspoons", "ounce",
  "ounces", "pound", "pounds", "clove", "cloves", "can", "cans", "finely", "roughly", "thinly",
  "divided", "plus", "more", "about", "room", "temperature", "serving", "serve", "garnish",
  "neutral", "vegetable", "canola", "olive", "into", "with", "from", "that", "this", "your",
]);

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function extractTokens(recipe: Recipe): Set<string> {
  const out = new Set<string>();
  for (const c of recipe.tags.cuisine ?? []) out.add(`cuisine:${c.toLowerCase()}`);
  for (const c of recipe.tags.course ?? []) out.add(`course:${c.toLowerCase()}`);
  for (const p of recipe.tags.protein ?? []) {
    if (p.toLowerCase() !== "none") out.add(`protein:${p.toLowerCase()}`);
  }
  for (const d of recipe.tags.diet ?? []) out.add(`diet:${d.toLowerCase()}`);

  for (const section of recipe.document.ingredient_sections) {
    for (const ing of section.ingredients) {
      const text = (ing.name || ing.source_text).toLowerCase();
      const words = text.replace(/[^a-z\s]/g, " ").split(/\s+/);
      for (const w of words) {
        if (w.length < 4 || STOP.has(w)) continue;
        const norm = w.endsWith("s") && !w.endsWith("ss") && w.length > 4 ? w.slice(0, -1) : w;
        if (!STOP.has(norm)) out.add(norm);
      }
    }
  }
  return out;
}

function sharedReadable(a: Set<string>, b: Set<string>): string[] {
  const hits: string[] = [];
  for (const tok of a) {
    if (!b.has(tok)) continue;
    if (tok.startsWith("cuisine:") || tok.startsWith("course:") || tok.startsWith("protein:") || tok.startsWith("diet:")) {
      hits.push(tok.split(":")[1]);
    } else {
      hits.push(tok);
    }
  }
  return hits.slice(0, 4);
}

/**
 * Build a deterministic 2D flavor/ingredient constellation for the given recipes.
 * Pure, offline, fast (<15ms for 200+ recipes).
 */
export function buildTasteMap(recipes: Recipe[]): TasteMapData {
  const n = recipes.length;
  if (n === 0) return { nodes: [], edges: [], clusters: [] };

  const nodes: TasteNode[] = recipes.map((recipe) => {
    const region = cuisineRegion(recipe.tags.cuisine?.[0]);
    const anchor = REGION_ANCHORS[region];
    const angle = hashStr(recipe.id) * Math.PI * 2;
    const spread = 0.12 + hashStr(recipe.title) * 0.28;
    return {
      recipe,
      region,
      x: anchor.x + Math.cos(angle) * spread,
      y: anchor.y + Math.sin(angle) * spread,
      tokens: extractTokens(recipe),
    };
  });

  // Top-3 flavor neighbors per recipe
  const edgeMap = new Map<string, TasteEdge>();
  for (let i = 0; i < n; i++) {
    const ti = nodes[i].tokens;
    const scores: { j: number; w: number; shared: string[] }[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const tj = nodes[j].tokens;
      let inter = 0;
      for (const tok of ti) {
        if (tj.has(tok)) inter += tok.startsWith("cuisine:") ? 2.2 : tok.startsWith("protein:") ? 1.4 : 1;
      }
      if (inter <= 0) continue;
      const denom = Math.sqrt(ti.size * tj.size) || 1;
      const w = inter / denom;
      if (w >= 0.18) {
        scores.push({ j, w, shared: sharedReadable(ti, tj) });
      }
    }
    scores.sort((a, b) => b.w - a.w);
    for (const hit of scores.slice(0, 3)) {
      const a = Math.min(i, hit.j);
      const b = Math.max(i, hit.j);
      const key = `${a}:${b}`;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, { from: a, to: b, weight: hit.w, shared: hit.shared });
      }
    }
  }

  const edges = [...edgeMap.values()];

  // Fast deterministic force relaxation (keeps clusters crisp and prevents node overlap)
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const iters = n > 250 ? 45 : 70;
  for (let step = 0; step < iters; step++) {
    const cool = 1 - step / iters;
    // Gentle pull toward regional anchor
    for (let i = 0; i < n; i++) {
      const anchor = REGION_ANCHORS[nodes[i].region];
      vx[i] += (anchor.x - nodes[i].x) * 0.025;
      vy[i] += (anchor.y - nodes[i].y) * 0.025;
    }
    // Spring attraction along flavor edges
    for (const e of edges) {
      const dx = nodes[e.to].x - nodes[e.from].x;
      const dy = nodes[e.to].y - nodes[e.from].y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const target = Math.max(0.08, 0.24 - e.weight * 0.12);
      const force = (dist - target) * 0.035 * Math.min(1.4, e.weight);
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      vx[e.from] += fx;
      vy[e.from] += fy;
      vx[e.to] -= fx;
      vy[e.to] -= fy;
    }
    // Short-range repulsion so dots never pile on top of each other
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const d2 = dx * dx + dy * dy + 0.0004;
        if (d2 > 0.09) continue;
        const d = Math.sqrt(d2);
        const rep = (0.0014 / d2) * cool;
        const rx = (dx / d) * rep;
        const ry = (dy / d) * rep;
        vx[i] -= rx;
        vy[i] -= ry;
        vx[j] += rx;
        vy[j] += ry;
      }
    }
    for (let i = 0; i < n; i++) {
      vx[i] *= 0.72;
      vy[i] *= 0.72;
      nodes[i].x += vx[i];
      nodes[i].y += vy[i];
    }
  }

  // Normalize positions into [-0.9, 0.9]
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const node of nodes) {
    if (node.x < minX) minX = node.x;
    if (node.x > maxX) maxX = node.x;
    if (node.y < minY) minY = node.y;
    if (node.y > maxY) maxY = node.y;
  }
  const span = Math.max(0.01, maxX - minX, maxY - minY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  for (const node of nodes) {
    node.x = ((node.x - midX) / span) * 1.7;
    node.y = ((node.y - midY) / span) * 1.7;
  }

  // Compute cluster centroids for subtle background neighborhood labels
  const byRegion = new Map<CuisineRegion, { sx: number; sy: number; count: number }>();
  for (const node of nodes) {
    const b = byRegion.get(node.region) ?? { sx: 0, sy: 0, count: 0 };
    b.sx += node.x;
    b.sy += node.y;
    b.count += 1;
    byRegion.set(node.region, b);
  }
  const clusters: TasteCluster[] = [...byRegion.entries()]
    .filter(([, b]) => b.count >= 2)
    .map(([region, b]) => ({
      region,
      label: REGION_ANCHORS[region].label,
      x: b.sx / b.count,
      y: b.sy / b.count,
      count: b.count,
    }));

  return { nodes, edges, clusters };
}
