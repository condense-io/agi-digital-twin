import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { BRAND } from './brand';
import { IconButton, SourceChip, Tooltip, buttonClass, cx, useDismiss } from '@/ui/primitives';

/** Real routes only: no disabled "coming soon" items (UI spec §2.2, §6.7). */
const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/twin', label: 'Twin' },
] as const;

const TITLES: Record<string, string> = {
  '/': `${BRAND.app} · AGI digital twin for connected cars`,
  '/twin': `Digital twin · ${BRAND.product}`,
};

/** Matches Tailwind's `md` breakpoint: at and above it the nav is inline, below it it lives in the menu. */
const WIDE_NAV = '(min-width: 48rem)';

/** True once the page has scrolled past `px`. Passive listener; React state only changes on crossings. */
function useScrolledPast(px: number, enabled: boolean): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      setPast(window.scrollY > px);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    // First read on the next frame, not synchronously in the effect: reading scrollY while styles are
    // dirty forces the page's first layout early (a 230–460 ms task under CPU throttling).
    raf = requestAnimationFrame(check);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [px, enabled]);
  return enabled && past;
}

const navLink =
  'relative inline-flex h-full items-center px-3 text-body-sm font-medium text-text-mid transition-colors duration-(--dur-fast) hover:text-text-hi ' +
  'aria-[current=page]:text-text-hi after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent after:opacity-0 aria-[current=page]:after:opacity-100';

const menuLink =
  'flex min-h-12 items-center justify-between gap-3 rounded-control px-3 text-title text-text-mid transition-colors duration-(--dur-fast) hover:bg-surface-2 hover:text-text-hi ' +
  'aria-[current=page]:bg-surface-3 aria-[current=page]:text-text-hi aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-accent-line';

export function AppShell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const onLanding = path === '/';
  const [menuOpen, setMenuOpen] = useState(false);
  // Over the hero the header is a soft gradient; once content scrolls beneath it (or the menu is open) it
  // becomes an opaque bar, so headings never collide with the logo and nav (audit H1).
  const scrolled = useScrolledPast(24, onLanding);
  const solid = !onLanding || scrolled || menuOpen;

  // Per-route title + move focus to <main> on client-side navigation (not on first load) for screen readers.
  const firstNav = useRef(true);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = TITLES[path] ?? BRAND.product;
    setMenuOpen(false);
    if (firstNav.current) {
      firstNav.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [path]);

  // Narrow-screen menu: a disclosure (button + panel). Escape closes it and returns focus to the button,
  // Tab stays inside it while open, a press outside closes it, and it closes once the inline nav fits.
  const menuId = useId();
  const menuBtn = useRef<HTMLButtonElement>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useDismiss(menuOpen, closeMenu, menuPanel, menuBtn, { trap: true });
  useEffect(() => {
    if (!menuOpen) return;
    const wide = window.matchMedia(WIDE_NAV);
    const onChange = () => {
      if (wide.matches) setMenuOpen(false);
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, [menuOpen]);

  return (
    <div className="min-h-dvh bg-void text-text-hi">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-(--z-skip) focus:rounded-control focus:bg-surface-2 focus:px-3 focus:py-2 focus:text-body-sm"
      >
        Skip to content
      </a>
      <header
        className={cx(
          'fixed inset-x-0 top-0 z-(--z-chrome) h-14 border-b transition-[background-color,border-color] duration-(--dur-base) ease-standard',
          solid ? 'border-line-subtle bg-base/95 backdrop-blur-md' : 'border-transparent bg-gradient-to-b from-void/80 to-transparent',
        )}
      >
        <div className="flex h-full items-center gap-4 px-(--page-margin) md:gap-8">
          <Link to="/" className="flex shrink-0 items-center gap-2.5 rounded-control" aria-label={`${BRAND.app} home`}>
            <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M16 4 28 16 16 28 4 16Z" fill="none" stroke="var(--color-twin)" strokeWidth="2.4" />
              <circle cx="16" cy="16" r="3.4" fill="var(--color-accent)" />
            </svg>
            <span className="eyebrow">
              <span className="text-text-hi">{BRAND.app}</span>
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden h-full items-center md:flex">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} className={navLink} activeOptions={{ exact: true, includeSearch: false }}>
                {n.label}
              </Link>
            ))}
            {/* Static demo page (not a router route): full page load */}
            <a href="/nexus.html" className={navLink}>Live demo</a>
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <Tooltip content={BRAND.vehicleNote} side="bottom">
              <span className="hidden rounded-control md:inline-flex">
                <SourceChip />
              </span>
            </Tooltip>
            {onLanding ? (
              <Link to="/twin" preload="intent" className={buttonClass('primary', 'md', 'max-md:hidden')}>
                Open the twin
              </Link>
            ) : null}
            <IconButton
              ref={menuBtn}
              label="Menu"
              size="lg"
              variant="ghost"
              aria-expanded={menuOpen}
              aria-controls={menuId}
              onClick={() => setMenuOpen((o) => !o)}
              className="-mr-2 text-text-hi md:hidden"
              icon={<MenuGlyph open={menuOpen} />}
            />
          </div>
        </div>

        <div
          ref={menuPanel}
          id={menuId}
          hidden={!menuOpen}
          className="absolute inset-x-0 top-full max-h-[calc(100dvh-var(--header-h))] overflow-y-auto border-b border-line-strong bg-base shadow-overlay md:hidden"
        >
          <nav aria-label="Primary" className="px-(--page-margin) pt-3">
            <ul className="flex flex-col gap-1">
              {NAV.map((n) => (
                <li key={n.to}>
                  <Link to={n.to} className={menuLink} activeOptions={{ exact: true, includeSearch: false }} onClick={closeMenu}>
                    {n.label}
                  </Link>
                </li>
              ))}
              <li>
                <a href="/nexus.html" className={menuLink}>Live demo</a>
              </li>
            </ul>
          </nav>
          <div className="mt-3 flex flex-col gap-3 border-t border-line-subtle px-(--page-margin) py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SourceChip />
              {onLanding ? (
                <Link to="/twin" preload="intent" className={buttonClass('primary', 'md')} onClick={closeMenu}>
                  Open the twin
                </Link>
              ) : null}
            </div>
            <p className="text-caption text-text-dim">{BRAND.vehicleNote}</p>
          </div>
        </div>
      </header>
      <main id="main" ref={mainRef} tabIndex={-1} className="outline-none">
        <Outlet />
      </main>
    </div>
  );
}

/** Three bars, or a cross while the menu is open. */
function MenuGlyph({ open }: { open: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      {open ? <path d="M5 5l10 10M15 5 5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
    </svg>
  );
}
