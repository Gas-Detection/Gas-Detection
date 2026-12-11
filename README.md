# GasGuard AI - Automated Gas Leakage Detection

A real-time, multi-zone gas leakage monitoring system. Seven MQ gas sensors per
zone are classified by a trained Random Forest model, scored for risk, stored,
analysed for trends and equipment faults, and surfaced on a live dashboard
with alarms, emergency shutdown, SOS, GPS and an AI safety assistant.

## Quick start

```bash
python -m venv venv
venv\Scripts\activate            # Windows  (macOS/Linux: source venv/bin/activate)
pip install -r requirements.txt
python app.py
```

Open http://127.0.0.1:5000 to see the home page, click **Get started** to create
an account (the first account becomes the administrator), and you land on
**Predict Leakage**: enter the 7 sensor readings, or load a sample, and click
**Predict Gas Leakage**.

With no hardware connected, every zone shows a simulated feed of *normal*
readings, so the live dashboard works immediately without false alarms. Use the
**Simulation Controls** on the Zone Monitor tab to trigger a leak or a sensor
fault; alerts they cause are labelled **SIMULATION**.

To retrain the model: `python train_model.py` (reads `dataset/`, writes `model/`).

## Features

| # | Feature | Where it lives |
|---|---------|----------------|
| 1 | Real-Time Gas Leakage Detection | Background simulator / device API → `MonitoringService.process_reading` (`gasguard/monitor.py`); dashboard refreshes every 2 s |
| 2 | AI-Based Gas Leakage Prediction | Random Forest (`model/gas_leakage_random_forest.pkl`) via `Analyzer.classify` |
| 3 | Leakage / No-Leakage Classification | `prediction` + probability on every reading; **Predict Leakage** tab |
| 4 | Gas Concentration Monitoring | Zone Monitor → per-sensor bars with normal range and baseline |
| 5 | Risk Score Generation (0-100) | `Analyzer.risk_score`: 80% leak probability + 20% concentration above normal; a detected leak is never below 50 |
| 6 | Leakage Severity Classification | SAFE 0-19 · LOW 20-39 · MODERATE 40-59 · HIGH 60-79 · CRITICAL 80-100 |
| 7 | Multi-Sensor Monitoring | MQ2, MQ3, MQ5, MQ6, MQ7, MQ8, MQ135 in every zone; live 7-sensor chart |
| 8 | Real-Time Monitoring Dashboard | Overview tab: KPI tiles, zone cards with sparklines, active alerts, activity log |
| 9 | Instant Emergency Alerts | Flashing banner, siren (Web Audio), browser notifications, vibration, optional webhook (`ALERT_WEBHOOK_URL`) |
| 10 | Historical Sensor Data Analysis | History tab: SQLite storage, 15 min-7 day ranges, stats, severity breakdown, leak episodes, CSV export |
| 11 | Gas Concentration Trend Analysis | Linear trend per sensor and for risk (`Analyzer.trends`), with "time to HIGH" projection |
| 12 | AI-Based Risk Assessment | `Analyzer.assess`: top contributing sensors (model importance × deviation), likely gas, hazard type, summary |
| 13 | Emergency Shutdown Recommendation | `Analyzer.recommend` + **Emergency Shutdown** button that closes the zone's gas valve |
| 14 | Multi-Zone Gas Monitoring | Kitchen, Boiler Room, LPG Storage, Laboratory (edit `ZONES` in `gasguard/config.py`) |
| 15 | Equipment Health Monitoring | Equipment tab: offline, stuck, ADC-limit, noisy and drifting sensors; health score per zone; fault alerts |
| 16 | GPS Location Sharing | Emergency tab: browser geolocation, live map (Leaflet + OpenStreetMap), share / copy link |
| 17 | One-Tap SOS Alert | Floating **SOS** button (3 s cancel window): logs the SOS, raises a CRITICAL alert, offers call / SMS / WhatsApp with location |
| 18 | Nearby Emergency Services Finder | Fire stations, hospitals and police from OpenStreetMap (Overpass API) with distance, phone and directions |
| 19 | Cloud-Based Monitoring | `POST /api/readings` ingestion API with API key, ESP32 sketch, `Procfile` for cloud hosting |
| 20 | AI Safety Assistant / Chatbot | AI Assistant tab: Claude with the live zone status as context; offline rule-based mode without an API key |

