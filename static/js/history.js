// ============================================================
// HISTORICAL SENSOR DATA ANALYSIS + TREND ANALYSIS
// ============================================================

let histMinutes = 60;
let histRisk = null;
let histSensors = null;

function historyLabel(ts) {
    const d = new Date(ts * 1000);
    return histMinutes > 1440
        ? d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
        : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: histMinutes <= 60 ? "2-digit" : undefined });
}

async function loadHistory() {
    const zone = document.getElementById("histZone").value;
    const query = `zone=${encodeURIComponent(zone)}&minutes=${histMinutes}`;
    document.getElementById("exportBtn").href = `/api/history/export.csv?${query}`;

    let data;
    try {
        data = await api(`/api/history?${query}`);
    } catch (err) {
        toast(err.message, "HIGH");
        return;
    }

    document.getElementById("hCount").textContent = data.count.toLocaleString();
    document.getElementById("hAvg").textContent = data.avg_risk === null ? "--" : `${data.avg_risk}/100`;
    document.getElementById("hMax").textContent = data.max_risk === null ? "--" : `${Math.round(data.max_risk)}/100`;
    document.getElementById("hEpisodes").textContent = data.episodes.length;

    if (!histRisk) histRisk = riskChart("histRiskChart");
    if (!histSensors) histSensors = sensorChart("histSensorChart");

    const labels = data.readings.map(r => historyLabel(r.ts));
    histRisk.data.labels = labels;
    histRisk.data.datasets[0].data = data.readings.map(r => r.risk_score);
    histRisk.update("none");
    histSensors.data.labels = labels;
    G.features.forEach((f, i) => { histSensors.data.datasets[i].data = data.readings.map(r => r[f]); });
    histSensors.update("none");

    document.getElementById("hStatsTable").innerHTML = G.features.map((f, i) => {
        const s = data.stats[f];
        const t = data.trends.sensors[f];
        return `<tr>
            <td><span class="swatch" style="background:${SERIES_COLORS[i]}"></span>${esc(G.sensorInfo[f].label)}</td>
            <td class="text-slate-400">${esc(G.sensorInfo[f].gas)}</td>
            <td>${s.min ?? "--"}</td>
            <td>${s.avg ?? "--"}</td>
            <td>${s.max ?? "--"}</td>
            <td>${t ? trendArrow(t.direction) : "--"}</td>
        </tr>`;
    }).join("");

    const total = Math.max(1, data.count);
    document.getElementById("hSeverity").innerHTML = ["SAFE", "LOW", "MODERATE", "HIGH", "CRITICAL"].map(level => [level, data.severity_counts[level]]).map(([level, count]) => `
        <div>
            <div class="flex justify-between text-sm mb-1">${pill(level)}<span class="text-slate-400">${count.toLocaleString()} · ${(count / total * 100).toFixed(1)}%</span></div>
            <div class="level-track"><div class="level-fill" style="width:${count / total * 100}%;background:${SEVERITY_COLORS[level]}"></div></div>
        </div>`).join("");

    document.getElementById("hEpisodeList").innerHTML = data.episodes.length
        ? data.episodes.slice().reverse().map(e => `
            <div class="mini-card">
                <p class="font-semibold">${fmtDateTime(e.start)}</p>
                <p class="text-slate-400 text-xs">Lasted ${Math.max(1, Math.round(e.end - e.start))}s · ${e.readings} readings · peak risk ${Math.round(e.peak_risk)}</p>
            </div>`).join("")
        : `<p class="text-slate-500">No leak episodes in this period.</p>`;
}

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("#histRange .range-btn").forEach(btn => btn.addEventListener("click", () => {
        histMinutes = Number(btn.dataset.minutes);
        document.querySelectorAll("#histRange .range-btn").forEach(b => b.classList.toggle("active", b === btn));
        loadHistory();
    }));
});

document.addEventListener("gg:tab", e => {
    if (e.detail === "history") {
        document.getElementById("histZone").value = App.selectedZone;
        loadHistory();
    }
});

// Keep short ranges fresh while the tab is open
setInterval(() => {
    if (App.activeTab === "history" && histMinutes <= 60) loadHistory();
}, 10000);
