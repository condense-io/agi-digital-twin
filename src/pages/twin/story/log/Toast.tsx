import { CalendarClock, X } from 'lucide-react';
import { useId } from 'react';
import { Button, cx, Icon, IconButton } from '@/ui/primitives';
import { fmtTime } from '../../format';
import { SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_WORD } from '../vocab';
import type { Toast } from './toasts';
import { AUDIENCE_WORD, CHANNEL_ICON, CHANNEL_WORD, PROACTIVE_WORD } from './words';

/** One notification toast on the stage: channel and audience, the message, time and severity, and "Show in log". */
export function ToastCard(props: { toast: Toast; showInLog: boolean; onDismiss: (id: string, viaKeyboard: boolean) => void; onShowInLog: (eventId: string) => void }) {
  const { toast, showInLog, onDismiss, onShowInLog } = props;
  const titleId = useId();
  return (
    <article
      aria-labelledby={titleId}
      data-proactive={toast.proactive || undefined}
      className={cx('q-notify-toast rounded-surface border bg-surface-overlay p-3 shadow-overlay', toast.proactive ? 'border-accent-line' : 'border-line-strong')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDismiss(toast.id, true);
        }
      }}
    >
      <header className="flex items-start gap-2">
        <span className="mt-0.5 text-text-mid"><Icon icon={CHANNEL_ICON[toast.channel]} /></span>
        <p className="min-w-0 flex-1 text-caption text-text-mid">
          <span className="font-medium text-text-hi">{CHANNEL_WORD[toast.channel]}</span> · {AUDIENCE_WORD[toast.audience]}
        </p>
        <IconButton size="sm" label={`Dismiss notification: ${toast.title}`} icon={<Icon icon={X} />} onClick={(e) => onDismiss(toast.id, e.detail === 0)} />
      </header>
      {toast.proactive && (
        <p className="mt-1.5 inline-flex items-center gap-1 rounded-control border border-accent-line bg-accent-subtle px-2 py-0.5 text-caption font-medium text-text-hi">
          <Icon icon={CalendarClock} /> {PROACTIVE_WORD}
        </p>
      )}
      <p id={titleId} className="mt-1.5 text-body-sm font-medium text-text-hi">{toast.title}</p>
      <p className="mt-0.5 text-caption text-text-mid">{toast.body}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-caption text-text-dim">
          <span className="num">{fmtTime(toast.t)}</span> · <span aria-hidden="true" style={{ color: SEVERITY_COLOR[toast.severity] }}>{SEVERITY_GLYPH[toast.severity]}</span> {SEVERITY_WORD[toast.severity]}
        </p>
        {showInLog && (
          <Button variant="ghost" size="sm" onClick={() => onShowInLog(toast.eventId)}>
            Show in log
          </Button>
        )}
      </div>
    </article>
  );
}
