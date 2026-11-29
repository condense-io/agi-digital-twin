"""Cloud brain: the cloud MODEL decides triage for every escalated incident; the edge only runs deterministic rules.
The LLM (Gemini) receives a case file (incident, freeze frame, fleet context, DTC reference table) and returns a structured
decision. Output is validated against closed vocabularies (it can recommend, never act); anything invalid, missing key, timeout or
HTTP error falls back to a plainly-flagged baseline (source="fallback", error recorded) - never silent."""
import json
import os
import urllib.error
import urllib.request

from .rca import CAUSES

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
# Reference knowledge (a lookup table the model reads, not decision logic)
DTC_REF = {
    "P0A80": "EV battery pack degraded/imbalanced; reduced range, limp, no-start. Part: battery pack",
    "P0AA1": "Positive contactor stuck closed; pack cannot disconnect, SAFETY HAZARD (Mach-E recalls). Part: HV contactor",
    "P0AA4": "Negative contactor stuck closed; same hazard. Part: HV contactor",
    "P0A93": "Inverter cooling performance; pump failure, low coolant, air in loop. Part: coolant pump / inverter",
    "P0A94": "DC/DC converter performance; 12V not recharged, car can die while driving (E-GMP ICCU recalls). Part: DC/DC converter",
    "U0111": "Lost communication with BMS/BECM; no drive, no charge; often weak 12V battery. Part: BMS",
    "SEC-OBD": "Diagnostic traffic while driving from unknown OBD-II device",
    "SEC-BUSOFF": "Error-frame spike: ECU forced off bus / impersonation",
    "SEC-TCU": "Telematics unit contacting unknown servers",
    "SEC-CHG": "Charger protocol violation / unsafe requests",
    "SEC-ADAS": "Camera/radar/fusion disagreement not explained by physics"}
DISPOSITION = ("self_fix", "monitor", "service_centre", "roadside_assistance", "patch_fleet", "quality_team_alert")
PART = ("battery_pack", "hv_contactor", "coolant_pump", "inverter", "dcdc_converter", "bms", "obd_port", "can_gateway",
        "tcu", "charge_port", "adas_sensors", "none")
PROMPT = """You are the cloud decision model of a connected-EV protection platform (SYNTHETIC fleet). The vehicle's edge rules already
acted (reduce-only). Decide triage. Reply ONLY with JSON:
{{"cause": one of {causes},
 "severity": 1-5 (5 = safety critical, stop driving),
 "disposition": one of {disp},
 "part": one of {parts},
 "drivable": true/false,
 "driver_message": "<=140 chars, plain language for the instrument cluster",
 "service_note": "<=240 chars for the technician: what to check, parts to bring",
 "fleet_action": "none" | "watch" | "targeted_recall" | "patch_and_notify_quality",
 "rationale": "<=2 sentences why, citing the evidence"}}
DTC reference: {dtcs}
Case: {case}"""


GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS = ("openai/gpt-oss-120b", "openai/gpt-oss-20b")


def _post(url, key, body, timeout):
    h = {"content-type": "application/json", "user-agent": "quantara/0.2"}
    h.update({"authorization": "Bearer " + key} if "groq.com" in url else {"x-goog-api-key": key})
    r = urllib.request.Request(url, json.dumps(body).encode(), h)
    return json.load(urllib.request.urlopen(r, timeout=timeout))


def _to_groq(body, model):
    """Gemini-style request body -> OpenAI-style chat body (JSON mode, low reasoning for latency)."""
    g = body.get("generationConfig", {})
    return {"model": model, "temperature": g.get("temperature", 0.1), "max_tokens": max(g.get("maxOutputTokens", 0), 2500),
            "response_format": {"type": "json_object"}, "reasoning_effort": "low",
            "messages": [{"role": "user", "content": body["contents"][0]["parts"][0]["text"]}]}


def _from_groq(r):
    """OpenAI-style response -> the Gemini shape every caller already parses."""
    return {"candidates": [{"content": {"parts": [{"text": r["choices"][0]["message"]["content"] or ""}]}}]}


def api_key(env):
    """Any configured model provider key (Groq first)."""
    return (env.get("GROQ_API_KEY") or env.get("GEMINI_API_KEY") or "").strip()


MODELS = ("gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash")
_found = []


def _list_models(key):
    """Ask the API which models this key can generateContent with (names retire; hard-coded ids rot). Flash first, newest first."""
    r = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", headers={"x-goog-api-key": key})
    ms = json.load(urllib.request.urlopen(r, timeout=10)).get("models", [])
    ok = [m["name"].split("/")[-1] for m in ms if "generateContent" in m.get("supportedGenerationMethods", [])]
    pick = [n for n in ok if "flash" in n and not any(x in n for x in ("image", "tts", "live", "audio", "lite", "thinking", "exp", "preview-"))]
    return sorted(pick, reverse=True)[:4] or ok[:3]


