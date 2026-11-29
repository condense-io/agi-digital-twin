/** Polite screen-reader announcements: the RCA result being revealed and the active resolution path changing. */
import { useEffect, useRef, useState } from 'react';
import type { RcaResult, ResolutionPath } from '@/story/contracts';
import { RESOLUTION_WORD } from '@/pages/twin/story/vocab';
import { countWord } from '../derive';

export function Announcer({ rca, active }: { rca: RcaResult | null; active: ResolutionPath | null }) {
  const [message, setMessage] = useState('');
  const prevRca = useRef(rca);
  const prevActive = useRef(active);
  useEffect(() => {
    if (rca && !prevRca.current) {
      const top = rca.causes[0];
      setMessage(`Root-cause analysis ready: ${countWord(rca.causes.length)} causes ranked.${top ? ` Most likely: ${top.title}.` : ''}`);
    } else if (active && prevActive.current && active !== prevActive.current) {
      setMessage(`Active resolution path: ${RESOLUTION_WORD[active]}.`);
    }
    prevRca.current = rca;
    prevActive.current = active;
  }, [rca, active]);
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {message}
    </p>
  );
}
