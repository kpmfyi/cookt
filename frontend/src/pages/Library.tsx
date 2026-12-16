import { lazy, Suspense, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FacetPanel } from "../components/FacetBar";
const CuisineGlobe = lazy(() => import("../components/CuisineGlobe").then((m) => ({ default: m.CuisineGlobe })));
const TasteMap = lazy(() => import("../components/TasteMap").then((m) => ({ default: m.TasteMap })));
const CatalogGaps = lazy(() => import("../components/CatalogGaps").then((m) => ({ default: m.CatalogGaps })));
import { Icon } from "../components/Icon";
import { PersonPicker } from "../components/PersonPicker";
import { api, del, post } from "../lib/api";
import { archiveToastStore, patchRecipe, refreshCatalog, searchIds, useCatalog } from "../lib/catalog";
import { formatMinutes } from "../lib/durations";
import { cuisineRegion } from "../lib/globeData";
import { applyLibrary, emptyQuery, FACETS, type Facet, libraryStore, type LibraryView, rrf, type Sort } from "../lib/library";
import { usePerson } from "../lib/prefs";
import { linkProps, onLeave } from "../lib/router";
import { useStore } from "../lib/store";
import type { Recipe } from "../lib/types";
import styles from "./Library.module.css";

const PAGE = 24;

/** What the list looked like when it was last left, so coming back from a recipe lands on the same row.
    In memory only: a reload starts at the top. */
const kept = {
  shown: PAGE,
  filtersOpen: false,
  semantic: null as { q: string; ids: string[]; related: Set<string> } | null,
  /** The row at the top of the screen and how far down it sat. A row, not a pixel offset: rows off
      screen are laid out at an estimated height (content-visibility), so pixels drift between visits. */
  anchor: null as { href: string; top: number } | null,
};

const SORTS: [Sort, string][] = [
  ["relevance", "Best match"],
  ["az", "A to Z"],
  ["cuisine", "Cuisine"],
  ["recent", "Newest first"],
  ["last-cooked", "Recently cooked"],
  ["never-cooked", "Never cooked"],
];

const MONTH: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

/** The heading a row sits under, so the order is legible: a letter, or the month it was added / cooked. */
function groupOf(recipe: Recipe, sort: Sort): string | null {
  if (sort === "az" || sort === "never-cooked") {
    const first = recipe.title.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase();
    return /\p{L}/u.test(first) ? first : "#";
  }
  if (sort === "cuisine") {
    const c = recipe.tags.cuisine?.[0];
    return c ? cap(c) : "Other";
  }
  if (sort === "recent") return `Added ${new Date(recipe.created_at).toLocaleDateString(undefined, MONTH)}`;
  if (sort === "last-cooked") {
    return recipe.cooked ? `Cooked ${new Date(`${recipe.cooked.last.slice(0, 10)}T12:00`).toLocaleDateString(undefined, MONTH)}` : "Not cooked yet";
  }
  return null;
}

/** The fact that explains the row's position under a date sort. */
function sortFact(recipe: Recipe, sort: Sort): string | null {
  if (sort === "recent") return `added ${new Date(recipe.created_at).toLocaleDateString(undefined, DAY)}`;
  if (sort === "last-cooked" && recipe.cooked) {
    return `cooked ${new Date(`${recipe.cooked.last.slice(0, 10)}T12:00`).toLocaleDateString(undefined, DAY)}${recipe.cooked.count > 1 ? `, ${recipe.cooked.count}×` : ""}`;
  }
  return null;
}

function useSemantic(query: string): { ids: string[]; related: Set<string> } | null {
  // Starts from the last answer, so the order doesn't shift a moment after returning to the list.
  const [result, setResult] = useState(kept.semantic);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3 || !navigator.onLine || kept.semantic?.q === q) return;
    const controller = new AbortController();
    const handle = setTimeout(() => {
      api<{ results: { id: string; score: number }[] }>(`/api/search/semantic?q=${encodeURIComponent(q)}&limit=40`, {
        signal: controller.signal,
      })
        .then(({ results }) => {
          const good = results.filter((item) => item.score >= 0.42);
          kept.semantic = { q, ids: good.map((item) => item.id), related: new Set(good.map((item) => item.id)) };
          setResult(kept.semantic);
        })
        .catch(() => undefined);
    }, 280);
    return () => {
      clearTimeout(handle);
      controller.abort();
    };
  }, [query]);
  return result && result.q === query.trim() ? result : null;
}

