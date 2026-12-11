// ============================================================
// DASHBOARD MOTION - tab glider, panel transitions, springy overlays
// ============================================================

(() => {
    FX.init();

    const M = window.Motion;
    const animated = !FX.reduced && M;

    // --- Tab glider: a neon bar that springs to the active tab ------------
    const bar = document.querySelector(".tab-bar");
    const glider = bar && bar.querySelector(".tab-glider");

    function moveGlider(instant = false) {
        const active = bar && bar.querySelector(".tab-btn.active");
        if (!active || !glider) return;
        const target = { x: active.offsetLeft, width: active.offsetWidth };
        if (!animated || instant) {
            glider.style.transform = `translateX(${target.x}px)`;
            glider.style.width = `${target.width}px`;
            return;
        }
        M.animate(glider, target, FX.SPRING.snappy);
        // Keep the active tab visible when the bar scrolls sideways on phones
        active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }

    if (bar && glider) {
        bar.classList.add("has-glider");
        window.addEventListener("resize", () => moveGlider(true));
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveGlider(true));
    }

    // --- Panel transitions -------------------------------------------------
    let firstTab = true;
    document.addEventListener("gg:tab", e => {
        moveGlider(firstTab);
        const panel = document.getElementById(`tab-${e.detail}`);
        if (!panel) return;
        if (!firstTab && window.scrollY > 120) {
            if (FX.lenis) FX.lenis.scrollTo(0, { duration: 0.8 });
            else window.scrollTo({ top: 0, behavior: FX.reduced ? "auto" : "smooth" });
        }
        FX.enter(panel.children, { y: 22, stagger: 0.05 });
        firstTab = false;
    });

    if (!animated) return;

    // --- Springy overlays: wrap the existing helpers ------------------------
    const baseShowModal = window.showModal;
    window.showModal = function (...args) {
        baseShowModal.apply(this, args);
        const overlay = document.getElementById("modal");
        M.animate(overlay, { opacity: [0, 1] }, { duration: 0.2 });
        M.animate(overlay.firstElementChild, { opacity: [0, 1], scale: [0.92, 1], y: [16, 0] }, FX.SPRING.bouncy);
    };

    const baseToast = window.toast;
    window.toast = function (...args) {
        baseToast.apply(this, args);
        const el = document.getElementById("toasts").lastElementChild;
        if (el) M.animate(el, { opacity: [0, 1], x: [60, 0], scale: [0.95, 1] }, FX.SPRING.snappy);
    };

    const baseShowBanner = window.showBanner;
    window.showBanner = function (...args) {
        const wasHidden = document.getElementById("alertBanner").classList.contains("hidden");
        baseShowBanner.apply(this, args);
        if (wasHidden) {
            M.animate(document.getElementById("alertBanner"), { opacity: [0, 1], y: [-30, 0] }, FX.SPRING.bouncy);
        }
    };
})();
