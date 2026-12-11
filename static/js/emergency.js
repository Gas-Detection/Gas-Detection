// ============================================================
// EMERGENCY - GPS location sharing, one-tap SOS, nearby services
// ============================================================

const Emergency = {
    position: loadJSON("gg_last_position", null),
    map: null,
    meMarker: null,
    serviceLayer: null,
    services: [],
    filter: "all",
    watchId: null,
    sosTimer: null
};

const SERVICE_TYPES = {
    fire_station: { label: "Fire station", icon: "🚒", color: "#d03b3b" },
    hospital: { label: "Hospital", icon: "🏥", color: "#3987e5" },
    police: { label: "Police", icon: "🚓", color: "#9085e9" }
};


// ------------------------------------------------------------
// GPS location
// ------------------------------------------------------------

function setPosition(lat, lng, accuracy) {
    Emergency.position = { lat, lng, accuracy, ts: Date.now() / 1000 };
    saveJSON("gg_last_position", Emergency.position);
    renderPosition();
}

function renderPosition() {
    const p = Emergency.position;
    if (!p) return;
    document.getElementById("gpsLat").textContent = p.lat.toFixed(5);
    document.getElementById("gpsLng").textContent = p.lng.toFixed(5);
    document.getElementById("gpsAcc").textContent = p.accuracy != null ? `±${Math.round(p.accuracy)} m` : "manual";
    document.getElementById("gpsTime").textContent = timeAgo(p.ts);
    document.getElementById("gpsStatus").textContent = "Location ready. It is attached to SOS alerts automatically.";

    ensureMap();
    if (!Emergency.map) return;
    const latlng = [p.lat, p.lng];
    if (!Emergency.meMarker) {
        Emergency.meMarker = L.circleMarker(latlng, {
            radius: 9, color: "#ffffff", weight: 2, fillColor: "#0ea5e9", fillOpacity: 1
        }).addTo(Emergency.map).bindPopup("You are here");
        Emergency.map.setView(latlng, 14);
    } else {
        Emergency.meMarker.setLatLng(latlng);
    }
}

function ensureMap() {
    if (Emergency.map || typeof L === "undefined") return;
    const start = Emergency.position ? [Emergency.position.lat, Emergency.position.lng] : [20.59, 78.96];
    Emergency.map = L.map("map").setView(start, Emergency.position ? 14 : 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors"
    }).addTo(Emergency.map);
    Emergency.serviceLayer = L.layerGroup().addTo(Emergency.map);
}

function locate() {
    return new Promise(resolve => {
        if (!navigator.geolocation) {
            document.getElementById("gpsStatus").textContent = "Geolocation is not supported by this browser. Enter a location manually.";
            resolve(Emergency.position);
            return;
        }
        document.getElementById("gpsStatus").textContent = "Getting your location…";
        navigator.geolocation.getCurrentPosition(
            pos => {
                setPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
                startWatching();
                resolve(Emergency.position);
            },
            err => {
                const reasons = {
                    1: "Location permission was denied. Allow location access in the browser or enter it manually.",
                    2: "Your position is unavailable right now.",
                    3: "Getting your location timed out."
                };
                document.getElementById("gpsStatus").textContent = reasons[err.code] || err.message;
                resolve(Emergency.position);
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );
    });
}

function startWatching() {
    if (Emergency.watchId !== null || !navigator.geolocation) return;
    Emergency.watchId = navigator.geolocation.watchPosition(
        pos => setPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
        () => {},
        { enableHighAccuracy: true, maximumAge: 30000 }
    );
}

function setManualLocation() {
    const lat = Number(document.getElementById("manualLat").value);
    const lng = Number(document.getElementById("manualLng").value);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        toast("Enter a valid latitude and longitude.", "MODERATE");
        return;
    }
    setPosition(lat, lng, null);
}

