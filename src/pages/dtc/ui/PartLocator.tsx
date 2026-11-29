import type { EffectTone, PartId } from '@/story/contracts';
import { PARTS } from '@/story/parts';

const FILL: Record<EffectTone, string> = { alarm: 'q-dtclib-fill-alarm', warning: 'q-dtclib-fill-pending', info: 'q-dtclib-fill-accent', ok: 'q-dtclib-fill-normal' };
const STROKE: Record<EffectTone, string> = { alarm: 'q-dtclib-stroke-alarm', warning: 'q-dtclib-stroke-pending', info: 'q-dtclib-stroke-accent', ok: 'q-dtclib-stroke-normal' };

const X = (z: number): number => 8 + 36 * (z + 2);
const YTop = (x: number): number => 8 + 36 * (0.9 - x);
const YSide = (y: number): number => 8 + 36 * (1.6 - y);

/** Top and side figures of the car with the part marked: the detail view, and the fallback when WebGL is unavailable. */
export function PartLocator({ part, tone }: { part: PartId; tone: EffectTone }) {
  const [ax, ay, az] = PARTS[part].anchor;
  const cabin = `M${X(-1.4)} ${YSide(0.95)} L${X(-1.1)} ${YSide(1.55)} L${X(0.5)} ${YSide(1.55)} L${X(0.8)} ${YSide(0.95)} Z`;
  return (
    <div className="grid grid-cols-2 gap-3">
      <figure>
        <figcaption className="mb-1 text-caption text-text-dim">Top view: front to the right, left side up</figcaption>
        <svg viewBox="0 0 160 80" role="img" aria-label="Top view: the part is marked" className="h-auto w-full">
          <rect x={8} y={8} width={144} height={64.8} rx={14} className="q-dtclib-body" />
          {[-1, 1].flatMap((sx) =>
            [-1, 1].map((sz) => <rect key={`${sx}:${sz}`} x={X(1.25 * sz) - 12} y={YTop(0.77 * sx) - 4} width={24} height={8} rx={2} className="q-dtclib-fill-nodata" />),
          )}
          <path d="M146 34 L152 40 L146 46" className="q-dtclib-stroke-hi" />
          <circle cx={X(az)} cy={YTop(ax)} r={4} className={FILL[tone]} />
          <circle cx={X(az)} cy={YTop(ax)} r={8} className={STROKE[tone]} />
        </svg>
      </figure>
      <figure>
        <figcaption className="mb-1 text-caption text-text-dim">Side view: front to the right</figcaption>
        <svg viewBox="0 0 160 72" role="img" aria-label="Side view: the part is marked" className="h-auto w-full">
          <rect x={X(-2)} y={YSide(0.95)} width={X(2) - X(-2)} height={YSide(0.2) - YSide(0.95)} rx={6} className="q-dtclib-body" />
          <path d={cabin} className="q-dtclib-body" />
          {[-1, 1].map((s) => (
            <circle key={s} cx={X(1.25 * s)} cy={YSide(0.34)} r={12.2} className="q-dtclib-fill-nodata" />
          ))}
          <circle cx={X(az)} cy={YSide(ay)} r={4} className={FILL[tone]} />
          <circle cx={X(az)} cy={YSide(ay)} r={8} className={STROKE[tone]} />
        </svg>
      </figure>
    </div>
  );
}
