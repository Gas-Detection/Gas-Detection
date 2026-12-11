// ============================================================
// MANUAL ANALYSIS - one-off prediction from typed sensor values
// ============================================================

const sensorFeatures = G.features;

// Real rows from the training dataset
const SAMPLES = {
    safe: [555, 515, 377, 338, 666, 451, 416],
    leak: [803, 534, 509, 488, 619, 752, 569]
};


function getSensorData() {
    const data = {};
    for (const feature of sensorFeatures) {
        const value = document.getElementById(feature).value.trim();
        if (value === "") {
            throw new Error(`Please enter a value for ${G.sensorInfo[feature].label}.`);
        }
        const numberValue = Number(value);
        if (!Number.isFinite(numberValue)) {
            throw new Error(`${G.sensorInfo[feature].label} must contain a valid number.`);
        }
        data[feature] = numberValue;
    }
    return data;
}


async function runPrediction() {
    const button = document.getElementById("predictBtn");
    const buttonText = document.getElementById("buttonText");
    const loader = document.getElementById("loader");
    const errorBox = document.getElementById("manualError");
    errorBox.classList.add("hidden");

    try {
        const sensorData = getSensorData();
        button.disabled = true;
        buttonText.textContent = "Predicting...";
        loader.classList.remove("hidden");

        const result = await api("/predict", { method: "POST", body: sensorData });
        displayResult(result);
    } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove("hidden");
    } finally {
        button.disabled = false;
        buttonText.textContent = "Predict Gas Leakage";
        loader.classList.add("hidden");
    }
}


function displayResult(result) {
    const alert = result.status === "ALERT";

    document.getElementById("resultIcon").textContent = alert ? "🚨" : "✅";
    document.getElementById("resultTitle").textContent = result.result;
    document.getElementById("resultTitle").className = `text-2xl font-bold ${alert ? "text-red-400" : "text-emerald-400"}`;
    document.getElementById("resultMessage").textContent = alert
        ? "GasGuard AI has identified the current sensor pattern as a potential leakage condition."
        : "GasGuard AI has identified the current sensor pattern as a no-leakage condition.";

    const riskEl = document.getElementById("manualRisk");
    riskEl._fxValue = 0;
    FX.setNumber(riskEl, result.risk_score, v => `${Math.round(v)}/100`);

    // Result card springs in; a leak also gets a short warning shake
    if (!FX.reduced && window.Motion) {
        const { animate } = window.Motion;
        animate("#resultIcon", { scale: [0.4, 1], rotate: [-20, 0] }, FX.SPRING.bouncy);
        animate("#resultBox", { opacity: [0, 1], y: [16, 0] }, FX.SPRING.gentle);
        if (alert) {
            animate("#resultIcon", { x: [0, -8, 8, -6, 6, 0] }, { duration: 0.5, delay: 0.25 });
        }
    }
    const severity = document.getElementById("manualSeverity");
    severity.className = `pill sev-${result.severity}`;
    severity.textContent = result.severity;

    document.getElementById("confidence").textContent = `${result.confidence}%`;
    const bar = document.getElementById("confidenceBar");
    bar.style.width = `${result.confidence}%`;
    bar.className = `h-full rounded-full ${alert ? "bg-red-500" : "bg-emerald-500"}`;

    document.getElementById("safeProbability").textContent = `${result.no_leakage_probability}%`;
    document.getElementById("leakProbability").textContent = `${result.leak_probability}%`;

    document.getElementById("manualAssessment").classList.remove("hidden");
    document.getElementById("manualSummary").textContent = result.assessment.summary;
    document.getElementById("manualRec").textContent = result.recommendation.title;

    document.getElementById("timestamp").textContent = result.timestamp;

    // Sound the alarm for a dangerous prediction (Stop alarm is in the header)
    if (result.severity === "HIGH" || result.severity === "CRITICAL") {
        playSiren(10000);
        if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
    } else {
        stopSiren();
    }
}


function loadSample(kind) {
    sensorFeatures.forEach((f, i) => { document.getElementById(f).value = SAMPLES[kind][i]; });
}


function clearInputs() {
    for (const feature of sensorFeatures) {
        document.getElementById(feature).value = "";
    }
    document.getElementById("resultIcon").textContent = "🔍";
    document.getElementById("resultTitle").textContent = "Awaiting Analysis";
    document.getElementById("resultTitle").className = "text-2xl font-bold";
    document.getElementById("resultMessage").textContent = "Enter sensor readings and run the AI analysis.";
    document.getElementById("manualRisk").textContent = "--";
    document.getElementById("manualSeverity").className = "pill hidden";
    document.getElementById("confidence").textContent = "--";
    document.getElementById("safeProbability").textContent = "--";
    document.getElementById("leakProbability").textContent = "--";
    document.getElementById("timestamp").textContent = "--";
    document.getElementById("confidenceBar").style.width = "0%";
    document.getElementById("manualAssessment").classList.add("hidden");
    document.getElementById("manualError").classList.add("hidden");
    stopSiren();
}
