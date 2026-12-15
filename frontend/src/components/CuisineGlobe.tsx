import { useEffect, useMemo, useRef, useState } from "react";
import { formatMinutes } from "../lib/durations";
import { cuisineRegion, groupRecipesByPlace, placesForRecipe, PLACES, type GlobePin } from "../lib/globeData";
import worldGeo from "../lib/worldGeo.json";
import { linkProps } from "../lib/router";
import type { Recipe } from "../lib/types";
import { Icon } from "./Icon";
import styles from "./CuisineGlobe.module.css";

const DEG = Math.PI / 180;

interface ProjectedPin {
  pin: GlobePin;
  x: number;
  y: number;
  z: number;
  r: number;
}

/** Pre-computed 3D unit sphere vectors [ux, uy, uz] per country ring for zero-trig 60fps rotation. */
type Vec3 = [number, number, number];

function toUnit(lon: number, lat: number): Vec3 {
  const lam = lon * DEG;
  const phi = lat * DEG;
  const c = Math.cos(phi);
  return [c * Math.sin(lam), Math.sin(phi), c * Math.cos(lam)];
}

const COUNTRY_RINGS: Vec3[][] = (worldGeo as number[][][]).map((ring) =>
  ring.map(([lon, lat]) => toUnit(lon, lat)),
);

function project(lon: number, lat: number, rotLon: number, rotLat: number): [number, number, number] {
  const dLon = (lon - rotLon) * DEG;
  const phi = lat * DEG;
  const phi0 = rotLat * DEG;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosPhi0 = Math.cos(phi0);
  const sinPhi0 = Math.sin(phi0);
  const cosDLon = Math.cos(dLon);
  const x = cosPhi * Math.sin(dLon);
  const y = cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosDLon;
  const z = sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosDLon;
  return [x, y, z];
}

/**
 * Draw a 3D ring onto the orthographic sphere with exact z=0 horizon intersection
 * and smooth limb-arc bridging when a country wraps around the edge of the Earth.
 */
function traceClippedRing(
  ctx: CanvasRenderingContext2D,
  ring: Vec3[],
  cx: number,
  cy: number,
  R: number,
  sinLon: number,
  cosLon: number,
  sinLat: number,
  cosLat: number,
): boolean {
  const n = ring.length;
  if (n < 3) return false;

  // Rotate all vertices into view space
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  const vz = new Float32Array(n);
  let anyFront = false;
  let allFront = true;

  for (let i = 0; i < n; i++) {
    const [ux, uy, uz] = ring[i];
    // Yaw around Y by -rotLon
    const x1 = ux * cosLon - uz * sinLon;
    const z1 = ux * sinLon + uz * cosLon;
    // Pitch around X by rotLat
    const y2 = uy * cosLat - z1 * sinLat;
    const z2 = uy * sinLat + z1 * cosLat;
    vx[i] = x1;
    vy[i] = y2;
    vz[i] = z2;
    if (z2 > 0) anyFront = true;
    else allFront = false;
  }

  if (!anyFront) return false;

  ctx.beginPath();
  if (allFront) {
    ctx.moveTo(cx + vx[0] * R, cy - vy[0] * R);
    for (let i = 1; i < n; i++) {
      ctx.lineTo(cx + vx[i] * R, cy - vy[i] * R);
    }
    ctx.closePath();
    return true;
  }

  // Horizon-crossing ring: build clipped polygon with exact z=0 intersections & limb interpolation
  const out: [number, number, boolean][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const zi = vz[i];
    const zj = vz[j];
    if (zi >= 0) {
      out.push([vx[i], vy[i], false]);
      if (zj < 0) {
        const t = zi / (zi - zj);
        const hx = vx[i] + (vx[j] - vx[i]) * t;
        const hy = vy[i] + (vy[j] - vy[i]) * t;
        const len = Math.hypot(hx, hy) || 1;
        out.push([hx / len, hy / len, true]);
      }
    } else if (zj >= 0) {
      const t = zi / (zi - zj);
      const hx = vx[i] + (vx[j] - vx[i]) * t;
      const hy = vy[i] + (vy[j] - vy[i]) * t;
      const len = Math.hypot(hx, hy) || 1;
      out.push([hx / len, hy / len, true]);
    }
  }

  if (out.length < 3) return false;
  ctx.moveTo(cx + out[0][0] * R, cy - out[0][1] * R);
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1];
    const curr = out[i];
    if (prev[2] && curr[2]) {
      // Smoothly trace the shorter arc along the sphere limb
      const a1 = Math.atan2(-prev[1], prev[0]);
      const a2 = Math.atan2(-curr[1], curr[0]);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      ctx.arc(cx, cy, R, a1, a1 + diff, diff < 0);
    } else {
      ctx.lineTo(cx + curr[0] * R, cy - curr[1] * R);
    }
  }
  ctx.closePath();
  return true;
}

