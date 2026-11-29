/* Live bridge for nexus.html: the scripted NEXUS demo + the real Condense pipeline.
 *  - reads /api/fleet and /api/events (same read-only API as the twin) every 3 s:
 *    real events go into the "Condense topic stream", OEM timeline and Ops board; the Fleet map shows the real fleet,
 *    stations and route choices.
 *  - after an operator signs in (ops gateway, proxied at /ops), starting a scenario also injects the matching
 *    SANDBOX fault into the real pipeline (clear + inject on a fresh vehicle), signed like scripts/inject_gw.py.
 * Credentials are never stored; the session lives in memory only. */
(() => {
  const L = { fleet: null, events: [], seen: new Set(), since: 0, auth: null, pool: 20 + Math.floor(Math.random() * 60), lastInj: null };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const getJ = async (u) => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };

  /* scripted use case → real sandbox scenario (names from quantara-ops gateway.SCENARIOS); `sit` = free-text situation for the cloud planner */
  const MAP = {
    'RCA-1': 'breakdown', 'RCA-2': 'battery_degraded', 'RCA-3': 'contactor_stuck', 'RCA-4': 'breakdown', 'RCA-5': 'dcdc_fail', 'RCA-6': 'bms_comm_lost',
    'ECO-1': 'grid_outage', 'ECO-2': { sit: 'A crash closes the highway; traffic is diverted onto a mountain road adding 60 km and 800 m of climb', params: { energy_penalty: 0.15, detour_km: 60, climb_m: 800 } },
    'ECO-3': { sit: 'Coolant pump supply delayed 8 weeks, 3000 vehicles waiting, service bays handle 200 a week; triage by safety' },
    'ECO-4': { sit: 'Forecast battery warranty claims by region and batch from current P0A80 trends' },
    'DT-1': 'degradation', 'DT-2': { sit: 'Predict durability and fatigue risk for vehicles with the most rough-road and high-load hours' },
    'DT-3': { sit: 'Propose a regional calibration for hot-climate vehicles based on current battery temperatures', params: { ambient_c: 42 } },
    'SEC-1': 'cyber_flood', 'SEC-2': 'obd_dongle', 'SEC-3': 'ecu_busoff', 'SEC-4': 'tcu_intrusion', 'SEC-5': 'rogue_charger', 'SEC-6': 'adas_spoof',
    'OTA-1': { sit: 'Faulty OTA 3.2 caused false battery warnings after reboot; stage the rollout and flag affected cars' },
    'OTA-2': { sit: 'Test OTA 3.3 on the digital twins of the fleet before release; report predicted regressions' },
    'OTA-3': { sit: 'Targeted recall: contactor batch C-17 may stick closed; find affected cars and propose notifications' },
    'OTA-4': 'cal_tamper', 'NOT-1': 'telemetry_mismatch', 'NOT-2': 'breakdown', 'NOT-3': 'degradation',
  };

  /* ---------- header chip + operator sign-in ---------- */
  const hdr = document.querySelector('header .hgap');
  const chip = document.createElement('span');
  chip.className = 'chip'; chip.style.cursor = 'pointer'; chip.title = 'Live Condense backend: click to sign in and inject real sandbox faults';
  chip.innerHTML = '<span class="dot" id="lvdot" style="background:#5f7590"></span>Condense <b id="lvstat">connecting…</b> · inject <b id="lvinj">off</b>';
  hdr.after(chip);
  const box = document.createElement('form');
  box.style.cssText = 'display:none;position:fixed;top:52px;right:16px;z-index:60;background:#0b1626;border:1px solid #2d4563;border-radius:10px;padding:12px;width:260px;box-shadow:0 10px 30px #0008';
  box.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Ops gateway sign-in</div>
    <div style="font-size:11px;color:#8ba1bd;margin-bottom:8px">Starting a scenario will inject the matching SANDBOX fault into the live Condense pipeline.</div>
    <input name="u" placeholder="username" autocomplete="username" style="width:100%;margin-bottom:6px">
    <input name="p" type="password" placeholder="password" autocomplete="current-password" style="width:100%;margin-bottom:8px">
    <div style="display:flex;gap:6px"><button class="primary" type="submit" style="flex:1">Sign in</button><button type="button" id="lvx">Close</button></div>
    <div id="lverr" style="color:#ff8a98;font-size:11px;margin-top:6px"></div>`;
  document.body.appendChild(box);
  chip.onclick = () => {
    if (L.auth) { L.auth = null; setInj(); return; }
    box.style.display = box.style.display === 'none' ? 'block' : 'none'; box.u.focus();
  };
  box.querySelector('#lvx').onclick = () => (box.style.display = 'none');
  box.onsubmit = async (e) => {
    e.preventDefault(); $('lverr').textContent = '';
    try {
      const r = await fetch('/ops/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: box.u.value, password: box.p.value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || j.error || 'sign-in failed (' + r.status + ')');
      L.auth = { token: j.token, key: j.session_key, role: j.role, user: box.u.value, exp: Date.now() + (j.expires_in || 900) * 1000 };
      box.p.value = ''; box.style.display = 'none'; setInj();
      toast('Signed in as ' + L.auth.user + ' · scenarios now inject into the live pipeline');
    } catch (err) { $('lverr').textContent = err.message; }
  };
  function setInj() {
    $('lvinj').textContent = L.auth ? L.auth.user : 'off';
    $('lvinj').style.color = L.auth ? '#54e6b0' : '';
    chip.title = L.auth ? 'Click to sign out' : 'Click to sign in and inject real sandbox faults';
  }

  /* ---------- signed POST (same contract as scripts/inject_gw.py) ---------- */
  const hexb = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  async function signedPost(path, obj) {
    if (!L.auth || Date.now() > L.auth.exp) { L.auth = null; setInj(); throw new Error('session expired, sign in again'); }
    const body = JSON.stringify(obj), enc = new TextEncoder();
    const ts = String(Math.floor(Date.now() / 1000)), nonce = crypto.randomUUID().replace(/-/g, '');
    const bodyHash = hexb(await crypto.subtle.digest('SHA-256', enc.encode(body)));
    const k = await crypto.subtle.importKey('raw', enc.encode(L.auth.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = hexb(await crypto.subtle.sign('HMAC', k, enc.encode(['POST', path, ts, nonce, bodyHash].join('\n'))));
    const r = await fetch('/ops' + path, { method: 'POST', body, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + L.auth.token, 'x-timestamp': ts, 'x-nonce': nonce, 'x-signature': sig } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { L.auth = null; setInj(); }
    if (!r.ok) throw new Error(j.detail || j.error || path + ' ' + r.status);
    return j;
  }

  async function liveInject(ucId) {
    const m = MAP[ucId]; if (!m || !L.auth) return;
    const vid = 'V' + String(L.pool).padStart(3, '0'); L.pool = L.pool >= 99 ? 20 : L.pool + 1;  // a fresh car each run: an open incident does not re-fire
    try {
      if (typeof m === 'string') {
        await signedPost('/api/inject', { scenario: 'clear', vehicles: [vid] });
        await new Promise((r) => setTimeout(r, 1500));
        await signedPost('/api/inject', { scenario: m, vehicles: [vid] });
        L.lastInj = { uc: ucId, vid, scenario: m, t: Date.now() };
        // breakdown is real thermal physics (dead pump → pack heats → edge escalates at its threshold, ~3 min); diag/cyber faults are near-instant
        toast(`LIVE · ${m} injected on ${vid} via Condense` + (m === 'breakdown' ? ' · pack heating, escalation in ~3 min' : ''));
        tl(`LIVE inject ${m} on ${vid} (sandbox)`, 'warn', vid);
      } else {
        const j = await signedPost('/api/situation', { text: m.sit, params: m.params || {} });
        L.lastInj = { uc: ucId, vid: null, scenario: 'situation', t: Date.now() };
        toast('LIVE · situation sent to the cloud planner (' + (j.id || 'ok') + ')'); tl('LIVE situation: ' + m.sit, 'warn', 'FLEET');
      }
    } catch (e) { toast('Live inject failed: ' + e.message); }
  }

  /* ---------- hooks into the scripted page ---------- */
  const _start = startUC;
  startUC = function (id) { _start(id); liveInject(id); };
  const _rf = renderFleet;
  renderFleet = function () {
    const F = liveFleet();
    if (!F) return _rf();
    const keep = S.fleet; S.fleet = F; try { _rf(); } finally { S.fleet = keep; }
  };
  const _rb = renderBoard;
  renderBoard = function () {
    if (S.board || !L.events.length) return _rb();
    S.board = liveBoard(); try { _rb(); } finally { S.board = null; }
  };

  /* ---------- OpenStreetMap fleet view (Leaflet); falls back to the SVG map if the library cannot load ---------- */
  const OSM = { map: null, layer: null, fitted: false, div: null };
  const loadLeaflet = new Promise((ok, no) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; js.onload = ok; js.onerror = no; document.head.appendChild(js);
  });
  const st = document.createElement('style');
  st.textContent = '#lvmap .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.9) contrast(.9)}#lvmap{background:#070d18;border-radius:8px}#lvmap .leaflet-tooltip{font:600 11px system-ui}';
  document.head.appendChild(st);
  OSM.div = document.createElement('div'); OSM.div.id = 'lvmap';
  OSM.div.style.cssText = 'display:none;width:100%;aspect-ratio:720/384;min-height:320px';
  $('fleet').after(OSM.div);
  function drawOSM() {
    const LF = window.L, d = L.fleet; if (!LF || !d) return false;
    if (!OSM.map) {
      OSM.map = LF.map(OSM.div, { zoomControl: true, attributionControl: true });
      LF.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(OSM.map);
      OSM.layer = LF.layerGroup().addTo(OSM.map);
    }
    OSM.layer.clearLayers();
    const cars = d.vehicles.filter((v) => Array.isArray(v.position));
    const sts = (d.feeds && d.feeds.grid && d.feeds.grid.stations) || [];
    const now = Date.now() / 1000, recent = L.events.filter((e) => now - e.ts < 900);
    const hit = new Set(recent.filter((e) => ['escalation', 'security', 'twin', 'rca', 'route'].includes(e.kind)).map((e) => e.vehicleId));
    sts.forEach((s) => LF.circleMarker([s.lat, s.lon], { radius: 9, color: s.online !== false ? '#54e6b0' : '#ff6b7d', weight: 3, fillColor: '#08111e', fillOpacity: 1 })
      .bindTooltip(`${esc(s.id)} · ${s.ports ?? '?'} ports${s.online === false ? ' · OFFLINE' : ''}`, { permanent: true, direction: 'right', offset: [8, 0] }).addTo(OSM.layer));
    const seenR = new Set();
    recent.filter((e) => e.kind === 'route' && !seenR.has(e.vehicleId) && seenR.add(e.vehicleId)).forEach((e) => {
      const c = cars.find((v) => v.id === e.vehicleId), s = sts.find((x) => x.id === (e.payload.choice || e.payload.nearest || {}).station);
      if (c && s) LF.polyline([c.position, [s.lat, s.lon]], { color: '#45d9ed', weight: 3, dashArray: '6 6' }).addTo(OSM.layer);
    });
    cars.forEach((v) => {
      const soc = v.signals && v.signals.soc != null ? Math.round(v.signals.soc * 100) : null, bad = hit.has(v.id);
      LF.circleMarker(v.position, { radius: bad ? 8 : 5, color: '#04121e', weight: 1.5, fillColor: bad ? '#ff6b7d' : soc != null && soc < 20 ? '#f5b44d' : '#5aa8ff', fillOpacity: 0.95 })
        .bindTooltip(`${esc(v.id)}${soc != null ? ' · ' + soc + ' %' : ''}${bad ? ' · incident' : ''}`, bad ? { permanent: true, direction: 'top' } : {}).addTo(OSM.layer);
    });
    if (!OSM.fitted) {
      const pts = cars.map((v) => v.position).concat(sts.map((s) => [s.lat, s.lon]));
      if (pts.length) { OSM.map.fitBounds(pts, { padding: [24, 24] }); OSM.fitted = true; }
    }
    return true;
  }
  function showOSM(on) {
    if (!on) { OSM.div.style.display = 'none'; return; }
    loadLeaflet.then(() => {
      if (S.view !== 'fleet' || !L.fleet) return;
      $('fleet').style.display = 'none'; OSM.div.style.display = '';
      drawOSM(); OSM.map.invalidateSize();
    }).catch(() => {});      // offline / blocked CDN: the SVG fleet map stays
  }
  const _sv = setView;
  setView = function (v) { _sv(v); showOSM(v === 'fleet'); };

  /* ---------- live fleet map ---------- */
  function liveFleet() {
    const d = L.fleet; if (!d) return null;
    const cars = d.vehicles.filter((v) => Array.isArray(v.position));
    const sts = (d.feeds && d.feeds.grid && d.feeds.grid.stations) || [];
    const pts = cars.map((v) => v.position).concat(sts.map((s) => [s.lat, s.lon]));
    if (!pts.length) return null;
    const la = pts.map((p) => p[0]), lo = pts.map((p) => p[1]);
    const [a0, a1, o0, o1] = [Math.min(...la), Math.max(...la), Math.min(...lo), Math.max(...lo)];
    const P = (lat, lon) => [40 + ((lon - o0) / (o1 - o0 || 1)) * 600, 40 + (1 - (lat - a0) / (a1 - a0 || 1)) * 280];
    const st = Object.fromEntries(sts.map((s) => { const [x, y] = P(s.lat, s.lon); return [s.id, { id: s.id, x, y, on: s.online !== false, n: (s.ports || '?') + ' ports', free: s.ports ?? '?' }]; }));
    const now = Date.now() / 1000, recent = L.events.filter((e) => now - e.ts < 900);
    const hit = new Set(recent.filter((e) => ['escalation', 'twin', 'rca', 'route'].includes(e.kind)).map((e) => e.vehicleId));
    const paths = [], seenR = new Set();
    recent.filter((e) => e.kind === 'route' && !seenR.has(e.vehicleId) && seenR.add(e.vehicleId)).forEach((e) => {
      const c = cars.find((v) => v.id === e.vehicleId), to = st[(e.payload.choice || e.payload.nearest || {}).station];
      if (c && to) paths.push({ pts: [P(...c.position), [to.x, to.y]], c: '#45d9ed', w: 2.5, dash: '6 4' });
    });
    const out = (d.feeds && d.feeds.grid && d.feeds.grid.outage) ? 1 : 0;
    return {
      title: `LIVE FLEET · ${cars.length} vehicles · ${sts.length} stations · ${paths.length} active reroutes (Condense)`, roads: [], zones: [], paths,
      stations: Object.values(st),
      cars: cars.map((v) => { const [x, y] = P(...v.position); const soc = (v.signals && v.signals.soc != null ? v.signals.soc * 100 : 50); return { id: v.id, x, y, soc, flag: hit.has(v.id) ? 'risk' : null, tag: hit.has(v.id) ? 'incident' : '' }; }),
      note: out ? 'Grid outage reported by the feeds snapshot · route optimiser re-planning' : (L.lastInj ? `Last live inject: ${L.lastInj.scenario}${L.lastInj.vid ? ' on ' + L.lastInj.vid : ''} · red = vehicle with an incident in the last 15 min` : 'Real positions from the Condense pipeline · sign in (header) to inject a scenario'),
    };
  }

  /* ---------- live ops board ---------- */
  function liveBoard() {
    const rows = L.events.slice(0, 14).map((e) => {
      const p = e.payload || {};
      const det = e.kind === 'route' ? `→ ${(p.choice || p.nearest || {}).station || '?'} · ${(p.choice || p.nearest || {}).distance_km ?? '?'} km · ${p.reason || ''}`
        : p.text || p.summary || p.attack || p.alert || (p.ids && JSON.stringify(p.ids)) || p.cause || p.top_cause || p.reason || (p.incident && p.incident.reasons) || '';
      return [new Date(e.ts * 1000).toLocaleTimeString(), esc(e.vehicleId || 'fleet'), esc(e.kind || e.topic), esc(String(typeof det === 'object' ? JSON.stringify(det) : det).slice(0, 110))];
    });
    return { title: 'Live incidents · Condense cloud.* topics', sub: 'newest first, from the ops sink', cols: ['Time', 'Vehicle', 'Kind', 'Detail'], rows, badge: ['LIVE', 'ok'] };
  }

  /* ---------- polling ---------- */
  async function poll() {
    try {
      const [f, ev] = await Promise.all([getJ('/api/fleet'), getJ('/api/events?limit=60' + (L.since ? '&since=' + Math.floor(L.since - 5) : ''))]);
      L.fleet = f;
      const age = f.vehicles.length ? f.now - Math.max(...f.vehicles.map((v) => v.ts)) : 1e9;
      $('lvstat').textContent = `live · ${f.vehicles.length} veh · ${age < 60 ? age.toFixed(1) + ' s' : 'stale'}`;
      $('lvdot').style.background = age < 30 ? '#54e6b0' : '#f5b44d';
      const P = L.lastInj;
      if (P && P.vid && !P.done) $('lvstat').textContent += ` · waiting ${P.vid} ${Math.round((Date.now() - P.t) / 1000)} s`;
      const fresh = ev.events.filter((e) => !L.seen.has(e.id)).reverse();   // oldest first so the stream reads top = newest
      fresh.forEach((e) => {
        L.seen.add(e.id); L.since = Math.max(L.since, e.ts);
        pub(e.topic, e.payload, { key: '● ' + (e.vehicleId || 'fleet') });
        const P = L.lastInj;
        if (P && !P.done && e.vehicleId === P.vid && e.ts * 1000 >= P.t) {
          P.done = Math.round((e.ts * 1000 - P.t) / 1000);
          toast(`LIVE · ${P.vid} ${e.kind} arrived from the pipeline ${P.done} s after the inject`);
          tl(`LIVE ${P.scenario} on ${P.vid}: first cloud event after ${P.done} s`, 'info', P.vid);
        }
        if (['route', 'twin', 'rca', 'escalation', 'plan'].includes(e.kind)) tl(`LIVE ${e.kind}${e.vehicleId ? ' · ' + e.vehicleId : ''}`, e.kind === 'escalation' ? 'warn' : 'info', e.vehicleId || 'FLEET');
      });
      L.events = fresh.reverse().concat(L.events).slice(0, 200);
      const v = f.vehicles[Math.floor(Math.random() * f.vehicles.length)];
      if (v && v.signals) pub('vss.enriched', { vehicle_id: v.id, speed: v.signals.speed, soc: v.signals.soc, battTemp: v.signals.battTemp, coolantFlow: v.signals.coolantFlow }, { dim: true, key: '● ' + v.id });
      if (S.view === 'fleet') { if (OSM.div.style.display === 'none') { renderFleet(); showOSM(true); } else drawOSM(); }
      if (S.view === 'board') renderBoard();
    } catch (e) {
      $('lvstat').textContent = 'offline'; $('lvdot').style.background = '#ff6b7d';
    }
  }
  poll(); setInterval(poll, 3000);
})();
