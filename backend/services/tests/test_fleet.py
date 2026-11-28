import json

from svc.fleet import SOC, FleetService

GOOD = {"summary": "Detour adds 60 km", "risk": {"level": 4, "forecast": "V1 stranded"}, "actions": [
    {"type": "reroute_via_station", "vehicle": "V1", "station": "S1", "priority": 1, "message": "Charge at S1 first", "reason": "low soc"},
    {"type": "reroute_via_station", "vehicle": "GHOST", "station": "S1", "priority": 2},      # unknown vehicle -> dropped
    {"type": "charge_first", "vehicle": "V2", "station": "NOPE", "priority": 2},               # unknown station -> dropped
    {"type": "launch_missiles", "vehicle": "V1"},                                              # not in vocabulary -> dropped
    {"type": "targeted_recall", "vehicles": ["V1", "V2", "X"], "priority": 3, "message": "recall"}]}


def svc(reply=None, key="k"):
    post = (lambda *a: {"candidates": [{"content": {"parts": [{"text": json.dumps(reply)}]}}]}) if reply is not None else (lambda *a: 1 / 0)
    s = FleetService(env={"GEMINI_API_KEY": key}, post=post, clock=lambda: 1000.0)
    s.process("vss.enriched", {"vehicle_id": "V1", "vss": {SOC: 0.12, "Vehicle.Speed": 80}, "position": [1, 1]})
    s.process("vss.enriched", {"vehicle_id": "V2", "vss": {SOC: 0.7}, "position": [2, 2]})
    s.process("cloud.fleet", {"kind": "feeds", "grid": {"stations": [{"id": "S1", "online": True, "lat": 1, "lon": 1}]}})
    return s


SIT = {"scenario": "situation", "id": "p1", "text": "highway closed, +60 km, +800 m climb", "params": {"extra_km": 60}}


def test_model_plan_validated_against_real_fleet():
    out = svc(GOOD).process("control.inject", SIT)
    plan = out[0][1]
    assert plan["source"] == "llm" and [a["type"] for a in plan["actions"]] == ["reroute_via_station", "targeted_recall"]
    assert plan["actions"][1]["vehicles"] == ["V1", "V2"] and plan["actions"][1]["needs_approval"]
    notes = [m for t, m, _ in out if t == "notify.out"]
    assert len(notes) == 1 and notes[0]["vehicle_id"] == "V1" and notes[0]["station"] == "S1"


def test_no_key_or_model_error_is_flagged_fallback():
    for s in (svc(GOOD, key=""), svc(None)):
        plan = s.process("control.inject", SIT)[0][1]
        assert plan["source"] == "fallback" and plan["error"] and plan["actions"][0]["vehicle"] == "V1"


def test_same_situation_is_planned_once():
    s = svc(GOOD)
    assert s.process("control.inject", SIT) and not s.process("control.inject", SIT)


def test_other_injects_ignored():
    assert svc(GOOD).process("control.inject", {"scenario": "breakdown"}) == []
