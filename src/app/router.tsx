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

/** The category launcher in front of the twin . */
const scenariosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/scenarios',
  component: lazyRouteComponent(() => import('@/pages/scenarios/ScenariosPage')),
});

/** ?sc=<storyId>&seed=&t=… or ?live=<vehicleId> (parsed and validated by the page itself: urlState.ts, live.tsx). */
const twinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/twin',
  component: lazyRouteComponent(() => import('@/pages/twin/TwinPage')),
});

/** ?scene=<SceneRecord id> opens that stored scene. */
const serviceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/service',
  validateSearch: (s: Record<string, unknown>): { scene?: string } =>
    typeof s.scene === 'string' && /^[a-z0-9][a-z0-9:._-]{0,119}$/i.test(s.scene) ? { scene: s.scene } : {},
  component: lazyRouteComponent(() => import('@/pages/service/ServicePage')),
});

/** ?code=<DTC> opens that code. */
const dtcRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/dtc',
  validateSearch: (s: Record<string, unknown>): { code?: string } => (typeof s.code === 'string' && /^[a-z0-9]{1,8}$/i.test(s.code) ? { code: s.code.toUpperCase() } : {}),
  component: lazyRouteComponent(() => import('@/pages/dtc/DtcPage')),
});

const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/map',
  component: lazyRouteComponent(() => import('@/pages/map/MapPage')),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([landingRoute, scenariosRoute, twinRoute, serviceRoute, dtcRoute, mapRoute]),
  defaultPreload: 'intent',
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
