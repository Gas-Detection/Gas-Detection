import csv
import io
import logging
import os
import time
from datetime import datetime, timedelta
from functools import wraps

from flask import (Flask, Response, flash, jsonify, redirect, render_template,
                   request, session, url_for)
from werkzeug.exceptions import HTTPException

from gasguard import auth, config, database
from gasguard.assistant import SafetyAssistant
from gasguard.auth import current_user, login_required
from gasguard.monitor import ZONE_INDEX, MonitoringService

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

app = Flask(__name__)
app.config.update(
    SECRET_KEY=auth.load_secret_key(),
    SESSION_COOKIE_NAME="gasguard_session",
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=config.SESSION_COOKIE_SECURE,
    PERMANENT_SESSION_LIFETIME=timedelta(days=config.REMEMBER_ME_DAYS),
    MAX_CONTENT_LENGTH=256 * 1024,
)

monitor = MonitoringService()
assistant = SafetyAssistant()

# Start monitoring right away, except in the parent process of Flask's
# debug reloader (the reloaded child starts it instead)
if os.environ.get("FLASK_DEBUG", "false").lower() != "true" or os.environ.get("WERKZEUG_RUN_MAIN"):
    monitor.start()

# Backwards-compatible name used by the original code
FEATURES = config.FEATURES


# Paths reachable without logging in. Devices authenticate with X-API-Key instead.
PUBLIC_ENDPOINTS = {"home", "login", "register", "health", "static", "ingest_reading"}

