"""Fleet planner: the cloud MODEL solves situations nobody scripted (highway closure, parts shortage, warranty risk, recalls, patches...).
There is no per-scenario code. A situation is free text + optional numbers; this service hands the model a live snapshot of the
fleet (SoC, position, active incidents with triage, stations) and a closed action vocabulary, validates the answer against the real
vehicles/stations, and publishes a PROPOSED plan plus driver notifications. The edge stays rule-based; nothing here sends commands."""
import json
import os
import time

from . import brain
from .brain import _post

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
SOC = "Vehicle.Powertrain.TractionBattery.StateOfCharge.Current"
ACTIONS = ("notify_driver", "reroute_via_station", "charge_first", "priority_service", "defer_service",
           "targeted_recall", "patch_proposal", "alert_quality_team", "fleet_watch")
NEEDS_APPROVAL = {"targeted_recall", "patch_proposal", "alert_quality_team"}
PROMPT = """You are the cloud planner of a connected-EV protection platform (SYNTHETIC fleet). The vehicle edge already handles
safety with fixed rules; you plan the wider response. Think about the real consequences (range, safety, queues, cost) and act per vehicle.
SITUATION: {situation}
PARAMS: {params}
FLEET SNAPSHOT (soc 0..1, pos [lat,lon], incident = latest triage): {fleet}
STATIONS: {stations}
Reply ONLY with JSON:
{{"summary": "<=300 chars", "risk": {{"level": 1-5, "forecast": "<=240 chars, e.g. who gets stranded / warranty exposure"}},
 "actions": [{{"type": one of {actions}, "vehicle": "<id or null>", "vehicles": ["<ids>"] (for recall/alert/patch), "station": "<station id or null>",
 "priority": <int, 1 = first>, "message": "<=140 chars to the driver or team", "reason": "<=160 chars"}}]}}
Use only vehicle and station ids from the data. Prefer protecting safety-critical and stranded-risk vehicles first. Max 20 actions; keep messages short."""