function wrapLon(lon: number): number {
  let v = ((lon + 180) % 360 + 360) % 360 - 180;
  if (v === -180) v = 180;
  return v;
}

function shortestLonDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

export function CuisineGlobe({
  recipes,
  onPickCuisine,
}: {
  recipes: Recipe[];
  onPickCuisine?: (cuisine: string) => void;
}) {
  const { pins, unmapped } = useMemo(() => groupRecipesByPlace(recipes), [recipes]);
  const [selectedId, setSelectedId] = useState<string | null>(() => pins[0]?.place.id ?? null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [zoomUi, setZoomUi] = useState(1);

  // Keep selection valid if filters narrow the pins
  const selectedPin = useMemo(
    () => pins.find((p) => p.place.id === selectedId) ?? pins[0] ?? null,
    [pins, selectedId],
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const projectedRef = useRef<ProjectedPin[]>([]);

  // Mutable animation state (keeps 60fps completely out of React render loop)
  const animRef = useRef({
    rotLon: selectedPin ? selectedPin.place.lon : -20,
    rotLat: selectedPin ? Math.max(-45, Math.min(45, selectedPin.place.lat * 0.65)) : 22,
    velLon: 0,
    velLat: 0,
    zoom: 1,
    targetZoom: 1,
    targetLon: null as number | null,
    targetLat: null as number | null,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
    idle: true,
  });

  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const selectedRef = useRef(selectedPin?.place.id ?? null);
  selectedRef.current = selectedPin?.place.id ?? null;
  const hoveredRef = useRef(hoveredId);
  hoveredRef.current = hoveredId;

  const focusPlace = (pin: GlobePin) => {
    setSelectedId(pin.place.id);
    const a = animRef.current;
    a.targetLon = pin.place.lon;
    a.targetLat = Math.max(-55, Math.min(55, pin.place.lat));
    a.velLon = 0;
    a.velLat = 0;
    a.idle = false;
  };

  const adjustZoom = (delta: number) => {
    const a = animRef.current;
    a.targetZoom = Math.max(0.85, Math.min(2.6, a.targetZoom + delta));
    setZoomUi(Math.round(a.targetZoom * 100) / 100);
  };

  const resetView = () => {
    const a = animRef.current;
    a.targetZoom = 1;
    a.targetLon = selectedPin ? selectedPin.place.lon : -20;
    a.targetLat = selectedPin ? Math.max(-45, Math.min(45, selectedPin.place.lat * 0.65)) : 22;
    a.velLon = 0;
    a.velLat = 0;
    setZoomUi(1);
  };

  // Main 60fps canvas render & animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = wrap.clientWidth || 500;
    let height = wrap.clientHeight || 440;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = wrap.clientWidth || 500;
      height = wrap.clientHeight || 440;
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
    let pulseT = 0;

    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const a = animRef.current;
      pulseT += 0.035;

      // Smoothly ease toward target rotation if selected
      if (a.targetLon !== null && a.targetLat !== null) {
        const dLon = shortestLonDelta(a.rotLon, a.targetLon);
        const dLat = a.targetLat - a.rotLat;
        a.rotLon = wrapLon(a.rotLon + dLon * 0.12);
        a.rotLat += dLat * 0.12;
        if (Math.abs(dLon) < 0.15 && Math.abs(dLat) < 0.15) {
          a.rotLon = a.targetLon;
          a.rotLat = a.targetLat;
          a.targetLon = null;
          a.targetLat = null;
        }
      } else if (!a.dragging) {
        if (Math.abs(a.velLon) > 0.01 || Math.abs(a.velLat) > 0.01) {
          a.rotLon = wrapLon(a.rotLon + a.velLon);
          a.rotLat = Math.max(-72, Math.min(72, a.rotLat + a.velLat));
          a.velLon *= 0.92;
          a.velLat *= 0.92;
        } else if (a.idle && !reducedMotion) {
          a.rotLon = wrapLon(a.rotLon + 0.09);
        }
      }
      a.zoom += (a.targetZoom - a.zoom) * 0.16;

      // Theme-aware palette
      const rootStyle = getComputedStyle(document.documentElement);
      const isDark =
        document.documentElement.dataset.theme === "dark" ||
        (document.documentElement.dataset.theme !== "light" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      const brand = rootStyle.getPropertyValue("--brand").trim() || (isDark ? "#ef7d5b" : "#c44929");
      const ink = rootStyle.getPropertyValue("--ink").trim() || (isDark ? "#f2f2f2" : "#111111");
      const bg = rootStyle.getPropertyValue("--bg").trim() || (isDark ? "#000000" : "#ffffff");

      const oceanLight = isDark ? "#1a2533" : "#edf3f8";
      const oceanDark = isDark ? "#0c121b" : "#d4e1ec";
      const landFill = isDark ? "#2a3442" : "#f5f1e8";
      const landStroke = isDark ? "#435266" : "#c4bcb0";
      const gridStroke = isDark ? "rgba(255,255,255,0.06)" : "rgba(20,40,65,0.07)";
      const rimGlow = isDark ? "rgba(120,170,255,0.14)" : "rgba(196,73,41,0.09)";
      const sphereBorder = isDark ? "rgba(255,255,255,0.14)" : "rgba(20,40,65,0.15)";

      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const baseR = Math.min(width, height) * 0.455;
      const R = baseR * a.zoom;

      // Subtle atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.12);
      halo.addColorStop(0, rimGlow);
      halo.addColorStop(1, "transparent");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2);
      ctx.fill();

      // Clip to globe sphere
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      // Ocean gradient with top-left light source
      const oceanGrad = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.34, R * 0.1, cx, cy, R * 1.08);
      oceanGrad.addColorStop(0, oceanLight);
      oceanGrad.addColorStop(1, oceanDark);
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      // Graticule (30 deg default, 15 deg when zoomed in)
      const gridStep = a.zoom >= 1.5 ? 15 : 30;
      ctx.strokeStyle = gridStroke;
      ctx.lineWidth = 0.85;
      for (let lat = -75; lat <= 75; lat += gridStep) {
        ctx.beginPath();
        let pen = false;
        for (let lon = -180; lon <= 180; lon += 4) {
          const [px, py, pz] = project(lon, lat, a.rotLon, a.rotLat);
          if (pz > 0) {
            const sx = cx + px * R;
            const sy = cy - py * R;
            if (!pen) { ctx.moveTo(sx, sy); pen = true; }
            else ctx.lineTo(sx, sy);
          } else {
            pen = false;
          }
        }
        ctx.stroke();
      }
      for (let lon = -180; lon < 180; lon += gridStep) {
        ctx.beginPath();
        let pen = false;
        for (let lat = -84; lat <= 84; lat += 4) {
          const [px, py, pz] = project(lon, lat, a.rotLon, a.rotLat);
          if (pz > 0) {
            const sx = cx + px * R;
            const sy = cy - py * R;
            if (!pen) { ctx.moveTo(sx, sy); pen = true; }
            else ctx.lineTo(sx, sy);
          } else {
            pen = false;
          }
        }
        ctx.stroke();
      }

      // Natural Earth 110m countries with exact spherical horizon clipping
      const sinLon = Math.sin(a.rotLon * DEG);
      const cosLon = Math.cos(a.rotLon * DEG);
      const sinLat = Math.sin(a.rotLat * DEG);
      const cosLat = Math.cos(a.rotLat * DEG);

      ctx.fillStyle = landFill;
      ctx.strokeStyle = landStroke;
      ctx.lineWidth = Math.max(0.65, 0.9 / Math.sqrt(a.zoom));
      ctx.lineJoin = "round";
      for (let i = 0; i < COUNTRY_RINGS.length; i++) {
        if (traceClippedRing(ctx, COUNTRY_RINGS[i], cx, cy, R, sinLon, cosLon, sinLat, cosLat)) {
          ctx.fill();
          ctx.stroke();
        }
      }

      // Subtle inner limb shading for 3D spherical depth
      const shade = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.55, cx, cy, R);
      shade.addColorStop(0, "transparent");
      shade.addColorStop(1, isDark ? "rgba(0,0,0,0.42)" : "rgba(25,45,70,0.12)");
      ctx.fillStyle = shade;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      ctx.restore();

      // Crisp sphere outline
      ctx.strokeStyle = sphereBorder;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();

      // Project pins & sort back-to-front
      const currentPins = pinsRef.current;
      const maxCount = Math.max(1, ...currentPins.map((p) => p.recipes.length));
      const projected: ProjectedPin[] = [];
      for (const pin of currentPins) {
        const [px, py, pz] = project(pin.place.lon, pin.place.lat, a.rotLon, a.rotLat);
        if (pz > 0.04) {
          const weight = Math.sqrt(pin.recipes.length / maxCount);
          const r = 5 + weight * 6;
          projected.push({ pin, x: cx + px * R, y: cy - py * R, z: pz, r });
        }
      }
      projected.sort((u, v) => u.z - v.z);
      projectedRef.current = projected;

      // Draw pins
      const selId = selectedRef.current;
      const hovId = hoveredRef.current;
      for (const item of projected) {
        const isSel = item.pin.place.id === selId;
        const isHov = item.pin.place.id === hovId;
        const alpha = Math.min(1, item.z * 2.4);

        ctx.save();
        ctx.globalAlpha = alpha;

        // Animated pulse halo for selected pin
        if (isSel) {
          const ringR = item.r + 5 + Math.sin(pulseT) * 3;
          ctx.beginPath();
          ctx.arc(item.x, item.y, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = brand;
          ctx.lineWidth = 2;
          ctx.globalAlpha = alpha * (0.45 + 0.25 * Math.cos(pulseT));
          ctx.stroke();
          ctx.globalAlpha = alpha;
        }

        // Pin dot
        ctx.beginPath();
        ctx.arc(item.x, item.y, isSel || isHov ? item.r + 2 : item.r, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? ink : brand;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = bg;
        ctx.stroke();
        ctx.restore();
      }

      // Draw non-overlapping floating labels (selected & hovered first, then largest)
      const labelCandidates = [...projected].sort((u, v) => {
        const uPri = u.pin.place.id === selId ? 3 : u.pin.place.id === hovId ? 2 : 0;
        const vPri = v.pin.place.id === selId ? 3 : v.pin.place.id === hovId ? 2 : 0;
        if (uPri !== vPri) return vPri - uPri;
        return v.pin.recipes.length - u.pin.recipes.length;
      });

      const placedBoxes: [number, number, number, number][] = [];
      ctx.font = '600 12px "Archivo Variable", "Archivo", system-ui, sans-serif';
      for (const item of labelCandidates) {
        const isSel = item.pin.place.id === selId;
        const isHov = item.pin.place.id === hovId;
        if (!isSel && !isHov && item.z < 0.28) continue;

        const text = `${item.pin.place.name} · ${item.pin.recipes.length}`;
        const tw = ctx.measureText(text).width;
        const pw = tw + 16;
        const ph = 24;
        const lx = Math.max(8, Math.min(width - pw - 8, item.x - pw / 2));
        const ly = Math.max(8, item.y - item.r - ph - 7);
        const box: [number, number, number, number] = [lx - 3, ly - 3, lx + pw + 3, ly + ph + 3];

        const overlaps = placedBoxes.some(
          ([x1, y1, x2, y2]) => !(box[2] < x1 || box[0] > x2 || box[3] < y1 || box[1] > y2),
        );
        if (overlaps && !isSel && !isHov) continue;
        placedBoxes.push(box);

        ctx.save();
        ctx.globalAlpha = Math.min(1, item.z * 2.6);
        ctx.fillStyle = isSel ? ink : bg;
        ctx.strokeStyle = isSel ? ink : isHov ? brand : sphereBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, ly, pw, ph, 999);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isSel ? bg : ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, lx + pw / 2, ly + ph / 2 + 0.5);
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

  // Wheel zoom (non-passive so scrolling over the globe zooms cleanly)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const a = animRef.current;
      a.targetZoom = Math.max(0.85, Math.min(2.6, a.targetZoom - e.deltaY * 0.0014));
      setZoomUi(Math.round(a.targetZoom * 100) / 100);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const hitTest = (clientX: number, clientY: number): GlobePin | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: { pin: GlobePin; dist: number } | null = null;
    for (const item of projectedRef.current) {
      const dist = Math.hypot(x - item.x, y - item.y);
      const hitRadius = Math.max(18, item.r + 10);
      if (dist <= hitRadius && (!best || dist < best.dist)) {
        best = { pin: item.pin, dist };
      }
    }
    return best?.pin ?? null;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const a = animRef.current;
    a.dragging = true;
    a.moved = false;
    a.idle = false;
    a.targetLon = null;
    a.targetLat = null;
    a.velLon = 0;
    a.velLat = 0;
    a.lastX = e.clientX;
    a.lastY = e.clientY;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = animRef.current;
    if (a.dragging) {
      const dx = e.clientX - a.lastX;
      const dy = e.clientY - a.lastY;
      if (Math.hypot(dx, dy) > 2) a.moved = true;
      const scale = 0.38 / a.zoom;
      a.rotLon = wrapLon(a.rotLon - dx * scale);
      a.rotLat = Math.max(-72, Math.min(72, a.rotLat + dy * scale));
      a.velLon = -dx * scale * 0.7;
      a.velLat = dy * scale * 0.7;
      a.lastX = e.clientX;
      a.lastY = e.clientY;
    } else {
      const hit = hitTest(e.clientX, e.clientY);
      setHoveredId(hit?.place.id ?? null);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = animRef.current;
    const wasMoved = a.moved;
    a.dragging = false;
    if (!wasMoved) {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) focusPlace(hit);
    }
  };

  if (pins.length === 0) {
    return (
      <div className={styles.empty}>
        <h2>No mapped cuisines in this selection</h2>
        <p>Try clearing a filter or search term to explore cuisines around the world.</p>
      </div>
    );
  }

  return (
    <section className={styles.wrap} aria-label="Explore cuisines on a 3D globe">
      <div className={styles.stage}>
        <div className={styles.canvasCard}>
          <div ref={wrapRef} className={styles.canvasWrap}>
            <canvas
              ref={canvasRef}
              className={styles.canvas}
              data-hover={hoveredId ? true : undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { animRef.current.dragging = false; }}
              onPointerLeave={() => { animRef.current.dragging = false; setHoveredId(null); }}
              aria-label="Interactive 3D Earth showing recipe cuisines by region"
            />
            <div className={styles.hint}>Drag to rotate · scroll to zoom · click a pin</div>
            <div className={styles.zoomControls} role="group" aria-label="Globe zoom">
              <button type="button" onClick={() => adjustZoom(0.35)} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
              <button type="button" onClick={() => adjustZoom(-0.35)} aria-label="Zoom out"><Icon name="minus" size={16} /></button>
              <button type="button" onClick={resetView} aria-label="Reset view" title={`Reset (${Math.round(zoomUi * 100)}%)`}>
                <Icon name="undo" size={15} />
              </button>
            </div>
          </div>

          <div className={styles.regionStrip} aria-label="Jump to region">
            {pins.map((pin) => {
              const region = cuisineRegion(pin.cuisines[0] ?? pin.place.name);
              return (
                <button
                  key={pin.place.id}
                  type="button"
                  className={styles.regionChip}
                  data-region={region}
                  aria-pressed={selectedPin?.place.id === pin.place.id}
                  onClick={() => focusPlace(pin)}
                >
                  <span className={styles.regionDot} aria-hidden="true" />
                  <span>{pin.place.name}</span>
                  <span className={styles.chipCount}>{pin.recipes.length}</span>
                </button>
              );
            })}
          </div>
        </div>

        {selectedPin && (
          <aside className={styles.drawer} aria-label={`${selectedPin.place.name} recipes`}>
            <div className={styles.drawerHead}>
              <div>
                <p className={styles.regionKicker}>{selectedPin.place.region}</p>
                <h2 className={styles.drawerTitle}>{selectedPin.place.name}</h2>
                <p className={styles.drawerSub}>
                  {selectedPin.recipes.length} {selectedPin.recipes.length === 1 ? "recipe" : "recipes"}
                  {selectedPin.cuisines.length > 0 && ` · ${selectedPin.cuisines.slice(0, 3).join(", ")}`}
                </p>
              </div>
              {onPickCuisine && selectedPin.cuisines.length === 1 && (
                <button
                  type="button"
                  className={styles.listJump}
                  onClick={() => onPickCuisine(selectedPin.cuisines[0])}
                >
                  Open in list
                </button>
              )}
            </div>

            <ul className={styles.recipeList}>
              {selectedPin.recipes.map((recipe) => {
                const otherPlaces = placesForRecipe(recipe)
                  .filter((id) => id !== selectedPin.place.id && PLACES[id])
                  .map((id) => PLACES[id].name);
                const time = formatMinutes(
                  recipe.total_minutes ?? ((recipe.prep_minutes ?? 0) + (recipe.cook_minutes ?? 0) || null),
                );
                return (
                  <li key={recipe.id}>
                    <a className={styles.recipeRow} data-photo={recipe.image ? true : undefined} {...linkProps(`/r/${recipe.slug}`)}>
                      {recipe.image && (
                        <img className={styles.thumb} src={recipe.image.thumb} alt="" width={48} height={48} loading="lazy" decoding="async" />
                      )}
                      <div className={styles.recipeInfo}>
                        <span className={styles.recipeTitle}>{recipe.title}</span>
                        <span className={styles.recipeMeta}>
                          {recipe.cooked && <span className={styles.cookedPill}><Icon name="check" size={11} /> {recipe.cooked.count > 1 ? `Cooked ${recipe.cooked.count}×` : "Cooked"}</span>}
                          {time && <span className={styles.timeMeta}><Icon name="clock" size={12} /> {time}</span>}
                          {otherPlaces.length > 0 && <span className={styles.fusionTag}>Also in {otherPlaces.join(", ")}</span>}
                        </span>
                      </div>
                      {recipe.favorites.length > 0 && (
                        <span className={styles.fav}><Icon name="heart" filled size={15} label="Favorite" /></span>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
            {unmapped > 0 && (
              <p className={styles.unmappedNote}>
                {unmapped} {unmapped === 1 ? "recipe has" : "recipes have"} no cuisine tag yet.
              </p>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