function mapsLink(p) {
    return `https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
}

async function shareLocation() {
    const p = Emergency.position || await locate();
    if (!p) return;
    const text = `My current location: ${mapsLink(p)}`;
    if (navigator.share) {
        try {
            await navigator.share({ title: "My location", text, url: mapsLink(p) });
            return;
        } catch {
            // user cancelled - fall through to the copy option
        }
    }
    try {
        await navigator.clipboard.writeText(text);
        toast("Location link copied to the clipboard.", "SAFE");
    } catch {
        showModal("Share location", `<p class="break-all">${esc(text)}</p>`, [{ label: "Close" }]);
    }
}


// ------------------------------------------------------------
// One-tap SOS
// ------------------------------------------------------------

function startSOS() {
    if (Emergency.sosTimer) return;
    let remaining = 3;
    // Start locating immediately so the fix is ready when the countdown ends
    const locating = locate();
    const render = () => showModal(
        "Sending SOS…",
        `<p class="text-5xl font-bold text-center text-red-400 my-4">${remaining}</p>
         <p class="text-center">An emergency alert with your location will be sent.</p>`,
        [
            { label: "Cancel", className: "btn-ghost", onClick: cancelSOS },
            { label: "Send now", className: "btn-danger", keepOpen: true, onClick: () => { remaining = 0; tick(); } }
        ]
    );
    const tick = async () => {
        if (remaining <= 0) {
            clearInterval(Emergency.sosTimer);
            Emergency.sosTimer = null;
            await sendSOS(locating);
            return;
        }
        render();
        remaining -= 1;
    };
    tick();
    Emergency.sosTimer = setInterval(tick, 1000);
}

function cancelSOS() {
    clearInterval(Emergency.sosTimer);
    Emergency.sosTimer = null;
    toast("SOS cancelled.", "SAFE");
}

async function sendSOS(locating) {
    showModal("Sending SOS…", `<p>Contacting the monitoring server…</p>`, []);
    const p = await Promise.race([locating, new Promise(r => setTimeout(() => r(Emergency.position), 5000))]);
    const zoneId = document.getElementById("sosZone").value || null;
    const message = document.getElementById("sosMessage").value.trim() || "Gas leak emergency - I need help.";

    let result = null;
    try {
        result = await api("/api/sos", {
            method: "POST",
            body: {
                latitude: p ? p.lat : null,
                longitude: p ? p.lng : null,
                accuracy: p ? p.accuracy : null,
                zone_id: zoneId,
                message
            }
        });
    } catch (err) {
        // Still offer the phone options - they work without the server
        toast(`Server unreachable: ${err.message}`, "HIGH");
    }

    const location = p ? mapsLink(p) : "location unavailable";
    const zoneText = zoneId ? ` Zone: ${zoneName(zoneId)}.` : "";
    const smsText = `SOS! ${message}${zoneText} Location: ${location}`;
    const contacts = result ? result.contacts : [];
    const phones = contacts.map(c => c.phone.replace(/[^\d+]/g, "")).join(",");

    const actions = [
        { label: `📞 Call ${G.emergencyNumber}`, className: "btn-danger", href: `tel:${G.emergencyNumber}` },
        { label: `🚒 Fire ${G.fireNumber}`, href: `tel:${G.fireNumber}` }
    ];
    if (phones) actions.push({ label: "💬 SMS contacts", href: `sms:${phones}?body=${encodeURIComponent(smsText)}` });
    actions.push({ label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(smsText)}`, external: true });
    actions.push({ label: "Close" });

    showModal(
        result ? "✅ SOS alert sent" : "⚠ SOS not delivered to server",
        `<p>${result ? "The alert is live on every open dashboard and has been sent to the configured webhook." : "Use the options below to call or message for help directly."}</p>
         <p class="mt-3 text-slate-400">Location: ${p ? `<a class="text-sky-400 underline" target="_blank" href="${esc(location)}">${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</a>` : "unavailable"}</p>
         ${contacts.length ? `<p class="mt-2 text-slate-400">Contacts: ${contacts.map(c => esc(c.name)).join(", ")}</p>` : `<p class="mt-2 text-slate-400">No emergency contacts saved yet - add them in the Emergency tab.</p>`}
         <p class="mt-3 font-semibold">Leave the area now. Do not use switches or open flames.</p>`,
        actions
    );
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}


// ------------------------------------------------------------
// Emergency contacts
// ------------------------------------------------------------

async function loadContacts() {
    try {
        const contacts = await api("/api/contacts");
        document.getElementById("contactList").innerHTML = contacts.length ? contacts.map(c => `
            <div class="mini-card flex items-center justify-between gap-2">
                <div>
                    <p class="font-semibold">${esc(c.name)} ${c.relation ? `<span class="text-xs text-slate-500">· ${esc(c.relation)}</span>` : ""}</p>
                    <a class="text-sm text-sky-400" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>
                </div>
                <button class="btn btn-ghost text-xs" onclick="deleteContact(${c.id})" aria-label="Remove ${esc(c.name)}">✕</button>
            </div>`).join("") : `<p class="text-sm text-slate-500">No contacts yet.</p>`;
    } catch (err) {
        toast(err.message, "HIGH");
    }
}

async function addContact(event) {
    event.preventDefault();
    try {
        await api("/api/contacts", {
            method: "POST",
            body: {
                name: document.getElementById("contactName").value,
                phone: document.getElementById("contactPhone").value,
                relation: document.getElementById("contactRelation").value
            }
        });
        event.target.reset();
        loadContacts();
    } catch (err) {
        toast(err.message, "HIGH");
    }
}

async function deleteContact(id) {
    try {
        await api(`/api/contacts/${id}`, { method: "DELETE" });
        loadContacts();
    } catch (err) {
        toast(err.message, "HIGH");
    }
}


// ------------------------------------------------------------
// Nearby emergency services (OpenStreetMap Overpass API)
// ------------------------------------------------------------

