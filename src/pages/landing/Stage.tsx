import { Component, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { afterFirstPaint, shouldLoad3D } from './boot';
import { setStageVisible, story } from './story';

interface StageCanvasProps {
  onReady: () => void;
}

/**
 * The single, persistent 3D stage, fixed behind all sections.
 *  - Paints a CSS/SVG poster immediately (no image request, so it can never become the LCP element).
 *  - Dynamic-imports the three.js scene after first paint + idle; cross-fades on the first WebGL frame.
 *  - Renders continuously while a stage section is on screen (all its motion is time-based), and sleeps
 *    (visibility hidden, render loop parked) while none intersects the viewport.
 */
export function Stage() {
  const ref = useRef<HTMLDivElement>(null);
  const [Scene, setScene] = useState<ComponentType<StageCanvasProps> | null>(null);
  const [ready, setReady] = useState(false);
  const [posterGone, setPosterGone] = useState(false);

  useEffect(() => {
    if (!shouldLoad3D()) return;
    let alive = true;
    const cancel = afterFirstPaint(() => {
      import('@/three/landing/LandingCanvas')
        .then((m) => {
          if (alive) setScene(() => m.default);
        })
        .catch(() => {
          /* stay on the poster */
        });
    });
    return () => {
      alive = false;
      cancel();
    };
  }, []);

  // Sleep while only opaque sections (architecture, footer) are on screen.
  useEffect(() => {
    const el = ref.current;
    const root = el?.parentElement;
    if (!el || !root) return;
    const visible = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      const on = visible.size > 0;
      if (on !== story.stageVisible) {
        el.dataset.sleep = String(!on);
        setStageVisible(on);
      }
    });
    root.querySelectorAll('[data-stage]').forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => setPosterGone(true), 1100);
    return () => clearTimeout(t);
  }, [ready]);

  return (
    <div ref={ref} className="l-stage" aria-hidden="true" data-ready={ready} data-sleep="false">
      {posterGone ? null : <Poster />}
      {Scene ? (
        <CanvasBoundary
          onError={() => {
            setReady(false);
            setPosterGone(false);
          }}
        >
          <Scene onReady={() => setReady(true)} />
        </CanvasBoundary>
      ) : null}
      <LabelLayer />
    </div>
  );
}

/** Tags pinned above whole cars in the twin story (the residual matches choreo TWIN_RESIDUAL). */
const TAGS = [
  { key: 'Physical', text: 'measured', tone: 'physical' },
  { key: 'Model', text: 'open-loop', tone: 'model' },
  { key: 'Twin', text: 'residual 0.02 m', tone: 'twin' },
] as const;

/**
 * Pins, a callout and car tags positioned by the 3D director (transform / opacity only, no React). They
 * reveal in sequence and are placed inside the section's stage region, clear of the cars and each other.
 */
function LabelLayer() {
  return (
    <div className="l-labels">
      {TAGS.map((t, i) => (
        <span
          key={t.key}
          className="l-tag l-annot"
          data-tone={t.tone}
          ref={(el) => {
            story.labels.tags[i] = el;
          }}
        >
          <span className="l-annot-k">{t.key}</span>
          <span className="l-annot-v">· {t.text}</span>
        </span>
      ))}
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className="l-pin"
          ref={(el) => {
            story.labels.pins[i] = el;
          }}
        />
      ))}
      <span
        className="l-leader"
        ref={(el) => {
          story.labels.leader = el;
        }}
      />
      <div
        className="l-callout"
        ref={(el) => {
          story.labels.callout = el;
        }}
      >
        <span className="l-callout-chip l-annot">
          <span className="l-callout-glyph" />
          <span data-callout-title className="l-annot-k" />
          <span data-callout-meta className="l-annot-v" />
        </span>
      </div>
    </div>
  );
}

/** Static poster: deep-navy gradient and a cyber-grid horizon in SVG. */
function Poster() {
  const vx = 640;
  const rays = [];
  for (let x = -2600; x <= 3800; x += 180) rays.push(x);
  const rows = [];
  for (let k = 1; k < 16; k++) rows.push(360 * (1 - 1 / (1 + k * k * 0.06)));
  return (
    <div className="l-poster">
      <svg viewBox="0 0 1000 360" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="l-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0" />
            <stop offset="0.35" stopColor="var(--color-accent)" stopOpacity="0.1" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id="l-horizon" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0" />
            <stop offset="0.64" stopColor="var(--color-accent-hover)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g stroke="url(#l-fade)" strokeWidth="1" vectorEffect="non-scaling-stroke" fill="none">
          {rays.map((x) => (
            <line key={x} x1={vx} y1={0} x2={x} y2={360} vectorEffect="non-scaling-stroke" />
          ))}
          {rows.map((y) => (
            <line key={y} x1={0} y1={y} x2={1000} y2={y} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
        <rect x="0" y="0" width="1000" height="1.5" fill="url(#l-horizon)" />
      </svg>
    </div>
  );
}

/** If WebGL fails (context creation, lost context, shader error), fall back to the poster. */
class CanvasBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
