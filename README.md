<p align="center"><img src=".github/assets/header.svg" alt="Quantara, Team Quantara: a sensor-level digital twin of a connected EV" width="100%"></p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white">
  <img alt="Three.js and React Three Fiber" src="https://img.shields.io/badge/Three.js-React%20Three%20Fiber-000000?logo=threedotjs&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-5-6E9F18?logo=vitest&logoColor=white">
  <img alt="tests: passing" src="https://img.shields.io/badge/tests-passing-3FD8E0">
</p>

# AGI Digital Twin: the AGI digital twin for connected cars

**AGI: Artificial Generalised Intelligence for cars.** Team Quantara, Configure 2026 (Condense × Bosch).

**Live:** https://quantara-twin.fly.dev (read-only live data from the Condense pipeline; sandbox fleet, no real vehicle is controlled).

A sensor-level digital twin of a connected EV with an **edge model** in the car and a **cloud model** behind Condense. The edge
acts first and locally (derate, isolate, alert); only what it cannot resolve is escalated through Condense to the cloud, which
ranks root causes (Bayesian ranking plus an AI model), checks them on the physics twin and reroutes the car or books service.

### Why "AGI"

The idea is an **AGI (Artificial Generalised Intelligence) digital twin of the connected car**: one twin, with edge
intelligence in the vehicle and a cloud model behind Condense, that handles very different problems instead of one narrow
use case:

- **Breakdown prevention**: the edge spots a developing fault and protects the car before it strands the driver.
- **Remote diagnostics**: freeze frames and scene replays reach the service centre before the car does.
- **Real-time performance optimisation**: drive-cycle and energy advice from the twin.
- **Cyber-attack prevention**: on-car intrusion detection isolates the attacked bus or unit.
- **Real-time OTA updates**: signed, consented, staged rollouts with targeted recalls.
- **Ecosystem intelligence with smart integration**: charging grid, service network, parts and weather feed the fleet decisions.
- **Augmented reality of vehicle conditions**: the physical car and its twin are overlaid in 3D, so a divergence is visible, not just listed.

So we have tried to build the **AGI of the connected car**.

### Demo order (seven problems, one twin)

| # | Problem | Where in the app |
|---|---|---|
| 1 | Inverter overheats | Scenarios → Root-cause analysis → *Inverter overheats after coolant service* |
| 2 | Charging hub offline | Scenarios → Ecosystem optimisation → *Charging hub offline on the corridor* |
| 3 | Drive-cycle optimisation | Scenarios → Digital twin → *Drive-cycle optimisation* |
| 4 | ADAS sensor spoofing | Scenarios → Security → *ADAS sensor spoofing* |
| 5 | Targeted recall | Scenarios → OTA and consent → *Targeted recall of at-risk vehicles* |
| 6 | End-of-line twin baseline | Scenarios → Notification → *End-of-line twin baseline* (if time permits) |
| 7 | Service centre | **Service Center** (job cards, scene replay, DTC library) |

These seven are different kinds of problem altogether, and one digital twin solves all of them. That is why it is an
**AGI digital twin**.

| | |
|---|---|
| ![Live edge → cloud chain on a real vehicle](docs/screenshots/twin-live-edge-cloud.png) | ![Fleet console on OpenStreetMap](docs/screenshots/fleet-console.png) |
| **Live twin**: a fault injected through Condense; the edge detects and acts, the cloud finds the root cause, the twin confirms it. | **Fleet console**: live fleet on OpenStreetMap, incidents, reroutes, on-car warnings, edge → cloud chain per vehicle. |
| ![Root-cause scenario on the twin](docs/screenshots/twin-rca.png) | ![Ecosystem scenario on the map](docs/screenshots/ecosystem-map.png) |
| **Root-cause scenario**: edge self-fix, secured link, cloud RCA, played on the twin. | **Ecosystem optimisation**: parts shortage triaged by safety across six service centres. |
| ![Edge and cloud scenarios](docs/screenshots/scenarios.png) | ![Service Center](docs/screenshots/service-center.png) |
| **Scenarios**: RCA, ecosystem, digital twin, security, OTA, notification. | **Service Center** and DTC library. |

### Demo in two minutes

1. **Scenarios → Root-cause analysis → "Battery over temperature in 41 °C heat"**, press play: the edge acts, the cloud explains.
2. **Live proof**: inject a sandbox fault through the ops gateway (`scripts/inject_gw.py dcdc_fail V022` in quantara-ops),
   then open `/twin?live=V022`. The *Edge and cloud* panel fills within ~10 s: edge detection and local action → cloud root
   cause with probabilities and the model's reasoning → digital-twin confirmation. Fast faults: `dcdc_fail`,
   `contactor_stuck`, `bms_comm_lost`, `battery_degraded`, `obd_dongle`, `tcu_intrusion` (≈5 s); `breakdown` is thermal
   physics and takes ≈4 min.
3. **Fleet map**: the same car is red on the live map; click it for its signals, warnings and the edge → cloud chain.

### Deploy

`fly deploy` (see `fly.toml`, `Dockerfile`): the container builds the app and serves it with the read-only `/api/*`.
It needs `DATABASE_URL` as a secret (use a read-only database role).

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
