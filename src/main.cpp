#include <Arduino.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>

#include "curve.h"
#include "settings.h"

namespace {

constexpr uint8_t kPotPin = D0;
constexpr uint8_t kPwmPin = D8;
constexpr uint8_t kPwmBits = 10;
constexpr uint16_t kPwmMax = (1 << kPwmBits) - 1;
constexpr unsigned kSamples = 8;
constexpr unsigned kFilterScale = 8;
constexpr char kCurveKey[] = "curve";
constexpr char kConfigHeader[] = "X-PWM-Config";

extern const char htmlStart[] asm("_binary_web_index_html_start");
extern const char htmlEnd[] asm("_binary_web_index_html_end");
extern const char cssStart[] asm("_binary_web_style_css_start");
extern const char cssEnd[] asm("_binary_web_style_css_end");
extern const char jsStart[] asm("_binary_web_app_js_start");
extern const char jsEnd[] asm("_binary_web_app_js_end");

struct Reading {
    uint16_t adc;
    uint16_t duty;
    bool pwmReady;
};

WebServer server(80);
Preferences preferences;
bool storageReady = false;
bool serverReady = false;
portMUX_TYPE stateLock = portMUX_INITIALIZER_UNLOCKED;
Curve activeCurve = kDefaultCurve;
Reading lastReading = {};

void publishReading(Reading reading) {
    portENTER_CRITICAL(&stateLock);
    lastReading = reading;
    portEXIT_CRITICAL(&stateLock);
}

void controlOutput(void *) {
    TickType_t nextSample = xTaskGetTickCount();
    uint32_t filtered = 0;
    int previousDuty = -1;

    for (;;) {
        uint32_t sum = 0;
        for (unsigned sample = 0; sample < kSamples; ++sample) {
            sum += analogRead(kPotPin);
        }
        const uint32_t average = (sum + kSamples / 2) / kSamples;
        if (previousDuty < 0) {
            filtered = average * kFilterScale;
        } else {
            filtered = (filtered * (kFilterScale - 1) + average * kFilterScale +
                        kFilterScale / 2) / kFilterScale;
        }
        const uint16_t adc = (filtered + kFilterScale / 2) / kFilterScale;

        portENTER_CRITICAL(&stateLock);
        const Curve curve = activeCurve;
        portEXIT_CRITICAL(&stateLock);

        const uint16_t duty = evaluateCurve(curve, adc);
        const int ticks = (uint32_t(duty) * kPwmMax + kDutyMax / 2) / kDutyMax;
        if (ticks != previousDuty && !ledcWrite(kPwmPin, ticks)) {
            ledcDetach(kPwmPin);
            pinMode(kPwmPin, OUTPUT);
            digitalWrite(kPwmPin, LOW);
            publishReading({adc, 0, false});
            Serial.println("PWM stopped: LEDC write failed");
            vTaskDelete(nullptr);
            return;
        }
        previousDuty = ticks;
        publishReading({adc, duty, true});
        vTaskDelayUntil(&nextSample, pdMS_TO_TICKS(10));
    }
}

void noCache() {
    server.sendHeader("Cache-Control", "no-store");
}

void serveAsset(const char *type, const char *start, const char *end) {
    noCache();
    server.send_P(200, type, start, end - start);
}

void sendError(int status, const char *message) {
    noCache();
    server.send(status, "text/plain; charset=utf-8", message);
}

void sendState() {
    portENTER_CRITICAL(&stateLock);
    const Curve curve = activeCurve;
    const Reading reading = lastReading;
    portEXIT_CRITICAL(&stateLock);

    char prefix[180];
    snprintf(prefix, sizeof(prefix),
             "{\"adc\":%u,\"duty\":%u,\"hz\":%lu,\"pwmReady\":%s,"
             "\"storageReady\":%s,\"revision\":%lu,\"points\":[",
             unsigned(reading.adc), unsigned(reading.duty), (unsigned long)kPwmHz,
             reading.pwmReady ? "true" : "false", storageReady ? "true" : "false",
             (unsigned long)curve.revision);
    String body(prefix);
    body.reserve(sizeof(prefix) + kMaxPoints * 13);
    for (size_t index = 0; index < curve.count; ++index) {
        if (index > 0) {
            body += ',';
        }
        char point[16];
        snprintf(point, sizeof(point), "[%u,%u]", unsigned(curve.points[index].adc),
                 unsigned(curve.points[index].duty));
        body += point;
    }
    body += "]}";
    noCache();
    server.send(200, "application/json", body);
}

bool readNumber(const char *&cursor, uint32_t maximum, uint32_t &value) {
    if (*cursor < '0' || *cursor > '9') {
        return false;
    }
    value = 0;
    do {
        const uint32_t digit = *cursor - '0';
        if (value > (maximum - digit) / 10) {
            return false;
        }
        value = value * 10 + digit;
        ++cursor;
    } while (*cursor >= '0' && *cursor <= '9');
    return true;
}

bool parseCurve(const String &body, Curve &curve) {
    const char *cursor = body.c_str();
    if (body.length() > 11 + 10 * kMaxPoints || strlen(cursor) != body.length() ||
        !readNumber(cursor, UINT32_MAX, curve.revision)) {
        return false;
    }
    curve.version = kCurveVersion;
    while (*cursor == ',' && curve.count < kMaxPoints) {
        uint32_t adc, duty;
        if (!readNumber(++cursor, kAdcMax, adc) || *cursor != ',' ||
            !readNumber(++cursor, kDutyMax, duty)) {
            return false;
        }
        curve.points[curve.count++] = {uint16_t(adc), uint16_t(duty)};
    }
    return *cursor == '\0' && validCurve(curve);
}

void saveCurve() {
    if (server.header(kConfigHeader) != "1") {
        sendError(403, "Open the configurator to save a curve.");
        return;
    }
    Curve candidate = {};
    if (!parseCurve(server.arg("plain"), candidate)) {
        sendError(400, "Invalid curve. Use 2–12 points with increasing ADC values.");
        return;
    }
    if (candidate.revision != activeCurve.revision) {
        sendError(409, "Another client saved a curve. Reload the saved curve before editing.");
        return;
    }
    if (!storageReady) {
        sendError(503, "Flash storage is unavailable.");
        return;
    }
    ++candidate.revision;
    if (preferences.putBytes(kCurveKey, &candidate, sizeof(candidate)) != sizeof(candidate)) {
        sendError(500, "Flash write failed. The current curve is still active.");
        return;
    }

    portENTER_CRITICAL(&stateLock);
    activeCurve = candidate;
    portEXIT_CRITICAL(&stateLock);
    sendState();
}

void loadCurve() {
    storageReady = preferences.begin("pwm-input");
    if (!storageReady) {
        Serial.println("Flash storage unavailable, using default curve");
        return;
    }
    Curve saved = {};
    if (preferences.isKey(kCurveKey) &&
        preferences.getBytesLength(kCurveKey) == sizeof(saved) &&
        preferences.getBytes(kCurveKey, &saved, sizeof(saved)) == sizeof(saved) &&
        validCurve(saved)) {
        activeCurve = saved;
    }
}

void startConfigurator() {
    if (!WiFi.mode(WIFI_AP) || !WiFi.softAP(kAccessPointName, kAccessPointPassword)) {
        Serial.println("Wi-Fi access point failed to start");
        return;
    }
    const char *headers[] = {kConfigHeader};
    server.collectHeaders(headers, 1);
    server.on("/", HTTP_GET, [] { serveAsset("text/html; charset=utf-8", htmlStart, htmlEnd); });
    server.on("/style.css", HTTP_GET, [] { serveAsset("text/css; charset=utf-8", cssStart, cssEnd); });
    server.on("/app.js", HTTP_GET, [] {
        serveAsset("text/javascript; charset=utf-8", jsStart, jsEnd);
    });
    server.on("/api/state", HTTP_GET, sendState);
    server.on("/api/curve", HTTP_POST, saveCurve);
    server.onNotFound([] { sendError(404, "Not found"); });
    server.begin();
    serverReady = true;
    Serial.printf("Connect to %s and open http://%s/\n",
                  kAccessPointName, WiFi.softAPIP().toString().c_str());
}

}  // namespace

void setup() {
    pinMode(kPwmPin, OUTPUT);
    digitalWrite(kPwmPin, LOW);
    Serial.begin(115200);
    loadCurve();

    analogReadResolution(12);
    analogSetPinAttenuation(kPotPin, ADC_11db);
    if (!ledcAttach(kPwmPin, kPwmHz, kPwmBits)) {
        Serial.println("PWM unavailable: LEDC setup failed");
    } else if (xTaskCreate(controlOutput, "pwm", 3072, nullptr, 2, nullptr) != pdPASS) {
        Serial.println("PWM unavailable: control task could not start");
    }
    startConfigurator();
}

void loop() {
    if (serverReady) {
        server.handleClient();
    }
    delay(2);
}
