#!/usr/bin/env python3
"""Serve the *built* Origami Tesla bundle the way Home Assistant does, for a smoke test without HA.

  /origami_tesla/…          → custom_components/origami_tesla/frontend/   (the bundle, same URL as in HA)
  /origami_tesla_assets/… → asset packs installed with tools/dev-assets.py outside the checkout
  /                      → a test page that loads the bundle with a fake `hass` (trunk + charge port open, cable charging)

Usage:  python3 tools/smoke-server.py [port]       (default 8767)   → open http://127.0.0.1:<port>/
The page exposes `window.card` and `window.setState(entity_id, state)` for scripted checks.
"""
import http.server, re, sys
from pathlib import Path

from dev_config import DOMAIN, FRONTEND, dev_config_dir

ASSETS = (dev_config_dir() / DOMAIN).resolve()
VERSION = re.search(r'VERSION\s*=\s*"([^"]+)"', (FRONTEND.parent / "const.py").read_text()).group(1)
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8767

PAGE = f"""<!doctype html><meta charset="utf-8"><title>origami-tesla-card – built bundle smoke test</title>
<style>body{{margin:0;background:#161718;color:#ccc;font:13px system-ui}} origami-tesla-card{{display:block;width:800px;margin:16px}} ha-card{{display:block}}</style>
<origami-tesla-card></origami-tesla-card>
<p style="margin:16px">bundle: <code>/origami_tesla/origami-tesla-card.js?v={VERSION}</code> — use <code>setState('cover.y_trunk','closed')</code> in the console.</p>
<script type="module">
  import '/origami_tesla/origami-tesla-card.js?v={VERSION}&assets=/origami_tesla_assets/&p=dev';
  const now = () => new Date().toISOString();
  const states = {{}};
  const st = (id, state) => states[id] = {{ entity_id: id, state, attributes: {{}}, last_changed: now(), last_updated: now() }};
  st('cover.y_frunk','closed'); st('cover.y_trunk','open'); st('cover.y_port','open'); st('binary_sensor.y_cable','on');
  st('sensor.y_charging','charging'); st('lock.y','locked');
  const card = document.querySelector('origami-tesla-card');
  const publish = () => card.hass = {{ states: {{ ...states }}, themes: {{ darkMode: true }},
    callService: async (...a) => console.log('callService', a), callWS: async () => [] }};
  card.setConfig({{ type: 'custom:origami-tesla-card', entities: {{ frunk: 'cover.y_frunk', trunk: 'cover.y_trunk',
    charge_port: 'cover.y_port', charge_cable: 'binary_sensor.y_cable', charging: 'sensor.y_charging', lock: 'lock.y' }} }});
  publish();
  window.card = card; window.setState = (id, s) => {{ st(id, s); publish(); }};
</script>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=FRONTEND, **kw)

    def translate_path(self, path):
        path = path.split("?", 1)[0]
        if path.startswith("/origami_tesla_assets/"):
            relative = Path(super().translate_path(path[len("/origami_tesla_assets"):])).relative_to(FRONTEND)
            asset = ASSETS / relative
            if asset.resolve().is_relative_to(ASSETS):
                return str(asset)
            return str(ASSETS / ".missing")
        if path.startswith("/origami_tesla/"):
            return super().translate_path(path[len("/origami_tesla"):])
        return None

    def do_GET(self):
        if self.translate_path(self.path) is None:
            body = PAGE.encode()
            self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()

    def log_message(self, fmt, *args):
        if "404" in fmt % args or "500" in fmt % args: super().log_message(fmt, *args)


if not (FRONTEND / "origami-tesla-card.js").is_file():
    sys.exit("no built bundle – run `npm run build` in card/ first")
if not (ASSETS / "index.json").is_file():
    print("warning: no dev asset pack – run `npm run dev:assets -- pack.zip` (the card will show the no-pack notice)")
print(f"serving {FRONTEND} at http://127.0.0.1:{PORT}/origami_tesla/ and packs at /origami_tesla_assets/  –  test page: http://127.0.0.1:{PORT}/")
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
