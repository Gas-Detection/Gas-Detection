// ============================================================
// GASGUARD FX - shared motion layer
//   Lenis        smooth scrolling
//   Motion       spring physics (Framer Motion's engine for plain JS)
//   GSAP         timelines + ScrollTrigger (public pages)
// Everything degrades gracefully: with reduced motion, or if a library
// fails to load, the page stays fully usable and static.
// ============================================================

const FX = (() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const M = window.Motion || null;
    const hasGsap = typeof window.gsap !== "undefined";
    let lenis = null;

    // Figma "smart animate"-style spring presets
    const SPRING = {
        snappy: { type: "spring", stiffness: 420, damping: 34, mass: 0.9 },
        gentle: { type: "spring", stiffness: 190, damping: 24 },
        bouncy: { type: "spring", stiffness: 300, damping: 16 }
    };

    // --------------------------------------------------------
    // Smooth scrolling (Lenis), wired into GSAP when present
    // --------------------------------------------------------
    function smoothScroll() {
        if (reduced || typeof window.Lenis === "undefined" || lenis) return lenis;
        lenis = new window.Lenis({
            duration: 1.15,
            easing: t => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
            smoothWheel: true
        });
        if (hasGsap && window.ScrollTrigger) {
            lenis.on("scroll", window.ScrollTrigger.update);
            window.gsap.ticker.add(time => lenis.raf(time * 1000));
            window.gsap.ticker.lagSmoothing(0);
        } else {
            const raf = time => {
                lenis.raf(time);
                requestAnimationFrame(raf);
            };
            requestAnimationFrame(raf);
        }
        // In-page anchors glide instead of jumping
        document.addEventListener("click", e => {
            const link = e.target.closest('a[href^="#"]');
            if (!link) return;
            const id = link.getAttribute("href");
            const target = id.length > 1 && document.querySelector(id);
            if (!target) return;
            e.preventDefault();
            lenis.scrollTo(target, { offset: -84 });
            history.replaceState(null, "", id);
        });
        return lenis;
    }

    // --------------------------------------------------------
    // Cursor spotlight on glass surfaces
    // --------------------------------------------------------
    function spotlight() {
        if (!finePointer) return;
        let frame = null;
        document.addEventListener("pointermove", e => {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                const card = e.target.closest && e.target.closest(".card, .glass");
                if (!card) return;
                const r = card.getBoundingClientRect();
                card.style.setProperty("--mx", `${e.clientX - r.left}px`);
                card.style.setProperty("--my", `${e.clientY - r.top}px`);
            });
        }, { passive: true });
    }

    // --------------------------------------------------------
    // 3D tilt: any [data-tilt] element (delegated, so it survives re-renders)
    // --------------------------------------------------------
    const tiltState = { el: null, id: null, rx: 0, ry: 0 };

    function applyTilt(el, rx, ry) {
        el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
        el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    }

    function resetTilt() {
        if (tiltState.el) {
            tiltState.el.classList.remove("is-tilting");
            applyTilt(tiltState.el, 0, 0);
        }
        tiltState.el = null;
        tiltState.id = null;
    }

    function tilt() {
        if (reduced || !finePointer) return;
        document.addEventListener("pointermove", e => {
            const el = e.target.closest && e.target.closest("[data-tilt]");
            if (el !== tiltState.el) resetTilt();
            if (!el) return;
            const max = Number(el.dataset.tilt) || 8;
            const r = el.getBoundingClientRect();
            const px = (e.clientX - r.left) / r.width - 0.5;
            const py = (e.clientY - r.top) / r.height - 0.5;
            tiltState.el = el;
            tiltState.id = el.dataset.tiltId || null;
            tiltState.rx = -py * max;
            tiltState.ry = px * max;
            el.classList.add("is-tilting");
            applyTilt(el, tiltState.rx, tiltState.ry);
        }, { passive: true });
        document.addEventListener("pointerleave", resetTilt);
    }

    // Re-apply the current tilt after a container re-renders its cards
    function refreshTilt(root = document) {
        if (!tiltState.id) return;
        const el = root.querySelector(`[data-tilt-id="${CSS.escape(tiltState.id)}"]`);
        if (!el) return;
        tiltState.el = el;
        el.classList.add("is-tilting");
        applyTilt(el, tiltState.rx, tiltState.ry);
    }

    // --------------------------------------------------------
    // Magnetic buttons: [data-magnetic] pulls toward the cursor on a spring
    // --------------------------------------------------------
    function magnetic() {
        if (reduced || !finePointer || !M) return;
        document.querySelectorAll("[data-magnetic]").forEach(el => {
            const strength = Number(el.dataset.magnetic) || 0.3;
            el.addEventListener("pointermove", e => {
                const r = el.getBoundingClientRect();
                const x = (e.clientX - r.left - r.width / 2) * strength;
                const y = (e.clientY - r.top - r.height / 2) * strength;
                M.animate(el, { x, y }, SPRING.snappy);
            });
            el.addEventListener("pointerleave", () => M.animate(el, { x: 0, y: 0 }, SPRING.bouncy));
        });
    }

    // --------------------------------------------------------
    // Reveal on scroll: [data-reveal] and [data-reveal-stagger] > *
    // --------------------------------------------------------
    function reveal(root = document) {
        if (reduced || !M) return;
        root.querySelectorAll("[data-reveal]").forEach(el => {
            el.style.opacity = "0";
            M.inView(el, () => {
                M.animate(el, { opacity: [0, 1], y: [28, 0], filter: ["blur(8px)", "blur(0px)"] }, { ...SPRING.gentle, filter: { duration: 0.5 } });
            }, { margin: "0px 0px -8% 0px" });
        });
        root.querySelectorAll("[data-reveal-stagger]").forEach(group => {
            const items = [...group.children];
            items.forEach(i => { i.style.opacity = "0"; });
            M.inView(group, () => {
                M.animate(items, { opacity: [0, 1], y: [30, 0], scale: [0.97, 1] }, { ...SPRING.gentle, delay: M.stagger(0.07) });
            }, { margin: "0px 0px -8% 0px" });
        });
    }

    // Entrance for freshly rendered elements (dashboard panels, cards)
    function enter(elements, { y = 18, stagger = 0.045 } = {}) {
        const list = [...(elements || [])].filter(Boolean);
        if (reduced || !M || !list.length) return;
        M.animate(list, { opacity: [0, 1], y: [y, 0] }, { ...SPRING.gentle, delay: M.stagger(stagger) });
    }

    // --------------------------------------------------------
    // Animated numbers
    // --------------------------------------------------------
    function setNumber(el, value, format = v => Math.round(v).toString()) {
        if (!el) return;
        if (value === null || value === undefined || Number.isNaN(value)) {
            el.textContent = "--";
            el._fxValue = null;
            return;
        }
        const from = typeof el._fxValue === "number" ? el._fxValue : 0;
        el._fxValue = value;
        if (reduced || !M || from === value) {
            el.textContent = format(value);
            return;
        }
        if (el._fxAnim) el._fxAnim.stop();
        el._fxAnim = M.animate(from, value, {
            duration: 0.9,
            ease: [0.16, 1, 0.3, 1],
            onUpdate: v => { el.textContent = format(v); }
        });
    }

    // [data-count="1234"] elements count up when they scroll into view
    function counters(root = document) {
        root.querySelectorAll("[data-count]").forEach(el => {
            const target = Number(el.dataset.count);
            const suffix = el.dataset.suffix || "";
            const format = v => `${Math.round(v)}${suffix}`;
            if (reduced || !M) {
                el.textContent = format(target);
                return;
            }
            el.textContent = format(0);
            M.inView(el, () => setNumber(el, target, format));
        });
    }

    function init({ smooth = true } = {}) {
        if (smooth) smoothScroll();
        spotlight();
        tilt();
        magnetic();
        reveal();
        counters();
    }

    return {
        reduced, SPRING, init, smoothScroll, reveal, enter, setNumber, counters, refreshTilt,
        get lenis() { return lenis; }
    };
})();
