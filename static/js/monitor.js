// ============================================================
// REAL-TIME MONITORING - overview, zone detail, equipment, cloud
// ============================================================

// ------------------------------------------------------------
// Chart.js shared setup
// ------------------------------------------------------------

Chart.defaults.color = "#94a3b8";
Chart.defaults.borderColor = "#1e293b";
Chart.defaults.font.family = "Inter, ui-sans-serif, system-ui";
Chart.defaults.font.size = 11;

// Hairline reference lines for the HIGH / CRITICAL thresholds
const thresholdPlugin = {
    id: "thresholds",
    afterDatasetsDraw(chart, args, opts) {
        const { ctx, chartArea, scales } = chart;
        if (!opts || !opts.lines || !scales.y) return;
        ctx.save();
        for (const line of opts.lines) {
            const y = scales.y.getPixelForValue(line.value);
            if (y < chartArea.top || y > chartArea.bottom) continue;
            ctx.strokeStyle = line.color;
            ctx.globalAlpha = 0.7;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(chartArea.left, y);
            ctx.lineTo(chartArea.right, y);
            ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.fillStyle = "#94a3b8";
            ctx.textAlign = "right";
            ctx.fillText(line.label, chartArea.right - 4, y - 4);
        }
        ctx.restore();
    }
};
Chart.register(thresholdPlugin);

const RISK_THRESHOLDS = {
    lines: [
        { value: 60, label: "HIGH", color: SEVERITY_COLORS.HIGH },
        { value: 80, label: "CRITICAL", color: SEVERITY_COLORS.CRITICAL }
    ]
};

function baseLineOptions(yOptions = {}, showLegend = false) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        elements: {
            line: { borderWidth: 2, tension: 0.25 },
            point: { radius: 0, hoverRadius: 4, hitRadius: 12 }
        },
        scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } },
            y: { grid: { color: "#1e293b" }, border: { display: false }, ...yOptions }
        },
        plugins: {
            legend: {
                display: showLegend,
                position: "bottom",
                labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 2 }
            },
            tooltip: { backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1, padding: 10 }
        }
    };
}

function riskChart(canvasId) {
    return new Chart(document.getElementById(canvasId), {
        type: "line",
        data: { labels: [], datasets: [{ label: "Risk score", data: [], borderColor: SERIES_COLORS[0], fill: false }] },
        options: {
            ...baseLineOptions({ min: 0, max: 100, ticks: { stepSize: 20 } }),
            plugins: { ...baseLineOptions().plugins, thresholds: RISK_THRESHOLDS }
        }
    });
}

function sensorChart(canvasId) {
    return new Chart(document.getElementById(canvasId), {
        type: "line",
        data: {
            labels: [],
            datasets: G.features.map((f, i) => ({
                label: `${G.sensorInfo[f].label} · ${G.sensorInfo[f].gas}`,
                data: [],
                borderColor: SERIES_COLORS[i],
                backgroundColor: SERIES_COLORS[i]
            }))
        },
        options: baseLineOptions({ title: { display: true, text: "ADC value" } }, true)
    });
}

let liveRisk = null;
let liveSensors = null;


// ------------------------------------------------------------
// Overview
// ------------------------------------------------------------

function sparkline(points, color) {
    if (points.length < 2) return "";
    const w = 240, h = 44;
    const step = w / (points.length - 1);
    const coords = points.map((p, i) => `${(i * step).toFixed(1)},${(h - (p.risk / 100) * h).toFixed(1)}`);
    return `<svg viewBox="0 0 ${w} ${h}" class="w-full h-11" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="${w}" y1="${h - 0.6 * h}" y2="${h - 0.6 * h}" stroke="#334155" stroke-width="1" vector-effect="non-scaling-stroke"/>
        <polyline points="${coords.join(" ")}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    </svg>`;
}

