import { useMemo } from "react";
import { Icon } from "./Icon";
import { groupRecipesByPlace, PLACES } from "../lib/globeData";
import type { Facet } from "../lib/library";
import { linkProps } from "../lib/router";
import type { Recipe } from "../lib/types";
import styles from "./CatalogGaps.module.css";

interface Props {
  recipes: Recipe[];
  onFilterFacet: (facet: Facet, value: string) => void;
  onOpenGlobe: () => void;
}

const COURSES = ["main", "side", "soup", "salad", "sauce/condiment", "bread", "dessert", "breakfast", "snack"] as const;
const PROTEINS = ["chicken", "beef", "pork", "eggs", "tofu/tempeh", "shellfish", "beans/legumes", "fish", "lamb"] as const;
const TIME_COLS = ["quick", "mid", "long", "untimed"] as const;
type TimeCol = (typeof TIME_COLS)[number];

const TIME_LABELS: Record<TimeCol, string> = {
  quick: "≤ 30m",
  mid: "31–60m",
  long: "60m+",
  untimed: "Untimed",
};

const WORLD_REGIONS = [
  "East Asia",
  "North America",
  "Europe",
  "Southeast Asia",
  "Latin America",
  "South Asia",
  "Mediterranean",
  "Middle East",
  "South America",
  "Africa",
  "Oceania",
] as const;

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function timeBucket(r: Recipe): TimeCol {
  const t = r.total_minutes ?? ((r.prep_minutes ?? 0) + (r.cook_minutes ?? 0) || null);
  if (!t) return "untimed";
  if (t <= 30) return "quick";
  if (t <= 60) return "mid";
  return "long";
}

