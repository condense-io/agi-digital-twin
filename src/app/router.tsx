import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router';
import { AppShell } from './AppShell';
// The landing is the entry route and only ~10 kB: import it eagerly so the hero <h1> (the LCP element)
// renders after ONE script download instead of two sequential ones (audit M6). The 3D stage inside it
// still loads lazily after first paint.
import LandingPage from '@/pages/landing/LandingPage';

const rootRoute = createRootRoute({ component: AppShell });

const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: LandingPage,
});

const twinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/twin',
  component: lazyRouteComponent(() => import('@/pages/twin/TwinPage')),
});

// Live fleet view (map, feeds, per-vehicle twin diagnostics); its data comes from the /api/* dev/preview middleware.
const fleetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/fleet',
  component: lazyRouteComponent(() => import('@/pages/fleet/FleetPage')),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([landingRoute, twinRoute, fleetRoute]),
  defaultPreload: 'intent',
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
