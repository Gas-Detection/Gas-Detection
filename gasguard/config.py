"""
Central configuration for GasGuard AI.

Every value can be overridden with an environment variable so the same code
runs on a laptop (simulated sensors) or on a cloud host (real devices).
"""

import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load_dotenv(path):
    """Read KEY=VALUE lines from a .env file. Real environment variables win."""
    if not os.path.isfile(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


_load_dotenv(os.path.join(BASE_DIR, ".env"))

MODEL_PATH = os.path.join(BASE_DIR, "model", "gas_leakage_random_forest.pkl")
DATASET_PATH = os.path.join(BASE_DIR, "dataset", "Gas_Leakage_RF_Synthetic.csv")
DATABASE_PATH = os.environ.get(
    "GASGUARD_DB", os.path.join(BASE_DIR, "data", "gasguard.db")
)

# Sensor features, in the order the Random Forest was trained on
FEATURES = [
    "MQ2_Gas",
    "MQ3_Gas",
    "MQ5_Gas",
    "MQ6_LPG",
    "MQ7_CO",
    "MQ8_H2",
    "MQ135_AirQuality",
]

# What each MQ sensor responds to (used by the risk assessment and assistant)
SENSOR_INFO = {
    "MQ2_Gas": {"label": "MQ2", "gas": "Combustible gas / smoke", "hazard": "flammable"},
    "MQ3_Gas": {"label": "MQ3", "gas": "Alcohol / ethanol vapour", "hazard": "flammable"},
    "MQ5_Gas": {"label": "MQ5", "gas": "Natural gas (methane)", "hazard": "flammable"},
    "MQ6_LPG": {"label": "MQ6", "gas": "LPG (propane / butane)", "hazard": "flammable"},
    "MQ7_CO": {"label": "MQ7", "gas": "Carbon monoxide", "hazard": "toxic"},
    "MQ8_H2": {"label": "MQ8", "gas": "Hydrogen", "hazard": "flammable"},
    "MQ135_AirQuality": {"label": "MQ135", "gas": "Air quality (NH3, benzene, CO2)", "hazard": "toxic"},
}

# MQ modules are read through a 10-bit ADC
ADC_MIN = 0
ADC_MAX = 1023

# Monitored zones. `offset` is where each zone starts replaying the dataset
# so that the simulated zones do not move in lockstep.
ZONES = [
    {"id": "Z1", "name": "Kitchen", "description": "Commercial kitchen, LPG burners", "offset": 0},
    {"id": "Z2", "name": "Boiler Room", "description": "Natural gas boiler and pipework", "offset": 1600},
    {"id": "Z3", "name": "LPG Storage", "description": "Cylinder storage cage", "offset": 3200},
    {"id": "Z4", "name": "Laboratory", "description": "Gas cylinders and fume hoods", "offset": 4800},
]

# Real-time simulation
SIMULATION_ENABLED = os.environ.get("SIMULATION_ENABLED", "true").lower() == "true"
SIMULATION_INTERVAL = float(os.environ.get("SIMULATION_INTERVAL", "2"))
# When false, simulated zones only replay normal readings; a leak happens
# only when someone presses "Simulate gas leak" on the dashboard
SIMULATION_AUTO_LEAKS = os.environ.get("SIMULATION_AUTO_LEAKS", "false").lower() == "true"

# A zone that stops reporting for this long is treated as offline
OFFLINE_AFTER_SECONDS = float(os.environ.get("OFFLINE_AFTER_SECONDS", "20"))

# A real device that reported within this window takes over from the simulator
DEVICE_PRIORITY_SECONDS = float(os.environ.get("DEVICE_PRIORITY_SECONDS", "30"))

# Days of sensor history kept in the database
RETENTION_DAYS = float(os.environ.get("RETENTION_DAYS", "7"))

# Cloud / integration settings
INGEST_API_KEY = os.environ.get("INGEST_API_KEY", "")
ALERT_WEBHOOK_URL = os.environ.get("ALERT_WEBHOOK_URL", "")
EMERGENCY_NUMBER = os.environ.get("EMERGENCY_NUMBER", "112")
FIRE_NUMBER = os.environ.get("FIRE_NUMBER", "101")
AMBULANCE_NUMBER = os.environ.get("AMBULANCE_NUMBER", "108")

# Security
# SECRET_KEY signs session cookies. If it is not set, a random key is
# generated once and stored in data/secret_key so logins survive restarts.
SECRET_KEY = os.environ.get("SECRET_KEY", "")
SECRET_KEY_FILE = os.path.join(BASE_DIR, "data", "secret_key")
ALLOW_REGISTRATION = os.environ.get("ALLOW_REGISTRATION", "true").lower() == "true"
# Set to true when the site is served over HTTPS (always in production)
SESSION_COOKIE_SECURE = os.environ.get("SESSION_COOKIE_SECURE", "false").lower() == "true"
SESSION_HOURS = float(os.environ.get("SESSION_HOURS", "12"))
REMEMBER_ME_DAYS = float(os.environ.get("REMEMBER_ME_DAYS", "30"))
# Failed logins allowed per email / IP before a temporary lockout
LOGIN_MAX_ATTEMPTS = int(os.environ.get("LOGIN_MAX_ATTEMPTS", "5"))
LOGIN_LOCKOUT_MINUTES = float(os.environ.get("LOGIN_LOCKOUT_MINUTES", "15"))

# AI safety assistant
ASSISTANT_MODEL = os.environ.get("ASSISTANT_MODEL", "claude-opus-5")
