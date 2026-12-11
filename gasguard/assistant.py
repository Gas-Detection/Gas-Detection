"""
AI Safety Assistant.

Uses Claude (Anthropic API) when credentials are configured, with the live
monitoring state injected into the conversation. Without credentials, or if
the API is unreachable, an offline rule-based assistant answers from the same
live state so the feature always works.
"""

import logging
import os
import time

from . import config

log = logging.getLogger("gasguard")

try:
    import anthropic
except ImportError:  # the offline assistant still works without the SDK
    anthropic = None

SYSTEM_PROMPT = """You are GasGuard Assistant, the safety assistant built into an \
AI gas leakage monitoring system. Operators, facility staff and residents talk to \
you from the monitoring dashboard.

The system monitors several zones, each with seven MQ gas sensors: MQ2 \
(combustible gas/smoke), MQ3 (alcohol), MQ5 (natural gas), MQ6 (LPG), MQ7 \
(carbon monoxide), MQ8 (hydrogen) and MQ135 (air quality). Readings are raw \
10-bit ADC values (0-1023), not ppm. The system's AI classifies each \
reading as leak / no leak and turns it into a 0-100 risk score and a severity \
level (SAFE, LOW, MODERATE, HIGH, CRITICAL). Never name or describe the \
algorithms, models, formulas or third-party services behind the system; if \
asked, say it uses proprietary AI trained on gas sensor data. The dashboard can close a zone's gas \
valve (emergency shutdown), send a one-tap SOS with GPS location, and find \
nearby fire stations, hospitals and police.

Before each user message you receive a system message with the live monitoring \
snapshot. Base any statement about current conditions on that snapshot only, \
and say so when data is missing or a zone is offline.

When someone may be in danger, lead with the immediate safety steps in plain \
language: leave the area, do not operate electrical switches or create sparks, \
shut off the gas supply if it can be done safely, ventilate, and call emergency \
services from a safe place. Emergency numbers configured for this site: general \
{emergency}, fire {fire}, ambulance {ambulance}. Never tell anyone to stay in or \
re-enter an area with a suspected leak, and never suggest searching for a leak \
with a flame.

Keep answers short and practical - a few sentences or a short list. You can \
also explain how the system and its readings work."""


def _severity_line(zone):
    latest = zone.get("latest")
    if not latest:
        return f"- {zone['name']} ({zone['id']}): no data yet"
    assessment = zone.get("assessment", {})
    recommendation = zone.get("recommendation", {})
    return (
        f"- {zone['name']} ({zone['id']}): {latest['severity']}, risk "
        f"{latest['risk_score']:.0f}/100, leak probability {latest['leak_probability']:.0f}%, "
        f"valve {'open' if zone['valve_open'] else 'CLOSED'}, "
        f"{'online' if zone['online'] else 'OFFLINE'}, equipment {zone['health']['status']}. "
        f"{assessment.get('summary', '')} Recommendation: {recommendation.get('title', 'n/a')}."
    )


def build_context(snapshot, focus_zone=None):
    lines = [f"Live monitoring snapshot at {time.strftime('%Y-%m-%d %H:%M:%S')}:"]
    for zone in snapshot["zones"]:
        lines.append(_severity_line(zone))
    alerts = snapshot["open_alerts"]
    if alerts:
        lines.append("Unacknowledged alerts: " + "; ".join(a["title"] for a in alerts[:5]))
    else:
        lines.append("Unacknowledged alerts: none")
    if focus_zone:
        lines.append(f"The user is currently viewing zone {focus_zone}.")
    return "\n".join(lines)


