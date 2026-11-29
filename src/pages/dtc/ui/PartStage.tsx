import { Component, lazy, Suspense, useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CameraControlsImpl } from '@react-three/drei';
import type { DtcEntry } from '@/story/contracts';
import type { CarModelId, VehicleModelStatus } from '@/three/car';
import { NO_EFFECTS } from '@/three/twin/effectsApi';
import { Skeleton } from '@/ui/primitives';
import { effectsFor, partSentence } from '../partView';
import { DTC_SEVERITY } from '../vocab';
import { PartLocator } from './PartLocator';

const PartCanvas = lazy(() => import('../part/PartCanvas'));

export interface PartStageProps {
  entry: DtcEntry | null;
  model: CarModelId;
  xray: boolean;
  turntable: boolean;
  frameSeq: number;
  reduced: boolean;
  onFrame(): void;
  onModelStatus(s: VehicleModelStatus): void;
  onUserControl(): void;
}

const ROT = (15 * Math.PI) / 180;
const TILT = (10 * Math.PI) / 180;

function StageLoading() {
  return (
    <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3">
      <Skeleton className="h-24 w-48" />
      <p className="text-body text-text-mid">Preparing the 3D view…</p>
    </div>
  );
}

class StageBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The 3D view: a named, focusable group with keyboard rotate, zoom and frame; a 2D locator when WebGL fails. */
export function PartStage({ entry, model, xray, turntable, frameSeq, reduced, onFrame, onModelStatus, onUserControl }: PartStageProps) {
  const [arEl, setArEl] = useState<HTMLElement | null>(null);
  const controls = useRef<CameraControlsImpl | null>(null);
  const onControls = useCallback((c: CameraControlsImpl | null) => {
    controls.current = c;
  }, []);
  const part = entry?.part ?? null;
  const effects = entry ? effectsFor(entry) : NO_EFFECTS;
  const tone = entry ? DTC_SEVERITY[entry.severity].effectTone : 'info';
  const car = model === 'concept' ? 'concept coupé' : 'Q1 Compact EV SUV';
  const label = entry ? `3D view of the ${car}${xray ? ' in X-ray' : ''}. ${partSentence(entry.part)}` : `3D view of the ${car}. No part selected.`;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const c = controls.current;
    const anim = !reduced;
    let handled = true;
    let user = true;
    switch (e.key) {
      case 'ArrowLeft':
        void c?.rotate(ROT, 0, anim);
        break;
      case 'ArrowRight':
        void c?.rotate(-ROT, 0, anim);
        break;
      case 'ArrowUp':
        void c?.rotate(0, -TILT, anim);
        break;
      case 'ArrowDown':
        void c?.rotate(0, TILT, anim);
        break;
      case '+':
      case '=':
        void c?.dolly(0.5, anim);
        break;
      case '-':
      case '_':
        void c?.dolly(-0.5, anim);
        break;
      case 'f':
      case 'F':
      case 'Home':
        onFrame();
        user = false;
        break;
      default:
        handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
    if (user) onUserControl();
  };

  const fallback = (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-y-auto p-4">
      {entry ? (
        <div className="w-full max-w-md">
          <PartLocator part={entry.part} tone={tone} />
        </div>
      ) : null}
      <p role="status" className="text-body-sm text-text-mid">
        3D view unavailable on this device. The location is shown in 2D.
      </p>
    </div>
  );

  return (
    <div
      className="q-dtclib-stage relative size-full overflow-hidden bg-void"
      role="group"
      aria-roledescription="3D view"
      aria-label={label}
      aria-describedby="dtclib-stage-help"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <StageBoundary fallback={fallback}>
        <Suspense fallback={<StageLoading />}>
          <PartCanvas
            part={part}
            effects={effects}
            tone={tone}
            model={model}
            xray={xray}
            turntable={turntable}
            frameSeq={frameSeq}
            reduced={reduced}
            arEl={arEl}
            onControls={onControls}
            onModelStatus={onModelStatus}
            onUserControl={onUserControl}
          />
        </Suspense>
      </StageBoundary>
      <div ref={setArEl} aria-hidden="true" className="pointer-events-none absolute inset-0 z-(--z-annotation) overflow-hidden" />
      <p id="dtclib-stage-help" className="sr-only">
        Arrow keys rotate the view, plus and minus zoom, F frames the part.
      </p>
    </div>
  );
}
