// ============================================================
// HOME PAGE CHOREOGRAPHY (GSAP + ScrollTrigger + SplitText)
// ============================================================

(() => {
    FX.init();

    const gsap = window.gsap;
    if (!gsap || FX.reduced) return;
    gsap.registerPlugin(window.ScrollTrigger, window.SplitText);

    const mm = gsap.matchMedia();

    // --- Split headings into masked words ----------------------------
    function splitWords(el) {
        if (!window.SplitText) return [el];
        const split = window.SplitText.create(el, { type: "words", mask: "words", wordsClass: "split-word" });
        // Gradient text must sit on each word once the heading is split
        el.querySelectorAll(".neon-text").forEach(span => {
            span.querySelectorAll(".split-word").forEach(w => w.classList.add("neon-text"));
            span.classList.remove("neon-text");
        });
        return split.words;
    }

    // --- Hero intro -----------------------------------------------------
    const heroTitle = document.querySelector(".hero [data-split]");
    const heroItems = document.querySelectorAll("[data-hero-item]");
    const intro = gsap.timeline({ defaults: { ease: "expo.out" } });
    if (heroTitle) {
        intro.from(splitWords(heroTitle), { yPercent: 110, rotate: 4, duration: 1.2, stagger: 0.06 }, 0.1);
    }
    intro.from(heroItems, { y: 30, opacity: 0, filter: "blur(8px)", duration: 1.1, stagger: 0.1 }, 0.45)
        .from(".hero-stage", { opacity: 0, scale: 0.85, duration: 2, ease: "power3.out" }, 0)
        .from("[data-float]", { opacity: 0, y: 40, scale: 0.9, duration: 1.2, stagger: 0.15 }, 0.9);

    // Floating chips bob gently, each on its own rhythm
    document.querySelectorAll("[data-float]").forEach((chip, i) => {
        gsap.to(chip, { y: i % 2 ? 14 : -14, duration: 3 + i * 0.6, ease: "sine.inOut", repeat: -1, yoyo: true, delay: 1.5 });
    });

    // Hero parallax out on scroll
    gsap.to("[data-hero-content]", {
        yPercent: -18, opacity: 0.1, ease: "none",
        scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true }
    });
    gsap.to(".scroll-cue", {
        opacity: 0, ease: "none",
        scrollTrigger: { trigger: ".hero", start: "top top", end: "15% top", scrub: true }
    });

    // --- Section headings: words rise as they enter -----------------------
    document.querySelectorAll("section:not(.hero) [data-split]").forEach(el => {
        gsap.from(splitWords(el), {
            yPercent: 110, duration: 1, ease: "expo.out", stagger: 0.05,
            scrollTrigger: { trigger: el, start: "top 85%", once: true }
        });
    });

    // --- Feature cards flip up in 3D ------------------------------------
    gsap.from("[data-feature]", {
        opacity: 0, y: 80, rotateX: -25, transformPerspective: 900, transformOrigin: "50% 100%",
        duration: 1.1, ease: "expo.out", stagger: 0.12,
        scrollTrigger: { trigger: "[data-feature-grid]", start: "top 80%", once: true }
    });

    // --- Sense -> Predict -> Act: the line fills while you scroll ----------
    mm.add("(min-width: 768px)", () => {
        const steps = gsap.utils.toArray("[data-step]");
        const tl = gsap.timeline({
            scrollTrigger: { trigger: "[data-steps]", start: "top 70%", end: "bottom 60%", scrub: 0.8 }
        });
        tl.to("[data-steps-fill]", { scaleX: 1, ease: "none", duration: steps.length }, 0);
        steps.forEach((step, i) => {
            tl.from(step, { opacity: 0.25, y: 40, duration: 0.6, ease: "power2.out" }, i * 0.9)
                .from(step.querySelector(".step-num"), { scale: 0.6, duration: 0.4, ease: "back.out(3)" }, i * 0.9);
        });
    });
    mm.add("(max-width: 767px)", () => {
        gsap.utils.toArray("[data-step]").forEach(step => {
            gsap.from(step, { opacity: 0, y: 40, duration: 0.9, ease: "expo.out", scrollTrigger: { trigger: step, start: "top 85%", once: true } });
        });
    });

    // --- Marquee speeds up with scroll velocity ------------------------
    const track = document.querySelector(".marquee-track");
    if (track) {
        track.style.animation = "none";
        const loop = gsap.to(track, { xPercent: -50, duration: 38, ease: "none", repeat: -1 });
        window.ScrollTrigger.create({
            trigger: ".marquee",
            start: "top bottom",
            end: "bottom top",
            onUpdate: self => {
                const boost = Math.min(Math.abs(self.getVelocity()) / 400, 5);
                gsap.to(loop, { timeScale: 1 + boost, duration: 0.2, overwrite: true });
                gsap.to(loop, { timeScale: 1, duration: 1.2, delay: 0.2, ease: "power2.out" });
            }
        });
    }

    // Refresh trigger positions once fonts have loaded and changed line heights
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => window.ScrollTrigger.refresh());
    }
})();
