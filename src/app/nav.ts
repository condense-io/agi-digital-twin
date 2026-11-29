/**
 * Primary navigation and per-route titles: the single source for the app bar, the phone menu and document titles.
 * The routes themselves are defined in router.tsx.
 */
import { BRAND } from './brand';

/** Real routes only: no disabled "coming soon" items (UI spec §2.2, §6.7). */
export const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/scenarios', label: 'Scenarios' },
  { to: '/twin', label: 'Twin' },
  { to: '/map', label: 'Fleet map' },
  // The DTC library is the Service Center's second option (ServiceModeSwitch), not its own nav item.
  { to: '/service', label: 'Service Center', also: ['/dtc'] },
] as const satisfies readonly { to: string; label: string; also?: readonly string[] }[];

/** True when the nav item owns `path` (its own route, or a sub-page listed in `also`). */
export function navOwns(n: (typeof NAV)[number], path: string): boolean {
  return 'also' in n && (n.also as readonly string[]).includes(path);
}

export const TITLES: Readonly<Record<string, string>> = {
  '/': `${BRAND.app} · AGI digital twin for connected cars`,
  '/scenarios': `Edge and cloud scenarios · ${BRAND.product}`,
  '/twin': `Digital twin · ${BRAND.product}`,
  '/map': `Fleet map · ${BRAND.product}`,
  '/service': `Service Center · ${BRAND.product}`,
  '/dtc': `DTC library · ${BRAND.product}`,
};