function renderOverview(state) {
    const s = state.summary;
    const worst = s.worst_severity || "SAFE";
    const status = document.getElementById("kpiStatus");
    status.innerHTML = s.max_risk === null ? "--" : pill(worst);
    document.getElementById("kpiStatusSub").textContent = s.worst_zone ? `worst: ${zoneName(s.worst_zone)}` : "";
    FX.setNumber(document.getElementById("kpiRisk"), s.max_risk, v => `${Math.round(v)}/100`);
    document.getElementById("kpiRiskSub").textContent = s.worst_zone ? zoneName(s.worst_zone) : "";
    FX.setNumber(document.getElementById("kpiAlerts"), s.open_alerts);
    document.getElementById("kpiSensors").textContent = `${s.sensors_healthy}/${s.sensors_total}`;
    document.getElementById("kpiZonesOnline").textContent = `${s.online}/${s.zones} zones online`;
    FX.setNumber(document.getElementById("kpiValves"), s.valves_closed);

    const cards = document.getElementById("zoneCards");
    const firstRender = !cards.children.length;
    cards.innerHTML = state.zones.map(z => {
        const l = z.latest;
        const sev = l ? l.severity : "UNKNOWN";
        const danger = sev === "HIGH" || sev === "CRITICAL";
        const top = z.assessment && z.assessment.factors[0];
        return `<div class="zone-cell"><div class="card zone-card tilt p-5 ${danger ? "danger" : ""}" data-tilt="7" data-tilt-id="${z.id}"
                     onclick="selectZone('${z.id}')" role="button" tabindex="0"
                     onkeydown="if(event.key==='Enter')selectZone('${z.id}')">
            <div class="flex items-start justify-between gap-2">
                <div>
                    <p class="font-bold">${esc(z.name)}</p>
                    <p class="text-xs text-slate-500">${esc(z.description)}</p>
                </div>
                ${z.online ? pill(sev) : pill("OFFLINE")}
            </div>
            <div class="flex items-end justify-between mt-4">
                <div>
                    <p class="kpi-sub">Risk score</p>
                    <p class="text-3xl font-bold">${l ? Math.round(l.risk_score) : "--"}<span class="text-sm text-slate-500">/100</span></p>
                </div>
                <div class="text-right text-xs text-slate-400">
                    <p>Leak prob. <span class="text-white font-semibold">${l ? l.leak_probability.toFixed(0) + "%" : "--"}</span></p>
                    <p>Valve <span class="font-semibold ${z.valve_open ? "text-white" : "text-red-400"}">${z.valve_open ? "Open" : "CLOSED"}</span></p>
                    <p>Health <span class="text-white font-semibold">${z.health.score}%</span></p>
                </div>
            </div>
            <div class="mt-3">${sparkline(z.recent, SERIES_COLORS[0])}</div>
            <p class="text-xs text-slate-500 mt-1">${top && top.contribution > 0.02 ? `Top sensor: ${esc(top.label)} (${esc(top.gas)})` : "All sensors normal"} · ${esc(z.source || "—")}</p>
        </div></div>`;
    }).join("");
    FX.refreshTilt(cards);
    if (firstRender) FX.enter(cards.children, { y: 26, stagger: 0.07 });

    const alerts = state.open_alerts;
    document.getElementById("alertList").innerHTML = alerts.length ? alerts.map(a => `
        <div class="mini-card flex items-start gap-3">
            <div class="flex-1">
                <div class="flex items-center gap-2 flex-wrap">${pill(a.severity)}${a.simulated ? `<span class="pill">SIMULATION</span>` : ""}<span class="text-xs text-slate-500">${esc(a.type)} · ${fmtDateTime(a.ts)}</span></div>
                <p class="font-semibold mt-1">${esc(a.title)}</p>
                <p class="text-sm text-slate-400">${esc(a.message)}</p>
            </div>
            <button class="btn btn-ghost text-xs" onclick="acknowledgeAlert(${a.id})">Acknowledge</button>
        </div>`).join("") : `<p class="text-sm text-slate-500">No active alerts. All clear.</p>`;
}

const ACTION_LABELS = {
    VALVE_CLOSED: "⛔ Gas valve closed",
    VALVE_OPENED: "✅ Gas valve reopened",
    SIMULATE_LEAK: "💨 Leak simulation started",
    SIMULATE_FAULT: "🔧 Sensor fault simulated",
    SIMULATE_NORMAL: "Simulation reset to normal"
};

