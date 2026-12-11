/*
 * GasGuard AI - ESP32 sensor node
 *
 * Reads 7 MQ gas sensors and posts them to the GasGuard cloud API every
 * 2 seconds. The server replies with the AI risk assessment; the node
 * sounds a local buzzer and closes the gas solenoid valve when the risk is
 * HIGH/CRITICAL or when the dashboard has triggered an emergency shutdown.
 *
 * Libraries: WiFi, HTTPClient (bundled with the ESP32 core), ArduinoJson (v7).
 *
 * Wiring: MQ analog outputs -> ADC1 pins below (use a voltage divider if the
 * module outputs 5 V). Buzzer on BUZZER_PIN, valve relay on VALVE_RELAY_PIN.
 * ADC1 pins are used because ADC2 is unavailable while Wi-Fi is on.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// ---------------- Configuration ----------------
const char *WIFI_SSID     = "YOUR_WIFI_SSID";
const char *WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char *SERVER_URL    = "https://your-gasguard-server.example.com/api/readings";
const char *API_KEY       = "YOUR_INGEST_API_KEY";   // matches INGEST_API_KEY on the server
const char *ZONE_ID       = "Z1";                    // Z1 Kitchen, Z2 Boiler Room, Z3 LPG Storage, Z4 Laboratory

const unsigned long INTERVAL_MS = 2000;

const int BUZZER_PIN      = 25;
const int VALVE_RELAY_PIN = 26;   // HIGH = valve open (fail-safe: relay off closes the valve)

struct Sensor { const char *name; int pin; };
const Sensor SENSORS[] = {
    {"MQ2_Gas", 36},
    {"MQ3_Gas", 39},
    {"MQ5_Gas", 34},
    {"MQ6_LPG", 35},
    {"MQ7_CO", 32},
    {"MQ8_H2", 33},
    {"MQ135_AirQuality", 37},
};
const int SENSOR_COUNT = sizeof(SENSORS) / sizeof(SENSORS[0]);

unsigned long lastSend = 0;

// ESP32 ADC is 12-bit; the model was trained on 10-bit (0-1023) values
int readSensor(int pin) {
    long total = 0;
    for (int i = 0; i < 8; i++) {
        total += analogRead(pin);
        delay(2);
    }
    return (int)((total / 8) >> 2);
}

void connectWifi() {
    if (WiFi.status() == WL_CONNECTED) return;
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.print("Connecting to Wi-Fi");
    for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
        delay(250);
        Serial.print(".");
    }
    Serial.println(WiFi.status() == WL_CONNECTED ? " connected" : " failed");
}

void setup() {
    Serial.begin(115200);
    pinMode(BUZZER_PIN, OUTPUT);
    pinMode(VALVE_RELAY_PIN, OUTPUT);
    digitalWrite(VALVE_RELAY_PIN, HIGH);
    analogReadResolution(12);
    connectWifi();
    Serial.println("MQ sensors need a 24-48 h burn-in before readings are stable.");
}

void loop() {
    if (millis() - lastSend < INTERVAL_MS) return;
    lastSend = millis();
    connectWifi();
    if (WiFi.status() != WL_CONNECTED) return;

    JsonDocument body;
    body["zone_id"] = ZONE_ID;
    for (int i = 0; i < SENSOR_COUNT; i++) {
        body[SENSORS[i].name] = readSensor(SENSORS[i].pin);
    }
    String payload;
    serializeJson(body, payload);

    HTTPClient http;
    http.begin(SERVER_URL);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-API-Key", API_KEY);
    int status = http.POST(payload);

    if (status == 200) {
        JsonDocument reply;
        if (!deserializeJson(reply, http.getString())) {
            const char *severity = reply["severity"] | "SAFE";
            bool valveOpen = reply["valve_open"] | true;
            bool danger = !strcmp(severity, "HIGH") || !strcmp(severity, "CRITICAL");

            digitalWrite(BUZZER_PIN, danger ? HIGH : LOW);
            // Close the valve locally on CRITICAL even if the dashboard has not acted yet
            bool close = !valveOpen || !strcmp(severity, "CRITICAL");
            digitalWrite(VALVE_RELAY_PIN, close ? LOW : HIGH);

            Serial.printf("risk=%.0f severity=%s valve=%s\n",
                          (float)(reply["risk_score"] | 0.0), severity, close ? "CLOSED" : "open");
        }
    } else {
        Serial.printf("POST failed: %d\n", status);
    }
    http.end();
}
