# Quantara backend

Edge-first connected-vehicle protection for Configure 2026 (Condense x Bosch MPS). **All data is synthetic**; the edge refuses any vehicle not flagged `sim: true` (`SANDBOX=1`).

The vehicle decides first (fixed, unit-tested rules and a DTC library). The cloud model is called only when the edge says it cannot decide, and every model answer is validated against a closed vocabulary and flagged `source: llm|fallback`, never silent.

## Layout (one folder per Condense application)

| Folder | Condense app | What it does | Tests |
|---|---|---|---|
| `core/` | library | topic registry, bus, config, signing helpers | 9 |
| `ingest/` | quantara-ingest | edge simulator, rules, DTC library, security isolation | 58 |
| `stream/` | quantara-stream | validate + enrich stages | 17 |
| `services/` | quantara-services | RCA, twin, route, OTA (selected by `ROLE`), model-driven fleet planner | 51 |
| `ops/` | quantara-ops | sink + secured gateway (JWT, HMAC, replay guard), audit chain, replay, plans API | 38 |

Each folder is also published as its own repo (`abhinavships/quantara-*`) because Condense builds from a repo root. Run a service's tests:

```bash
cd backend/<service> && PYTHONPATH=../core:. python -m pytest -q    # Python 3.12
```

## Pipeline

`ingest -> raw.* -> stream-validate/enrich -> vss.enriched / cloud.events -> svc-rca / svc-twin / svc-route / svc-ota -> ops (sink + gateway + DB)`.
Kafka topics use the `quantara_` prefix (7 physical topics, 20 logical, consumer groups `quantara_cg-*`).

## For the UI

The frontend reads telemetry from the same database the ops sink writes (`server/`), and the control plane (incidents, plans, notifications, replay, consent) from the ops gateway. Start with [`ops/docs/HANDOFF.md`](ops/docs/HANDOFF.md), then `ops/docs/API.md`.

## Secrets

Never committed. Condense node forms hold them (`KAFKA_SASL_PASSWORD`, `OPS_USERS`, `OPS_JWT_SECRET`, `DATABASE_URL`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `SIGNING_KEY`); local runs use a gitignored `.env` (see `ops/.env.example`).

## Known limits

- The cloud model is Groq (`GROQ_API_KEY`, default `openai/gpt-oss-120b`, then `-20b`), with Gemini (`GEMINI_API_KEY`) as fallback. With no working key, plans and triage are flagged `fallback` with the reason in `error`.
- Not built: durability/fatigue twin, regional calibration, signed patch builder, replay player UI.