function distanceKm(a, b) {
    const R = 6371;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const h = Math.sin(dLat / 2) ** 2 +
        Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

async function findServices() {
    const p = Emergency.position || await locate();
    const list = document.getElementById("serviceList");
    if (!p) {
        list.innerHTML = `<p class="text-sm text-slate-500">A location is needed to search for nearby services.</p>`;
        return;
    }
    const radius = Number(document.getElementById("serviceRadius").value);
    list.innerHTML = `<p class="text-sm text-slate-400">Searching within ${radius / 1000} km…</p>`;

    const around = `(around:${radius},${p.lat},${p.lng})`;
    const query = `[out:json][timeout:25];(${Object.keys(SERVICE_TYPES)
        .map(t => `nwr["amenity"="${t}"]${around};`).join("")});out center 100;`;

    try {
        const response = await fetch("https://overpass-api.de/api/interpreter", {
            method: "POST",
            body: "data=" + encodeURIComponent(query),
            headers: { "Content-Type": "application/x-www-form-urlencoded" }
        });
        if (!response.ok) throw new Error(`Map service returned ${response.status}`);
        const data = await response.json();
        Emergency.services = data.elements.map(el => {
            const lat = el.lat ?? el.center?.lat;
            const lng = el.lon ?? el.center?.lon;
            const tags = el.tags || {};
            return {
                type: tags.amenity,
                name: tags.name || tags["name:en"] || SERVICE_TYPES[tags.amenity].label,
                phone: tags.phone || tags["contact:phone"] || tags["emergency:phone"] || null,
                address: [tags["addr:housenumber"], tags["addr:street"], tags["addr:city"]].filter(Boolean).join(", "),
                lat, lng,
                distance: distanceKm(p, { lat, lng })
            };
        }).filter(s => s.lat && SERVICE_TYPES[s.type]).sort((a, b) => a.distance - b.distance);
        renderServices();
    } catch (err) {
        renderServiceFallback(p, err.message);
    }
}

function renderServices() {
    const p = Emergency.position;
    const shown = Emergency.services.filter(s => Emergency.filter === "all" || s.type === Emergency.filter);
    const list = document.getElementById("serviceList");

    ensureMap();
    if (Emergency.serviceLayer) {
        Emergency.serviceLayer.clearLayers();
        for (const s of shown.slice(0, 60)) {
            const t = SERVICE_TYPES[s.type];
            L.circleMarker([s.lat, s.lng], { radius: 7, color: "#0f172a", weight: 2, fillColor: t.color, fillOpacity: 1 })
                .bindPopup(`${t.icon} <b>${esc(s.name)}</b><br>${s.distance.toFixed(1)} km`)
                .addTo(Emergency.serviceLayer);
        }
        if (shown.length && Emergency.meMarker) {
            const bounds = L.latLngBounds([[p.lat, p.lng], ...shown.slice(0, 10).map(s => [s.lat, s.lng])]);
            Emergency.map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
        }
    }

    if (!shown.length) {
        renderServiceFallback(p, null);
        return;
    }
    list.innerHTML = shown.slice(0, 40).map(s => {
        const t = SERVICE_TYPES[s.type];
        return `<div class="mini-card flex items-center gap-3">
            <span class="text-2xl" aria-hidden="true">${t.icon}</span>
            <div class="flex-1 min-w-0">
                <p class="font-semibold truncate">${esc(s.name)}</p>
                <p class="text-xs text-slate-500">${t.label} · ${s.distance.toFixed(1)} km${s.address ? ` · ${esc(s.address)}` : ""}</p>
            </div>
            ${s.phone ? `<a class="btn btn-ghost text-xs" href="tel:${esc(s.phone)}">📞 Call</a>` : ""}
            <a class="btn btn-primary text-xs" target="_blank" rel="noopener"
               href="https://www.google.com/maps/dir/?api=1&origin=${p.lat},${p.lng}&destination=${s.lat},${s.lng}">Directions</a>
        </div>`;
    }).join("");
}

function renderServiceFallback(p, errorMessage) {
    const search = q => `https://www.google.com/maps/search/${encodeURIComponent(q)}/@${p.lat},${p.lng},14z`;
    document.getElementById("serviceList").innerHTML = `
        <p class="text-sm text-slate-400 mb-3">${errorMessage ? `Could not load map data (${esc(errorMessage)}).` : "No services found in this radius - try a larger one."} Search in Google Maps instead:</p>
        <div class="flex flex-wrap gap-2">
            <a class="btn btn-ghost text-sm" target="_blank" rel="noopener" href="${search("fire station")}">🚒 Fire stations</a>
            <a class="btn btn-ghost text-sm" target="_blank" rel="noopener" href="${search("hospital")}">🏥 Hospitals</a>
            <a class="btn btn-ghost text-sm" target="_blank" rel="noopener" href="${search("police station")}">🚓 Police</a>
        </div>`;
}


// ------------------------------------------------------------
// Wiring
// ------------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("#serviceFilters .range-btn").forEach(btn => btn.addEventListener("click", () => {
        Emergency.filter = btn.dataset.type;
        document.querySelectorAll("#serviceFilters .range-btn").forEach(b => b.classList.toggle("active", b === btn));
        if (Emergency.services.length) renderServices();
    }));
});

document.addEventListener("gg:tab", e => {
    if (e.detail !== "emergency") return;
    document.getElementById("sosZone").value = document.getElementById("sosZone").value || "";
    loadContacts();
    // Leaflet needs a visible container to size itself
    setTimeout(() => {
        ensureMap();
        if (Emergency.map) Emergency.map.invalidateSize();
        renderPosition();
    }, 50);
});