## Interface

Neon Glass design: frosted-glass cards, neon glow and a drifting aurora backdrop.

- **Three.js** 3D "sensor core" scene on the home, login and register pages (reacts to mouse and scroll)
- **GSAP + ScrollTrigger + SplitText** headline reveals, parallax, 3D card entrances, scroll-scrubbed steps
- **Lenis** smooth scrolling on every page
- **Motion** (Framer Motion's engine for plain JavaScript) spring physics: sliding tab glider, panel transitions,
  modal/toast/banner springs, count-up numbers, magnetic buttons
- 3D tilt cards with a cursor spotlight
- Everything turns off automatically when the device asks for reduced motion

## Security

| Protection | How |
|------------|-----|
| Accounts | Register / login / logout; passwords stored as salted scrypt hashes, never in plain text |
| Password policy | At least 8 characters with letters and numbers; strength meter on the register page |
| Sessions | Signed `HttpOnly`, `SameSite=Lax` cookies; reset on login (no session fixation); expire after 12 h, or 30 days with "Keep me logged in" |
| Access control | Every page and API except the home, login and register pages requires a login; APIs return 401, pages redirect to login |
| CSRF | Every form and every state-changing API call must carry the session's CSRF token |
| Brute force | 5 failed logins per email (20 per IP) lock login for 15 minutes; unknown emails take the same time as wrong passwords |
| Open redirects | `?next=` only accepts paths on this site |
| Headers | Content-Security-Policy, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, HSTS when HTTPS is on, `no-store` on private pages |
| Devices | `POST /api/readings` needs `X-API-Key` when `INGEST_API_KEY` is set; without a key only devices on the same machine are accepted |
| Audit | Valve shutdowns, simulations and SOS alerts record the user who triggered them |
| Privacy | Emergency contacts are private to each user; logging out clears locally stored chat and location |

For production: set `SECRET_KEY`, `SESSION_COOKIE_SECURE=true` (serve over HTTPS),
`INGEST_API_KEY`, and `ALLOW_REGISTRATION=false` once your team has accounts.

## Configuration

Settings can be environment variables or lines in a `.env` file in the project folder
(copy `.env.example`); real environment variables take priority.

All settings are environment variables (see `gasguard/config.py`):

| Variable | Default | Purpose |
|----------|---------|---------|
| `HOST` / `PORT` | `127.0.0.1` / `5000` | Where `python app.py` listens |
| `SIMULATION_ENABLED` | `true` | Replay the dataset for zones without a device |
| `SIMULATION_INTERVAL` | `2` | Seconds between simulated readings |
| `SIMULATION_AUTO_LEAKS` | `false` | `true` makes simulated zones replay leak episodes on their own |
| `SECRET_KEY` | auto | Signs session cookies. If unset, a random key is created in `data/secret_key` |
| `ALLOW_REGISTRATION` | `true` | Set `false` to stop new sign-ups |
| `SESSION_COOKIE_SECURE` | `false` | Set `true` when served over HTTPS |
| `SESSION_HOURS` / `REMEMBER_ME_DAYS` | `12` / `30` | Session lifetimes |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_LOCKOUT_MINUTES` | `5` / `15` | Brute-force protection |
| `INGEST_API_KEY` | *(empty)* | Required `X-API-Key` for `POST /api/readings`. Without it only local devices are accepted. **Set this in production.** |
| `ALERT_WEBHOOK_URL` | *(empty)* | Alerts, shutdowns and SOS are POSTed here (Slack, Discord, ntfy, IFTTT…) |
| `EMERGENCY_NUMBER` / `FIRE_NUMBER` / `AMBULANCE_NUMBER` | `112` / `101` / `108` | Numbers shown on the dashboard and SOS screen |
| `ANTHROPIC_API_KEY` | *(empty)* | Enables Claude for the AI assistant |
| `ASSISTANT_MODEL` | `claude-opus-5` | Claude model for the assistant |
| `RETENTION_DAYS` | `7` | How long sensor history is kept |
| `GASGUARD_DB` | `data/gasguard.db` | SQLite database path |

### AI assistant

With `ANTHROPIC_API_KEY` set, the assistant uses Claude (`claude-opus-5`) and
receives a live snapshot of every zone with each question. The request enables
Anthropic's server-side fallback (`fallbacks="default"`), so a declined request
is retried on a fallback model automatically. Without a key, or if the API is
unreachable, the built-in offline assistant answers from the same live data.

## Connecting real sensors (cloud monitoring)

Each sensor node posts one JSON reading at a time:

```bash
curl -X POST https://your-server/api/readings \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $INGEST_API_KEY" \
  -d '{"zone_id":"Z1","MQ2_Gas":555,"MQ3_Gas":515,"MQ5_Gas":377,"MQ6_LPG":338,"MQ7_CO":666,"MQ8_H2":451,"MQ135_AirQuality":416}'
```

Values are 10-bit ADC readings (0-1023), the same scale as the training data.
The response includes the risk score, severity and `valve_open`, so the node can
act locally. A zone switches from the simulator to the device as soon as the
device reports.

`devices/esp32_gas_node/esp32_gas_node.ino` is a ready-made ESP32 sketch:
it reads the 7 sensors, posts them every 2 s, sounds a buzzer at HIGH/CRITICAL
and drives a gas solenoid valve relay when the dashboard triggers a shutdown.

### Deploying

The `Procfile` runs `gunicorn` with **one worker** (the simulator and alert state
live in-process) and 8 threads. On Render, Railway or Heroku: create a web
service from this repo, set `INGEST_API_KEY` (and optionally the other
variables), and use a persistent disk for `GASGUARD_DB` so history survives
restarts. Browsers only allow GPS and notifications over HTTPS, which these
hosts provide.

## API reference

All endpoints except `/`, `/login`, `/register`, `/health` and `/api/readings`
require a logged-in session; POST/DELETE calls also need the `X-CSRF-Token` header.

| Method | Path | Description |
|--------|------|-------------|
| GET/POST | `/login` · `/register` · POST `/logout` | Authentication |
| GET | `/dashboard` | Dashboard (opens on Predict Leakage) |
| GET | `/api/state` | Live snapshot of all zones + open alerts |
| GET | `/api/zones/<id>` | One zone: latest reading, assessment, recommendation, trends, health |
| POST | `/api/readings` | Device ingestion |
| POST | `/predict` | One-off prediction for 7 sensor values |
| GET | `/api/history?zone=Z1&minutes=60` | History, stats, episodes, trends |
| GET | `/api/history/export.csv?zone=Z1&minutes=60` | CSV export |
| GET | `/api/alerts` · POST `/api/alerts/<id>/ack` · POST `/api/alerts/ack-all` | Alerts |
| POST | `/api/zones/<id>/valve` `{"open": false}` | Emergency shutdown / reopen |
| POST | `/api/zones/<id>/simulate` `{"action": "leak" \| "fault" \| "normal"}` | Demo controls |
| POST | `/api/sos` · GET `/api/sos` | SOS events |
| GET/POST | `/api/contacts` · DELETE `/api/contacts/<id>` | Emergency contacts |
| POST | `/api/chat` | AI safety assistant |
| GET | `/health` | Service status |

## Project layout

```
app.py                  Flask routes, access control, security headers
gasguard/
  auth.py               accounts, password hashing, sessions, CSRF, login lockout
  config.py             settings, zones, sensor metadata
  analysis.py           model wrapper, risk score, assessment, recommendations, trends, health
  monitor.py            real-time pipeline, simulator, alerts, valves
  database.py           SQLite storage
  assistant.py          AI safety assistant (Claude + offline mode)
templates/
  landing.html          public home page
  login.html, register.html
  dashboard.html        dashboard (after login)
static/js/              core (polling, alerts), monitor, history, emergency, assistant, app (prediction)
                        fx.js (shared motion), landing-fx.js, dashboard-fx.js, hero3d.js (3D scene)
static/css/             dashboard.css (Neon Glass design system), public.css
static/vendor/          GSAP + ScrollTrigger + SplitText, Lenis, Motion, Three.js (served locally)
devices/esp32_gas_node/ ESP32 firmware
train_model.py          model training
predict.py              command-line prediction
```

> **Safety note:** this is an educational project. MQ sensors are not certified
> gas detectors; a real installation needs certified detectors and a
> fail-safe shutdown valve.
