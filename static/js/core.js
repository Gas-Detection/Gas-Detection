// ============================================================
// GASGUARD CORE - polling, tabs, alerts, shared helpers
// ============================================================

const G = window.GASGUARD;

const POLL_INTERVAL_MS = 2000;

const SEVERITY_COLORS = {
    SAFE: "#0ca30c",
    LOW: "#0ca30c",
    MODERATE: "#fab219",
    HIGH: "#ec835a",
    CRITICAL: "#d03b3b"
};

// Categorical series colours, one per sensor, in fixed order
const SERIES_COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"];

const App = {
    state: null,
    selectedZone: G.zones[0].id,
    activeTab: "overview",
    listeners: [],
    connected: false,
    soundOn: !loadJSON("gg_muted", false),
    pendingSiren: null,
    audio: null,
    sirenTimer: null,
    bannerAlert: null,
    seenAlerts: new Set(loadJSON("gg_seen_alerts", []))
};


// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

function loadJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function saveJSON(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // storage unavailable (private mode) - non-essential
    }
}

const CSRF_TOKEN = document.querySelector('meta[name="csrf-token"]').content;

async function api(path, options = {}) {
    const init = { ...options, credentials: "same-origin" };
    init.headers = { "X-CSRF-Token": CSRF_TOKEN, ...(init.headers || {}) };
    if (init.body && typeof init.body !== "string") {
        init.body = JSON.stringify(init.body);
        init.headers["Content-Type"] = "application/json";
    }
    const response = await fetch(path, init);
    if (response.status === 401) {
        // Session expired or logged out in another tab
        location.href = `/login?next=${encodeURIComponent("/dashboard")}`;
        throw new Error("Please log in again.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) {
        throw new Error(data.message || `Request failed (${response.status})`);
    }
    return data;
}

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function fmtTime(ts) {
    return ts ? new Date(ts * 1000).toLocaleTimeString() : "--";
}

function fmtDateTime(ts) {
    return ts ? new Date(ts * 1000).toLocaleString() : "--";
}

function timeAgo(ts) {
    if (!ts) return "never";
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 5) return "just now";
    if (s < 60) return `${Math.round(s)}s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
}

function pill(level) {
    return `<span class="pill sev-${esc(level)}">${esc(level)}</span>`;
}

function zoneName(id) {
    const z = G.zones.find(z => z.id === id);
    return z ? z.name : (id || "—");
}

function trendArrow(direction) {
    return { rising: "▲ Rising", falling: "▼ Falling", stable: "● Stable" }[direction] || "● Stable";
}

function toast(message, level = "SAFE", timeout = 5000) {
    const el = document.createElement("div");
    el.className = `toast sev-${level}`;
    el.textContent = message;
    document.getElementById("toasts").appendChild(el);
    setTimeout(() => el.remove(), timeout);
}


// ------------------------------------------------------------
// Modal (used instead of browser alert/confirm dialogs)
// ------------------------------------------------------------

function showModal(title, bodyHtml, actions) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = bodyHtml;
    const box = document.getElementById("modalActions");
    box.innerHTML = "";
    for (const action of actions) {
        const btn = document.createElement(action.href ? "a" : "button");
        btn.className = `btn ${action.className || "btn-ghost"}`;
        btn.textContent = action.label;
        if (action.href) {
            btn.href = action.href;
            if (action.external) btn.target = "_blank";
        }
        btn.addEventListener("click", () => {
            if (action.onClick) action.onClick();
            if (action.keepOpen !== true) hideModal();
        });
        box.appendChild(btn);
    }
    document.getElementById("modal").classList.remove("hidden");
}

function hideModal() {
    document.getElementById("modal").classList.add("hidden");
}

function confirmAction(title, message, confirmLabel, onConfirm, danger = true) {
    showModal(title, `<p>${esc(message)}</p>`, [
        { label: "Cancel" },
        { label: confirmLabel, className: danger ? "btn-danger" : "btn-primary", onClick: onConfirm }
    ]);
}


// ------------------------------------------------------------
// Tabs
// ------------------------------------------------------------

function showTab(name) {
    App.activeTab = name;
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("hidden", p.id !== `tab-${name}`));
    saveJSON("gg_tab", name);
    if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
    document.dispatchEvent(new CustomEvent("gg:tab", { detail: name }));
    if (App.state) notify();
}

function selectZone(zoneId, openTab = true) {
    App.selectedZone = zoneId;
    saveJSON("gg_zone", zoneId);
    document.querySelectorAll(".zone-pick").forEach(b => b.classList.toggle("active", b.dataset.zone === zoneId));
    if (openTab) showTab("zone");
    else if (App.state) notify();
}


// ------------------------------------------------------------
// Polling
// ------------------------------------------------------------

function onState(listener) {
    App.listeners.push(listener);
}

function notify() {
    for (const listener of App.listeners) {
        try {
            listener(App.state);
        } catch (err) {
            console.error(err);
        }
    }
}

function setConnection(ok) {
    App.connected = ok;
    document.getElementById("connectionDot").className =
        `w-2 h-2 rounded-full ${ok ? "bg-emerald-400 animate-pulse" : "bg-red-500"}`;
    document.getElementById("connectionText").textContent = ok
        ? `Live · ${new Date().toLocaleTimeString()}`
        : "Connection lost - retrying";
}

async function poll() {
    try {
        App.state = await api("/api/state");
        setConnection(true);
        handleAlerts(App.state.open_alerts);
        notify();
    } catch (err) {
        setConnection(false);
    } finally {
        setTimeout(poll, POLL_INTERVAL_MS);
    }
}


// ------------------------------------------------------------
// Instant emergency alerts: banner, siren, notification, vibration
// ------------------------------------------------------------

function isEmergency(alert) {
    return alert.type === "SOS" || alert.severity === "HIGH" || alert.severity === "CRITICAL";
}

function handleAlerts(alerts) {
    const fresh = alerts.filter(a => !App.seenAlerts.has(a.id));
    for (const alert of fresh.reverse()) {
        App.seenAlerts.add(alert.id);
        if (isEmergency(alert)) {
            showBanner(alert);
            playSiren();
            browserNotify(alert);
            if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
        } else {
            toast(`${alert.simulated ? "[Simulation] " : ""}${alert.title}`, alert.severity, 8000);
        }
    }
    if (fresh.length) saveJSON("gg_seen_alerts", [...App.seenAlerts].slice(-500));

    // Hide the banner once its alert has been acknowledged elsewhere
    if (App.bannerAlert && !alerts.some(a => a.id === App.bannerAlert.id)) hideBanner();
}

function showBanner(alert) {
    App.bannerAlert = alert;
    document.getElementById("alertBannerTitle").textContent = alert.title;
    document.getElementById("alertBannerSim").classList.toggle("hidden", !alert.simulated);
    document.getElementById("alertBannerMessage").textContent = alert.message;
    document.getElementById("alertBanner").classList.remove("hidden");
}

function hideBanner() {
    App.bannerAlert = null;
    document.getElementById("alertBanner").classList.add("hidden");
    stopSiren();
}

function openBannerZone() {
    if (App.bannerAlert && App.bannerAlert.zone_id) selectZone(App.bannerAlert.zone_id);
    else showTab("overview");
    stopSiren();
}

async function acknowledgeBanner() {
    if (App.bannerAlert) await acknowledgeAlert(App.bannerAlert.id);
    hideBanner();
}

async function acknowledgeAlert(id) {
    try {
        await api(`/api/alerts/${id}/ack`, { method: "POST" });
        if (App.state) {
            App.state.open_alerts = App.state.open_alerts.filter(a => a.id !== id);
            notify();
        }
    } catch (err) {
        toast(err.message, "HIGH");
    }
}

async function acknowledgeAll() {
    try {
        await api("/api/alerts/ack-all", { method: "POST" });
        hideBanner();
        if (App.state) {
            App.state.open_alerts = [];
            notify();
        }
    } catch (err) {
        toast(err.message, "HIGH");
    }
}

// Browsers keep audio locked until the user clicks or presses a key on the
// page. The alarm is on by default and unlocks on the first interaction;
// an alarm that arrives before that waits for a tap ("Play alarm" button).

function audioReady() {
    return Boolean(App.audio && App.audio.state === "running");
}

function unlockAudio() {
    if (!App.audio) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        App.audio = new Ctx();
    }
    const armed = () => {
        updateSoundButton();
        if (App.pendingSiren) playSiren(App.pendingSiren);
    };
    // A context created during a tap may already be running
    if (App.audio.state === "running") armed();
    else App.audio.resume().then(armed).catch(() => {});
}

function updateSoundButton() {
    // Only change text: replacing the button's elements mid-click would swallow the click
    document.getElementById("soundIcon").textContent = App.soundOn ? "🔊" : "🔇";
    document.getElementById("soundLabel").textContent = !App.soundOn ? "Alarm muted"
        : audioReady() ? "Alarm on" : "Alarm on (tap page to arm)";
}

function toggleSound() {
    App.soundOn = !App.soundOn;
    saveJSON("gg_muted", !App.soundOn);
    if (App.soundOn) {
        unlockAudio();
        // Short confirmation beep so the user knows sound works
        setTimeout(() => beep(880, 0.15), 50);
    } else {
        stopSiren();
    }
    updateSoundButton();
}

function beep(freq, seconds) {
    if (!audioReady()) return;
    const ctx = App.audio;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.12;
    osc.frequency.value = freq;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + seconds);
}

function playSiren(durationMs = 30000) {
    if (!App.soundOn) return;
    stopSiren();
    if (!audioReady()) {
        // Audio still locked: remember the alarm and ask for a tap
        App.pendingSiren = durationMs;
        document.getElementById("alertSoundHint").classList.remove("hidden");
        return;
    }
    App.pendingSiren = null;
    document.getElementById("alertSoundHint").classList.add("hidden");
    const ctx = App.audio;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    gain.gain.value = 0.15;
    osc.connect(gain).connect(ctx.destination);
    const start = ctx.currentTime;
    for (let t = 0; t < durationMs / 1000; t += 1) {
        osc.frequency.setValueAtTime(650, start + t);
        osc.frequency.linearRampToValueAtTime(1150, start + t + 0.5);
        osc.frequency.linearRampToValueAtTime(650, start + t + 1);
    }
    osc.start();
    osc.stop(start + durationMs / 1000);
    osc.onended = () => {
        if (App.sirenTimer === osc) stopSiren();
    };
    App.sirenTimer = osc;
    document.getElementById("stopAlarmBtn").classList.remove("hidden");
}

function stopSiren() {
    App.pendingSiren = null;
    document.getElementById("alertSoundHint").classList.add("hidden");
    document.getElementById("stopAlarmBtn").classList.add("hidden");
    if (App.sirenTimer) {
        const osc = App.sirenTimer;
        App.sirenTimer = null;
        try { osc.stop(); } catch { /* already stopped */ }
    }
}

async function enableNotifications() {
    if (!("Notification" in window)) {
        toast("This browser does not support notifications.", "MODERATE");
        return;
    }
    const permission = await Notification.requestPermission();
    updateNotifyButton();
    if (permission === "granted") toast("Browser notifications enabled.", "SAFE");
}

function updateNotifyButton() {
    const granted = "Notification" in window && Notification.permission === "granted";
    document.getElementById("notifyBtn").innerHTML = `🔔<span class="hidden sm:inline"> ${granted ? "Notifications on" : "Notifications"}</span>`;
}

function browserNotify(alert) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
        const n = new Notification(`${alert.simulated ? "[Simulation] " : ""}${alert.title}`, { body: alert.message, tag: `gg-${alert.id}`, requireInteraction: true });
        n.onclick = () => {
            window.focus();
            if (alert.zone_id) selectZone(alert.zone_id);
        };
    } catch {
        // Some mobile browsers only allow notifications from a service worker
    }
}


// ------------------------------------------------------------
// Start-up
// ------------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
    document.querySelectorAll(".zone-pick").forEach(b => b.addEventListener("click", () => selectZone(b.dataset.zone, false)));

    const savedZone = loadJSON("gg_zone", null);
    selectZone(G.zones.some(z => z.id === savedZone) ? savedZone : G.zones[0].id, false);

    // Open the tab named in the URL (#predict), else the last one used, else Predict Leakage
    const tabs = [...document.querySelectorAll(".tab-btn")].map(b => b.dataset.tab);
    const fromHash = location.hash.slice(1);
    const saved = loadJSON("gg_tab", null);
    showTab(tabs.includes(fromHash) ? fromHash : tabs.includes(saved) ? saved : "predict");
    window.addEventListener("hashchange", () => {
        const tab = location.hash.slice(1);
        if (tabs.includes(tab) && tab !== App.activeTab) showTab(tab);
    });

    for (const [category, message] of window.GASGUARD_FLASHES || []) {
        toast(message, category === "error" ? "HIGH" : "SAFE", 6000);
    }

    // Local data (chat history, last location) belongs to this user only
    document.getElementById("logoutForm").addEventListener("submit", () => {
        try {
            Object.keys(localStorage).filter(k => k.startsWith("gg_")).forEach(k => localStorage.removeItem(k));
        } catch {
            // storage unavailable
        }
    });

    // The first click or key press anywhere unlocks the alarm sound
    for (const type of ["pointerdown", "keydown", "touchstart"]) {
        document.addEventListener(type, unlockAudio, { capture: true, passive: true });
    }
    updateSoundButton();
    updateNotifyButton();
    poll();
});