CONTENT_SECURITY_POLICY = "; ".join([
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com",
    "img-src 'self' data: https://*.tile.openstreetmap.org",
    "connect-src 'self' https://overpass-api.de",
    "font-src 'self' data: https://fonts.gstatic.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])


@app.before_request
def ensure_started():
    monitor.start()


@app.before_request
def protect():
    """Require a login for every non-public endpoint and a CSRF token for every change."""
    if request.endpoint in PUBLIC_ENDPOINTS or request.endpoint is None:
        return None
    if current_user() is None:
        return login_required(lambda: None)()
    auth.check_csrf()
    return None


@app.after_request
def security_headers(response):
    response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()"
    if config.SESSION_COOKIE_SECURE:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if current_user() is not None:
        # Don't let the browser cache pages with live safety data or personal details
        response.headers["Cache-Control"] = "no-store"
    return response


@app.context_processor
def template_globals():
    return {"current_user": current_user(), "csrf_token": auth.csrf_token,
            "allow_registration": config.ALLOW_REGISTRATION,
            "remember_days": int(config.REMEMBER_ME_DAYS)}


@app.errorhandler(HTTPException)
def http_error(exc):
    if request.path.startswith("/api/") or request.path == "/predict" or request.is_json:
        return jsonify({"success": False, "message": exc.description}), exc.code
    if exc.code == 400 and request.endpoint in ("login", "register"):
        flash(exc.description, "error")
        return redirect(request.path)
    return exc


def error(message, status=400):
    return jsonify({"success": False, "message": message}), status


def user_id():
    user = current_user()
    return user["id"] if user else None


def parse_sensor_values(data):
    """Validate and convert the 7 sensor values in a request body."""
    if not data:
        raise ValueError("No sensor data received.")
    values = {}
    for feature in FEATURES:
        if feature not in data:
            raise ValueError(f"Missing sensor value: {feature}")
        try:
            value = float(data[feature])
        except (TypeError, ValueError):
            raise ValueError("Sensor values must be numeric.")
        if not config.ADC_MIN <= value <= config.ADC_MAX:
            raise ValueError(
                f"{feature} must be between {config.ADC_MIN} and {config.ADC_MAX}."
            )
        values[feature] = value
    return values


def require_zone(view):
    @wraps(view)
    def wrapper(zone_id, *args, **kwargs):
        if zone_id not in ZONE_INDEX:
            return error(f"Unknown zone: {zone_id}", 404)
        return view(zone_id, *args, **kwargs)
    return wrapper


# ============================================================
# PAGES
# ============================================================

@app.route("/")
def home():
    return render_template("landing.html", zones=config.ZONES, features=FEATURES,
                           sensor_info=config.SENSOR_INFO)


@app.route("/register", methods=["GET", "POST"])
def register():
    if current_user():
        return redirect(url_for("dashboard"))
    if not config.ALLOW_REGISTRATION:
        flash("Registration is closed. Ask the administrator for an account.", "error")
        return redirect(url_for("login"))

    form = {"name": "", "email": ""}
    if request.method == "POST":
        auth.check_csrf()
        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip()
        password = request.form.get("password", "")
        form = {"name": name, "email": email}
        errors = auth.validate_registration(name, email, password, request.form.get("confirm", ""))
        if not errors and auth.email_taken(email):
            errors.append("An account with this email already exists. Log in instead.")
        if errors:
            for message in errors:
                flash(message, "error")
            return render_template("register.html", form=form), 400
        auth.create_user(name, email, password)
        auth.start_session(auth.authenticate(email, password), remember=False)
        flash(f"Welcome, {name}! Your account has been created.", "success")
        return redirect(url_for("dashboard"))
    return render_template("register.html", form=form)


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user():
        return redirect(url_for("dashboard"))

    email = ""
    if request.method == "POST":
        auth.check_csrf()
        email = request.form.get("email", "").strip()
        password = request.form.get("password", "")
        ip = request.remote_addr or "unknown"

        wait = auth.throttle.locked_for(email, ip)
        if wait:
            flash(f"Too many failed attempts. Try again in {max(1, wait // 60)} minute(s).", "error")
            return render_template("login.html", email=email), 429

        user = auth.authenticate(email, password)
        if user is None:
            auth.throttle.failed(email, ip)
            flash("Incorrect email or password.", "error")
            return render_template("login.html", email=email), 401

        auth.throttle.succeeded(email)
        auth.start_session(user, remember=request.form.get("remember") == "on")
        next_url = auth.safe_next_url(request.args.get("next"))
        return redirect(next_url or url_for("dashboard"))
    return render_template("login.html", email=email)


@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    flash("You have been logged out.", "success")
    return redirect(url_for("login"))


@app.route("/dashboard")
def dashboard():
    return render_template(
        "dashboard.html",
        zones=config.ZONES,
        features=FEATURES,
        sensor_info=config.SENSOR_INFO,
        emergency_number=config.EMERGENCY_NUMBER,
        fire_number=config.FIRE_NUMBER,
        ambulance_number=config.AMBULANCE_NUMBER,
    )


@app.route("/health")
def health():
    if current_user() is None:
        return jsonify({"status": "online"})
    return jsonify({
        "status": "online",
        "model_loaded": True,
        "features": FEATURES,
        "zones": [z["id"] for z in config.ZONES],
        "simulation": config.SIMULATION_ENABLED,
        "ingest_key_required": bool(config.INGEST_API_KEY),
        "webhook_configured": bool(config.ALERT_WEBHOOK_URL),
        "assistant": "online" if assistant.available() else "offline",
        "retention_days": config.RETENTION_DAYS,
    })


# ============================================================
# MANUAL PREDICTION (original feature, now with risk score)
# ============================================================

@app.route("/predict", methods=["POST"])
def predict():
    try:
        values = parse_sensor_values(request.get_json(silent=True))
    except ValueError as exc:
        return error(str(exc))

    result = monitor.analyzer.evaluate(values)
    assessment = monitor.analyzer.assess(values, result)
    recommendation = monitor.analyzer.recommend(assessment)
    leak = result["prediction"] == 1

    return jsonify({
        "success": True,
        **result,
        "result": "Leakage Detected" if leak else "No Leakage Detected",
        "status": "ALERT" if leak else "SAFE",
        "assessment": assessment,
        "recommendation": recommendation,
        "timestamp": datetime.now().strftime("%d %b %Y, %I:%M:%S %p"),
    })


# ============================================================
# REAL-TIME MONITORING
# ============================================================

@app.route("/api/state")
def state():
    return jsonify(monitor.snapshot())


@app.route("/api/zones/<zone_id>")
@require_zone
def zone(zone_id):
    return jsonify(monitor.zone_detail(zone_id))


@app.route("/api/readings", methods=["POST"])
def ingest_reading():
    """Cloud ingestion endpoint for real sensor nodes (ESP32 / Raspberry Pi)."""
    if config.INGEST_API_KEY:
        sent = request.headers.get("X-API-Key", "")
        if not auth.secrets.compare_digest(sent, config.INGEST_API_KEY):
            return error("Invalid or missing API key.", 401)
    elif request.remote_addr not in ("127.0.0.1", "::1"):
        return error("Set INGEST_API_KEY on the server to accept devices over the network.", 403)
    data = request.get_json(silent=True) or {}
    zone_id = data.get("zone_id")
    if zone_id not in ZONE_INDEX:
        return error(f"Unknown or missing zone_id. Valid zones: {', '.join(ZONE_INDEX)}")
    try:
        values = parse_sensor_values(data)
    except ValueError as exc:
        return error(str(exc))
    result = monitor.process_reading(zone_id, values, source="device")
    return jsonify({
        "success": True,
        **result,
        "valve_open": monitor.zones[zone_id]["valve_open"],
    })


# ============================================================
# HISTORY + TRENDS
# ============================================================

def history_window():
    zone_id = request.args.get("zone", config.ZONES[0]["id"])
    if zone_id not in ZONE_INDEX:
        raise ValueError(f"Unknown zone: {zone_id}")
    minutes = min(float(request.args.get("minutes", 60)), config.RETENTION_DAYS * 1440)
    return zone_id, minutes, time.time() - minutes * 60


def downsample(rows, max_points):
    if len(rows) <= max_points:
        return rows
    step = len(rows) / max_points
    return [rows[int(i * step)] for i in range(max_points)] + [rows[-1]]


@app.route("/api/history")
def history():
    try:
        zone_id, minutes, since = history_window()
    except ValueError as exc:
        return error(str(exc))

    rows = database.readings_since(zone_id, since)
    stats = {}
    for f in FEATURES:
        values = [r[f] for r in rows]
        stats[f] = {
            "min": round(min(values), 1) if values else None,
            "avg": round(sum(values) / len(values), 1) if values else None,
            "max": round(max(values), 1) if values else None,
        }

    # Leak episodes: consecutive runs of positive predictions
    episodes, current = [], None
    for r in rows:
        if r["prediction"] == 1:
            if current is None:
                current = {"start": r["ts"], "end": r["ts"], "peak_risk": r["risk_score"],
                           "readings": 0}
            current["end"] = r["ts"]
            current["peak_risk"] = max(current["peak_risk"], r["risk_score"])
            current["readings"] += 1
        elif current:
            episodes.append(current)
            current = None
    if current:
        episodes.append(current)

    severity_counts = {level: 0 for level in ("SAFE", "LOW", "MODERATE", "HIGH", "CRITICAL")}
    for r in rows:
        severity_counts[r["severity"]] += 1

    return jsonify({
        "zone_id": zone_id,
        "minutes": minutes,
        "count": len(rows),
        "readings": downsample(rows, 600),
        "stats": stats,
        "severity_counts": severity_counts,
        "episodes": episodes[-50:],
        "max_risk": max((r["risk_score"] for r in rows), default=None),
        "avg_risk": round(sum(r["risk_score"] for r in rows) / len(rows), 1) if rows else None,
        "trends": monitor.analyzer.trends(downsample(rows, 300)),
    })


@app.route("/api/history/export.csv")
def export_history():
    try:
        zone_id, minutes, since = history_window()
    except ValueError as exc:
        return error(str(exc))
    rows = database.readings_since(zone_id, since)
    buffer = io.StringIO()
    columns = ["timestamp", "zone_id", *FEATURES, "prediction", "leak_probability",
               "risk_score", "severity", "source"]
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for r in rows:
        writer.writerow([datetime.fromtimestamp(r["ts"]).isoformat(timespec="seconds"),
                         *[r[c] for c in columns[1:]]])
    filename = f"gasguard_{zone_id}_{datetime.now():%Y%m%d_%H%M}.csv"
    return Response(buffer.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename={filename}"})


# ============================================================
# ALERTS
# ============================================================

@app.route("/api/alerts")
def alerts():
    limit = min(int(request.args.get("limit", 50)), 500)
    return jsonify(database.query("SELECT * FROM alerts ORDER BY ts DESC LIMIT ?", (limit,)))


@app.route("/api/alerts/<int:alert_id>/ack", methods=["POST"])
def acknowledge_alert(alert_id):
    database.execute(
        "UPDATE alerts SET acknowledged = 1, acknowledged_at = ? WHERE id = ?",
        (time.time(), alert_id),
    )
    return jsonify({"success": True})


@app.route("/api/alerts/ack-all", methods=["POST"])
def acknowledge_all():
    database.execute(
        "UPDATE alerts SET acknowledged = 1, acknowledged_at = ? WHERE acknowledged = 0",
        (time.time(),),
    )
    return jsonify({"success": True})


# ============================================================
# EMERGENCY SHUTDOWN + SIMULATION CONTROLS
# ============================================================

@app.route("/api/zones/<zone_id>/valve", methods=["POST"])
@require_zone
def valve(zone_id):
    data = request.get_json(silent=True) or {}
    open_valve = bool(data.get("open"))
    reason = str(data.get("reason", "Operator action"))[:200]
    monitor.set_valve(zone_id, open_valve, f"{reason} ({current_user()['name']})", user_id())
    return jsonify({"success": True, "valve_open": open_valve})


@app.route("/api/zones/<zone_id>/simulate", methods=["POST"])
@require_zone
def simulate(zone_id):
    action = (request.get_json(silent=True) or {}).get("action")
    try:
        monitor.simulate(zone_id, action, user_id())
    except ValueError as exc:
        return error(str(exc))
    return jsonify({"success": True})


@app.route("/api/actions")
def actions():
    return jsonify(database.query(
        "SELECT a.*, u.name AS user_name FROM actions a LEFT JOIN users u ON u.id = a.user_id "
        "ORDER BY a.ts DESC LIMIT 50"
    ))


# ============================================================
# SOS + CONTACTS
# ============================================================

@app.route("/api/sos", methods=["POST"])
def sos():
    data = request.get_json(silent=True) or {}

    def number(key):
        try:
            return float(data[key]) if data.get(key) is not None else None
        except (TypeError, ValueError):
            return None

    lat, lng, accuracy = number("latitude"), number("longitude"), number("accuracy")
    zone_id = data.get("zone_id") if data.get("zone_id") in ZONE_INDEX else None
    message = str(data.get("message") or "")[:500]

    database.execute(
        "INSERT INTO sos_events (ts, zone_id, latitude, longitude, accuracy, message, user_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (time.time(), zone_id, lat, lng, accuracy, message, user_id()),
    )
    location = (f"https://maps.google.com/?q={lat:.6f},{lng:.6f}"
                if lat is not None and lng is not None else "location unavailable")
    alert = monitor.create_alert(
        zone_id, "SOS", "CRITICAL", f"SOS emergency alert from {current_user()['name']}",
        f"{message or 'Emergency assistance requested.'} Location: {location}",
    )
    return jsonify({
        "success": True,
        "alert": alert,
        "location_url": location if lat is not None else None,
        "contacts": database.query("SELECT * FROM contacts WHERE user_id = ? ORDER BY id",
                                   (user_id(),)),
    })


@app.route("/api/sos")
def sos_history():
    return jsonify(database.query(
        "SELECT s.*, u.name AS user_name FROM sos_events s LEFT JOIN users u ON u.id = s.user_id "
        "ORDER BY s.ts DESC LIMIT 20"
    ))


@app.route("/api/contacts", methods=["GET", "POST"])
def contacts():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        name = str(data.get("name", "")).strip()[:80]
        phone = str(data.get("phone", "")).strip()[:30]
        if not name or not phone:
            return error("Name and phone number are required.")
        database.execute(
            "INSERT INTO contacts (name, phone, relation, user_id) VALUES (?, ?, ?, ?)",
            (name, phone, str(data.get("relation", "")).strip()[:40], user_id()),
        )
    return jsonify(database.query("SELECT * FROM contacts WHERE user_id = ? ORDER BY id",
                                  (user_id(),)))


@app.route("/api/contacts/<int:contact_id>", methods=["DELETE"])
def delete_contact(contact_id):
    database.execute("DELETE FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id()))
    return jsonify({"success": True})


# ============================================================
# AI SAFETY ASSISTANT
# ============================================================

@app.route("/api/chat", methods=["POST"])
def chat():
    data = request.get_json(silent=True) or {}
    try:
        answer = assistant.reply(data.get("messages") or [], monitor.snapshot(),
                                 data.get("zone_id"))
    except ValueError as exc:
        return error(str(exc))
    return jsonify({"success": True, **answer})


# ============================================================
# RUN APPLICATION
# ============================================================

if __name__ == "__main__":
    app.run(
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", 5000)),
        debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true",
        threaded=True,
    )
