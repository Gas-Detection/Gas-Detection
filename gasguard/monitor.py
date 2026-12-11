"""
Real-time monitoring service.

Every reading - from a real device posting to the cloud API or from the
built-in simulator - goes through `process_reading`, which classifies it,
scores it, stores it, and raises alerts. The simulator replays the time-series
dataset for each zone so the dashboard behaves like a live installation.
"""

import json
import logging
import random
import threading
import time
import urllib.request

import pandas as pd

from . import config, database
from .analysis import Analyzer, severity_rank

log = logging.getLogger("gasguard")

ZONE_INDEX = {z["id"]: z for z in config.ZONES}

# A new leak alert for the same zone is only raised after this long,
# unless the severity escalates
ALERT_REPEAT_SECONDS = 120


class MonitoringService:

    def __init__(self):
        self.analyzer = Analyzer()
        self.lock = threading.RLock()
        self.started = False

        data = pd.read_csv(config.DATASET_PATH)
        self.replay = data[config.FEATURES].to_dict("records")
        self.replay_labels = data["Leakage_Status"].tolist()
        self.leak_starts = self._find_leak_starts(self.replay_labels)

        self.zones = {}
        for z in config.ZONES:
            self.zones[z["id"]] = {
                "valve_open": True,
                "last_seen": None,
                "source": None,
                "last_device_ts": None,
                "latest": None,
                "pointer": z["offset"] % len(self.replay),
                "fault": None,
                "forced_leak": False,
                "flagged_faults": set(),
            }

    @staticmethod
    def _find_leak_starts(labels, min_length=10):
        """Indexes where a leakage episode of at least `min_length` rows begins."""
        starts, i = [], 0
        while i < len(labels):
            if labels[i] == 1:
                j = i
                while j < len(labels) and labels[j] == 1:
                    j += 1
                if j - i >= min_length:
                    starts.append(i)
                i = j
            else:
                i += 1
        return starts

    # --------------------------------------------------------------
    # Lifecycle
    # --------------------------------------------------------------

    def start(self):
        with self.lock:
            if self.started:
                return
            self.started = True
        database.init_db()
        self._restore_latest()
        threading.Thread(target=self._maintenance_loop, daemon=True, name="maintenance").start()
        if config.SIMULATION_ENABLED:
            threading.Thread(target=self._simulation_loop, daemon=True, name="simulator").start()
        log.info("Monitoring started (simulation=%s)", config.SIMULATION_ENABLED)

    def _restore_latest(self):
        """Reload each zone's last reading and valve state after a restart."""
        for zone_id, state in self.zones.items():
            rows = database.recent_readings(zone_id, 1)
            if rows:
                state["latest"] = rows[-1]
                state["last_seen"] = rows[-1]["ts"]
                state["source"] = rows[-1]["source"]
            action = database.query_one(
                "SELECT action FROM actions WHERE zone_id = ? AND action IN "
                "('VALVE_CLOSED', 'VALVE_OPENED') ORDER BY ts DESC LIMIT 1",
                (zone_id,),
            )
            state["valve_open"] = not (action and action["action"] == "VALVE_CLOSED")

    def _maintenance_loop(self):
        while True:
            try:
                database.prune(config.RETENTION_DAYS)
            except Exception:
                log.exception("Pruning failed")
            time.sleep(3600)

    # --------------------------------------------------------------
    # Reading pipeline
    # --------------------------------------------------------------

    def process_reading(self, zone_id, values, source="device", ts=None):
        if zone_id not in self.zones:
            raise KeyError(zone_id)
        ts = ts or time.time()
        values = {f: float(values[f]) for f in config.FEATURES}
        result = self.analyzer.evaluate(values)

        database.insert_reading(
            ts, zone_id, values, result["prediction"],
            result["leak_probability"], result["risk_score"],
            result["severity"], source,
        )

        with self.lock:
            state = self.zones[zone_id]
            state["last_seen"] = ts
            state["source"] = source
            if source == "device":
                state["last_device_ts"] = ts
            state["latest"] = {"ts": ts, "zone_id": zone_id, **values, **result, "source": source}

        rows = database.recent_readings(zone_id, 30)
        simulated = source == "simulated"
        self._check_leak_alert(zone_id, result, simulated)
        self._check_equipment_alert(zone_id, rows, ts, simulated)
        return {**result, "zone_id": zone_id, "ts": ts}

    def _check_leak_alert(self, zone_id, result, simulated):
        severity = result["severity"]
        if severity_rank(severity) < severity_rank("HIGH"):
            return
        recent = database.query_one(
            "SELECT severity FROM alerts WHERE zone_id = ? AND type = 'LEAK' "
            "AND ts > ? ORDER BY ts DESC LIMIT 1",
            (zone_id, time.time() - ALERT_REPEAT_SECONDS),
        )
        if recent and severity_rank(recent["severity"]) >= severity_rank(severity):
            return
        zone = ZONE_INDEX[zone_id]
        self.create_alert(
            zone_id, "LEAK", severity,
            f"{severity} gas leak risk - {zone['name']}",
            f"Risk score {result['risk_score']:.0f}/100, leak probability "
            f"{result['leak_probability']:.0f}%. Follow the shutdown recommendation.",
            result["risk_score"], simulated=simulated,
        )

    def _check_equipment_alert(self, zone_id, rows, now, simulated):
        health = self.analyzer.equipment_health(rows, now, now)
        faulty = {s["sensor"]: s for s in health["sensors"] if s["status"] == "FAULT"}
        with self.lock:
            state = self.zones[zone_id]
            new = set(faulty) - state["flagged_faults"]
            state["flagged_faults"] = set(faulty)
        for sensor in new:
            s = faulty[sensor]
            self.create_alert(
                zone_id, "EQUIPMENT", "MODERATE",
                f"Sensor fault - {s['label']} in {ZONE_INDEX[zone_id]['name']}",
                f"{s['issue']}. Readings from this sensor may be unreliable.",
                simulated=simulated,
            )

    def create_alert(self, zone_id, alert_type, severity, title, message, risk_score=None,
                     simulated=False):
        ts = time.time()
        alert_id = database.execute(
            "INSERT INTO alerts (ts, zone_id, type, severity, title, message, risk_score, simulated) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (ts, zone_id, alert_type, severity, title, message, risk_score, int(simulated)),
        )
        alert = {"id": alert_id, "ts": ts, "zone_id": zone_id, "type": alert_type,
                 "severity": severity, "title": title, "message": message,
                 "risk_score": risk_score, "acknowledged": 0, "simulated": int(simulated)}
        prefix = "[GasGuard SIMULATION]" if simulated else "[GasGuard]"
        notify_webhook(f"{prefix} {title}: {message}", alert)
        return alert

    # --------------------------------------------------------------
    # Simulator
    # --------------------------------------------------------------

    def _simulation_loop(self):
        while True:
            started = time.time()
            for zone_id in self.zones:
                try:
                    self._simulate_tick(zone_id)
                except Exception:
                    log.exception("Simulation failed for %s", zone_id)
            time.sleep(max(0.1, config.SIMULATION_INTERVAL - (time.time() - started)))

    def _simulate_tick(self, zone_id):
        with self.lock:
            state = self.zones[zone_id]
            device_ts = state["last_device_ts"]
            if device_ts and time.time() - device_ts < config.DEVICE_PRIORITY_SECONDS:
                return  # a real device is reporting for this zone

            pointer = state["pointer"]
            if state["forced_leak"] and self.replay_labels[pointer] == 0:
                state["forced_leak"] = False  # the requested leak episode has finished
            leak_allowed = state["valve_open"] and (state["forced_leak"] or config.SIMULATION_AUTO_LEAKS)
            if not leak_allowed:
                # Skip leakage episodes: normal operation, or gas supply isolated
                while self.replay_labels[pointer] == 1:
                    pointer = (pointer + 1) % len(self.replay)
            values = dict(self.replay[pointer])
            state["pointer"] = (pointer + 1) % len(self.replay)

            for f in config.FEATURES:
                values[f] = round(values[f] + random.gauss(0, 0.8))

            fault = state["fault"]
            if fault:
                values[fault["sensor"]] = fault["value"]
                fault["ticks"] -= 1
                if fault["ticks"] <= 0:
                    state["fault"] = None

        self.process_reading(zone_id, values, source="simulated")

    def simulate(self, zone_id, action, user_id=None):
        """Demo controls: jump to a leak episode, inject a sensor fault, or reset."""
        with self.lock:
            state = self.zones[zone_id]
            if action == "leak":
                if not state["valve_open"]:
                    raise ValueError("Reopen the gas valve before simulating a leak.")
                after = [s for s in self.leak_starts if s > state["pointer"]]
                state["pointer"] = (after or self.leak_starts)[0]
                state["forced_leak"] = True
            elif action == "fault":
                sensor = random.choice(config.FEATURES)
                current = (state["latest"] or {}).get(sensor, 500)
                state["fault"] = {"sensor": sensor, "value": round(current), "ticks": 45}
            elif action == "normal":
                state["fault"] = None
                state["forced_leak"] = False
                pointer = state["pointer"]
                while self.replay_labels[pointer] == 1:
                    pointer = (pointer + 1) % len(self.replay)
                state["pointer"] = pointer
            else:
                raise ValueError(f"Unknown simulation action: {action}")
        database.execute(
            "INSERT INTO actions (ts, zone_id, action, detail, user_id) VALUES (?, ?, ?, ?, ?)",
            (time.time(), zone_id, "SIMULATE_" + action.upper(), None, user_id),
        )

    # --------------------------------------------------------------
    # Emergency shutdown (valve actuator)
    # --------------------------------------------------------------

    def set_valve(self, zone_id, open_valve, reason="", user_id=None):
        with self.lock:
            self.zones[zone_id]["valve_open"] = open_valve
        action = "VALVE_OPENED" if open_valve else "VALVE_CLOSED"
        database.execute(
            "INSERT INTO actions (ts, zone_id, action, detail, user_id) VALUES (?, ?, ?, ?, ?)",
            (time.time(), zone_id, action, reason, user_id),
        )
        if not open_valve:
            notify_webhook(
                f"[GasGuard] Emergency shutdown: gas valve closed in {ZONE_INDEX[zone_id]['name']}",
                {"zone_id": zone_id, "action": action, "reason": reason},
            )

    # --------------------------------------------------------------
    # Read models for the API
    # --------------------------------------------------------------

    def zone_detail(self, zone_id, history=60):
        now = time.time()
        with self.lock:
            state = self.zones[zone_id]
            latest = dict(state["latest"]) if state["latest"] else None
            valve_open = state["valve_open"]
            source = state["source"]
            last_seen = state["last_seen"]
            fault = dict(state["fault"]) if state["fault"] else None

        rows = database.recent_readings(zone_id, history)
        trends = self.analyzer.trends(rows[-30:])
        health = self.analyzer.equipment_health(rows, last_seen, now)
        detail = {
            **ZONE_INDEX[zone_id],
            "valve_open": valve_open,
            "source": source,
            "online": health["status"] != "OFFLINE",
            "latest": latest,
            "health": health,
            "trends": trends,
            "simulated_fault": fault,
            "recent": [
                {"ts": r["ts"], "risk": r["risk_score"], **{f: r[f] for f in config.FEATURES}}
                for r in rows
            ],
        }
        if latest:
            values = {f: latest[f] for f in config.FEATURES}
            assessment = self.analyzer.assess(values, latest, trends)
            detail["assessment"] = assessment
            detail["recommendation"] = self.analyzer.recommend(assessment, valve_open)
        return detail

    def snapshot(self):
        zones = [self.zone_detail(z["id"]) for z in config.ZONES]
        alerts = database.query(
            "SELECT * FROM alerts WHERE acknowledged = 0 ORDER BY ts DESC LIMIT 20"
        )
        scores = [z["latest"]["risk_score"] for z in zones if z["latest"]]
        worst = max(zones, key=lambda z: z["latest"]["risk_score"] if z["latest"] else -1)
        return {
            "ts": time.time(),
            "zones": zones,
            "open_alerts": alerts,
            "summary": {
                "zones": len(zones),
                "online": sum(z["online"] for z in zones),
                "max_risk": max(scores) if scores else None,
                "worst_zone": worst["id"] if worst.get("latest") else None,
                "worst_severity": worst["latest"]["severity"] if worst.get("latest") else None,
                "sensors_total": len(zones) * len(config.FEATURES),
                "sensors_healthy": sum(
                    s["status"] == "HEALTHY" for z in zones for s in z["health"]["sensors"]
                ),
                "open_alerts": len(alerts),
                "valves_closed": sum(not z["valve_open"] for z in zones),
            },
        }


def notify_webhook(text, payload):
    """Push a notification to an external service (Slack, Discord, ntfy, IFTTT...)."""
    if not config.ALERT_WEBHOOK_URL:
        return

    def send():
        body = json.dumps({"text": text, "content": text, "data": payload}).encode()
        request = urllib.request.Request(
            config.ALERT_WEBHOOK_URL, data=body,
            headers={"Content-Type": "application/json"},
        )
        try:
            urllib.request.urlopen(request, timeout=5)
        except Exception as exc:
            log.warning("Webhook delivery failed: %s", exc)

    threading.Thread(target=send, daemon=True).start()
