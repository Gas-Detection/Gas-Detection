"""
AI analysis layer.

Wraps the trained Random Forest and turns a raw 7-sensor reading into:
  * leakage classification and probability
  * a 0-100 risk score and severity level
  * an explained risk assessment (which sensors drive the risk, likely gas)
  * an emergency shutdown recommendation
  * trend analysis and equipment health checks over recent history
"""

import joblib
import numpy as np
import pandas as pd

from . import config

SEVERITY_LEVELS = ["SAFE", "LOW", "MODERATE", "HIGH", "CRITICAL"]

# Lower bound of each severity band on the 0-100 risk scale
SEVERITY_THRESHOLDS = [
    (80, "CRITICAL"),
    (60, "HIGH"),
    (40, "MODERATE"),
    (20, "LOW"),
    (0, "SAFE"),
]

HIGH_RISK_THRESHOLD = 60


def severity_for(risk_score):
    for lower, level in SEVERITY_THRESHOLDS:
        if risk_score >= lower:
            return level
    return "SAFE"


def severity_rank(level):
    return SEVERITY_LEVELS.index(level)


class Analyzer:

    def __init__(self, model_path=config.MODEL_PATH, dataset_path=config.DATASET_PATH):
        self.model = joblib.load(model_path)
        self.importance = dict(zip(config.FEATURES, self.model.feature_importances_))
        self.baseline = self._build_baseline(dataset_path)

    # --------------------------------------------------------------
    # Baselines learned from the training data
    # --------------------------------------------------------------

    @staticmethod
    def _build_baseline(dataset_path):
        data = pd.read_csv(dataset_path)
        safe = data[data["Leakage_Status"] == 0]
        leak = data[data["Leakage_Status"] == 1]
        baseline = {}
        for f in config.FEATURES:
            baseline[f] = {
                "mean": float(safe[f].mean()),
                "std": float(safe[f].std()),
                "min": float(safe[f].min()),
                "p95": float(safe[f].quantile(0.95)),
                "leak_max": float(leak[f].max()),
                # Typical tick-to-tick change, used to spot noisy sensors
                "step_std": float(data[f].diff().abs().median() + 1),
            }
        return baseline

    # --------------------------------------------------------------
    # Single reading
    # --------------------------------------------------------------

    def classify(self, values):
        row = pd.DataFrame([[values[f] for f in config.FEATURES]], columns=config.FEATURES)
        prediction = int(self.model.predict(row)[0])
        probabilities = self.model.predict_proba(row)[0]
        return prediction, float(probabilities[1])

    def concentration_index(self, values):
        """0-1: how far the worst sensor sits above its normal (95th pct) range."""
        worst = 0.0
        for f in config.FEATURES:
            b = self.baseline[f]
            span = max(b["leak_max"] - b["p95"], 1.0)
            worst = max(worst, (values[f] - b["p95"]) / span)
        return float(np.clip(worst, 0.0, 1.0))

    def risk_score(self, prediction, leak_probability, values):
        score = 80 * leak_probability + 20 * self.concentration_index(values)
        if prediction == 1:
            # A positive classification is never reported below MODERATE
            score = max(score, 50)
        return round(float(np.clip(score, 0, 100)), 1)

    def evaluate(self, values):
        prediction, leak_probability = self.classify(values)
        risk = self.risk_score(prediction, leak_probability, values)
        return {
            "prediction": prediction,
            "leak_probability": round(leak_probability * 100, 2),
            "no_leakage_probability": round((1 - leak_probability) * 100, 2),
            "confidence": round(max(leak_probability, 1 - leak_probability) * 100, 2),
            "risk_score": risk,
            "severity": severity_for(risk),
        }

    def sensor_factors(self, values, trends=None):
        """Per-sensor deviation from baseline, weighted by model importance."""
        factors = []
        for f in config.FEATURES:
            b = self.baseline[f]
            z = (values[f] - b["mean"]) / max(b["std"], 1.0)
            factors.append({
                "sensor": f,
                "label": config.SENSOR_INFO[f]["label"],
                "gas": config.SENSOR_INFO[f]["gas"],
                "hazard": config.SENSOR_INFO[f]["hazard"],
                "value": round(values[f], 1),
                "baseline": round(b["mean"], 1),
                "normal_max": round(b["p95"], 1),
                "deviation_pct": round((values[f] - b["mean"]) / b["mean"] * 100, 1),
                "contribution": round(float(self.importance[f] * max(z, 0)), 4),
                "importance": round(float(self.importance[f]), 4),
                "trend": (trends or {}).get("sensors", {}).get(f, {}).get("direction", "stable"),
            })
        factors.sort(key=lambda x: x["contribution"], reverse=True)
        return factors

    # --------------------------------------------------------------
    # AI risk assessment + shutdown recommendation
    # --------------------------------------------------------------

    def assess(self, values, result, trends=None):
        factors = self.sensor_factors(values, trends)
        elevated = [x for x in factors if x["contribution"] > 0.02 and x["deviation_pct"] > 5]
        primary = elevated[0] if elevated else None
        risk = result["risk_score"]
        severity = result["severity"]

        # Only name a gas when there is actual risk; small deviations in a
        # SAFE reading are normal variation, not evidence of a specific gas
        at_risk = severity != "SAFE" or result["prediction"] == 1
        likely_gas = primary["gas"] if primary and at_risk else None
        hazard = primary["hazard"] if primary and at_risk else None

        parts = [f"Risk {severity} ({risk:.0f}/100) with a leak probability of "
                 f"{result['leak_probability']:.0f}%."]
        listed = ", ".join(
            f"{x['label']} ({x['gas']}) {x['deviation_pct']:+.0f}% vs baseline"
            + (" and rising" if x["trend"] == "rising" else "")
            for x in elevated[:3]
        )
        if elevated and at_risk:
            parts.append(f"Main contributors: {listed}.")
        elif elevated:
            parts.append(f"No leakage pattern detected; normal variation in {listed}.")
        elif result["prediction"] == 1:
            parts.append("No single sensor is far above baseline, but the combined sensor "
                         "pattern matches a leakage condition.")
        else:
            parts.append("All sensors are within their normal operating range.")

        trend_info = (trends or {}).get("risk", {})
        if trend_info.get("minutes_to_high") is not None:
            minutes = trend_info["minutes_to_high"]
            eta = "in under a minute" if minutes < 1 else f"in about {minutes:.0f} min"
            parts.append(f"At the current rate the zone reaches HIGH risk {eta}.")
        elif trend_info.get("direction") == "falling" and risk >= 20:
            parts.append("Risk is falling.")

        if result["prediction"] == 1 and likely_gas:
            parts.append(f"Pattern is consistent with a leak of {likely_gas}.")

        return {
            "risk_score": risk,
            "severity": severity,
            "leak_probability": result["leak_probability"],
            "confidence": result["confidence"],
            "likely_gas": likely_gas,
            "hazard": hazard,
            "summary": " ".join(parts),
            "factors": factors,
            "trend": trend_info,
        }

    @staticmethod
    def recommend(assessment, valve_open=True):
        severity = assessment["severity"]
        hazard = assessment.get("hazard")
        trend = assessment.get("trend") or {}
        soon_high = (trend.get("minutes_to_high") is not None
                     and trend["minutes_to_high"] <= 5)

        if not valve_open:
            return {
                "level": "SHUTDOWN_ACTIVE",
                "title": "Gas supply isolated",
                "reason": "The zone's gas valve is closed. Keep it closed until the area "
                          "has been inspected and gas levels are back to SAFE.",
                "shutdown": False,
                "actions": [
                    "Keep the area ventilated and people out until readings are SAFE.",
                    "Have a qualified technician find and repair the leak.",
                    "Reopen the valve only after an inspection.",
                ],
            }

        if severity == "CRITICAL":
            actions = [
                "Close the main gas valve for this zone now.",
                "Evacuate everyone from the zone and nearby areas.",
                "Do NOT operate switches, phones or anything that can spark inside the zone.",
                "Isolate electrical power from outside the danger area.",
                "Call emergency services from a safe distance.",
            ]
            if hazard == "toxic":
                actions[2] = "Do not re-enter without breathing apparatus - the gas is toxic."
            return {
                "level": "IMMEDIATE_SHUTDOWN",
                "title": "Immediate emergency shutdown",
                "reason": "Gas levels are at a critical level and the leak is highly likely.",
                "shutdown": True,
                "actions": actions,
            }

        if severity == "HIGH":
            return {
                "level": "SHUTDOWN_RECOMMENDED",
                "title": "Emergency shutdown recommended",
                "reason": "The model detects a leakage pattern with high risk.",
                "shutdown": True,
                "actions": [
                    "Shut off the gas supply to this zone.",
                    "Open doors and windows to ventilate; do not use electric fans.",
                    "Remove ignition sources and move people out of the zone.",
                    "Prepare to call emergency services if levels keep rising.",
                ],
            }

        if severity == "MODERATE" or soon_high:
            return {
                "level": "PREPARE",
                "title": "Investigate and prepare to shut down",
                "reason": ("Risk is rising towards HIGH." if soon_high
                           else "Gas levels are above normal."),
                "shutdown": False,
                "actions": [
                    "Check the zone for the smell of gas or hissing sounds.",
                    "Increase ventilation.",
                    "Make sure the shutdown valve and exits are accessible.",
                ],
            }

        return {
            "level": "NONE",
            "title": "No action needed",
            "reason": "Conditions are normal.",
            "shutdown": False,
            "actions": ["Continue normal monitoring."],
        }

    # --------------------------------------------------------------
    # Trends over recent history
    # --------------------------------------------------------------

    def trends(self, rows):
        """Linear trend per sensor and for the risk score over `rows` (oldest first)."""
        result = {"sensors": {}, "risk": {"direction": "stable", "slope_per_min": 0.0,
                                          "minutes_to_high": None}}
        if len(rows) < 5:
            return result

        t = np.array([r["ts"] for r in rows])
        t_min = (t - t[0]) / 60.0
        span = max(t_min[-1], 1e-6)

        def slope(y):
            if np.ptp(t_min) == 0:
                return 0.0
            return float(np.polyfit(t_min, y, 1)[0])

        for f in config.FEATURES:
            y = np.array([r[f] for r in rows], dtype=float)
            s = slope(y)
            change = s * span
            threshold = 0.25 * self.baseline[f]["std"]
            direction = "rising" if change > threshold else "falling" if change < -threshold else "stable"
            result["sensors"][f] = {
                "slope_per_min": round(s, 2),
                "change": round(change, 1),
                "direction": direction,
                "current": round(float(y[-1]), 1),
                "min": round(float(y.min()), 1),
                "max": round(float(y.max()), 1),
                "mean": round(float(y.mean()), 1),
            }

        risk = np.array([r["risk_score"] for r in rows], dtype=float)
        rs = slope(risk)
        change = rs * span
        direction = "rising" if change > 5 else "falling" if change < -5 else "stable"
        minutes_to_high = None
        # Projections from less than half a minute of data are too jumpy to show
        if (direction == "rising" and span >= 0.5 and len(rows) >= 10
                and risk[-1] < HIGH_RISK_THRESHOLD and rs > 0):
            minutes_to_high = round((HIGH_RISK_THRESHOLD - risk[-1]) / rs, 1)
        result["risk"] = {
            "direction": direction,
            "slope_per_min": round(rs, 2),
            "minutes_to_high": minutes_to_high,
            "window_minutes": round(span, 1),
        }
        return result

    # --------------------------------------------------------------
    # Equipment health
    # --------------------------------------------------------------

    def equipment_health(self, rows, last_seen, now):
        """Detect offline, stuck, out-of-range, noisy and drifting sensors."""
        offline = last_seen is None or (now - last_seen) > config.OFFLINE_AFTER_SECONDS
        sensors = []
        for f in config.FEATURES:
            b = self.baseline[f]
            values = np.array([r[f] for r in rows[-30:]], dtype=float)
            status, issue = "HEALTHY", "Operating normally"

            if offline:
                status, issue = "OFFLINE", "No data received"
            elif len(values) == 0:
                status, issue = "UNKNOWN", "Waiting for data"
            elif values[-1] <= config.ADC_MIN or values[-1] >= config.ADC_MAX:
                status, issue = "FAULT", "Reading at ADC limit - wiring or sensor failure"
            elif len(values) >= 30 and np.ptp(values) == 0:
                status, issue = "FAULT", "Reading is stuck at a constant value"
            elif len(values) >= 10 and np.median(np.abs(np.diff(values))) > 8 * b["step_std"]:
                status, issue = "WARNING", "Unstable / noisy signal"
            elif len(values) >= 10 and values.mean() < b["min"] * 0.85:
                status, issue = "WARNING", "Below normal baseline - check heater or calibration"

            sensors.append({
                "sensor": f,
                "label": config.SENSOR_INFO[f]["label"],
                "status": status,
                "issue": issue,
                "last_value": round(float(values[-1]), 1) if len(values) else None,
            })

        faults = sum(s["status"] == "FAULT" for s in sensors)
        warnings = sum(s["status"] == "WARNING" for s in sensors)
        if offline:
            score, overall = 0, "OFFLINE"
        else:
            score = max(0, 100 - 30 * faults - 10 * warnings)
            overall = "FAULT" if faults else "WARNING" if warnings else "HEALTHY"
        return {
            "status": overall,
            "score": score,
            "faults": faults,
            "warnings": warnings,
            "last_seen": last_seen,
            "sensors": sensors,
        }
