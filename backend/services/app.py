"""Condense transform entrypoint. ROLE=rca|twin|route|ota (same image, four deployments)."""
import logging
import sys
import time

from quantara_core import config, topics
from quantara_core.bus import get_bus
from svc.ota import OtaService
from svc.fleet import FleetService
from svc.services import RcaService, RouteService, TwinService

logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("svc")
ROLES = {"rca": (RcaService, ["cloud.escalations", "cloud.security", "cloud.ota", "cloud.twin"]),
         "twin": (TwinService, ["cloud.rca"]),
         "route": (RouteService, ["cloud.twin", "cloud.fleet"]),
         "ota": (OtaService, ["cloud.twin", "cloud.ota", "cloud.fleet"]),
         "fleet": (FleetService, ["control.inject", "vss.enriched", "cloud.rca", "cloud.fleet"])}


def build(role):
    if role == "ota":
        return OtaService(config.env("SIGNING_KEY", required=True))
    return ROLES[role][0]()


def main():
    spec = config.env("ROLE", required=True)                  # one role, or several joined by "+" (e.g. twin+fleet) in one process
    roles = spec.split("+")
    stages, bus, T = [build(r) for r in roles], get_bus(), config.topic
    ins = sorted({i for r in roles for i in ROLES[r][1]})
    routes = {i: [st for st, r in zip(stages, roles) if i in ROLES[r][1]] for i in ins}
    log.info("topics: %s", {k: v for k, v in topics.ensure_topics().items() if v != "exists"} or "all exist")
    log.info("starting role=%s prefix=%s in=%s", spec, config.prefix(), ins)
    grp, n, last = config.group(f"svc-{spec.replace('+', '-')}"), 0, time.time()
    while True:
        try:
            for t, _, m in bus.poll(grp, [T(i) for i in ins], max_n=200, timeout=0.5):
                short = t[len(T("")):]
                for stage in routes[short]:
                    for ot, om, key in stage.process(short, m):
                        bus.publish(T(ot), om, key=key); n += 1
            if time.time() - last >= 30:
                last = time.time()
                log.info("out=%d stats=%s bus_ok=%s bus_failed=%s", n, [getattr(st, "stats", {}) for st in stages],
                         getattr(bus, "ok", "-"), getattr(bus, "failed", "-"))
        except Exception:
            log.exception("loop error (continuing)"); time.sleep(1)


if __name__ == "__main__":
    main()
