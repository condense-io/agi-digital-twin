import { Focus, Rotate3d, ScanEye } from 'lucide-react';
import type { DtcEntry } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import type { CarModelId, VehicleModelStatus } from '@/three/car';
import { Segmented } from '@/ui/panels';
import { Button, cx, Icon, IconButton, Toolbar, Tooltip } from '@/ui/primitives';
import { PART_VIEW } from '../partView';

export interface PartBarProps {
  entry: DtcEntry | null;
  model: CarModelId;
  onModel(m: CarModelId): void;
  modelStatus: VehicleModelStatus;
  xray: boolean;
  onXray(v: boolean): void;
  turntable: boolean;
  onTurntable(v: boolean): void;
  reduced: boolean;
  onFrame(): void;
  compact: boolean;
}

/** Part name and location in words, and the 3D controls: vehicle, X-ray, turntable and frame. */
export function PartBar({ entry, model, onModel, modelStatus, xray, onXray, turntable, onTurntable, reduced, onFrame, compact }: PartBarProps) {
  const concept = model === 'concept';
  const status = concept && modelStatus === 'loading' ? 'Loading the concept coupé…' : concept && modelStatus === 'error' ? "Couldn't load the concept coupé. Showing the Q1." : '';
  const spinning = turntable && !reduced;
  const turn = (
    <Tooltip content="Off while reduced motion is on" disabled={!reduced}>
      {compact ? (
        <IconButton size="sm" label="Turntable" pressed={spinning} disabled={reduced} icon={<Icon icon={Rotate3d} />} onClick={() => onTurntable(!turntable)} />
      ) : (
        <Button size="sm" pressed={spinning} disabled={reduced} onClick={() => onTurntable(!turntable)}>
          <Icon icon={Rotate3d} />
          Turntable
        </Button>
      )}
    </Tooltip>
  );
  return (
    <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-subtle bg-base px-4 py-2">
      <div className={cx('min-w-0 flex-1', compact && 'basis-full')}>
        <p className="text-title-sm text-text-hi">{entry ? PARTS[entry.part].name : 'No part selected'}</p>
        {entry ? <p className="text-caption text-text-mid">{PART_VIEW[entry.part].where}</p> : null}
        <p role="status" className="text-caption text-text-dim">
          {status}
        </p>
      </div>
      <Toolbar label="3D view">
        <Segmented<CarModelId>
          label="Vehicle"
          size={compact ? 'sm' : 'md'}
          value={model}
          onChange={onModel}
          options={[
            { value: 'q1', label: 'Q1 SUV' },
            {
              value: 'concept',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  Concept coupé
                  {concept && modelStatus === 'loading' ? <span role="img" aria-label="loading" className="size-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none" /> : null}
                  {concept && modelStatus === 'error' ? (
                    <span role="img" aria-label="failed to load" className="text-state-alarm">
                      ▲
                    </span>
                  ) : null}
                </span>
              ),
            },
          ]}
        />
        {compact ? (
          <Tooltip content="X-ray">
            <IconButton size="sm" label="X-ray" pressed={xray} icon={<Icon icon={ScanEye} />} onClick={() => onXray(!xray)} />
          </Tooltip>
        ) : (
          <Button size="sm" pressed={xray} onClick={() => onXray(!xray)}>
            <Icon icon={ScanEye} />
            X-ray
          </Button>
        )}
        {turn}
        <IconButton size="sm" label="Frame the part" disabled={!entry} icon={<Icon icon={Focus} />} onClick={onFrame} />
      </Toolbar>
    </div>
  );
}