async function loadActions() {
    try {
        const actions = await api("/api/actions");
        document.getElementById("actionLog").innerHTML = actions.length ? actions.slice(0, 25).map(a => `
            <div class="flex justify-between gap-2 border-b border-slate-800 pb-2">
                <span>${esc(ACTION_LABELS[a.action] || a.action)} · ${esc(zoneName(a.zone_id))}${a.user_name ? ` <span class="text-slate-500">by ${esc(a.user_name)}</span>` : ""}</span>
                <span class="text-xs text-slate-500 whitespace-nowrap">${timeAgo(a.ts)}</span>
            </div>`).join("") : `<p class="text-slate-500">No operator actions yet.</p>`;
    } catch {
        // retried on the next cycle
    }
}


// ------------------------------------------------------------
// Zone monitor
// ------------------------------------------------------------

function arcPoint(value, r) {
    const angle = Math.PI * (1 - value / 100);
    return [100 + r * Math.cos(angle), 100 - r * Math.sin(angle)];
}

function arcPath(from, to, r) {
    const [x1, y1] = arcPoint(from, r);
    const [x2, y2] = arcPoint(to, r);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function buildGauge() {
    const svg = document.getElementById("riskGauge");
    const bands = [[0, 20, "SAFE"], [20, 40, "LOW"], [40, 60, "MODERATE"], [60, 80, "HIGH"], [80, 100, "CRITICAL"]];
    const track = bands.map(([a, b, level]) =>
        `<path d="${arcPath(a + 0.6, b - 0.6, 80)}" stroke="${SEVERITY_COLORS[level]}" stroke-opacity="0.22" stroke-width="14" fill="none"/>`
    ).join("");
    svg.innerHTML = `<defs>
            <filter id="gaugeGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
        </defs>
        ${track}
        <path id="gaugeValue" class="gauge-value" d="${arcPath(0, 100, 80)}" pathLength="100"
              stroke="${SEVERITY_COLORS.SAFE}" stroke-width="14" fill="none" stroke-linecap="round"
              stroke-dasharray="100" stroke-dashoffset="100" filter="url(#gaugeGlow)"/>
        <text id="gaugeNumber" x="100" y="92" text-anchor="middle" fill="#fff" font-size="34" font-weight="700" font-family="Space Grotesk, Inter, sans-serif">--</text>
        <text x="100" y="112" text-anchor="middle" fill="#6b7f9e" font-size="11">out of 100</text>
        <text x="20" y="116" text-anchor="middle" fill="#6b7f9e" font-size="9">0</text>
        <text x="180" y="116" text-anchor="middle" fill="#6b7f9e" font-size="9">100</text>`;
}

function renderGauge(risk, severity) {
    if (!document.getElementById("gaugeValue")) buildGauge();
    const arc = document.getElementById("gaugeValue");
    arc.setAttribute("stroke-dashoffset", risk === null ? 100 : 100 - Math.max(0.5, risk));
    arc.setAttribute("stroke", SEVERITY_COLORS[severity] || SEVERITY_COLORS.SAFE);
    FX.setNumber(document.getElementById("gaugeNumber"), risk);
}

function renderZone(state) {
    const z = state.zones.find(z => z.id === App.selectedZone);
    if (!z) return;
    const l = z.latest;
    const a = z.assessment;
    const rec = z.recommendation;

    document.getElementById("zdName").textContent = z.name;
    document.getElementById("zdDesc").textContent = z.description;
    document.getElementById("zdSeverity").outerHTML =
        `<span id="zdSeverity" class="pill sev-${z.online ? (l ? l.severity : "UNKNOWN") : "OFFLINE"}">${z.online ? (l ? l.severity : "--") : "OFFLINE"}</span>`;
    renderGauge(l ? l.risk_score : null, l ? l.severity : "SAFE");
    document.getElementById("zdLeakProb").textContent = l ? `${l.leak_probability.toFixed(1)}%` : "--";
    document.getElementById("zdConfidence").textContent = l ? `${l.confidence.toFixed(1)}%` : "--";
    document.getElementById("zdUpdated").textContent = l ? fmtTime(l.ts) : "--";
    document.getElementById("zdSource").textContent = z.source === "device" ? "📡 Live device" : z.source === "simulated" ? "🧪 Simulated feed" : "No data";

    if (a) {
        document.getElementById("zdSummary").textContent = a.summary;
        document.getElementById("zdGas").textContent = a.likely_gas || "None detected";
        document.getElementById("zdHazard").textContent = a.hazard ? (a.hazard === "toxic" ? "☠ Toxic" : "🔥 Flammable") : "—";
        const t = a.trend || {};
        document.getElementById("zdTrend").textContent =
            `${trendArrow(t.direction)}${t.minutes_to_high != null ? ` · HIGH in ~${t.minutes_to_high} min` : ""}`;
        const maxContribution = Math.max(0.05, ...a.factors.map(f => f.contribution));
        document.getElementById("zdFactors").innerHTML = a.factors.slice(0, 4).map(f => {
            const i = G.features.indexOf(f.sensor);
            return `<div class="flex items-center gap-3 text-sm">
                <span class="w-28 shrink-0"><span class="swatch" style="background:${SERIES_COLORS[i]}"></span>${esc(f.label)}</span>
                <div class="flex-1 level-track"><div class="level-fill" style="width:${(f.contribution / maxContribution) * 100}%;background:${SERIES_COLORS[i]}"></div></div>
                <span class="w-36 text-right text-slate-400 text-xs">${f.deviation_pct > 0 ? "+" : ""}${f.deviation_pct}% vs baseline</span>
            </div>`;
        }).join("");
    }

    if (rec) {
        const recColors = {
            IMMEDIATE_SHUTDOWN: SEVERITY_COLORS.CRITICAL, SHUTDOWN_RECOMMENDED: SEVERITY_COLORS.HIGH,
            PREPARE: SEVERITY_COLORS.MODERATE, SHUTDOWN_ACTIVE: "#0ea5e9", NONE: SEVERITY_COLORS.SAFE
        };
        document.getElementById("zdRecCard").style.borderLeftColor = recColors[rec.level];
        document.getElementById("zdRecTitle").textContent = rec.title;
        document.getElementById("zdRecReason").textContent = rec.reason;
        document.getElementById("zdRecActions").innerHTML = rec.actions.map(x => `<li>${esc(x)}</li>`).join("");
    }
    document.getElementById("zdValve").innerHTML = z.valve_open
        ? `<span class="text-emerald-400">Open</span>`
        : `<span class="text-red-400">CLOSED (shutdown active)</span>`;
    const shutdownBtn = document.getElementById("shutdownBtn");
    shutdownBtn.classList.toggle("hidden", !z.valve_open);
    shutdownBtn.classList.toggle("alert-flash", Boolean(rec && rec.shutdown));
    document.getElementById("reopenBtn").classList.toggle("hidden", z.valve_open);

    // Concentration bars
    if (l && a) {
        document.getElementById("zdSensors").innerHTML = a.factors
            .slice().sort((x, y) => G.features.indexOf(x.sensor) - G.features.indexOf(y.sensor))
            .map(f => {
                const pct = v => Math.min(100, Math.max(0, v / 1023 * 100));
                const above = f.value > f.normal_max;
                const health = z.health.sensors.find(s => s.sensor === f.sensor);
                const i = G.features.indexOf(f.sensor);
                return `<div>
                    <div class="flex justify-between text-sm mb-1">
                        <span><span class="swatch" style="background:${SERIES_COLORS[i]}"></span>${esc(f.label)} <span class="text-slate-500">· ${esc(f.gas)}</span></span>
                        <span class="font-semibold">${f.value.toFixed(0)} ${above ? `<span class="text-xs text-orange-300">▲ above normal</span>` : ""}${health && health.status !== "HEALTHY" ? ` ${pill(health.status)}` : ""}</span>
                    </div>
                    <div class="level-track">
                        <div class="level-normal" style="left:0;width:${pct(f.normal_max)}%"></div>
                        <div class="level-fill" style="width:${pct(f.value)}%;background:${SERIES_COLORS[i]}"></div>
                        <div class="level-baseline" style="left:${pct(f.baseline)}%"></div>
                    </div>
                </div>`;
            }).join("");
    }

    // Trend table
    const tr = z.trends;
    document.getElementById("zdTrendWindow").textContent = tr.risk.window_minutes
        ? `Change over the last ${tr.risk.window_minutes} min · risk ${trendArrow(tr.risk.direction).toLowerCase()} (${tr.risk.slope_per_min > 0 ? "+" : ""}${tr.risk.slope_per_min}/min)`
        : "Collecting data for trend analysis…";
    document.getElementById("zdTrendTable").innerHTML = G.features.map(f => {
        const t = tr.sensors[f];
        if (!t) return "";
        const color = t.direction === "rising" ? "text-orange-300" : t.direction === "falling" ? "text-sky-300" : "text-slate-400";
        return `<tr>
            <td>${esc(G.sensorInfo[f].label)}</td>
            <td>${t.current}</td>
            <td class="text-slate-400">${t.min}–${t.max}</td>
            <td>${t.slope_per_min > 0 ? "+" : ""}${t.slope_per_min}</td>
            <td class="${color}">${trendArrow(t.direction)}</td>
        </tr>`;
    }).join("") || `<tr><td colspan="5" class="text-slate-500">Collecting data…</td></tr>`;

    // Live charts
    if (!liveRisk) liveRisk = riskChart("liveRiskChart");
    if (!liveSensors) liveSensors = sensorChart("liveSensorChart");
    const labels = z.recent.map(p => fmtTime(p.ts));
    liveRisk.data.labels = labels;
    liveRisk.data.datasets[0].data = z.recent.map(p => p.risk);
    liveRisk.update("none");
    liveSensors.data.labels = labels;
    G.features.forEach((f, i) => { liveSensors.data.datasets[i].data = z.recent.map(p => p[f]); });
    liveSensors.update("none");
}

function requestShutdown() {
    const name = zoneName(App.selectedZone);
    confirmAction(
        "Emergency shutdown",
        `Close the gas supply valve for ${name}? Gas flow to the zone will stop until the valve is reopened.`,
        "Close gas valve",
        () => setValve(App.selectedZone, false)
    );
}

function requestReopen() {
    const zone = App.state.zones.find(z => z.id === App.selectedZone);
    const unsafe = zone.latest && zone.latest.severity !== "SAFE";
    confirmAction(
        "Reopen gas valve",
        unsafe
            ? `Readings in ${zone.name} are not SAFE yet. Only reopen the valve after the leak has been found and repaired.`
            : `Confirm the leak in ${zone.name} has been inspected and repaired before reopening.`,
        "Reopen valve",
        () => setValve(App.selectedZone, true),
        unsafe
    );
}

async function setValve(zoneId, open) {
    try {
        await api(`/api/zones/${zoneId}/valve`, {
            method: "POST",
            body: { open, reason: open ? "Reopened by operator" : "Emergency shutdown by operator" }
        });
        toast(open ? `Gas valve reopened - ${zoneName(zoneId)}` : `Gas valve CLOSED - ${zoneName(zoneId)}`, open ? "SAFE" : "HIGH");
        loadActions();
    } catch (err) {
        toast(err.message, "HIGH");
    }
}

async function simulate(action) {
    try {
        await api(`/api/zones/${App.selectedZone}/simulate`, { method: "POST", body: { action } });
        const messages = {
            leak: "Leak scenario started - watch the risk score.",
            fault: "Sensor fault injected - equipment health flags it after ~30 readings.",
            normal: "Zone returned to normal readings."
        };
        toast(messages[action], action === "normal" ? "SAFE" : "MODERATE");
        loadActions();
    } catch (err) {
        toast(err.message, "HIGH");
    }
}


// ------------------------------------------------------------
// Equipment health
// ------------------------------------------------------------

function renderEquipment(state) {
    document.getElementById("equipmentGrid").innerHTML = state.zones.map(z => {
        const h = z.health;
        return `<div class="card p-6">
            <div class="flex items-start justify-between mb-4">
                <div>
                    <h3 class="font-bold text-lg">${esc(z.name)}</h3>
                    <p class="text-xs text-slate-500">Last reading ${timeAgo(h.last_seen)} · ${esc(z.source || "no source")}</p>
                </div>
                <div class="text-right">
                    ${pill(h.status)}
                    <p class="text-2xl font-bold mt-1">${h.score}%</p>
                    <p class="kpi-sub">health score</p>
                </div>
            </div>
            <table class="data-table">
                <thead><tr><th>Sensor</th><th>Status</th><th>Last value</th><th>Diagnosis</th></tr></thead>
                <tbody>${h.sensors.map(s => `<tr>
                    <td>${esc(s.label)}</td>
                    <td>${pill(s.status)}</td>
                    <td>${s.last_value ?? "--"}</td>
                    <td class="text-slate-400">${esc(s.issue)}</td>
                </tr>`).join("")}</tbody>
            </table>
            ${z.simulated_fault ? `<p class="text-xs text-amber-300 mt-3">Simulated fault active on ${esc(G.sensorInfo[z.simulated_fault.sensor].label)} (${z.simulated_fault.ticks} readings left)</p>` : ""}
        </div>`;
    }).join("");
}


// ------------------------------------------------------------
// Cloud & devices
// ------------------------------------------------------------

async function loadCloudConfig() {
    try {
        const h = await fetch("/health").then(r => r.json());
        const rows = [
            ["Service", h.status === "online" ? "🟢 Online" : h.status],
            ["AI engine", "Active"],
            ["Simulator", h.simulation ? "Enabled for zones without a device" : "Disabled"],
            ["Device API key", h.ingest_key_required ? "Required (X-API-Key)" : "Not required - set INGEST_API_KEY in production"],
            ["Alert webhook", h.webhook_configured ? "Configured" : "Not configured (ALERT_WEBHOOK_URL)"],
            ["AI assistant", h.assistant === "online" ? "Online" : "Offline mode"],
            ["Data retention", `${h.retention_days} days`]
        ];
        document.getElementById("cloudConfig").innerHTML = rows.map(([k, v]) =>
            `<div class="flex justify-between gap-4 border-b border-slate-800 pb-2"><dt class="text-slate-500">${esc(k)}</dt><dd class="text-right">${esc(v)}</dd></div>`
        ).join("");
    } catch {
        // shown on the next visit to the tab
    }

}

function renderSources(state) {
    document.getElementById("sourceTable").innerHTML = state.zones.map(z => `<tr>
        <td>${esc(z.name)}</td>
        <td>${z.source === "device" ? "📡 Device" : z.source === "simulated" ? "🧪 Simulator" : "—"}</td>
        <td>${z.online ? `<span class="pill sev-HEALTHY">ONLINE</span>` : pill("OFFLINE")}</td>
        <td class="text-slate-400">${timeAgo(z.health.last_seen)}</td>
    </tr>`).join("");
}


// ------------------------------------------------------------
// Wiring
// ------------------------------------------------------------

let actionsLoadedAt = 0;

onState(state => {
    const danger = state.zones.some(z => z.latest && (z.latest.severity === "HIGH" || z.latest.severity === "CRITICAL"));
    document.body.classList.toggle("danger-mode", danger);
    if (App.activeTab === "overview") {
        renderOverview(state);
        if (Date.now() - actionsLoadedAt > 10000) {
            actionsLoadedAt = Date.now();
            loadActions();
        }
    }
    if (App.activeTab === "zone") renderZone(state);
    if (App.activeTab === "equipment") renderEquipment(state);
    if (App.activeTab === "cloud") renderSources(state);
});

document.addEventListener("gg:tab", e => {
    if (e.detail === "cloud") loadCloudConfig();
    if (e.detail === "overview") actionsLoadedAt = 0;
});
