// ============================================================
// LOGIN / REGISTER - entrance, show password, strength meter
// ============================================================

FX.init({ smooth: false });

// Spring entrance: the card rises and settles like a Figma smart-animate
(() => {
    const card = document.querySelector(".auth-card");
    if (!card || FX.reduced || !window.Motion) return;
    const { animate, stagger } = window.Motion;
    animate(card, { opacity: [0, 1], y: [40, 0], scale: [0.96, 1] }, FX.SPRING.gentle);
    animate(card.querySelectorAll("h1, h1 + p, form > *, .auth-foot"),
        { opacity: [0, 1], y: [14, 0] },
        { ...FX.SPRING.gentle, delay: stagger(0.05, { startDelay: 0.15 }) });
})();

document.querySelectorAll("[data-toggle]").forEach(button => {
    button.addEventListener("click", () => {
        const input = document.getElementById(button.dataset.toggle);
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        button.textContent = show ? "Hide" : "Show";
    });
});

const password = document.getElementById("password");
const fill = document.getElementById("strengthFill");
const confirmInput = document.getElementById("confirm");

function passwordScore(value) {
    let score = 0;
    if (value.length >= 8) score++;
    if (value.length >= 12) score++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    return score;
}

if (fill) {
    password.addEventListener("input", () => {
        const score = passwordScore(password.value);
        const colors = ["#d03b3b", "#d03b3b", "#ec835a", "#fab219", "#0ca30c", "#0ca30c"];
        fill.style.width = `${(score / 5) * 100}%`;
        fill.style.background = colors[score];
        fill.style.color = colors[score];
    });
}

if (confirmInput) {
    const check = () => {
        const mismatch = confirmInput.value && confirmInput.value !== password.value;
        document.getElementById("confirmHelp").classList.toggle("hidden", !mismatch);
    };
    confirmInput.addEventListener("input", check);
    password.addEventListener("input", check);
}