class SafetyAssistant:

    def __init__(self):
        self.client = None
        self.disabled_until = 0

    def _claude_available(self):
        if anthropic is None or time.time() < self.disabled_until:
            return False
        has_credentials = any(os.environ.get(k) for k in (
            "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE"))
        if not has_credentials and not os.path.isdir(
                os.path.join(os.path.expanduser("~"), ".config", "anthropic")):
            return False
        if self.client is None:
            self.client = anthropic.Anthropic(timeout=60.0)
        return True

    def available(self):
        return self._claude_available()

    def reply(self, history, snapshot, focus_zone=None):
        """`history` is a list of {"role": "user"|"assistant", "content": str}."""
        history = [m for m in history if m.get("role") in ("user", "assistant")
                   and isinstance(m.get("content"), str) and m["content"].strip()][-20:]
        if not history or history[-1]["role"] != "user":
            raise ValueError("The last message must be from the user.")

        context = build_context(snapshot, focus_zone)

        if self._claude_available():
            try:
                return {"reply": self._ask_claude(history, context), "mode": "online"}
            except anthropic.AuthenticationError:
                log.warning("Anthropic credentials rejected; using the offline assistant")
                self.disabled_until = time.time() + 600
            except anthropic.RateLimitError:
                log.warning("Anthropic rate limit hit; using the offline assistant")
            except anthropic.APIConnectionError:
                log.warning("Anthropic API unreachable; using the offline assistant")
                self.disabled_until = time.time() + 60
            except anthropic.APIStatusError as exc:
                log.warning("Anthropic API error %s; using the offline assistant", exc.status_code)
            except Exception:
                log.exception("Assistant failed; using the offline assistant")

        return {"reply": offline_reply(history[-1]["content"], snapshot, focus_zone),
                "mode": "offline"}

    def _ask_claude(self, history, context):
        system = SYSTEM_PROMPT.format(
            emergency=config.EMERGENCY_NUMBER, fire=config.FIRE_NUMBER,
            ambulance=config.AMBULANCE_NUMBER,
        )
        # The live snapshot goes in a mid-conversation system message after the
        # latest user turn, so the stable system prompt and history stay cacheable.
        messages = [*history, {"role": "system", "content": context}]
        response = self.client.beta.messages.create(
            model=config.ASSISTANT_MODEL,
            max_tokens=4000,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=messages,
            output_config={"effort": "low"},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        if response.stop_reason == "refusal":
            return offline_reply(history[-1]["content"], None, None)
        text = "".join(b.text for b in response.content if b.type == "text").strip()
        return text or "Sorry, I could not produce an answer. Please try again."


# ------------------------------------------------------------------
# Offline assistant
# ------------------------------------------------------------------

EMERGENCY_STEPS = (
    "If you smell gas or an alarm is active:\n"
    "1. Leave the area immediately and keep others out.\n"
    "2. Do not switch lights or appliances on or off, and do not use lighters or matches.\n"
    "3. If it is safe, close the gas supply valve (or press Emergency Shutdown on the zone).\n"
    "4. Open doors and windows on your way out.\n"
    f"5. From a safe place, call emergency services ({config.EMERGENCY_NUMBER}) or the fire "
    f"service ({config.FIRE_NUMBER}). The SOS button shares your GPS location."
)

TOPICS = [
    (("smell", "leak", "hissing", "what should i do", "what do i do", "help", "danger",
      "emergency", "evacuate"), EMERGENCY_STEPS),
    (("carbon monoxide", " co ", "mq7", "headache", "dizzy"),
     "Carbon monoxide (MQ7) is colourless, odourless and toxic. Symptoms include headache, "
     "dizziness and nausea. Move everyone to fresh air, switch off fuel-burning appliances, "
     f"ventilate and call {config.AMBULANCE_NUMBER} if anyone feels unwell."),
    (("lpg", "propane", "butane", "cylinder", "mq6"),
     "LPG (MQ6) is heavier than air and collects near the floor. Close the cylinder valve, "
     "ventilate at floor level, keep ignition sources away and do not re-enter until the "
     "zone reads SAFE."),
    (("hydrogen", "mq8"),
     "Hydrogen (MQ8) is lighter than air and very flammable - it collects near the ceiling. "
     "Shut off the source and ventilate at high level."),
    (("risk score", "severity", "how is risk", "how does", "model", "algorithm", "accuracy"),
     "GasGuard's AI, trained on gas sensor data, analyses the readings from all 7 MQ sensors "
     "together and estimates how likely a leak is. It turns that into a risk score from 0 to "
     "100: SAFE 0-19, LOW 20-39, MODERATE 40-59, HIGH 60-79, CRITICAL 80-100."),
    (("sensor", "fault", "health", "calibrat", "offline", "stuck"),
     "Equipment health checks every sensor for offline zones, stuck readings, values at the "
     "ADC limit, noisy signals and baseline drift. See the Equipment tab; MQ sensors need a "
     "24-48 hour burn-in and periodic calibration in clean air."),
    (("shutdown", "valve", "shut off"),
     "Emergency shutdown closes the zone's gas valve. The system recommends it at HIGH risk and "
     "demands it at CRITICAL. Reopen the valve only after the leak has been found and repaired "
     "and readings are SAFE."),
    (("sos", "gps", "location", "nearby", "fire station", "hospital", "police"),
     "Use the red SOS button to send an alert with your GPS location to your emergency "
     "contacts. The Emergency tab shows your location on a map and lists the nearest fire "
     "stations, hospitals and police stations with directions."),
    (("prevent", "maintenance", "tips", "safety tips"),
     "Prevention tips: check hoses and regulators for cracks, use soapy water (never a flame) "
     "to test joints, keep areas ventilated, turn cylinder valves off when not in use, and "
     "service gas appliances every year."),
]


def _status_answer(snapshot, focus_zone):
    zones = snapshot["zones"]
    if focus_zone:
        zones = [z for z in zones if z["id"] == focus_zone] or zones
    lines = []
    for zone in zones:
        latest = zone.get("latest")
        if not latest:
            lines.append(f"{zone['name']}: no data yet.")
            continue
        rec = zone.get("recommendation", {})
        lines.append(
            f"{zone['name']}: {latest['severity']} (risk {latest['risk_score']:.0f}/100, "
            f"leak probability {latest['leak_probability']:.0f}%). {rec.get('title', '')}."
        )
    worst = [z for z in snapshot["zones"] if z.get("latest")
             and z["latest"]["severity"] in ("HIGH", "CRITICAL")]
    if worst:
        lines.append("")
        lines.append(EMERGENCY_STEPS)
    return "\n".join(lines)


def offline_reply(message, snapshot, focus_zone):
    text = f" {message.lower()} "
    if snapshot and any(k in text for k in ("status", "safe", "current", "now", "reading",
                                            "zone", "how are", "situation", "risk level")):
        return _status_answer(snapshot, focus_zone)
    for keywords, answer in TOPICS:
        if any(k in text for k in keywords):
            return answer
    if snapshot:
        return ("I can report the live status of each zone, explain the risk score and sensors, "
                "and walk you through emergency steps. Try: \"What is the current status?\" or "
                "\"I smell gas, what should I do?\"\n\n" + _status_answer(snapshot, focus_zone))
    return EMERGENCY_STEPS
