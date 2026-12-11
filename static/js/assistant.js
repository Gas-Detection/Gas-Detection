// ============================================================
// AI SAFETY ASSISTANT / CHATBOT
// ============================================================

const Chat = {
    messages: loadJSON("gg_chat", []),
    busy: false
};

const CHAT_GREETING = "Hi, I'm the GasGuard safety assistant. Ask me about the live readings, what a sensor measures, " +
    "or what to do in a gas emergency. If you are in danger right now, leave the area and press SOS.";

function renderChat() {
    const log = document.getElementById("chatLog");
    const bubbles = [`<div class="chat-msg chat-bot">${esc(CHAT_GREETING)}</div>`];
    for (const m of Chat.messages) {
        bubbles.push(`<div class="chat-msg ${m.role === "user" ? "chat-user" : "chat-bot"}">${esc(m.content)}</div>`);
    }
    if (Chat.busy) bubbles.push(`<div class="chat-msg chat-bot text-slate-400">Thinking…</div>`);
    log.innerHTML = bubbles.join("");
    log.scrollTop = log.scrollHeight;
}

async function askAssistant(text) {
    if (Chat.busy || !text.trim()) return;
    Chat.messages.push({ role: "user", content: text.trim() });
    Chat.busy = true;
    document.getElementById("chatSend").disabled = true;
    renderChat();

    try {
        const data = await api("/api/chat", {
            method: "POST",
            body: { messages: Chat.messages, zone_id: App.selectedZone }
        });
        Chat.messages.push({ role: "assistant", content: data.reply });
        document.getElementById("chatMode").textContent = data.mode === "online" ? "✨ AI online" : "Offline assistant";
    } catch (err) {
        Chat.messages.push({ role: "assistant", content: `Sorry, I couldn't reach the server (${err.message}). In an emergency call ${G.emergencyNumber}.` });
    } finally {
        Chat.busy = false;
        document.getElementById("chatSend").disabled = false;
        Chat.messages = Chat.messages.slice(-40);
        saveJSON("gg_chat", Chat.messages);
        renderChat();
    }
}

function sendChat(event) {
    event.preventDefault();
    const input = document.getElementById("chatInput");
    const text = input.value;
    input.value = "";
    askAssistant(text);
}

function clearChat() {
    Chat.messages = [];
    saveJSON("gg_chat", []);
    renderChat();
}

document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("#chatSuggestions .chip").forEach(chip =>
        chip.addEventListener("click", () => askAssistant(chip.textContent)));
    renderChat();
});

document.addEventListener("gg:tab", e => {
    if (e.detail !== "assistant") return;
    fetch("/health").then(r => r.json()).then(h => {
        document.getElementById("chatMode").textContent = h.assistant === "online" ? "✨ AI online" : "Offline assistant";
    }).catch(() => {});
    document.getElementById("chatInput").focus();
});
