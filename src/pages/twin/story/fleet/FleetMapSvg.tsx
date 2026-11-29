/**
 * The fleet map: an SVG schematic (no tiles) of roads, regions, sites, planned routes and vehicles. React renders
 * the structure at key-frame changes (≤ 4 Hz); one requestAnimationFrame loop moves the vehicles and the focus and
 * selection markers by writing SVG lengths and transforms directly (no React render, no allocation per frame).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Factory, TriangleAlert, Warehouse, Wrench, Zap, type LucideIcon } from 'lucide-react';
import type { FleetTrack } from '@/story/contracts';
import { useSim } from '@/pages/twin/simHooks';
import { reducedMotion, useTwinUi } from '@/pages/twin/store';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { TOKENS } from '@/ui/tokens';
import { FleetGlyphDefs } from './glyphs';
import { newBracket, positionsInto, regionShares, routesAt, siteStatesAt, statusAt, type TrackArrays } from './interp';
import { OsmUnderlay } from './OsmUnderlay';
import { fitProjection, gridStep, type Projection, placeLabels, pointsAttr, polylineMid, projX, projY, scaleBar } from './projection';
import { FLEET_STATUS_META, isActiveSite, REGION_TONE_META, regionTone, SITE_STATE_META, siteStateWord, type SiteKind } from './vocab';
import './fleet.css';

const SITE_ICON: Readonly<Record<SiteKind, LucideIcon>> = { charger: Zap, 'service-centre': Wrench, factory: Factory, depot: Warehouse, incident: TriangleAlert };
const VEHICLE_PX = 12;
const FOCUS_PX = 16;
/** below this map width the padding shrinks, roads lose their labels and only offline or closed sites keep text */
const NARROW_PX = 560;
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;
/** pointer travel (px) after which a press becomes a pan instead of a click */
const DRAG_PX = 4;
interface View { k: number; tx: number; ty: number }
const HOME: View = { k: 1, tx: 0, ty: 0 };
/** Keep the zoomed map covering the box: no panning into empty space. */
function clampView(v: View, w: number, h: number): View {
  const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.k));
  return { k, tx: Math.min(0, Math.max(w - w * k, v.tx)), ty: Math.min(0, Math.max(h - h * k, v.ty)) };
}
/** Zoom by `factor` about the box point (mx, my), which stays under the cursor. */
function zoomAbout(v: View, factor: number, mx: number, my: number, w: number, h: number): View {
  const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.k * factor));
  const r = k / v.k;
  return clampView({ k, tx: mx - (mx - v.tx) * r, ty: my - (my - v.ty) * r }, w, h);
}
/** Bounding box (km) of the roads, sites and regions, with a margin, never thinner than a fifth of its length. */
function contentBounds(map: FleetTrack['map']): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const r of map.roads) for (const [x, y] of r.points) add(x, y);
  for (const s of map.sites) add(s.x, s.y);
  for (const r of map.regions ?? []) { add(r.x, r.y); add(r.x + r.w, r.y + r.h); }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: map.widthKm, h: map.heightKm };
  const m = Math.max(x1 - x0, y1 - y0) * 0.04 + 1;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
  x1 = Math.min(map.widthKm, x1 + m); y1 = Math.min(map.heightKm, y1 + m);
  const minSide = Math.max(x1 - x0, y1 - y0) / 5;
  if (x1 - x0 < minSide) { const c = (x0 + x1) / 2; x0 = c - minSide / 2; x1 = c + minSide / 2; }
  if (y1 - y0 < minSide) { const c = (y0 + y1) / 2; y0 = c - minSide / 2; y1 = c + minSide / 2; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
const SITE_PRIORITY = { offline: 3, closed: 3, busy: 2, online: 1 } as const;
/** A site label: its name, then its state word and capacity. */
const siteLines = (kind: SiteKind, state: keyof typeof SITE_PRIORITY, label: string, capacity: number | undefined): [string, string] => [label, siteStateWord(kind, state) + (capacity ? ` · ${capacity} ${kind === 'service-centre' ? 'bays' : 'stalls'}` : '')];

export interface FleetMapSvgProps {
  fleet: FleetTrack;
  arrays: TrackArrays;
  /** key frame in force (FleetStage selects it at ≤ 4 Hz) */
  frame: number;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** unique prefix for symbol ids */
  idBase: string;
  /** accessible name of the map group */
  label: string;
  /** id of the keyboard hint */
  describedBy: string;
}

export function FleetMapSvg({ fleet, arrays, frame, selected, onSelect, idBase, label, describedBy }: FleetMapSvgProps) {
  const sim = useSim();
  const wrapRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(wrapRef, { width: 800, height: 400 });
  const pad = size.width < NARROW_PX ? 16 : 28;
  // Fit what is drawn (roads, sites, regions), not the declared map extent: a long corridor would otherwise be a
  // thin strip in the middle of an empty box with every vehicle on top of each other.
  const base = useMemo(() => {
    const b = contentBounds(fleet.map);
    const fit = fitProjection(b.w, b.h, size.width, size.height, pad + 12);
    return { ...fit, ox: fit.ox - b.x * fit.scale, oy: fit.oy - b.y * fit.scale };
  }, [fleet.map, size.width, size.height, pad]);
  // Zoom and pan are folded into the projection (not an SVG transform), so glyphs, strokes and labels keep their
  // size and the grid and scale bar re-step with the zoom.
  const [view, setView] = useState<View>(HOME);
  const viewRef = useRef(view);
  viewRef.current = view;
  const proj = useMemo<Projection>(() => ({ ...base, scale: base.scale * view.k, ox: base.ox * view.k + view.tx, oy: base.oy * view.k + view.ty }), [base, view]);
  useEffect(() => setView((v) => clampView(v, size.width, size.height)), [size.width, size.height]);
  const zoomBy = useCallback((factor: number, mx = size.width / 2, my = size.height / 2) => setView((v) => zoomAbout(v, factor, mx, my, size.width, size.height)), [size.width, size.height]);
  // wheel zoom needs a non-passive listener to stop the page from scrolling
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);
  const drag = useRef<{ id: number; x: number; y: number; v: View; moved: boolean } | null>(null);

  // per-frame state: written by the loop, read by hit-testing; never rendered by React
  const buf = useMemo(() => ({ kmX: new Float32Array(arrays.n), kmY: new Float32Array(arrays.n), pxX: new Float32Array(arrays.n), pxY: new Float32Array(arrays.n), br: newBracket() }), [arrays]);
  const useEls = useRef<(SVGUseElement | null)[]>([]);
  const focusTf = useRef<SVGTransform | null>(null);
  const selTf = useRef<SVGTransform | null>(null);
  const dirty = useRef(true);

  const placeMarker = (tf: SVGTransform | null, k: number) => {
    if (tf && k >= 0) tf.setTranslate(buf.pxX[k]!, buf.pxY[k]!);
  };
  const draw = (t: number, reduced: boolean) => {
    positionsInto(arrays, t, reduced, buf.br, buf.kmX, buf.kmY);
    for (let k = 0; k < arrays.n; k++) {
      const x = proj.ox + buf.kmX[k]! * proj.scale;
      const y = proj.oy + buf.kmY[k]! * proj.scale;
      buf.pxX[k] = x;
      buf.pxY[k] = y;
      const el = useEls.current[k];
      if (el) {
        const half = (k === arrays.focus ? FOCUS_PX : VEHICLE_PX) / 2;
        el.x.baseVal.value = x - half;
        el.y.baseVal.value = y - half;
      }
    }
    placeMarker(focusTf.current, arrays.focus);
    placeMarker(selTf.current, selected ?? -1);
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;

  // after every render (structure, size or selection changed): draw at once, so nothing flashes at 0,0
  useLayoutEffect(() => {
    dirty.current = false;
    drawRef.current(sim.time, reducedMotion(useTwinUi.getState()));
  });

  // the animation loop: redraw only when the story time, reduced motion or the structure changed
  useEffect(() => {
    let raf = 0;
    let lastT = Number.NaN;
    let lastReduced = false;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = sim.time;
      const reduced = reducedMotion(useTwinUi.getState());
      if (t === lastT && reduced === lastReduced && !dirty.current) return;
      lastT = t;
      lastReduced = reduced;
      dirty.current = false;
      drawRef.current(t, reduced);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sim]);

  // marker transforms are created when their <g> mounts (ownerSVGElement exists once the node is in the svg)
  const focusRef = useCallback((g: SVGGElement | null) => {
    focusTf.current = g?.ownerSVGElement ? g.transform.baseVal.initialize(g.ownerSVGElement.createSVGTransform()) : null;
  }, []);
  const selRef = useCallback((g: SVGGElement | null) => {
    selTf.current = g?.ownerSVGElement ? g.transform.baseVal.initialize(g.ownerSVGElement.createSVGTransform()) : null;
  }, []);

  const nearest = (e: PointerEvent<SVGSVGElement>, radius: number): number => {
    const r = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    let best = -1;
    let bestD = radius * radius;
    for (let k = 0; k < arrays.n; k++) {
      const dx = buf.pxX[k]! - mx;
      const dy = buf.pxY[k]! - my;
      const d = dx * dx + dy * dy;
      if (d <= bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  };
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: viewRef.current, moved: false };
  };
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      e.currentTarget.style.cursor = 'default';
      return;
    }
    if (e.button !== 0) return;
    const k = nearest(e, e.pointerType === 'touch' ? 20 : 14);
    onSelect(k >= 0 ? k : null);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (d && d.id === e.pointerId && (d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX) && d.v.k > 1) {
      if (!d.moved) {
        d.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      e.currentTarget.style.cursor = 'grabbing';
      setView(clampView({ k: d.v.k, tx: d.v.tx + e.clientX - d.x, ty: d.v.ty + e.clientY - d.y }, size.width, size.height));
      return;
    }
    e.currentTarget.style.cursor = nearest(e, 14) >= 0 ? 'pointer' : 'default';
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = arrays.n;
    if (n === 0) return;
    let next: number | null;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = selected === null ? 0 : (selected + 1) % n;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = selected === null ? n - 1 : (selected - 1 + n) % n;
        break;
      case 'Home':
        next = arrays.focus >= 0 ? arrays.focus : 0;
        break;
      case 'End':
        next = n - 1;
        break;
      case '+':
      case '=':
        e.preventDefault();
        e.stopPropagation();
        zoomBy(1.5);
        return;
      case '-':
      case '_':
        e.preventDefault();
        e.stopPropagation();
        zoomBy(1 / 1.5);
        return;
      case '0':
        e.preventDefault();
        e.stopPropagation();
        setView(HOME);
        return;
      case 'Escape':
        if (selected === null) return;
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault(); // the twin's global shortcuts (arrows seek, Escape) skip handled keys
    e.stopPropagation();
    onSelect(next);
  };

  const states = useMemo(() => siteStatesAt(fleet, frame), [fleet, frame]);
  const shares = useMemo(() => regionShares(fleet, arrays, frame), [fleet, arrays, frame]);
  const routes = useMemo(() => routesAt(arrays, frame), [arrays, frame]);
  const narrow = size.width < NARROW_PX;
  const labelSides = useMemo(
    () =>
      placeLabels(
        fleet.map.sites
          .filter((s) => isActiveSite(s.kind, states[s.id] ?? 'online') && (!narrow || states[s.id] === 'offline' || states[s.id] === 'closed'))
          .map((s) => ({ id: s.id, x: projX(proj, s.x), y: projY(proj, s.y), priority: SITE_PRIORITY[states[s.id] ?? 'online'], lines: siteLines(s.kind, states[s.id] ?? 'online', s.label, s.capacity) })),
        proj.width,
        proj.height,
      ),
    [fleet, states, proj, narrow],
  );
  const step = gridStep(proj.scale);
  const bar = scaleBar(proj);
  const p = proj;
  const x0 = projX(p, 0);
  const y0 = projY(p, 0);
  const x1 = projX(p, fleet.map.widthKm);
  const y1 = projY(p, fleet.map.heightKm);
  const gridX: number[] = [];
  const gridY: number[] = [];
  for (let x = step; x < fleet.map.widthKm; x += step) gridX.push(projX(p, x));
  for (let y = step; y < fleet.map.heightKm; y += step) gridY.push(projY(p, y));
  useEls.current.length = arrays.n;

  return (
    <div ref={wrapRef} role="group" aria-roledescription="map" aria-label={label} aria-describedby={describedBy} tabIndex={0} onKeyDown={onKeyDown} className="q-eco-map absolute inset-0 overflow-hidden">
      <svg width={size.width} height={size.height} aria-hidden="true" focusable="false" className="absolute inset-0 block" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerMove={onPointerMove} style={{ touchAction: view.k > 1 ? 'none' : 'pan-y' }}>
        <FleetGlyphDefs idBase={idBase} />
        <OsmUnderlay p={p} widthKm={fleet.map.widthKm} heightKm={fleet.map.heightKm} streets={fleet.map.basemap === 'streets'} />
        <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke={TOKENS.lineSubtle} />
        <g stroke={TOKENS.lineSubtle} strokeOpacity={0.6}>
          {gridX.map((x) => (
            <line key={`gx${x}`} x1={x} y1={y0} x2={x} y2={y1} />
          ))}
          {gridY.map((y) => (
            <line key={`gy${y}`} x1={x0} y1={y} x2={x1} y2={y} />
          ))}
        </g>
        {(fleet.map.regions ?? []).map((r) => {
          const share = shares[r.id] ?? null;
          const tone = REGION_TONE_META[regionTone(share)];
          const rx = projX(p, r.x);
          const ry = projY(p, r.y);
          return (
            <g key={r.id}>
              <rect x={rx} y={ry} width={r.w * p.scale} height={r.h * p.scale} rx={6} fill={tone.fill} stroke={tone.stroke} strokeOpacity={0.55} strokeDasharray="4 4" />
              <text x={rx + 8} y={ry + 16} className="q-eco-label" fill={TOKENS.textMid}>
                {r.climate ? `${r.label} · ${r.climate}` : r.label}
              </text>
              {share !== null ? (
                <text x={rx + 8} y={ry + 30} className="q-eco-label" fill={TOKENS.textHi}>
                  {`${tone.word}: ${Math.round(share * 100)} % need attention`}
                </text>
              ) : null}
            </g>
          );
        })}
        {fleet.map.roads.map((r) => (
          <polyline
            key={r.id}
            points={pointsAttr(p, r.points)}
            fill="none"
            stroke={r.kind === 'urban' ? TOKENS.lineStrong : TOKENS.lineControl}
            strokeWidth={r.kind === 'highway' ? 4 : r.kind === 'mountain' ? 3 : 2}
            strokeDasharray={r.kind === 'mountain' ? '6 4' : undefined}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {narrow
          ? null
          : fleet.map.roads
              .filter((r) => r.kind !== 'urban')
              .map((r) => {
                const m = polylineMid(p, r.points);
                return m.lengthPx < 160 ? null : (
                  <text key={`lbl-${r.id}`} x={m.x} y={m.y - 8} textAnchor="middle" className="q-eco-label" fill={TOKENS.textDim}>
                    {r.label}
                  </text>
                );
              })}
        {routes.map((r) => (
          <polyline key={`route-${r.vehicle}`} points={pointsAttr(p, r.points)} fill="none" stroke={TOKENS.accent} strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" />
        ))}
        {fleet.map.sites.map((s) => {
          const state = states[s.id] ?? 'online';
          if (!isActiveSite(s.kind, state)) return null;
          const meta = SITE_STATE_META[state];
          const Icon = SITE_ICON[s.kind];
          const sx = projX(p, s.x);
          const sy = projY(p, s.y);
          return (
            <g key={s.id} transform={`translate(${sx.toFixed(1)} ${sy.toFixed(1)})`}>
              <rect x={-11} y={-11} width={22} height={22} rx={5} fill={TOKENS.surface2} stroke={meta.color} strokeWidth={1.5} />
              <Icon size={14} x={-7} y={-7} color={TOKENS.textHi} strokeWidth={2} aria-hidden="true" />
              <use href={`#${idBase}-${meta.shape}`} x={5} y={-17} width={11} height={11} color={meta.color} />
              {/* labels are drawn after the vehicles (below) so moving glyphs never cover them */}
            </g>
          );
        })}
        {fleet.vehicles.map((v, k) => {
          const m = FLEET_STATUS_META[statusAt(arrays, frame, k)];
          const px = k === arrays.focus ? FOCUS_PX : VEHICLE_PX;
          return (
            <use
              key={v.id}
              ref={(el) => {
                useEls.current[k] = el;
              }}
              href={`#${idBase}-${m.shape}`}
              width={px}
              height={px}
              color={m.color}
            />
          );
        })}
        {arrays.focus >= 0 ? (
          <g ref={focusRef} pointerEvents="none">
            <circle r={11} fill="none" stroke={TOKENS.textHi} strokeWidth={1.5} />
          </g>
        ) : null}
        {selected !== null && selected < arrays.n ? (
          <g ref={selRef} pointerEvents="none">
            <circle r={14} fill="none" stroke={TOKENS.textHi} strokeWidth={1.5} strokeDasharray="3 2" />
          </g>
        ) : null}
        <g pointerEvents="none">
          {fleet.map.sites.map((s) => {
            const state = states[s.id] ?? 'online';
            const side = labelSides.get(s.id);
            if (!side || !isActiveSite(s.kind, state)) return null;
            const meta = SITE_STATE_META[state];
            const tx = side === 'left' ? -15 : 15;
            const anchor = side === 'left' ? 'end' : 'start';
            const [line1, line2] = siteLines(s.kind, state, s.label, s.capacity);
            return (
              <g key={`lbl-${s.id}`} transform={`translate(${projX(p, s.x).toFixed(1)} ${projY(p, s.y).toFixed(1)})`}>
                {side ? (
                  <>
                    <text x={tx} y={-2} textAnchor={anchor} className="q-eco-label" fill={TOKENS.textHi}>
                      {line1}
                    </text>
                    <text x={tx} y={12} textAnchor={anchor} className="q-eco-label" fill={meta.color}>
                      {line2}
                    </text>
                  </>
                ) : null}
              </g>
            );
          })}
        </g>
        <g transform={`translate(${pad} ${(p.height - 12).toFixed(1)})`} pointerEvents="none" stroke={TOKENS.textDim} strokeWidth={1.5}>
          <line x1={0} y1={0} x2={bar.px} y2={0} />
          <line x1={0} y1={-4} x2={0} y2={4} />
          <line x1={bar.px} y1={-4} x2={bar.px} y2={4} />
          <text x={bar.px + 6} y={4} className="q-eco-label" fill={TOKENS.textDim}>
            {`${bar.km} km`}
          </text>
        </g>
      </svg>
      <div className="absolute bottom-7 left-3 flex flex-col overflow-hidden rounded-control border border-line-control bg-surface-2/90 backdrop-blur-sm" role="group" aria-label="Map zoom">
        <button type="button" className="q-eco-zoom" aria-label="Zoom in" title="Zoom in (+)" disabled={view.k >= ZOOM_MAX} onClick={() => zoomBy(1.5)}>+</button>
        <button type="button" className="q-eco-zoom border-t border-line-subtle" aria-label="Zoom out" title="Zoom out (−)" disabled={view.k <= ZOOM_MIN} onClick={() => zoomBy(1 / 1.5)}>−</button>
        <button type="button" className="q-eco-zoom border-t border-line-subtle text-caption" aria-label="Reset zoom" title="Reset zoom (0)" disabled={view.k === 1} onClick={() => setView(HOME)}>1:1</button>
      </div>
    </div>
  );
}
