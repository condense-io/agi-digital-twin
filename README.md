<p align="center"><img src=".github/assets/header.svg" alt="Quantara, Team Quantara: a sensor-level digital twin of a connected EV" width="100%"></p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white">
  <img alt="Three.js and React Three Fiber" src="https://img.shields.io/badge/Three.js-React%20Three%20Fiber-000000?logo=threedotjs&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-5-6E9F18?logo=vitest&logoColor=white">
  <img alt="tests: passing" src="https://img.shields.io/badge/tests-passing-3FD8E0">
</p>

# Quantara

**Team Quantara.** QUANTARA is a web application that runs a sensor-level digital twin of a connected electric vehicle. A physics model predicts what every sensor should read; the twin compares those predictions with the incoming measurements, flags disagreement, isolates the faulty channel and substitutes its own estimate.

Everything runs in the browser. A vehicle simulation generates 45 sensor channels from a scenario script, injects faults on request, and streams the result over an in-process, MQTT-style message bus to the twin. The interface renders a physical car and its twin as two overlaid 3D models, so a divergence is visible as well as listed. An optional read-only API lets the twin follow a live vehicle instead of the simulation.

![Twin view during a wheel-speed fault](.github/assets/screens/twin.webp)

## Highlights

- **Digital twin.** A physical car and a twin "ghost" car are rendered side by side or overlaid, so the difference between measurement and estimate is visible in the scene.
- **45 simulated channels.** Each channel is checked against physical ranges and cross-checked against related channels (for example wheel speeds against vehicle speed).
- **Fault scenarios with measured detection times.** A catalogue of 16 fault modes (zero output, stuck, dropout and others) can be injected on any channel; nine scripted scenarios exercise them, and detection times are measured in the test suite.
- **Camera director and cabin view.** An automatic camera frames the channel that matters, with a manual lock and an interior view.
- **Live mode.** The twin can follow a live vehicle through a read-only API, with the model filling the gaps between samples and checking each new one.
- **Landing page.** A time-driven 3D story built on pre-baked motion clips, so the page replays deterministically.

## Screenshots

![Landing page hero](.github/assets/screens/landing.webp)

## Architecture

```mermaid
flowchart LR
  SC[Scenario script] --> VP[Vehicle physics<br/>1 kHz ride model]
  VP --> SF[Sensors and fault injection]
  SF --> BUS[MQTT-style bus]
  BUS --> TW[Twin<br/>validation, cross-checks,<br/>rules, diagnosis]
  TW --> UI[UI<br/>R3F scene, HUD, panels]

  PG[(Postgres)] --> API[Read-only API]
  API -.optional live path.-> BUS
```

The simulation runs in a Web Worker (`src/sim`). The live path replaces the simulated source with data mapped from the read-only API; the twin and the UI do not change.

## Tech stack

| Area | Technology |
| --- | --- |
| UI | React 19, TanStack Router, Tailwind CSS 4 |
| 3D | Three.js, React Three Fiber, drei, postprocessing |
| Motion | GSAP, Lenis |
| Charts | uPlot |
| State | Zustand |
| Language and build | TypeScript, Vite |
| Tests | Vitest |
| Live data (optional) | Node `pg` behind a read-only API, served by a Vite plugin |

## Project structure

```
.
├── index.html            App entry document
├── public/               Static assets: 3D model, baked landing clips, favicon
├── scripts/              Landing-clip bake and simulation benchmark
├── server/               Read-only live API, database access, bundle secret check
├── src/
│   ├── app/              App shell, router, brand constants
│   ├── core/             Vehicle physics, sensors, twin, rules, scenarios
│   │   └── live/         Models and diagnostics for live vehicle data
│   ├── data/live/        API client, polling, validation, mapping
│   ├── pages/            Landing and twin pages
│   ├── sim/              Simulation worker and its protocol
│   ├── styles/           Global styles and design tokens
│   ├── three/            R3F scenes: car rig, environment, landing, twin
│   └── ui/               Shared panels, primitives, icons, tokens
├── test/                 Vitest suites and fixtures
├── vite.config.ts
└── vitest.config.ts
```

## Getting started

Requires Node.js 22 or newer and pnpm 11 (run `corepack enable` once to get the pinned pnpm).

```sh
pnpm install
pnpm dev            # http://localhost:5173
```

The app works with synthetic data and needs no configuration.

**Optional live data.** Copy `.env.example` to `.env.local` and set `DATABASE_URL` to a connection string for a **read-only** database role. It is read on the server only and never reaches the browser bundle.

```sh
pnpm test           # run the test suite
pnpm build          # typecheck, production build, bundle secret scan
pnpm bake:landing   # regenerate the landing page motion clips
```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` | Start the Vite dev server (also serves `/api/*` when `DATABASE_URL` is set) |
| `pnpm build` | Typecheck, build, then run the bundle secret scan |
| `pnpm check:bundle` | Run only the bundle secret scan |
| `pnpm preview` | Serve the production build locally |
| `pnpm typecheck` | Run `tsc --noEmit` |
| `pnpm test` | Run all tests once |
| `pnpm test:watch` | Run tests in watch mode |
| `pnpm bake:landing` | Re-simulate and write the landing clips to `public/landing/clips` |

## Data and security

- All vehicle data in the default mode is **synthetic**; the interface labels it as such.
- The optional live API is **read-only**: it exposes `GET` endpoints, and the recommended database role has no write privileges.
- **Secrets are never shipped.** After every build, a secret scan (`pnpm check:bundle`) fails the build if the output contains credentials or connection strings.
- Never commit `.env.local`. Only `.env.example`, which holds placeholders, belongs in version control.

## Credits

- **3D model.** "Car Concept" by Eric Chadwick, (c) 2024 Darmstadt Graphics Group GmbH, licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), from the Khronos glTF-Sample-Assets repository; based on "FREE Concept Car 004" (CC0) by Unity Fan. Modified by QUANTARA: logos removed, licence plate replaced, wheels and steering wheel set straight, hierarchy restructured, lamps split left/right, compressed.
- **Fonts.** Inter and IBM Plex Mono, both under the SIL Open Font License 1.1, via Fontsource.

## Team

Built by **Team Quantara**.

<p align="center"><img src=".github/assets/footer.svg" alt="Team Quantara" width="100%"></p>

## Backend

The connected-vehicle backend (edge simulator and rules, stream stages, cloud services, secured gateway) lives in [`backend/`](backend/README.md), one folder per Condense application, with its own tests. Branches: `feat/backend` (everything), `feat/backend-core|ingest|stream|services|ops` (one service each).
