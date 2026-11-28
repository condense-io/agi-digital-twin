import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Health } from '@/core/contracts';
import type { Station } from '@/data/live/types';
import { Locate, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from '@/ui/primitives/Button';
import { Chip } from '@/ui/primitives/Chip';
import { Icon } from '@/ui/primitives/Icon';
import { SegmentedControl } from '@/ui/primitives/SegmentedControl';
import { Toolbar } from '@/ui/primitives/Toolbar';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { HEALTH_COLOR, HEALTH_LABEL } from '@/ui/health';
import { StateIcon } from '@/ui/StateIcon';
import { TOKENS } from '@/ui/tokens';
import { drawBasemap, loadBasemap, type Basemap } from './basemap';
import { fmt } from './format';
import { BENGALURU, boundsOf, fitView, gridStep, makePlane, project, toKm } from './geo';
import { apply, clampPan, clusterPoints, IDENTITY, K_MAX, mapKey, panBy, spread, zoomAt, zoomTo, type Zoom } from './mapView';

export interface MapVehicle {
  id: string;
  position: [number, number];
  health: Health;
  speedKmh: number | null;
}

interface Props {
  vehicles: readonly MapVehicle[];
  stations: readonly Station[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** One-line text alternative for the whole map. */
  summary: string;
  /** Flagged vehicles (known data issues): a chip in the map header that filters the list. */
  flag?: { count: number; reason: string; onClick: () => void } | null;
  /** Bump to re-fit the whole fleet (the page header's "Fit map" button). */
  fitNonce?: number;
}

type Layer = 'both' | 'vehicles' | 'stations';
const LAYERS = [
  { value: 'vehicles', label: 'Vehicles' },
  { value: 'stations', label: 'Stations' },
  { value: 'both', label: 'Both' },
] as const;

const PLANE = makePlane(BENGALURU.lat, BENGALURU.lon);
const LEGEND: Health[] = ['NORMAL', 'PENDING', 'ALARM', 'STALE'];
const RANK: Record<Health, number> = { NORMAL: 0, NO_DATA: 1, STALE: 2, PENDING: 3, ALARM: 4 };
/** Vehicles closer than this (px, at the current zoom) merge into one marker. */
const CLUSTER_PX = 16;

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Heading-free vehicle marker: shape + colour per health (never colour alone). */
function Marker({ x, y, health, r = 4.5 }: { x: number; y: number; health: Health; r?: number }) {
  const c = HEALTH_COLOR[health];
  switch (health) {
    case 'NORMAL':
      return <circle cx={x} cy={y} r={r} fill={c} />;
    case 'PENDING':
      return (
        <g>
          <circle cx={x} cy={y} r={r} fill={TOKENS.base} stroke={c} strokeWidth={1.6} />
          <path d={`M${x} ${y - r} A${r} ${r} 0 0 0 ${x} ${y + r} Z`} fill={c} />
        </g>
      );
    case 'ALARM': {
      const s = r * 1.35;
      return <path d={`M${x} ${y - s} L${x + s} ${y + s * 0.8} L${x - s} ${y + s * 0.8} Z`} fill={c} strokeLinejoin="round" />;
    }
    case 'STALE':
      return <circle cx={x} cy={y} r={r} fill={TOKENS.base} stroke={c} strokeWidth={1.7} strokeDasharray="2.2 1.8" />;
    default:
      return <circle cx={x} cy={y} r={r} fill={TOKENS.base} stroke={c} strokeWidth={1.7} />;
  }
}

/**
 * Local map (no tiles): km grid, charging stations, vehicles by worst diagnostic health. Zoom with the wheel,
 * a pinch, the + / − buttons or the keyboard (+ − arrows 0 while the map has focus); drag to pan. Vehicles that
 * sit on top of each other (convoys) merge into a counted marker: select it to zoom in, and at full zoom it
 * spreads into its members. The vehicle list stays the keyboard path to every vehicle.
 */
export function FleetMap({ vehicles: allVehicles, stations: allStations, selected, onSelect, summary, fitNonce = 0, flag }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [basemap, setBasemap] = useState<Basemap | null>(null);
  useEffect(() => {
    let live = true;
    void loadBasemap().then((b) => live && setBasemap(b));
    return () => {
      live = false;
    };
  }, []);
  const [layer, setLayer] = useState<Layer>('both');
  // frame on everything even when a layer is hidden, so toggling layers never moves the map
  const vehicles = allVehicles;
  const stations = allStations;
  const showVehicles = layer !== 'stations';
  const showStations = layer !== 'vehicles';
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const { w, h } = useSize(wrap);
  const [hover, setHover] = useState<{ id: string; label: string; sx: number; sy: number } | null>(null);
  const [zoom, setZoom] = useState<Zoom>(IDENTITY);
  const [spreadId, setSpreadId] = useState<string | null>(null);
  const zref = useRef(zoom);
  zref.current = zoom;
  const size = useRef({ w, h });
  size.current = { w, h };
  const dragged = useRef(false);

  // frame on stations + vehicles, snapped outwards to 2 km so normal motion never re-frames the map
  const raw = boundsOf([...stations.map((s) => toKm(PLANE, s.lat, s.lon)), ...vehicles.map((v) => toKm(PLANE, v.position[0], v.position[1]))], 0.8, 2);
  const bKey = `${raw.minX}|${raw.maxX}|${raw.minY}|${raw.maxY}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bounds = useMemo(() => raw, [bKey]);
  const view = useMemo(() => fitView(bounds, w, h, 28), [bounds, w, h]);
  // a resize re-fits: the viewer's zoom stays valid only for the size it was made at
  useEffect(() => setZoom(IDENTITY), [w, h, fitNonce]);
  const at = (lat: number, lon: number) => {
    const k = toKm(PLANE, lat, lon);
    const p = project(view, k.x, k.y);
    return apply(zoom, p.px, p.py);
  };

  // basemap: one canvas draw per view change (zoom, pan, resize), re-projected from the baked plane coordinates
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !basemap || !w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const id = requestAnimationFrame(() => drawBasemap(ctx, basemap, { a: view.scale * zoom.k, e: view.ox * zoom.k + zoom.x, f: view.oy * zoom.k + zoom.y }, w, h, zoom.k));
    return () => cancelAnimationFrame(id);
  }, [basemap, view, zoom, w, h]);

  // wheel zoom about the pointer (a non-passive listener: the page must not scroll under the map)
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { w: W, h: H } = size.current;
      setZoom((z) => clampPan(zoomAt(z, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top), W, H));
      setSpreadId(null);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [w, h]);

  // drag to pan, pinch to zoom (pointer events: mouse, pen and touch alike)
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; d: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button > 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged.current = false;
    const pts = [...pointers.current.values()];
    gesture.current = pts.length >= 2 ? { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2, d: Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) } : { x: e.clientX, y: e.clientY, d: 0 };
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    const r = svg.current!.getBoundingClientRect();
    if (pts.length >= 2) {
      const mx = (pts[0]!.x + pts[1]!.x) / 2;
      const my = (pts[0]!.y + pts[1]!.y) / 2;
      const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const f = g.d > 0 ? d / g.d : 1;
      setZoom((z) => clampPan(panBy(zoomAt(z, f, mx - r.left, my - r.top), mx - g.x, my - g.y), w, h));
      gesture.current = { x: mx, y: my, d };
      dragged.current = true;
      return;
    }
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!dragged.current && Math.hypot(dx, dy) < 4) return;
    if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    setZoom((z) => clampPan(panBy(z, dx, dy), w, h));
    gesture.current = { x: e.clientX, y: e.clientY, d: 0 };
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    const pts = [...pointers.current.values()];
    gesture.current = pts.length ? { x: pts[0]!.x, y: pts[0]!.y, d: 0 } : null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const next = mapKey(zoom, e.key, w, h);
    if (!next) return;
    e.preventDefault();
    setZoom(next);
    setSpreadId(null);
  };

  // the grid covers the whole viewport (not just the data bounds), ~12 lines across the long side
  const scale = view.scale * zoom.k;
  const vis = {
    minX: (-zoom.x / zoom.k - view.ox) / view.scale,
    maxX: ((w - zoom.x) / zoom.k - view.ox) / view.scale,
    minY: (view.oy - (h - zoom.y) / zoom.k) / view.scale,
    maxY: (view.oy + zoom.y / zoom.k) / view.scale,
  };
  const step = gridStep(Math.max(vis.maxX - vis.minX, vis.maxY - vis.minY), w < 560 ? 8 : 14);
  const lines: { x1: number; y1: number; x2: number; y2: number; major: boolean }[] = [];
  if (w && h) {
    for (let x = Math.ceil(vis.minX / step) * step; x <= vis.maxX; x += step) {
      const p = project(view, x, 0);
      lines.push({ x1: p.px * zoom.k + zoom.x, y1: 0, x2: p.px * zoom.k + zoom.x, y2: h, major: Math.abs(x) < 1e-9 });
    }
    for (let y = Math.ceil(vis.minY / step) * step; y <= vis.maxY; y += step) {
      const p = project(view, 0, y);
      lines.push({ x1: 0, y1: p.py * zoom.k + zoom.y, x2: w, y2: p.py * zoom.k + zoom.y, major: Math.abs(y) < 1e-9 });
    }
  }

  const placed = (showVehicles ? vehicles : []).map((v) => ({ v, ...at(v.position[0], v.position[1]) }));
  const byId = new Map(placed.map((p) => [p.v.id, p]));
  const clusters = clusterPoints(
    placed.map((p) => ({ id: p.v.id, sx: p.sx, sy: p.sy, rank: RANK[p.v.health] })),
    CLUSTER_PX,
    new Set(selected ? [selected] : []),
  );
  const maxed = zoom.k >= K_MAX - 1e-6;
  const placedStations = (showStations ? stations : []).map((s) => ({ s, ...at(s.lat, s.lon) }));
  // station names only where they have room
  const stationLabel = placedStations.map((a) => placedStations.every((b) => a === b || Math.hypot(a.sx - b.sx, a.sy - b.sy) > 70));
  const scaleBar = step * scale;

  const clusterClick = (id: string, sx: number, sy: number) => {
    if (dragged.current) return;
    if (zoom.k < K_MAX - 1e-6) {
      setZoom(zoomTo(zoom, 3, sx, sy, w, h));
      setSpreadId(null);
    } else setSpreadId((s) => (s === id ? null : id));
  };

  const zoomOut = zoom.k <= 1;
  return (
    <div className="flex h-full min-h-[280px] flex-col overflow-hidden rounded-surface border border-line-subtle bg-surface-1">
      <div className="flex shrink-0 flex-col gap-2 border-b border-line-subtle px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="mr-auto text-title-sm text-text-hi">Live map</h2>
          <Toolbar label="Map zoom" className="rounded-control border border-line-subtle bg-surface-2 p-0.5">
            <Tooltip content="Zoom in (+)" side="bottom">
              <IconButton label="Zoom in" size="sm" icon={<Icon icon={ZoomIn} />} disabled={zoom.k >= K_MAX - 1e-6} onClick={() => setZoom((z) => clampPan(zoomAt(z, 1.6, w / 2, h / 2), w, h))} />
            </Tooltip>
            <Tooltip content="Zoom out (−)" side="bottom">
              <IconButton label="Zoom out" size="sm" icon={<Icon icon={ZoomOut} />} disabled={zoomOut} onClick={() => setZoom((z) => clampPan(zoomAt(z, 1 / 1.6, w / 2, h / 2), w, h))} />
            </Tooltip>
            <Tooltip content="Fit all vehicles (0)" side="bottom">
              <IconButton label="Reset view" size="sm" icon={<Icon icon={Locate} />} disabled={zoomOut} onClick={() => setZoom(IDENTITY)} />
            </Tooltip>
          </Toolbar>
          <SegmentedControl label="Map layers" value={layer} options={LAYERS} onChange={setLayer} />
        </div>
        {flag && (
          <button
            type="button"
            onClick={flag.onClick}
            className="inline-flex min-h-7 items-start gap-2 self-start rounded-control border border-state-pending/55 bg-state-pending-subtle px-2.5 py-1 text-left text-caption text-text-hi hover:bg-surface-3"
          >
            <span aria-hidden="true" className="text-state-pending">
              ⚑
            </span>
            <span>
              <span className="num">{flag.count}</span> vehicle{flag.count === 1 ? '' : 's'} flagged: {flag.reason}. <span className="text-accent">Show in list</span>
            </span>
          </button>
        )}
        <ul aria-label="Map legend" className="-mb-0.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
          {LEGEND.map((hh) => (
            <li key={hh} className="shrink-0">
              <Chip>
                <StateIcon health={hh} size={11} />
                {HEALTH_LABEL[hh]}
              </Chip>
            </li>
          ))}
          <li className="shrink-0">
            <Chip>
              <svg width="11" height="11" viewBox="-7 -7 14 14" aria-hidden="true">
                <path d="M0 -6 L6 0 L0 6 L-6 0 Z" fill="rgb(63 216 224 / 0.18)" stroke={TOKENS.twin} strokeWidth="1.5" />
              </svg>
              Station
            </Chip>
          </li>
          <li className="shrink-0">
            <Chip>
              <svg width="11" height="11" viewBox="-7 -7 14 14" aria-hidden="true">
                <path d="M0 -6 L6 0 L0 6 L-6 0 Z" fill="none" stroke={TOKENS.state.ALARM} strokeWidth="1.5" strokeDasharray="2.5 2" />
              </svg>
              Offline station
            </Chip>
          </li>
          <li className="shrink-0">
            <Chip>
              <svg width="12" height="12" viewBox="-8 -8 16 16" aria-hidden="true">
                <circle r="6.5" fill={TOKENS.surface2} stroke={TOKENS.textMid} strokeWidth="1.5" />
              </svg>
              Several vehicles
            </Chip>
          </li>
        </ul>
      </div>
    <div
      ref={wrap}
      tabIndex={0}
      role="group"
      aria-roledescription="map"
      aria-label="Fleet map. Plus and minus zoom, the arrow keys pan, zero fits all vehicles."
      onKeyDown={onKeyDown}
      className="relative min-h-[200px] min-w-0 flex-1 overflow-hidden bg-void outline-offset-[-2px]"
    >
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute left-0 top-0" style={{ width: w, height: h }} />
      {w > 0 && h > 0 && (
        <svg
          ref={svg}
          width={w}
          height={h}
          role="img"
          aria-label={summary}
          className="absolute inset-0 block touch-none select-none"
          style={{ cursor: dragged.current ? 'grabbing' : 'grab' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <g aria-hidden="true">
            {lines.map((l, i) => (
              <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.major ? TOKENS.lineStrong : TOKENS.lineSubtle} strokeWidth={1} strokeOpacity={l.major ? 0.9 : 0.75} />
            ))}
            {placedStations.map(({ s, sx, sy }, i) => {
              const on = s.online !== false;
              const r = 6.5;
              return (
                <g key={s.id} transform={`translate(${sx} ${sy})`}>
                  <path d={`M0 ${-r} L${r} 0 L0 ${r} L${-r} 0 Z`} fill={on ? 'rgb(63 216 224 / 0.18)' : 'none'} stroke={on ? TOKENS.twin : TOKENS.state.ALARM} strokeWidth={1.5} strokeDasharray={on ? undefined : '2.5 2'} />
                  {!on && <path d="M-3 -3 L3 3 M3 -3 L-3 3" stroke={TOKENS.state.ALARM} strokeWidth={1.4} />}
                  {stationLabel[i] && (
                    <text x={r + 4} y={4} className="fleet-map-label">
                      {s.id}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          <g>
            {clusters.map((c) => {
              if (c.members.length === 1) {
                const p = byId.get(c.members[0]!.id)!;
                const sel = p.v.id === selected;
                return (
                  <g
                    key={c.id}
                    className="cursor-pointer"
                    onPointerEnter={() => setHover({ id: p.v.id, label: `${p.v.id} · ${fmt(p.v.speedKmh)} km/h · ${HEALTH_LABEL[p.v.health]}`, sx: p.sx, sy: p.sy })}
                    onPointerLeave={() => setHover((x) => (x?.id === p.v.id ? null : x))}
                    onClick={() => !dragged.current && onSelect(p.v.id)}
                    aria-hidden="true"
                  >
                    <circle cx={p.sx} cy={p.sy} r={12} fill="transparent" />
                    {sel && <circle cx={p.sx} cy={p.sy} r={10} fill="none" stroke={TOKENS.accent} strokeWidth={1.6} />}
                    <Marker x={p.sx} y={p.sy} health={p.v.health} r={sel ? 5.5 : 4.5} />
                  </g>
                );
              }
              const worst = c.members.reduce<Health>((wst, m) => (RANK[byId.get(m.id)!.v.health] > RANK[wst] ? byId.get(m.id)!.v.health : wst), 'NORMAL');
              const ids = c.members.map((m) => m.id).sort();
              if (maxed && spreadId === c.id) {
                const pos = spread(c.members.length, c.sx, c.sy);
                return (
                  <g key={c.id} aria-hidden="true">
                    <circle cx={c.sx} cy={c.sy} r={3} fill={TOKENS.textDim} />
                    {c.members.map((m, i) => {
                      const p = byId.get(m.id)!;
                      const q = pos[i]!;
                      return (
                        <g
                          key={m.id}
                          className="cursor-pointer"
                          onClick={() => !dragged.current && onSelect(m.id)}
                          onPointerEnter={() => setHover({ id: m.id, label: `${m.id} · ${fmt(p.v.speedKmh)} km/h · ${HEALTH_LABEL[p.v.health]}`, sx: q.sx, sy: q.sy })}
                          onPointerLeave={() => setHover((x) => (x?.id === m.id ? null : x))}
                        >
                          <line x1={c.sx} y1={c.sy} x2={q.sx} y2={q.sy} stroke={TOKENS.lineControl} strokeWidth={1} />
                          <circle cx={q.sx} cy={q.sy} r={11} fill="transparent" />
                          <Marker x={q.sx} y={q.sy} health={p.v.health} />
                        </g>
                      );
                    })}
                  </g>
                );
              }
              return (
                <g
                  key={c.id}
                  className="cursor-pointer"
                  aria-hidden="true"
                  onClick={() => clusterClick(c.id, c.sx, c.sy)}
                  onPointerEnter={() => setHover({ id: c.id, label: `${ids.length} vehicles: ${ids.join(', ')}${maxed ? '. Select to spread them' : '. Select to zoom in'}`, sx: c.sx, sy: c.sy })}
                  onPointerLeave={() => setHover((x) => (x?.id === c.id ? null : x))}
                >
                  <circle cx={c.sx} cy={c.sy} r={11} fill={TOKENS.surface2} stroke={HEALTH_COLOR[worst]} strokeWidth={2} />
                  <text x={c.sx} y={c.sy + 3.5} textAnchor="middle" className="fleet-map-count">
                    {c.members.length}
                  </text>
                </g>
              );
            })}
          </g>
          {hover && (
            <g aria-hidden="true" pointerEvents="none">
              <foreignObject x={Math.max(8, Math.min(hover.sx + 14, w - 248))} y={Math.max(8, Math.min(hover.sy - 34, h - 60))} width={240} height={60}>
                <div className="inline-block max-w-[240px] rounded-control border border-line-strong bg-surface-overlay px-2 py-1 text-caption text-text-hi shadow-overlay">{hover.label}</div>
              </foreignObject>
            </g>
          )}
          <g aria-hidden="true" transform={`translate(16 ${h - 20})`}>
            <line x1={0} y1={0} x2={scaleBar} y2={0} stroke={TOKENS.textMid} strokeWidth={1.5} />
            <line x1={0} y1={-4} x2={0} y2={4} stroke={TOKENS.textMid} strokeWidth={1.5} />
            <line x1={scaleBar} y1={-4} x2={scaleBar} y2={4} stroke={TOKENS.textMid} strokeWidth={1.5} />
            <text x={scaleBar + 6} y={4} className="fleet-map-label">
              {step < 1 ? `${step * 1000} m` : `${step} km`}
            </text>
          </g>
          <g aria-hidden="true" transform="translate(20 24)">
            <path d="M0 -9 L5 4 L0 1 L-5 4 Z" fill={TOKENS.textMid} />
            <text x={9} y={4} className="fleet-map-label">
              N
            </text>
          </g>
        </svg>
      )}
      <p className="pointer-events-none absolute bottom-0 right-0 max-w-full rounded-tl-control bg-void/80 px-2 py-1 text-right text-caption text-text-mid">
        <span className="hidden sm:inline">
          Offline basemap · {fmt(BENGALURU.lat, 2)}°N {fmt(BENGALURU.lon, 2)}°E · <span className="num">{fmt(zoom.k, 1)}×</span> ·{' '}
        </span>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="pointer-events-auto rounded-control underline underline-offset-2 hover:text-text-hi">
          © OpenStreetMap contributors
        </a>
      </p>
    </div>
    </div>
  );
}
