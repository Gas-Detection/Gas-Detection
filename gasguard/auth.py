"""
Authentication and request security.

  * Accounts with salted scrypt password hashes (werkzeug.security)
  * Signed, HttpOnly session cookies; the session is reset on login
  * CSRF tokens on every form and every state-changing API call
  * Temporary lockout after repeated failed logins
"""

import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from functools import wraps
from urllib.parse import urlparse

from flask import abort, g, jsonify, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from . import config, database

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# Compared against when an email is unknown, so a login attempt takes the
# same time whether or not the account exists
_DUMMY_HASH = generate_password_hash("not-a-real-password")


def load_secret_key():
    if config.SECRET_KEY:
        return config.SECRET_KEY
    os.makedirs(os.path.dirname(config.SECRET_KEY_FILE), exist_ok=True)
    if os.path.exists(config.SECRET_KEY_FILE):
        with open(config.SECRET_KEY_FILE, encoding="utf-8") as f:
            key = f.read().strip()
        if key:
            return key
    key = secrets.token_hex(32)
    with open(config.SECRET_KEY_FILE, "w", encoding="utf-8") as f:
        f.write(key)
    return key


# ------------------------------------------------------------------
# Users
# ------------------------------------------------------------------

def validate_registration(name, email, password, confirm):
    errors = []
    if not 2 <= len(name) <= 80:
        errors.append("Enter your name (2-80 characters).")
    if not EMAIL_RE.match(email) or len(email) > 254:
        errors.append("Enter a valid email address.")
    if len(password) < 8:
        errors.append("Password must be at least 8 characters.")
    elif not (re.search(r"[A-Za-z]", password) and re.search(r"\d", password)):
        errors.append("Password must contain both letters and numbers.")
    elif len(password) > 128:
        errors.append("Password must be at most 128 characters.")
    if password != confirm:
        errors.append("Passwords do not match.")
    return errors


def create_user(name, email, password):
    """Create an account. The first account becomes the administrator."""
    existing = database.query_one("SELECT COUNT(*) AS n FROM users")
    role = "admin" if existing["n"] == 0 else "operator"
    return database.execute(
        "INSERT INTO users (name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)",
        (name, email.lower(), generate_password_hash(password), role, time.time()),
    )


def email_taken(email):
    return database.query_one("SELECT 1 FROM users WHERE email = ?", (email.lower(),)) is not None


def authenticate(email, password):
    user = database.query_one("SELECT * FROM users WHERE email = ?", (email.lower(),))
    if user is None:
        check_password_hash(_DUMMY_HASH, password)
        return None
    if not check_password_hash(user["password_hash"], password):
        return None
    return user


def start_session(user, remember):
    # Clearing first prevents session fixation
    session.clear()
    session["user_id"] = user["id"]
    session["csrf_token"] = secrets.token_urlsafe(32)
    session["login_at"] = time.time()
    session.permanent = bool(remember)
    database.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (time.time(), user["id"]))


def current_user():
    if "user" not in g:
        user_id = session.get("user_id")
        g.user = database.query_one(
            "SELECT id, name, email, role, created_at, last_login_at FROM users WHERE id = ?",
            (user_id,),
        ) if user_id else None
        # A non-remembered session expires after SESSION_HOURS even if the browser stays open
        if g.user and not session.permanent and \
                time.time() - session.get("login_at", 0) > config.SESSION_HOURS * 3600:
            session.clear()
            g.user = None
    return g.user


def safe_next_url(target):
    """Only allow redirects to paths on this site (prevents open redirects)."""
    # Browsers treat "\" like "/", so "/\evil.com" would leave the site
    if not target or "\\" in target or any(ord(c) < 32 for c in target):
        return None
    parsed = urlparse(target)
    if parsed.scheme or parsed.netloc or not target.startswith("/") or target.startswith("//"):
        return None
    return target


def login_required(view):
    """Pages redirect to the login screen; API calls get a 401."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            if request.path.startswith("/api/") or request.is_json:
                return jsonify({"success": False, "message": "Please log in.",
                                "login_required": True}), 401
            return redirect(url_for("login", next=request.full_path.rstrip("?")))
        return view(*args, **kwargs)
    return wrapper


# ------------------------------------------------------------------
# CSRF
# ------------------------------------------------------------------

def csrf_token():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def check_csrf():
    """Reject state-changing requests without the session's CSRF token."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    sent = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token")
    expected = session.get("csrf_token")
    if not expected or not sent or not secrets.compare_digest(sent, expected):
        abort(400, description="Your session expired. Refresh the page and try again.")


# ------------------------------------------------------------------
# Login throttling
# ------------------------------------------------------------------

class LoginThrottle:
    """Counts recent failures per email and per IP address."""

    def __init__(self):
        self.failures = defaultdict(deque)
        self.lock = threading.Lock()

    def _recent(self, key, now):
        window = config.LOGIN_LOCKOUT_MINUTES * 60
        attempts = self.failures[key]
        while attempts and now - attempts[0] > window:
            attempts.popleft()
        return attempts

    def locked_for(self, email, ip):
        """Seconds until another attempt is allowed (0 = allowed now)."""
        now = time.time()
        with self.lock:
            wait = 0
            # The IP limit is higher so people behind a shared network aren't all blocked
            for key, limit in ((f"email:{email.lower()}", config.LOGIN_MAX_ATTEMPTS),
                               (f"ip:{ip}", config.LOGIN_MAX_ATTEMPTS * 4)):
                attempts = self._recent(key, now)
                if len(attempts) >= limit:
                    wait = max(wait, attempts[0] + config.LOGIN_LOCKOUT_MINUTES * 60 - now)
            return int(wait)

    def failed(self, email, ip):
        now = time.time()
        with self.lock:
            self.failures[f"email:{email.lower()}"].append(now)
            self.failures[f"ip:{ip}"].append(now)

    def succeeded(self, email):
        with self.lock:
            self.failures.pop(f"email:{email.lower()}", None)


throttle = LoginThrottle()
