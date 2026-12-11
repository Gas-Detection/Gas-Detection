// ============================================================
// GASGUARD 3D - the "sensor core" scene (Three.js)
// Usage: <div data-hero3d="hero|auth"></div>
// ============================================================

import * as THREE from "../vendor/three.module.js";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function glowTexture(inner, outer) {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.35, outer);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function particleSprite() {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.3, "rgba(255,255,255,0.6)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(canvas);
}

function createScene(container) {
    const mode = container.dataset.hero3d || "hero";
    const isHero = mode === "hero";

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
        container.classList.add("no-webgl");
        return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 0, isHero ? 7.2 : 9);

    const world = new THREE.Group();
    scene.add(world);

    const CYAN = new THREE.Color("#22d3ee");
    const VIOLET = new THREE.Color("#a78bfa");
    const SKY = new THREE.Color("#38bdf8");
    const RED = new THREE.Color("#ff3b5c");

    // --- Holographic LPG gas cylinder ---------------------------------
    const core = new THREE.Group();
    core.position.y = -0.05;
    core.scale.setScalar(0.8);
    world.add(core);

    const neonLine = (color, opacity = 0.9) => new THREE.LineBasicMaterial({
        color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false
    });

    // Body silhouette (radius, height): rounded base, straight wall, domed shoulder
    const profile = [
        [0.0, -1.55], [0.5, -1.55], [0.78, -1.5], [0.9, -1.4], [0.95, -1.22],
        [0.95, 0.85], [0.93, 1.07], [0.86, 1.27], [0.72, 1.44], [0.52, 1.55], [0.3, 1.61], [0.0, 1.63]
    ];
    const radiusAt = y => {
        for (let i = 1; i < profile.length; i++) {
            const [r0, y0] = profile[i - 1];
            const [r1, y1] = profile[i];
            if (y >= y0 && y <= y1) return r0 + (r1 - r0) * ((y - y0) / (y1 - y0 || 1));
        }
        return 0;
    };

    // Translucent glass shell
    const body = new THREE.Mesh(
        new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 64),
        new THREE.MeshBasicMaterial({
            color: CYAN, transparent: true, opacity: 0.07, side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending, depthWrite: false
        })
    );
    core.add(body);

    // Wireframe: meridians following the silhouette + latitude rings
    const circle = (radius, y, segments = 72) => {
        const pts = [];
        for (let i = 0; i <= segments; i++) {
            const a = (i / segments) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
        }
        return new THREE.BufferGeometry().setFromPoints(pts);
    };
    const meridianMat = neonLine(CYAN, 0.55);
    for (let m = 0; m < 18; m++) {
        const a = (m / 18) * Math.PI * 2;
        const pts = profile.map(([r, y]) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
        core.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), meridianMat));
    }
    const latitudeMat = neonLine(CYAN, 0.7);
    [-1.4, -1.0, -0.55, -0.1, 0.35, 0.8, 1.2, 1.45].forEach(y => {
        core.add(new THREE.Line(circle(radiusAt(y), y), latitudeMat));
    });

    // Two bright violet label bands, like the stripes on a real cylinder
    [0.2, -0.25].forEach(y => {
        const band = new THREE.Mesh(
            new THREE.CylinderGeometry(0.965, 0.965, 0.12, 64, 1, true),
            new THREE.MeshBasicMaterial({ color: VIOLET, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        band.position.y = y;
        core.add(band);
    });

    // Foot ring the cylinder stands on
    const foot = new THREE.Group();
    const footMat = neonLine(SKY, 0.8);
    foot.add(new THREE.Line(circle(0.78, -1.55), footMat));
    foot.add(new THREE.Line(circle(0.78, -1.95), footMat));
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        foot.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(Math.cos(a) * 0.78, -1.55, Math.sin(a) * 0.78),
            new THREE.Vector3(Math.cos(a) * 0.78, -1.95, Math.sin(a) * 0.78)
        ]), footMat));
    }
    core.add(foot);

    // Protective collar with a handle rim around the valve
    const collarMat = neonLine(SKY, 0.85);
    core.add(new THREE.Line(circle(0.46, 1.6), collarMat));
    core.add(new THREE.Line(circle(0.46, 2.08), collarMat));
    for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        if (i === 0) continue; // opening where the nozzle points out
        core.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(Math.cos(a) * 0.46, 1.6, Math.sin(a) * 0.46),
            new THREE.Vector3(Math.cos(a) * 0.46, 2.08, Math.sin(a) * 0.46)
        ]), collarMat));
    }
    const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.46, 0.025, 8, 64),
        new THREE.MeshBasicMaterial({ color: SKY, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 2.08;
    core.add(rim);

    // Valve: stem, hand-wheel and side nozzle (the leak source)
    const valveMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#c4b5fd"), transparent: true, opacity: 0.95 });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.42, 20), valveMat);
    stem.position.y = 1.8;
    core.add(stem);
    const wheel = new THREE.Group();
    wheel.position.y = 2.05;
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.03, 10, 48), valveMat);
    wheelRing.rotation.x = Math.PI / 2;
    wheel.add(wheelRing);
    for (let i = 0; i < 4; i++) {
        const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.44, 6), valveMat);
        spoke.rotation.z = Math.PI / 2;
        spoke.rotation.y = (i / 4) * Math.PI;
        wheel.add(spoke);
    }
    core.add(wheel);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.42, 14), valveMat);
    nozzle.rotation.z = Math.PI / 2;
    nozzle.position.set(0.27, 1.78, 0);
    core.add(nozzle);
    const NOZZLE_TIP = new THREE.Vector3(0.5, 1.78, 0);

    // Warning glow at the nozzle while gas escapes
    const warnGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture("rgba(255,120,140,1)", "rgba(255,59,92,0.35)"),
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    warnGlow.position.copy(NOZZLE_TIP);
    warnGlow.scale.set(0.9, 0.9, 1);
    core.add(warnGlow);

    // Inner glow so the glass body reads as lit from inside
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture("rgba(165,243,252,0.55)", "rgba(34,211,238,0.12)"),
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    glow.scale.set(4.2, 5.2, 1);
    core.add(glow);

    // Scanner: a bright ring + faint plane sweeping up and down the body
    const scanner = new THREE.Group();
    const scanRing = new THREE.Mesh(
        new THREE.TorusGeometry(1.04, 0.012, 8, 96),
        new THREE.MeshBasicMaterial({ color: new THREE.Color("#a5f3fc"), transparent: true, opacity: 1, blending: THREE.AdditiveBlending })
    );
    scanRing.rotation.x = Math.PI / 2;
    scanner.add(scanRing);
    const scanPlane = new THREE.Mesh(
        new THREE.CircleGeometry(1.04, 64),
        new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.08, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    scanPlane.rotation.x = -Math.PI / 2;
    scanner.add(scanPlane);
    core.add(scanner);

    // Hologram projector pad under the cylinder
    const pad = new THREE.Group();
    pad.position.y = -2.0;
    [0.95, 1.3, 1.7].forEach((r, i) => pad.add(new THREE.Line(circle(r, 0, 96), neonLine(i === 1 ? VIOLET : CYAN, 0.55 - i * 0.12))));
    const ticks = new THREE.Group();
    for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        const len = i % 3 === 0 ? 0.16 : 0.07;
        ticks.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(Math.cos(a) * 1.7, 0, Math.sin(a) * 1.7),
            new THREE.Vector3(Math.cos(a) * (1.7 + len), 0, Math.sin(a) * (1.7 + len))
        ]), neonLine(CYAN, 0.6)));
    }
    pad.add(ticks);
    const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.0, 1.35, 3.9, 64, 1, true),
        new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.035, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    beam.position.y = 1.95;
    pad.add(beam);
    core.add(pad);

    // --- Orbit rings -------------------------------------------------
    const rings = [];
    [[1.85, CYAN, 0.35, [1.2, 0.2, 0]], [2.15, VIOLET, 0.28, [0.4, 1.1, 0.3]], [2.45, SKY, 0.18, [1.7, -0.6, 0.2]]]
        .forEach(([radius, color, opacity, rot]) => {
            const ring = new THREE.Mesh(
                new THREE.TorusGeometry(radius, 0.006, 8, 220),
                new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending })
            );
            ring.rotation.set(...rot);
            world.add(ring);
            rings.push(ring);
        });

    // --- 7 sensor nodes orbiting (one per MQ sensor) -------------------
    const sensors = [];
    const sensorGlow = glowTexture("rgba(255,255,255,1)", "rgba(34,211,238,0.35)");
    for (let i = 0; i < 7; i++) {
        const pivot = new THREE.Group();
        pivot.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
        const dot = new THREE.Sprite(new THREE.SpriteMaterial({
            map: sensorGlow, color: i % 2 ? VIOLET : CYAN, transparent: true,
            blending: THREE.AdditiveBlending, depthWrite: false
        }));
        dot.scale.set(0.32, 0.32, 1);
        dot.position.x = 1.8 + (i % 3) * 0.3;
        pivot.add(dot);
        const cap = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.CylinderGeometry(0.09, 0.09, 0.07, 8)),
            neonLine(i % 2 ? VIOLET : CYAN, 0.9)
        );
        cap.position.copy(dot.position);
        pivot.add(cap);
        world.add(pivot);
        sensors.push({ pivot, speed: 0.12 + Math.random() * 0.18 });
    }

    // --- Gas particle field -----------------------------------------
    const count = isHero ? 1600 : 900;
    const pGeo = new THREE.BufferGeometry();
    const pPos = new Float32Array(count * 3);
    const pCol = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        const r = 1.6 + Math.pow(Math.random(), 0.7) * 3.2;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        pPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta) * 0.7;
        pPos[i * 3 + 2] = r * Math.cos(phi);
        const c = Math.random() < 0.65 ? CYAN : Math.random() < 0.5 ? VIOLET : SKY;
        pCol[i * 3] = c.r;
        pCol[i * 3 + 1] = c.g;
        pCol[i * 3 + 2] = c.b;
        seeds[i] = Math.random() * 100;
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
    const sprite = particleSprite();
    const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
        size: 0.06, map: sprite, vertexColors: true, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true
    }));
    world.add(particles);

    // --- Leak plume: red particles rising from the core and fading ------
    const leakCount = isHero ? 220 : 120;
    const lGeo = new THREE.BufferGeometry();
    const lPos = new Float32Array(leakCount * 3);
    const leak = [];
    for (let i = 0; i < leakCount; i++) {
        leak.push({ life: Math.random(), speed: 0.15 + Math.random() * 0.25, drift: (Math.random() - 0.5) * 0.9, angle: Math.random() * Math.PI * 2 });
    }
    lGeo.setAttribute("position", new THREE.BufferAttribute(lPos, 3));
    const leakMat = new THREE.PointsMaterial({
        size: 0.09, map: sprite, color: RED, transparent: true, opacity: 0.75,
        blending: THREE.AdditiveBlending, depthWrite: false
    });
    const leakPoints = new THREE.Points(lGeo, leakMat);
    leakPoints.position.copy(NOZZLE_TIP);
    core.add(leakPoints);

    // --- Interaction ---------------------------------------------------
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    window.addEventListener("pointermove", e => {
        pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
        pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    }, { passive: true });

    // Half-size of what must stay in view: cylinder + valve + plume + pad
    const FIT = { halfHeight: 2.35, halfWidth: 2.0 };
    let baseZ = camera.position.z;

    function resize() {
        const { width, height } = container.getBoundingClientRect();
        if (!width || !height) return;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const forHeight = FIT.halfHeight / tanHalf;
        const forWidth = FIT.halfWidth / (tanHalf * camera.aspect);
        baseZ = Math.max(forHeight, forWidth) * 1.12;
        camera.position.z = baseZ;
        camera.updateProjectionMatrix();
    }
    new ResizeObserver(resize).observe(container);
    resize();

    let visible = true;
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; }).observe(container);

    let last = performance.now();
    let elapsed = 0;

    function frame() {
        const now = performance.now();
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        elapsed += dt;
        const t = elapsed;

        pointer.x += (pointer.tx - pointer.x) * 0.05;
        pointer.y += (pointer.ty - pointer.y) * 0.05;

        const scroll = isHero ? Math.min(window.scrollY / window.innerHeight, 1.5) : 0;

        world.rotation.y = t * 0.08 + pointer.x * 0.35 + scroll * 1.2;
        world.rotation.x = pointer.y * 0.2 + scroll * 0.3;
        // Scanner sweeps the body; the pad slowly turns; the valve glows red while leaking
        const sweep = (Math.sin(t * 0.9) + 1) / 2;
        scanner.position.y = -1.35 + sweep * 2.6;
        scanner.scale.setScalar(radiusAt(scanner.position.y) / 0.95 + 0.04);
        ticks.rotation.y = -t * 0.3;
        wheel.rotation.y = t * 0.4;
        glow.material.opacity = 0.55 + Math.sin(t * 1.6) * 0.1;
        rings.forEach((ring, i) => { ring.rotation.z = t * (0.1 + i * 0.05) * (i % 2 ? -1 : 1); });
        sensors.forEach(s => { s.pivot.rotation.y += s.speed * dt; s.pivot.rotation.z += s.speed * 0.3 * dt; });

        // Gas particles breathe gently
        const arr = pGeo.attributes.position.array;
        for (let i = 0; i < count; i++) {
            arr[i * 3 + 1] += Math.sin(t * 0.6 + seeds[i]) * 0.0009;
        }
        pGeo.attributes.position.needsUpdate = true;
        particles.rotation.y = -t * 0.02;

        // Leak plume rises, spreads and fades
        const la = lGeo.attributes.position.array;
        for (let i = 0; i < leakCount; i++) {
            const p = leak[i];
            p.life += p.speed * dt;
            if (p.life > 1) {
                p.life = 0;
                p.angle = Math.random() * Math.PI * 2;
            }
            const spread = p.life * 1.2;
            la[i * 3] = p.life * 1.3 + Math.cos(p.angle) * spread * 0.35 + p.drift * p.life * 0.4;
            la[i * 3 + 1] = p.life * p.life * 2.4 + Math.sin(p.angle * 3) * 0.05;
            la[i * 3 + 2] = Math.sin(p.angle) * spread * 0.4;
        }
        lGeo.attributes.position.needsUpdate = true;
        const leaking = Math.max(0, Math.sin(t * 0.7));
        leakMat.opacity = 0.2 + leaking * 0.7;
        warnGlow.material.opacity = leaking * (0.75 + Math.sin(t * 9) * 0.25);
        valveMat.color.setRGB(0.77 + leaking * 0.23, 0.71 - leaking * 0.48, 0.99 - leaking * 0.63);

        camera.position.x = pointer.x * 0.35;
        camera.position.y = -pointer.y * 0.25 + (isHero ? -scroll * 0.6 : 0);
        camera.lookAt(0, 0.1, 0);

        renderer.render(scene, camera);
    }

    container.classList.add("is-ready");
    if (reduced) {
        // A single still frame, redrawn only when the size changes
        new ResizeObserver(() => frame()).observe(container);
        return;
    }
    renderer.setAnimationLoop(() => {
        if (visible && !document.hidden) frame();
    });
}

document.querySelectorAll("[data-hero3d]").forEach(createScene);
