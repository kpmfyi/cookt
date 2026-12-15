import { useEffect, useMemo, useRef, useState } from "react";
import { formatMinutes } from "../lib/durations";
import type { CuisineRegion } from "../lib/globeData";
import { linkProps } from "../lib/router";
import { buildTasteMap } from "../lib/tasteMap";
import type { Recipe } from "../lib/types";
import { Icon } from "./Icon";
import styles from "./TasteMap.module.css";

function regionColor(region: CuisineRegion, root: CSSStyleDeclaration): string {
  const map: Record<CuisineRegion, string> = {
    east: "--c-east-dot",
    sea: "--c-sea-dot",
    south: "--c-south-dot",
    med: "--c-med-dot",
    lat: "--c-lat-dot",
    west: "--c-west-dot",
    neutral: "--ink-soft",
  };
  return root.getPropertyValue(map[region]).trim() || "#666666";
}

export function TasteMap({ recipes }: { recipes: Recipe[] }) {
  const data = useMemo(() => buildTasteMap(recipes), [recipes]);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [zoomUi, setZoomUi] = useState(1);

  const safeSelected = data.nodes[selectedIdx] ? selectedIdx : 0;
  const selectedNode = data.nodes[safeSelected] ?? null;

  const neighbors = useMemo(() => {
    if (!selectedNode) return [];
    return data.edges
      .filter((e) => e.from === safeSelected || e.to === safeSelected)
      .map((e) => ({
        idx: e.from === safeSelected ? e.to : e.from,
        node: data.nodes[e.from === safeSelected ? e.to : e.from],
        weight: e.weight,
        shared: e.shared,
      }))
      .sort((a, b) => b.weight - a.weight);
  }, [data, safeSelected, selectedNode]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const screenPtsRef = useRef<{ x: number; y: number; r: number }[]>([]);

  const camRef = useRef({
    panX: 0,
    panY: 0,
    zoom: 1,
    targetPanX: 0,
    targetPanY: 0,
    targetZoom: 1,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
  });

  const dataRef = useRef(data);
  dataRef.current = data;
  const selRef = useRef(safeSelected);
  selRef.current = safeSelected;
  const hovRef = useRef(hoveredIdx);
  hovRef.current = hoveredIdx;

  const focusNode = (idx: number) => {
    setSelectedIdx(idx);
    const node = data.nodes[idx];
    if (!node) return;
    const c = camRef.current;
    c.targetPanX = -node.x * 220;
    c.targetPanY = -node.y * 220;
    if (c.targetZoom < 1.25) {
      c.targetZoom = 1.35;
      setZoomUi(1.35);
    }
  };

  const adjustZoom = (delta: number) => {
    const c = camRef.current;
    c.targetZoom = Math.max(0.7, Math.min(3.2, c.targetZoom + delta));
    setZoomUi(Math.round(c.targetZoom * 100) / 100);
  };

  const resetCam = () => {
    const c = camRef.current;
    c.targetPanX = 0;
    c.targetPanY = 0;
    c.targetZoom = 1;
    setZoomUi(1);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let width = wrap.clientWidth || 560;
    let height = wrap.clientHeight || 460;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = wrap.clientWidth || 560;
      height = wrap.clientHeight || 460;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const c = camRef.current;
      c.panX += (c.targetPanX - c.panX) * 0.14;
      c.panY += (c.targetPanY - c.panY) * 0.14;
      c.zoom += (c.targetZoom - c.zoom) * 0.16;

      const root = getComputedStyle(document.documentElement);
      const isDark =
        document.documentElement.dataset.theme === "dark" ||
        (document.documentElement.dataset.theme !== "light" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      const ink = root.getPropertyValue("--ink").trim() || (isDark ? "#f2f2f2" : "#111111");
      const bg = root.getPropertyValue("--bg").trim() || (isDark ? "#000000" : "#ffffff");
      const cookedInk = root.getPropertyValue("--cooked-ink").trim() || (isDark ? "#79d896" : "#186837");

      ctx.clearRect(0, 0, width, height);

      const scale = Math.min(width, height) * 0.44 * c.zoom;
      const cx = width / 2 + c.panX * c.zoom;
      const cy = height / 2 + c.panY * c.zoom;

      const cur = dataRef.current;
      const sel = selRef.current;
      const hov = hovRef.current;
      const active = hov ?? sel;

      // Subtle radial background rings for spatial orientation
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)";
      ctx.lineWidth = 1;
      for (const mult of [0.35, 0.7, 1.05]) {
        ctx.beginPath();
        ctx.arc(cx, cy, scale * mult, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Compute screen coordinates for all nodes
      const pts = cur.nodes.map((node) => ({
        x: cx + node.x * scale,
        y: cy + node.y * scale,
        r: (node.recipe.favorites.length > 0 ? 7.5 : 5.5) * Math.min(1.35, 0.85 + c.zoom * 0.2),
      }));
      screenPtsRef.current = pts;

      // Cluster backdrop labels
      ctx.font = '700 11px "Archivo Variable", "Archivo", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const cl of cur.clusters) {
        const lx = cx + cl.x * scale;
        const ly = cy + cl.y * scale - 22 * c.zoom;
        ctx.save();
        ctx.globalAlpha = isDark ? 0.35 : 0.42;
        ctx.fillStyle = regionColor(cl.region, root);
        ctx.fillText(cl.label.toUpperCase(), lx, ly);
        ctx.restore();
      }

      // Edges (faint constellation web; highlighted for active recipe's neighbors)
      const neighborSet = new Set<number>([active]);
      for (const e of cur.edges) {
        const isActive = e.from === active || e.to === active;
        if (isActive) {
          neighborSet.add(e.from);
          neighborSet.add(e.to);
        }
        const p1 = pts[e.from];
        const p2 = pts[e.to];
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        if (isActive) {
          ctx.strokeStyle = regionColor(cur.nodes[active]?.region ?? "neutral", root);
          ctx.globalAlpha = 0.7;
          ctx.lineWidth = 1.8;
        } else {
          ctx.strokeStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
          ctx.globalAlpha = 1;
          ctx.lineWidth = 1;
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Nodes
      for (let i = 0; i < cur.nodes.length; i++) {
        const node = cur.nodes[i];
        const p = pts[i];
        const isSel = i === sel;
        const isHov = i === hov;
        const isRel = neighborSet.has(i);
        const col = regionColor(node.region, root);

        ctx.save();
        ctx.globalAlpha = isRel ? 1 : 0.55;

        // Cooked outer ring
        if (node.recipe.cooked) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r + 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = cookedInk;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, isSel || isHov ? p.r + 2.5 : p.r, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? ink : col;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = bg;
        ctx.stroke();
        ctx.restore();
      }

      // Labels for selected, hovered, and active neighbors (when zoomed in or active)
      ctx.font = '600 11.5px "Archivo Variable", "Archivo", system-ui, sans-serif';
      const toLabel = [sel, ...(hov !== null && hov !== sel ? [hov] : [])];
      if (c.zoom >= 1.25) {
        for (const idx of neighborSet) {
          if (!toLabel.includes(idx)) toLabel.push(idx);
        }
      }
      for (const idx of toLabel) {
        const node = cur.nodes[idx];
        const p = pts[idx];
        if (!node || !p) continue;
        const isSel = idx === sel;
        const label = node.recipe.title.length > 28 ? `${node.recipe.title.slice(0, 27)}…` : node.recipe.title;
        const tw = ctx.measureText(label).width;
        const pw = tw + 14;
        const ph = 22;
        const lx = Math.max(8, Math.min(width - pw - 8, p.x - pw / 2));
        const ly = Math.max(8, p.y - p.r - ph - 6);

        ctx.save();
        ctx.fillStyle = isSel ? ink : bg;
        ctx.strokeStyle = isSel ? ink : regionColor(node.region, root);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, ly, pw, ph, 999);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isSel ? bg : ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, lx + pw / 2, ly + ph / 2 + 0.5);
        ctx.restore();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = camRef.current;
      c.targetZoom = Math.max(0.7, Math.min(3.2, c.targetZoom - e.deltaY * 0.0014));
      setZoomUi(Math.round(c.targetZoom * 100) / 100);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const hitTest = (clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: { idx: number; dist: number } | null = null;
    screenPtsRef.current.forEach((p, idx) => {
      const dist = Math.hypot(x - p.x, y - p.y);
      if (dist <= Math.max(15, p.r + 8) && (!best || dist < best.dist)) {
        best = { idx, dist };
      }
    });
    return best ? (best as { idx: number; dist: number }).idx : null;
  };

  if (data.nodes.length === 0) return null;

  const selRecipe = selectedNode?.recipe;
  const selCuisine = selRecipe?.tags.cuisine?.[0];
  const selTime = selRecipe
    ? formatMinutes(selRecipe.total_minutes ?? ((selRecipe.prep_minutes ?? 0) + (selRecipe.cook_minutes ?? 0) || null))
    : null;

  return (
    <section className={styles.wrap} aria-label="Interactive Taste Map">
      <div className={styles.stage}>
        <div className={styles.canvasCard}>
          <div ref={wrapRef} className={styles.canvasWrap}>
            <canvas
              ref={canvasRef}
              className={styles.canvas}
              data-hover={hoveredIdx !== null ? true : undefined}
              onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                const c = camRef.current;
                c.dragging = true;
                c.moved = false;
                c.lastX = e.clientX;
                c.lastY = e.clientY;
              }}
              onPointerMove={(e) => {
                const c = camRef.current;
                if (c.dragging) {
                  const dx = e.clientX - c.lastX;
                  const dy = e.clientY - c.lastY;
                  if (Math.hypot(dx, dy) > 2) c.moved = true;
                  c.targetPanX += dx / c.zoom;
                  c.targetPanY += dy / c.zoom;
                  c.panX = c.targetPanX;
                  c.panY = c.targetPanY;
                  c.lastX = e.clientX;
                  c.lastY = e.clientY;
                } else {
                  setHoveredIdx(hitTest(e.clientX, e.clientY));
                }
              }}
              onPointerUp={(e) => {
                const c = camRef.current;
                const moved = c.moved;
                c.dragging = false;
                if (!moved) {
                  const hit = hitTest(e.clientX, e.clientY);
                  if (hit !== null) focusNode(hit);
                }
              }}
              onPointerCancel={() => { camRef.current.dragging = false; }}
              onPointerLeave={() => { camRef.current.dragging = false; setHoveredIdx(null); }}
              aria-label="Interactive flavor constellation of recipes"
            />
            <div className={styles.hint}>Drag to pan · scroll to zoom · click any recipe dot</div>
            <div className={styles.zoomControls} role="group" aria-label="Map zoom">
              <button type="button" onClick={() => adjustZoom(0.35)} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
              <button type="button" onClick={() => adjustZoom(-0.35)} aria-label="Zoom out"><Icon name="minus" size={16} /></button>
              <button type="button" onClick={resetCam} aria-label="Reset map" title={`Reset (${Math.round(zoomUi * 100)}%)`}><Icon name="undo" size={15} /></button>
            </div>
          </div>
          <div className={styles.legend}>
            <span>Color = cuisine region</span>
            <span>·</span>
            <span>Green ring = cooked</span>
            <span>·</span>
            <span>Lines = shared ingredients &amp; flavors</span>
          </div>
        </div>

        {selRecipe && (
          <aside className={styles.panel} aria-label="Selected recipe and flavor neighbors">
            <div className={styles.selectedCard}>
              {selRecipe.image && (
                <img className={styles.hero} src={selRecipe.image.thumb} alt="" loading="lazy" decoding="async" />
              )}
              <div className={styles.selectedBody}>
                <h2 className={styles.selectedTitle}>{selRecipe.title}</h2>
                <div className={styles.selectedBadges}>
                  {selCuisine && (
                    <span className={styles.cuisinePill} data-region={selectedNode.region}>
                      <span className={styles.dot} aria-hidden="true" />
                      {selCuisine.charAt(0).toUpperCase() + selCuisine.slice(1)}
                    </span>
                  )}
                  {selRecipe.cooked && (
                    <span className={styles.cookedPill}>
                      <Icon name="check" size={11} /> {selRecipe.cooked.count > 1 ? `Cooked ${selRecipe.cooked.count}×` : "Cooked"}
                    </span>
                  )}
                  {selTime && <span className={styles.timeMeta}><Icon name="clock" size={12} /> {selTime}</span>}
                </div>
                <a className={styles.openBtn} {...linkProps(`/r/${selRecipe.slug}`)}>Open recipe</a>
              </div>
            </div>

            <div className={styles.neighborsHead}>
              <h3>Closest flavor neighbors</h3>
              <span>{neighbors.length}</span>
            </div>
            {neighbors.length === 0 ? (
              <p className={styles.emptyNeighbors}>One of a kind in this selection.</p>
            ) : (
              <ul className={styles.neighborList}>
                {neighbors.map(({ idx, node, shared }) => (
                  <li key={node.recipe.id}>
                    <button type="button" className={styles.neighborBtn} onClick={() => focusNode(idx)}>
                      <span className={styles.neighborDot} data-region={node.region} aria-hidden="true" />
                      <div className={styles.neighborText}>
                        <strong>{node.recipe.title}</strong>
                        {shared.length > 0 && <span>Shared: {shared.join(", ")}</span>}
                      </div>
                      <Icon name="next" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