function cap(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function recipeTime(recipe: Recipe): string | null {
  return formatMinutes(recipe.total_minutes ?? ((recipe.prep_minutes ?? 0) + (recipe.cook_minutes ?? 0) || null));
}

function courseGlyph(course: string | undefined): string {
  const c = (course ?? "").toLowerCase();
  if (c.includes("soup")) return "bowl";
  if (c.includes("salad")) return "leaf";
  if (c.includes("dessert") || c.includes("bread") || c.includes("breakfast")) return "cake";
  if (c.includes("drink")) return "mug";
  return "plate";
}

function cookedBadge(recipe: Recipe, sort: Sort): string | null {
  if (!recipe.cooked || sort === "last-cooked") return null;
  return recipe.cooked.count > 1 ? `Cooked ${recipe.cooked.count}×` : "Cooked";
}

function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 699px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 699px)");
    const onChange = () => setPhone(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return phone;
}

export function Library() {
  const state = useCatalog();
  const person = usePerson();
  const isPhone = useIsPhone();
  const query = useStore(libraryStore);
  const archived = useStore(archiveToastStore);
  const [text, setText] = useState(query.q);
  const [filtersOpen, setFiltersOpen] = useState(kept.filtersOpen);
  const recentCookIds = useRef<Map<string, { entryId: string; prev: Recipe["cooked"] }>>(new Map());
  const deferred = useDeferredValue(text);
  const inputRef = useRef<HTMLInputElement>(null);
  const recipes = state.catalog?.recipes ?? [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "/" && document.activeElement?.tagName !== "INPUT") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const semantic = useSemantic(deferred);
  const lexical = useMemo(() => (deferred.trim() ? searchIds(deferred) : null), [deferred, state.catalog]);
  const ranked = useMemo(() => {
    if (!lexical) return null;
    if (!semantic) return lexical;
    return rrf([lexical, semantic.ids]);
  }, [lexical, semantic]);

  const effective = { ...query, sort: deferred.trim() ? query.sort : query.sort === "relevance" ? "recent" : query.sort } as typeof query;
  const result = useMemo(() => applyLibrary(recipes, effective, ranked), [recipes, ranked, effective.selected, effective.favorites, effective.cooked, effective.sort]);
  const lexicalSet = useMemo(() => new Set(lexical ?? []), [lexical]);
  const rawView: LibraryView =
    query.view === "grid" || query.view === "globe" || query.view === "map" || query.view === "gaps"
      ? query.view
      : "list";
  const view: LibraryView =
    isPhone && (rawView === "globe" || rawView === "map" || rawView === "gaps") ? "list" : rawView;

  const setQuery = (patch: Partial<typeof query>) => libraryStore.set({ ...libraryStore.get(), ...patch });
  const toggle = (facet: Facet, value: string) => {
    const current = query.selected[facet];
    setQuery({
      selected: {
        ...query.selected,
        [facet]: current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
      },
    });
  };
  const onText = (value: string) => {
    setText(value);
    libraryStore.set({ ...libraryStore.get(), q: value });
    if (value.trim() && !text.trim()) setQuery({ sort: "relevance" });
  };
  // Windowed rendering: keystrokes only re-render what's on screen; more rows load on scroll.
  const [shown, setShown] = useState(kept.shown);
  const sentinel = useRef<HTMLLIElement>(null);
  const firstRun = useRef(true);
  useEffect(() => {
    // A new search, filter or sort starts from the top rows; arriving back on the list doesn't.
    if (firstRun.current) firstRun.current = false;
    else setShown(PAGE);
  }, [ranked, query.selected, query.favorites, query.cooked, query.sort]);
  useEffect(() => {
    kept.shown = shown;
    kept.filtersOpen = filtersOpen;
  }, [shown, filtersOpen]);
  const listRef = useRef<HTMLUListElement>(null);
  const headRef = useRef<HTMLElement>(null);
  useEffect(
    () =>
      onLeave(() => {
        // The first row below the sticky search bar is the one the reader was looking at.
        const below = headRef.current?.getBoundingClientRect().bottom ?? 0;
        const rows = listRef.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [];
        const row = [...rows].find((a) => a.getBoundingClientRect().bottom > below);
        kept.anchor = window.scrollY > 0 && row ? { href: row.getAttribute("href")!, top: row.getBoundingClientRect().top } : null;
      }),
    [],
  );
  // Back on the list: put that row back where it was, before paint so nothing jumps.
  const ready = state.status === "ready";
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    const anchor = kept.anchor;
    const list = listRef.current;
    if (!anchor || !list) return;
    const place = () => {
      const row = list.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(anchor.href)}"]`);
      if (row) window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - anchor.top);
    };
    place();
    // Near the end of the list the page can be too short to reach the row until the rows below get
    // their real heights, so place it again as the list grows. Stop when the reader takes over.
    const grow = new ResizeObserver(place);
    grow.observe(list);
    const stop = () => {
      grow.disconnect();
      clearTimeout(timer);
      for (const type of ["touchstart", "wheel", "keydown"]) window.removeEventListener(type, stop);
    };
    const timer = setTimeout(stop, 1000);
    for (const type of ["touchstart", "wheel", "keydown"]) window.addEventListener(type, stop, { passive: true });
    return stop;
  }, [ready]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setShown((n) => n + PAGE);
    }, { rootMargin: "800px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown, result.recipes.length]);

  const selectedPairs: { facet: Facet; value: string }[] = FACETS.flatMap((facet) =>
    query.selected[facet].map((value) => ({ facet, value })),
  );
  // Cuisine has its own dedicated dropdown pill, so drawer badge & extra chips only track non-cuisine facets.
  const otherSelectedPairs = selectedPairs.filter((p) => p.facet !== "cuisine");
  const filtersActive = query.favorites || Boolean(query.cooked) || selectedPairs.length > 0;

  async function undoArchive() {
    if (!archived) return;
    const { id } = archived;
    archiveToastStore.set(null);
    await post(`/api/recipes/${id}/restore`, {}).catch(() => undefined);
    refreshCatalog();
  }

  async function toggleFavorite(recipe: Recipe) {
    const isFav = recipe.favorites.includes(person) || (!person && recipe.favorites.length > 0);
    const on = !isFav;
    patchRecipe(recipe.id, {
      favorites: on
        ? [...recipe.favorites, person]
        : recipe.favorites.filter((p) => p !== person && (person || p !== "")),
    });
    try {
      if (!on && !person) {
        await Promise.all(
          recipe.favorites.map((p) => post(`/api/recipes/${recipe.id}/favorite`, { person_id: p, on: false })),
        );
      } else {
        await post(`/api/recipes/${recipe.id}/favorite`, { person_id: person, on });
      }
    } finally {
      refreshCatalog();
    }
  }

  async function toggleCooked(recipe: Recipe) {
    const recent = recentCookIds.current.get(recipe.id);
    if (recent) {
      recentCookIds.current.delete(recipe.id);
      patchRecipe(recipe.id, { cooked: recent.prev });
      try {
        await del(`/api/cooklog/${recent.entryId}`);
      } finally {
        refreshCatalog();
      }
      return;
    }
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const prev = recipe.cooked;
    patchRecipe(recipe.id, { cooked: { count: (prev?.count ?? 0) + 1, last: today } });
    try {
      const res = await post<{ id?: string }>(`/api/recipes/${recipe.id}/cooked`, {
        person_id: person || null,
        cooked_on: today,
        make_again: true,
        note: null,
        next_time: null,
      });
      if (res?.id) recentCookIds.current.set(recipe.id, { entryId: res.id, prev });
    } catch {
      patchRecipe(recipe.id, { cooked: prev });
    } finally {
      refreshCatalog();
    }
  }

  if (state.status === "loading") return <p className={styles.skeleton}>Loading recipes…</p>;
  if (state.status === "error") {
    return (
      <div className={styles.empty}>
        <h2>Can't reach the kitchen</h2>
        <p>{state.error}. Open cookt once while online so it can keep a copy for offline use.</p>
      </div>
    );
  }

  return (
    <div className={styles.page} data-view={view}>
      {archived && (
        <div className={styles.undoToast} role="status">
          <span>Removed “{archived.title}”.</span>
          <div className={styles.undoActions}>
            <button type="button" className={styles.undoButton} onClick={undoArchive}>
              <Icon name="undo" size={16} /> Undo
            </button>
            <button type="button" className={styles.dismissButton} onClick={() => archiveToastStore.set(null)} aria-label="Dismiss">
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      )}
      <div className={styles.titleBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.pageTitle}>Recipes</h1>
          <span className={styles.countBadge} aria-live="polite">
            {filtersActive || text.trim() ? `${result.recipes.length} of ${result.total}` : result.total}
          </span>
        </div>
        <div className={styles.titleRight}>
          <div className={styles.viewToggle} role="group" aria-label="Layout">
            <button
              type="button"
              className={styles.viewBtn}
              aria-pressed={view === "list"}
              aria-label="List view"
              onClick={() => setQuery({ view: "list" })}
            >
              <Icon name="list" size={16} />
            </button>
            <button
              type="button"
              className={styles.viewBtn}
              aria-pressed={view === "grid"}
              aria-label="Photo grid view"
              title="Photo grid"
              onClick={() => setQuery({ view: "grid" })}
            >
              <Icon name="grid" size={16} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${styles.desktopOnly}`}
              aria-pressed={view === "globe"}
              aria-label="3D Globe view"
              title="3D World Globe"
              onClick={() => setQuery({ view: "globe" })}
            >
              <Icon name="globe" size={16} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${styles.desktopOnly}`}
              aria-pressed={view === "map"}
              aria-label="Taste Map view"
              title="Interactive Taste Map"
              onClick={() => setQuery({ view: "map" })}
            >
              <Icon name="constellation" size={16} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${styles.desktopOnly}`}
              aria-pressed={view === "gaps"}
              aria-label="Catalog Gaps view"
              title="Catalog Gaps & Insights"
              onClick={() => setQuery({ view: "gaps" })}
            >
              <Icon name="chart" size={16} />
            </button>
          </div>
          <span className={styles.phoneOnly}><PersonPicker variant="compact" /></span>
        </div>
      </div>

      <header ref={headRef} className={styles.head}>
        <div className={styles.controlsCard}>
          <div className={styles.searchRow}>
            <label className={styles.search}>
              <span className="visually-hidden">Search recipes</span>
              <span className={styles.searchIcon}><Icon name="search" size={17} /></span>
              <input
                ref={inputRef}
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder={`Search ${recipes.length} recipes…`}
                value={text}
                onChange={(e) => onText(e.target.value)}
              />
              {text ? (
                <button type="button" className={styles.clear} onClick={() => onText("")} aria-label="Clear search">
                  <Icon name="close" size={17} />
                </button>
              ) : (
                <kbd className={styles.kbd} aria-hidden="true">/</kbd>
              )}
            </label>
            <label className={styles.sortSelect}>
              <Icon name="sort" size={15} />
              <span>{SORTS.find(([key]) => key === effective.sort)?.[1]}</span>
              <Icon name="chevronDown" size={14} />
              <select
                aria-label="Sort"
                value={effective.sort}
                onChange={(e) => setQuery({ sort: e.target.value as Sort })}
              >
                {SORTS.filter(([key]) => key !== "relevance" || text.trim()).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.filterRow}>
            <button
              type="button"
              className={styles.tool}
              aria-pressed={Boolean(query.cooked)}
              onClick={() => setQuery({ cooked: !query.cooked })}
            >
              <Icon name="check" size={15} /> Cooked
            </button>
            <button
              type="button"
              className={styles.tool}
              aria-pressed={query.favorites}
              onClick={() => setQuery({ favorites: !query.favorites })}
            >
              <Icon name="heart" size={15} filled={query.favorites} /> Favorites
            </button>
            {result.counts.cuisine.length > 0 && (
              <label className={`${styles.tool} ${styles.selectTool}`} data-active={query.selected.cuisine.length > 0 || undefined}>
                <span>
                  {query.selected.cuisine.length === 0
                    ? "Cuisine"
                    : query.selected.cuisine.length === 1
                      ? cap(query.selected.cuisine[0])
                      : `Cuisine · ${query.selected.cuisine.length}`}
                </span>
                <Icon name="chevronDown" size={14} />
                <select
                  aria-label="Filter by cuisine"
                  value={query.selected.cuisine.length === 1 ? query.selected.cuisine[0] : ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setQuery({ selected: { ...query.selected, cuisine: val ? [val] : [] } });
                  }}
                >
                  <option value="">All cuisines</option>
                  {result.counts.cuisine.map((option) => (
                    <option key={option.value} value={option.value} disabled={!option.selected && option.count === 0}>
                      {cap(option.value)} ({option.count})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className={styles.tool}
              aria-pressed={otherSelectedPairs.length > 0 || filtersOpen}
              aria-expanded={filtersOpen}
              aria-controls="library-filters"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <Icon name="filter" size={15} />
              <span>More filters{otherSelectedPairs.length ? ` · ${otherSelectedPairs.length}` : ""}</span>
            </button>
            {filtersActive && (
              <button
                type="button"
                className={styles.resetBtn}
                onClick={() => {
                  libraryStore.set({ ...emptyQuery, q: query.q, sort: query.sort, view });
                  setFiltersOpen(false);
                }}
              >
                Reset
              </button>
            )}
          </div>

          {otherSelectedPairs.length > 0 && !filtersOpen && (
            <div className={styles.activeFilters} aria-label="Active filters">
              {otherSelectedPairs.map(({ facet, value }) => (
                <button
                  key={`${facet}:${value}`}
                  type="button"
                  className={styles.activeChip}
                  onClick={() => toggle(facet, value)}
                  aria-label={`Remove ${cap(value)} filter`}
                >
                  <span>{cap(value)}</span>
                  <Icon name="close" size={13} />
                </button>
              ))}
            </div>
          )}
        </div>
        {filtersOpen && <FacetPanel id="library-filters" counts={result.counts} onToggle={toggle} />}
      </header>

      {result.recipes.length === 0 ? (
        <div className={styles.empty}>
          <h2>Nothing here</h2>
          <p>No recipe matches{text.trim() ? ` “${text.trim()}”` : ""} with these filters.</p>
        </div>
      ) : view === "globe" ? (
        <Suspense fallback={<p className={styles.skeleton}>Loading globe…</p>}>
          <CuisineGlobe
            recipes={result.recipes}
            onPickCuisine={(cuisine) =>
              setQuery({
                view: "list",
                selected: { ...query.selected, cuisine: [cuisine] },
              })
            }
          />
        </Suspense>
      ) : view === "map" ? (
        <Suspense fallback={<p className={styles.skeleton}>Mapping flavors…</p>}>
          <TasteMap recipes={result.recipes} />
        </Suspense>
      ) : view === "gaps" ? (
        <Suspense fallback={<p className={styles.skeleton}>Analyzing catalog…</p>}>
          <CatalogGaps
            recipes={recipes}
            onFilterFacet={(facet, value) =>
              setQuery({
                view: "list",
                selected: { ...emptyQuery.selected, [facet]: [value] },
              })
            }
            onOpenGlobe={() => setQuery({ view: "globe" })}
          />
        </Suspense>
      ) : (
        <ul ref={listRef} className={view === "grid" ? styles.grid : styles.list}>
          {result.recipes.slice(0, shown).map((recipe, i, shownList) => {
            const group = groupOf(recipe, effective.sort);
            const heading = group && (i === 0 || groupOf(shownList[i - 1], effective.sort) !== group) ? group : null;
            const fact = sortFact(recipe, effective.sort);
            const cooked = cookedBadge(recipe, effective.sort);
            const cuisine = recipe.tags.cuisine?.[0];
            const course = recipe.tags.course?.[0];
            const protein = recipe.tags.protein?.find((p) => p.toLowerCase() !== "none");
            const diet = recipe.tags.diet?.[0];
            const region = cuisineRegion(cuisine);
            const time = recipeTime(recipe);
            const isRelated = Boolean(semantic?.related.has(recipe.id) && !lexicalSet.has(recipe.id));
            if (view === "grid") {
              return [
                heading ? (
                  <li key={`h:${group}:${recipe.id}`} className={styles.gridHeadingRow}>
                    <h2 className={`${styles.group} ${heading.length === 1 ? styles.letter : ""}`}>{heading}</h2>
                  </li>
                ) : null,
                <li key={recipe.id} className={styles.gridItem}>
                  <a className={`${styles.card} ${!recipe.image ? styles.cardNoPhoto : ""}`} data-region={region} {...linkProps(`/r/${recipe.slug}`)}>
                    {recipe.image && (
                      <div className={styles.cardMedia}>
                        <img className={styles.cardPhoto} src={recipe.image.thumb} alt="" loading="lazy" decoding="async" />
                      </div>
                    )}
                    <div className={styles.cardBody}>
                      <h3 className={styles.cardTitle}>{recipe.title}</h3>
                      <div className={styles.badges}>
                        {isRelated && <span className={styles.metaTag}>Related</span>}
                        {cuisine && (
                          <span className={styles.cuisinePill} data-region={region}>
                            <span className={styles.cuisineDot} aria-hidden="true" />
                            {cap(cuisine)}
                          </span>
                        )}
                        {cooked && <span className={styles.cookedPill}><Icon name="check" size={11} /> {cooked}</span>}
                        {time && <span className={styles.cardTime}>{time}</span>}
                      </div>
                    </div>
                    {recipe.favorites.length > 0 && (
                      <span className={styles.cardFav}><Icon name="heart" filled label="Favorite" size={16} /></span>
                    )}
                  </a>
                </li>,
              ];
            }
            const isFav = recipe.favorites.includes(person) || (!person && recipe.favorites.length > 0);
            const isCooked = Boolean(recipe.cooked);
            const secondaryParts = [
              course ? cap(course) : null,
              protein ? cap(protein) : diet ? cap(diet) : null,
              isRelated ? "Related" : null,
              recipe.cooked && recipe.cooked.count > 1 && effective.sort !== "last-cooked" ? `${recipe.cooked.count}×` : null,
              fact,
            ].filter(Boolean) as string[];
            const phoneParts = [
              course ? cap(course) : null,
              time,
              recipe.cooked && recipe.cooked.count > 1 && effective.sort !== "last-cooked" ? `${recipe.cooked.count}×` : null,
              fact,
            ].filter(Boolean) as string[];
            return (
            <li key={recipe.id} className={styles.item} data-heading={heading ?? undefined}>
              {heading && <h2 className={`${styles.group} ${heading.length === 1 ? styles.letter : ""}`}>{heading}</h2>}
              <div className={styles.row}>
                <a className={styles.link} {...linkProps(`/r/${recipe.slug}`)}>
                  {recipe.image ? (
                    <img className={styles.photo} src={recipe.image.thumb} alt="" width={56} height={56} loading="lazy" decoding="async" />
                  ) : (
                    <span className={styles.glyphTile} data-region={region} aria-hidden="true">
                      <Icon name={courseGlyph(course)} size={20} />
                    </span>
                  )}
                  <div className={styles.rowMain}>
                    <h3 className={styles.title}>{recipe.title}</h3>
                    <div className={styles.metaLine}>
                      {cuisine && (
                        <span className={styles.cuisineInline} data-region={region}>
                          <span className={styles.cuisineDot} aria-hidden="true" />
                          <span>{cap(cuisine)}</span>
                        </span>
                      )}
                      {secondaryParts.length > 0 && (
                        <span className={styles.metaDesktop}>
                          {cuisine ? " · " : ""}
                          {secondaryParts.join(" · ")}
                        </span>
                      )}
                      {phoneParts.length > 0 && (
                        <span className={styles.metaPhone}>
                          {cuisine ? " · " : ""}
                          {phoneParts.join(" · ")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.rowRight}>
                    {time && (
                      <span className={styles.time}>
                        <Icon name="clock" size={13} />
                        <span>{time}</span>
                      </span>
                    )}
                  </div>
                </a>
                <div className={styles.rowActions}>
                  <button
                    type="button"
                    className={`${styles.rowActionBtn} ${styles.rowCookedBtn}`}
                    aria-pressed={isCooked}
                    aria-label={isCooked ? `Logged cooked: ${recipe.title}` : `Mark cooked: ${recipe.title}`}
                    title={recentCookIds.current.has(recipe.id) ? "Undo cooked" : isCooked ? "Cooked it (tap to log again)" : "Mark cooked it"}
                    onClick={() => void toggleCooked(recipe)}
                  >
                    <Icon name="check" size={16} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.rowActionBtn} ${styles.rowFavBtn}`}
                    aria-pressed={isFav}
                    aria-label={isFav ? `Remove favorite: ${recipe.title}` : `Favorite: ${recipe.title}`}
                    title={isFav ? "Remove favorite" : "Favorite"}
                    onClick={() => void toggleFavorite(recipe)}
                  >
                    <Icon name="heart" filled={isFav} size={16} />
                  </button>
                </div>
              </div>
            </li>
            );
          })}
          {shown < result.recipes.length && <li ref={sentinel} aria-hidden="true" style={{ height: 1 }} />}
        </ul>
      )}
    </div>
  );
}