class FleetService:
    def __init__(self, env=os.environ, post=_post, clock=time.time):
        self.env, self.post, self.clock = env, post, clock
        self.veh, self.triage, self.stations, self.seen = {}, {}, [], set()
        self.stats = {"plans": 0, "llm": 0, "fallback": 0}

    # ---- live state ----
    def process(self, topic, m):
        k = m.get("kind")
        if topic == "vss.enriched":
            v = m.get("vss") or {}
            if m.get("vehicle_id") and SOC in v:
                self.veh[m["vehicle_id"]] = {"soc": round(v[SOC], 2), "pos": m.get("position"), "speed": round(v.get("Vehicle.Speed", 0))}
            return []
        if topic == "cloud.rca" and k == "rca":
            t = m.get("triage") or {}
            self.triage[m.get("vehicle_id")] = {"cause": m.get("top"), "severity": t.get("severity"), "disposition": t.get("disposition"),
                                                "part": t.get("part"), "drivable": t.get("drivable")}
            return []
        if topic == "cloud.fleet" and k == "feeds":
            self.stations = (m.get("grid") or {}).get("stations", []); return []
        if topic == "control.inject" and m.get("scenario") == "situation":
            key = m.get("id") or (m.get("text"), m.get("ts"))
            if key in self.seen: return []
            self.seen.add(key); return self.plan(m)
        return []

    def snapshot(self, limit=30):
        rows = [{"id": v, **s, **({"incident": self.triage[v]} if v in self.triage else {})} for v, s in self.veh.items()]
        rows.sort(key=lambda r: (0 if "incident" in r else 1, r["soc"]))
        socs = [r["soc"] for r in rows] or [0]
        return {"vehicles": len(rows), "mean_soc": round(sum(socs) / len(socs), 2), "low_soc_lt_25": sum(1 for s in socs if s < 0.25),
                "with_incidents": len(self.triage), "rows": rows[:limit]}

    # ---- planning ----
    def plan(self, m):
        snap, text, params = self.snapshot(), str(m.get("text", ""))[:600], m.get("params") or {}
        st = [{"id": s.get("id"), "online": s.get("online"), "pos": [s.get("lat"), s.get("lon")]} for s in self.stations][:30]
        out = {"kind": "plan", "id": m.get("id") or f"plan-{int(self.clock())}", "ts": self.clock(), "situation": text, "params": params,
               "fleet": {k: v for k, v in snap.items() if k != "rows"}}
        key = self.env.get("GEMINI_API_KEY", "").strip()
        try:
            if not key: raise RuntimeError("no GEMINI_API_KEY")
            body = {"contents": [{"parts": [{"text": PROMPT.format(situation=text, params=json.dumps(params)[:800], actions=", ".join(ACTIONS),
                    fleet=json.dumps(snap, default=str)[:14000], stations=json.dumps(st))}]}],
                    "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "maxOutputTokens": 3500}}
            model, r = brain.call_model(self.env, self.post, key, body, float(self.env.get("GEMINI_PLAN_TIMEOUT_S", "75")))
            txt = r["candidates"][0]["content"]["parts"][0]["text"].strip().removeprefix("```json").removesuffix("```")
            out.update(source="llm", model=model, **self.validate(json.loads(txt)))
            self.stats["llm"] += 1
        except Exception as e:
            out.update(source="fallback", error=f"{type(e).__name__}: {str(e)[:140]}", **self.fallback(snap))
            self.stats["fallback"] += 1
        self.stats["plans"] += 1
        res = [("cloud.fleet", out, None)]
        for a in out["actions"]:
            if a["type"] in ("notify_driver", "reroute_via_station", "charge_first", "priority_service", "defer_service") and a.get("vehicle"):
                res.append(("notify.out", {"kind": "notification", "vehicle_id": a["vehicle"], "channel": "cluster", "plan_id": out["id"],
                                           "action": a["type"], "message": a.get("message", ""), "station": a.get("station"), "ts": out["ts"]}, a["vehicle"]))
        return res

    def validate(self, j):
        vids, sids, acts = set(self.veh), {s.get("id") for s in self.stations}, []
        for a in (j.get("actions") or [])[:20]:
            t = a.get("type")
            if t not in ACTIONS: continue
            v = a.get("vehicle") if a.get("vehicle") in vids else None
            vs = [x for x in (a.get("vehicles") or []) if x in vids][:200]
            if t in ("notify_driver", "reroute_via_station", "charge_first", "priority_service", "defer_service") and not v: continue
            if t in ("targeted_recall",) and not (vs or v): continue
            st = a.get("station") if a.get("station") in sids else None
            if t in ("reroute_via_station", "charge_first") and not st: continue
            try: pr = int(a.get("priority") or 5)
            except (TypeError, ValueError): pr = 5
            acts.append({"type": t, "vehicle": v, "vehicles": vs, "station": st, "priority": pr, "message": str(a.get("message", ""))[:140],
                         "reason": str(a.get("reason", ""))[:160], "needs_approval": t in NEEDS_APPROVAL})
        acts.sort(key=lambda a: a["priority"])
        risk = j.get("risk") or {}
        lvl = risk.get("level")
        return {"summary": str(j.get("summary", ""))[:300], "actions": acts,
                "risk": {"level": lvl if isinstance(lvl, int) and 1 <= lvl <= 5 else 3, "forecast": str(risk.get("forecast", ""))[:240]}}

    def fallback(self, snap):
        """No model: only a flagged low-SoC heads-up. This is a safety net, not the plan."""
        acts = [{"type": "notify_driver", "vehicle": r["id"], "vehicles": [], "station": None, "priority": 3,
                 "message": "Battery low. Plan a charge soon.", "reason": "fallback heuristic", "needs_approval": False}
                for r in snap["rows"] if r["soc"] < 0.2][:20]
        return {"summary": "Model unavailable; low-battery heads-up only.", "actions": acts, "risk": {"level": 3, "forecast": "unassessed"}}