export function CatalogGaps({ recipes, onFilterFacet, onOpenGlobe }: Props) {
  const analysis = useMemo(() => {
    const n = recipes.length;
    let cooked = 0;
    let withPhoto = 0;
    let quick = 0;
    const courseCounts = new Map<string, number>();
    const proteinCounts = new Map<string, number>();
    const matrix = new Map<string, Record<TimeCol, number>>();

    for (const c of COURSES) {
      matrix.set(c, { quick: 0, mid: 0, long: 0, untimed: 0 });
    }

    for (const r of recipes) {
      if (r.cooked) cooked++;
      if (r.image) withPhoto++;
      const tb = timeBucket(r);
      if (tb === "quick") quick++;
      for (const c of r.tags.course ?? []) {
        const key = c.toLowerCase();
        courseCounts.set(key, (courseCounts.get(key) ?? 0) + 1);
        const row = matrix.get(key);
        if (row) row[tb]++;
      }
      for (const p of r.tags.protein ?? []) {
        const key = p.toLowerCase();
        if (key !== "none") {
          proteinCounts.set(key, (proteinCounts.get(key) ?? 0) + 1);
        }
      }
    }

    const { pins } = groupRecipesByPlace(recipes);
    const regionRecipes = new Map<string, Set<string>>();
    for (const reg of WORLD_REGIONS) regionRecipes.set(reg, new Set());
    for (const pin of pins) {
      const set = regionRecipes.get(pin.place.region);
      if (set) {
        for (const r of pin.recipes) set.add(r.id);
      }
    }
    const regionList = WORLD_REGIONS.map((region) => ({
      region,
      count: regionRecipes.get(region)?.size ?? 0,
      places: Object.values(PLACES)
        .filter((p) => p.region === region)
        .map((p) => p.name)
        .slice(0, 3),
    })).sort((a, b) => b.count - a.count);

    const proteinList = PROTEINS.map((p) => ({
      key: p,
      label: cap(p),
      count: proteinCounts.get(p) ?? 0,
    })).sort((a, b) => b.count - a.count);

    const maxProtein = Math.max(1, ...proteinList.map((p) => p.count));
    const maxRegion = Math.max(1, ...regionList.map((r) => r.count));

    // Compute standout blind spots
    const thinProteins = proteinList.filter((p) => p.count <= Math.max(3, Math.floor(n * 0.04)));
    const thinCourses = COURSES.filter((c) => (courseCounts.get(c) ?? 0) <= Math.max(4, Math.floor(n * 0.055))).map((c) => ({
      key: c,
      label: cap(c),
      count: courseCounts.get(c) ?? 0,
    }));
    const thinRegions = regionList.filter((r) => r.count <= 3);

    return {
      n,
      cooked,
      withPhoto,
      quick,
      matrix,
      courseCounts,
      proteinList,
      regionList,
      maxProtein,
      maxRegion,
      thinProteins,
      thinCourses,
      thinRegions,
    };
  }, [recipes]);

  return (
    <div className={styles.wrap}>
      <section className={styles.summaryRow} aria-label="Catalog overview">
        <div className={styles.statCard}>
          <span className={styles.statValue}>{analysis.n}</span>
          <span className={styles.statLabel}>Saved recipes</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{analysis.quick}</span>
          <span className={styles.statLabel}>Quick (≤30 min)</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>
            {analysis.n ? `${Math.round((analysis.withPhoto / analysis.n) * 100)}%` : "0%"}
          </span>
          <span className={styles.statLabel}>
            With photos ({analysis.n - analysis.withPhoto} missing)
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{analysis.cooked}</span>
          <span className={styles.statLabel}>Proven cooked</span>
        </div>
      </section>

      <section className={styles.callout}>
        <div className={styles.calloutHead}>
          <div>
            <h2>Biggest catalog blind spots</h2>
            <p className={styles.sub}>
              Click any chip to view what you already have, or check Add to promote inbox items that fill these gaps.
            </p>
          </div>
          <a className={styles.inboxLink} {...linkProps("/inbox")}>
            <Icon name="inbox" size={15} /> Check gap-fillers in Add
          </a>
        </div>
        <div className={styles.gapGroups}>
          {analysis.thinProteins.length > 0 && (
            <div className={styles.gapGroup}>
              <span className={styles.gapLabel}>Thin proteins</span>
              <div className={styles.chipRow}>
                {analysis.thinProteins.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={styles.gapChip}
                    onClick={() => onFilterFacet("protein", p.key)}
                  >
                    {p.label} <span>{p.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {analysis.thinCourses.length > 0 && (
            <div className={styles.gapGroup}>
              <span className={styles.gapLabel}>Thin courses</span>
              <div className={styles.chipRow}>
                {analysis.thinCourses.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={styles.gapChip}
                    onClick={() => onFilterFacet("course", c.key)}
                  >
                    {c.label} <span>{c.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {analysis.thinRegions.length > 0 && (
            <div className={styles.gapGroup}>
              <span className={styles.gapLabel}>Under-represented world regions</span>
              <div className={styles.chipRow}>
                {analysis.thinRegions.map((r) => (
                  <button
                    key={r.region}
                    type="button"
                    className={styles.gapChip}
                    onClick={onOpenGlobe}
                  >
                    {r.region} <span>{r.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2>Course × Prep Time</h2>
          <span className={styles.sub}>Highlighted cells show thin or empty slots</span>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.matrix}>
            <thead>
              <tr>
                <th>Course</th>
                {TIME_COLS.map((tb) => (
                  <th key={tb}>{TIME_LABELS[tb]}</th>
                ))}
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {COURSES.map((course) => {
                const row = analysis.matrix.get(course)!;
                const total = analysis.courseCounts.get(course) ?? 0;
                return (
                  <tr key={course}>
                    <td>
                      <button
                        type="button"
                        className={styles.rowLink}
                        onClick={() => onFilterFacet("course", course)}
                      >
                        {cap(course)}
                      </button>
                    </td>
                    {TIME_COLS.map((tb) => {
                      const val = row[tb];
                      const tone = val === 0 ? "zero" : val <= 2 ? "low" : val >= 15 ? "high" : "mid";
                      return (
                        <td key={tb} className={styles.cell} data-tone={tone}>
                          {val}
                        </td>
                      );
                    })}
                    <td className={styles.totalCell}>{total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className={styles.twoCol}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h2>Proteins</h2>
            <span className={styles.sub}>Click a bar to filter</span>
          </div>
          <div className={styles.bars}>
            {analysis.proteinList.map((p) => (
              <button
                key={p.key}
                type="button"
                className={styles.barRow}
                onClick={() => onFilterFacet("protein", p.key)}
              >
                <span className={styles.barLabel}>{p.label}</span>
                <span className={styles.barTrack}>
                  <span
                    className={styles.barFill}
                    data-thin={p.count <= 4 || undefined}
                    style={{ width: `${Math.max(3, (p.count / analysis.maxProtein) * 100)}%` }}
                  />
                </span>
                <span className={styles.barCount}>{p.count}</span>
              </button>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h2>World Regions</h2>
            <button type="button" className={styles.inlineLink} onClick={onOpenGlobe}>
              Explore on 3D Globe
            </button>
          </div>
          <div className={styles.bars}>
            {analysis.regionList.map((r) => (
              <button
                key={r.region}
                type="button"
                className={styles.barRow}
                onClick={onOpenGlobe}
              >
                <span className={styles.barLabel}>{r.region}</span>
                <span className={styles.barTrack}>
                  <span
                    className={styles.barFill}
                    data-thin={r.count <= 3 || undefined}
                    style={{ width: `${r.count === 0 ? 0 : Math.max(3, (r.count / analysis.maxRegion) * 100)}%` }}
                  />
                </span>
                <span className={styles.barCount}>{r.count}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