def call_model(env, post, key, body, timeout, lister=_list_models):
    """GEMINI_MODEL if set, else the default chain, else whatever ListModels reports. Moves on for 404/429/5xx/timeout.
    When every model fails the error lists each attempt so the flagged fallback says why."""
    tried, gk = [], (env.get("GROQ_API_KEY") or "").strip()
    for m in ([env["GROQ_MODEL"]] if env.get("GROQ_MODEL") else GROQ_MODELS) if gk else ():
        try: return m, _from_groq(post(GROQ_URL, gk, _to_groq(body, m), timeout))
        except urllib.error.HTTPError as e:
            if e.code not in (400, 404, 429, 500, 502, 503, 504): raise
            tried.append(f"{m}:{e.code}")
        except (TimeoutError, OSError, KeyError, IndexError) as e: tried.append(f"{m}:{type(e).__name__}")
    if not key or key == gk: raise RuntimeError("all models failed " + " ".join(tried))
    names = [env["GEMINI_MODEL"]] if env.get("GEMINI_MODEL") else (_found or list(MODELS))
    discovered = bool(_found)
    while True:
        for m in names:
            b = json.loads(json.dumps(body))
            if "2.0" not in m: b["generationConfig"]["thinkingConfig"] = {"thinkingBudget": 0}   # fast JSON; thinking models blow the latency budget
            try:
                r = m, post(URL.format(model=m), key, b, timeout)
                if not env.get("GEMINI_MODEL"): _found[:] = [m] + [x for x in names if x != m]
                return r
            except urllib.error.HTTPError as e:
                if e.code not in (404, 429, 500, 502, 503, 504): raise
                tried.append(f"{m}:{e.code}")
            except (TimeoutError, OSError) as e: tried.append(f"{m}:{type(e).__name__}")
        if discovered or env.get("GEMINI_MODEL"): raise RuntimeError("all models failed " + " ".join(tried))
        discovered = True
        try: names = [n for n in lister(key) if n not in names] or names
        except Exception as e: raise RuntimeError("all models failed " + " ".join(tried) + f" list:{type(e).__name__}")


def case_file(rca):
    return {"edge_cause": rca.get("edge_cause"), "reasons": rca.get("reasons"), "evidence": rca.get("evidence"),
            "edge_actions": rca.get("edge_actions"), "security": rca.get("security"), "ambient_c": rca.get("ambient_c"),
            "bayes_top3": (rca.get("hypotheses") or [])[:3], "last_readings": (rca.get("ring") or [{}])[-1],
            "fleet_context": rca.get("fleet_context")}


def validate(j):
    """-> clean dict or raises ValueError. Closed vocabularies only."""
    if str(j.get("cause")) not in CAUSES: raise ValueError("cause not in vocabulary")
    if j.get("disposition") not in DISPOSITION: raise ValueError("bad disposition")
    part = j.get("part", "none")
    if part not in PART: raise ValueError("bad part")
    sev = int(j["severity"])
    if not 1 <= sev <= 5: raise ValueError("severity range")
    return {"cause": j["cause"], "severity": sev, "disposition": j["disposition"], "part": part,
            "drivable": bool(j.get("drivable", True)), "driver_message": str(j.get("driver_message", ""))[:140],
            "service_note": str(j.get("service_note", ""))[:240],
            "fleet_action": j.get("fleet_action") if j.get("fleet_action") in ("none", "watch", "targeted_recall", "patch_and_notify_quality") else "none",
            "rationale": str(j.get("rationale", ""))[:300]}


def fallback(rca, why):
    """Plainly flagged baseline when the model is unavailable: Bayesian top cause, conservative disposition."""
    sec = bool(rca.get("security")); top = rca.get("hypotheses", [{}])[0].get("cause", "unknown")
    return {"source": "fallback", "error": why, "cause": top, "severity": 4 if sec else 3,
            "disposition": "quality_team_alert" if sec else "service_centre", "part": "none", "drivable": not sec,
            "driver_message": "Fault detected. Drive carefully and book service.", "service_note": "Model unavailable; manual triage.",
            "fleet_action": "watch", "rationale": "baseline (no LLM decision)"}


def decide(rca, env=os.environ, post=_post):
    key = api_key(env)
    if not key: return fallback(rca, "no GROQ_API_KEY or GEMINI_API_KEY")
    body = {"contents": [{"parts": [{"text": PROMPT.format(causes=", ".join(CAUSES), disp=", ".join(DISPOSITION),
            parts=", ".join(PART), dtcs=json.dumps(DTC_REF), case=json.dumps(case_file(rca), default=str)[:6000])}]}],
            "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"}}
    try:
        model, out = call_model(env, post, key, body, float(env.get("GEMINI_TIMEOUT_S", "8")))
        txt = out["candidates"][0]["content"]["parts"][0]["text"].strip().removeprefix("```json").removesuffix("```")
        return {"source": "llm", "model": model, **validate(json.loads(txt))}
    except Exception as e:
        return fallback(rca, f"{type(e).__name__}: {str(e)[:120]}")
