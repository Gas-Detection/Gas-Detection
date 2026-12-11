"""
SQLite storage for sensor history, alerts, SOS events and emergency contacts.
"""

import os
import sqlite3
import threading
import time

from . import config

_local = threading.local()
_write_lock = threading.Lock()

SENSOR_COLUMNS = ", ".join(f"{f} REAL NOT NULL" for f in config.FEATURES)

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    zone_id TEXT NOT NULL,
    {SENSOR_COLUMNS},
    prediction INTEGER NOT NULL,
    leak_probability REAL NOT NULL,
    risk_score REAL NOT NULL,
    severity TEXT NOT NULL,
    source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_readings_zone_ts ON readings (zone_id, ts);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    zone_id TEXT,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    risk_score REAL,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    acknowledged_at REAL
);
CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts (ts);

CREATE TABLE IF NOT EXISTS sos_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    zone_id TEXT,
    latitude REAL,
    longitude REAL,
    accuracy REAL,
    message TEXT
);

CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    zone_id TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    relation TEXT
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator',
    created_at REAL NOT NULL,
    last_login_at REAL
);
"""

# Columns added after the first release: (table, column, definition)
MIGRATIONS = [
    ("contacts", "user_id", "INTEGER"),
    ("sos_events", "user_id", "INTEGER"),
    ("actions", "user_id", "INTEGER"),
    ("alerts", "simulated", "INTEGER NOT NULL DEFAULT 0"),
]


def connect():
    """Return this thread's connection, creating it on first use."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(config.DATABASE_PATH, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        _local.conn = conn
    return conn


def init_db():
    os.makedirs(os.path.dirname(config.DATABASE_PATH), exist_ok=True)
    conn = connect()
    conn.executescript(SCHEMA)
    for table, column, definition in MIGRATIONS:
        existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
            if (table, column) == ("alerts", "simulated"):
                # One-time upgrade: alerts raised by the old demo feed (which
                # replayed leak episodes automatically) are stale demo data
                conn.execute(
                    "UPDATE alerts SET simulated = 1, acknowledged = 1, acknowledged_at = ? "
                    "WHERE type IN ('LEAK', 'EQUIPMENT') "
                    "AND NOT EXISTS (SELECT 1 FROM readings WHERE source = 'device')",
                    (time.time(),),
                )
    conn.commit()


def execute(sql, params=()):
    """Run a write statement and return the new row id."""
    with _write_lock:
        conn = connect()
        cur = conn.execute(sql, params)
        conn.commit()
        return cur.lastrowid


def query(sql, params=()):
    return [dict(row) for row in connect().execute(sql, params).fetchall()]


def query_one(sql, params=()):
    row = connect().execute(sql, params).fetchone()
    return dict(row) if row else None


# ------------------------------------------------------------------
# Readings
# ------------------------------------------------------------------

def insert_reading(ts, zone_id, values, prediction, leak_probability,
                   risk_score, severity, source):
    columns = ["ts", "zone_id", *config.FEATURES, "prediction",
               "leak_probability", "risk_score", "severity", "source"]
    params = [ts, zone_id, *[values[f] for f in config.FEATURES], prediction,
              leak_probability, risk_score, severity, source]
    placeholders = ", ".join("?" for _ in columns)
    return execute(
        f"INSERT INTO readings ({', '.join(columns)}) VALUES ({placeholders})",
        params,
    )


def recent_readings(zone_id, limit=60):
    """Newest-last list of the latest readings for a zone."""
    rows = query(
        "SELECT * FROM readings WHERE zone_id = ? ORDER BY ts DESC LIMIT ?",
        (zone_id, limit),
    )
    rows.reverse()
    return rows


def readings_since(zone_id, since_ts):
    return query(
        "SELECT * FROM readings WHERE zone_id = ? AND ts >= ? ORDER BY ts",
        (zone_id, since_ts),
    )


def prune(retention_days):
    cutoff = time.time() - retention_days * 86400
    execute("DELETE FROM readings WHERE ts < ?", (cutoff,))
