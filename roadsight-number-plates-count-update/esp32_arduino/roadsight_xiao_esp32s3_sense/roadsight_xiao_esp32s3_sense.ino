/*
 * ======================================================================================
 * RoadSight - ESP32 Camera Stream & Object IR Sensor Firmware (Anti-Brownout Edition)
 * ======================================================================================
 * 
 * Target Boards Supported:
 *   1. Seeed Studio XIAO ESP32-S3 Sense (Default)
 *   2. AI-Thinker ESP32-CAM
 * 
 * Brownout Fixes Applied in this Version:
 *   1. Early C++ static constructor BOD disable (disables brownout detector before setup runs)
 *   2. Safe CLEAR_PERI_REG_MASK(RTC_CNTL_BROWN_OUT_REG, RTC_CNTL_BROWN_OUT_ENA) for ESP32-S3
 *   3. CPU Frequency set to 160MHz (reduces active power consumption by ~35%)
 *   4. Camera XCLK set to 10MHz (eliminates high-frequency power spikes on OV2640 sensor)
 *   5. Wi-Fi TX Power set to 8.5dBm (prevents ~500mA RF current surges on boot)
 *   6. Staggered power-up delays to allow 3.3V rail capacitors to charge smoothly
 *   7. Dual-port MJPEG video stream on Port 80 & Port 81 with CORS & PNA headers
 *   8. Built-in Diagnostic Web Interface at http://<ESP32_IP>/
 *   9. Station-Only Wi-Fi: Connects directly to local Wi-Fi so computer keeps Internet
 * ======================================================================================
 */

#include "esp_camera.h"
#include <WiFi.h>
#include "esp_timer.h"
#include "img_converters.h"
#include "fb_gfx.h"
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "esp_http_server.h"
#include <HTTPClient.h>

// ======================================================================================
// ANTI-BROWNOUT EARLY INITIALIZER
// Runs at static C++ construction time BEFORE Arduino setup() or peripherals start!
// ======================================================================================
static bool early_disable_brownout() {
  #if defined(RTC_CNTL_BROWN_OUT_REG) && defined(RTC_CNTL_BROWN_OUT_ENA)
    CLEAR_PERI_REG_MASK(RTC_CNTL_BROWN_OUT_REG, RTC_CNTL_BROWN_OUT_ENA);
  #elif defined(RTC_CNTL_BROWN_OUT_REG)
    WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);
  #endif
  return true;
}
static bool _early_bod_flag = early_disable_brownout();

// ======================================================================================
// 1. SELECT YOUR CAMERA BOARD MODEL (Uncomment ONLY ONE)
// ======================================================================================
#define CAMERA_MODEL_XIAO_ESP32S3     // Seeed Studio XIAO ESP32-S3 Sense (Default)
// #define CAMERA_MODEL_AI_THINKER    // AI-Thinker ESP32-CAM

// ======================================================================================
// 2. WI-FI CREDENTIALS (2.4 GHz Only!)
// Both your ESP32 and your computer must connect to this same Wi-Fi network.
// Your computer keeps full internet access for sending emails and accessing websites.
// ======================================================================================
const char* ssid = "realme";
const char* password = "brcz2282";

// ======================================================================================
// 3. HARDWARE PIN DEFINITIONS
// ======================================================================================
#if defined(CAMERA_MODEL_XIAO_ESP32S3)
  #define PWDN_GPIO_NUM     -1
  #define RESET_GPIO_NUM    -1
  #define XCLK_GPIO_NUM     10
  #define SIOD_GPIO_NUM     40
  #define SIOC_GPIO_NUM     39
  #define Y9_GPIO_NUM       48
  #define Y8_GPIO_NUM       11
  #define Y7_GPIO_NUM       12
  #define Y6_GPIO_NUM       14
  #define Y5_GPIO_NUM       16
  #define Y4_GPIO_NUM       18
  #define Y3_GPIO_NUM       17
  #define Y2_GPIO_NUM       15
  #define VSYNC_GPIO_NUM    38
  #define HREF_GPIO_NUM     47
  #define PCLK_GPIO_NUM     13
  #define LED_PIN           21
  #define IR_SENSOR_PIN     1   // XIAO D0 (GPIO 1) or D1 (GPIO 2)

#elif defined(CAMERA_MODEL_AI_THINKER)
  #define PWDN_GPIO_NUM     32
  #define RESET_GPIO_NUM    -1
  #define XCLK_GPIO_NUM      0
  #define SIOD_GPIO_NUM     26
  #define SIOC_GPIO_NUM     27
  #define Y9_GPIO_NUM       35
  #define Y8_GPIO_NUM       34
  #define Y7_GPIO_NUM       39
  #define Y6_GPIO_NUM       36
  #define Y5_GPIO_NUM       21
  #define Y4_GPIO_NUM       19
  #define Y3_GPIO_NUM       18
  #define Y2_GPIO_NUM        5
  #define VSYNC_GPIO_NUM    25
  #define HREF_GPIO_NUM     23
  #define PCLK_GPIO_NUM     22
  #define LED_PIN           33
  #define IR_SENSOR_PIN     13

#else
  #error "No camera model selected. Please uncomment CAMERA_MODEL_XIAO_ESP32S3 or CAMERA_MODEL_AI_THINKER."
#endif

// ======================================================================================
// 4. STREAM CONSTANTS & SERVERS
// ======================================================================================
#define PART_BOUNDARY "123456789000000000000987654321"
static const char* _STREAM_CONTENT_TYPE = "multipart/x-mixed-replace;boundary=" PART_BOUNDARY;
static const char* _STREAM_BOUNDARY = "\r\n--" PART_BOUNDARY "\r\n";
static const char* _STREAM_PART = "Content-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n";

httpd_handle_t server_httpd = NULL;   // Port 80 server
httpd_handle_t stream_httpd = NULL;   // Port 81 server

volatile bool ir_triggered_flag = false;
volatile unsigned long ir_trigger_count = 0;
volatile unsigned long last_ir_trigger_ms = 0;
const unsigned long IR_COOLDOWN_MS = 2500;

static void set_cors_headers(httpd_req_t *req) {
  httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(req, "Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  httpd_resp_set_hdr(req, "Access-Control-Allow-Headers", "*");
  httpd_resp_set_hdr(req, "Access-Control-Allow-Private-Network", "true");
  httpd_resp_set_hdr(req, "Access-Control-Max-Age", "86400");
}

static esp_err_t options_handler(httpd_req_t *req) {
  set_cors_headers(req);
  httpd_resp_set_status(req, "204 No Content");
  httpd_resp_send(req, NULL, 0);
  return ESP_OK;
}

// ======================================================================================
// 5. MJPEG STREAM HANDLER
// ======================================================================================
static esp_err_t stream_handler(httpd_req_t *req) {
  camera_fb_t * fb = NULL;
  esp_err_t res = ESP_OK;
  size_t _jpg_buf_len = 0;
  uint8_t * _jpg_buf = NULL;
  char part_buf[128];

  set_cors_headers(req);
  httpd_resp_set_hdr(req, "Cache-Control", "no-cache, no-store, must-revalidate");
  httpd_resp_set_hdr(req, "Pragma", "no-cache");
  httpd_resp_set_hdr(req, "Expires", "0");
  httpd_resp_set_type(req, _STREAM_CONTENT_TYPE);

  while (true) {
    fb = esp_camera_fb_get();
    if (!fb) {
      Serial.println("[STREAM] Camera capture failed");
      res = ESP_FAIL;
    } else {
      _jpg_buf_len = fb->len;
      _jpg_buf = fb->buf;
    }

    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, _STREAM_BOUNDARY, strlen(_STREAM_BOUNDARY));
    }
    if (res == ESP_OK) {
      size_t hlen = snprintf(part_buf, sizeof(part_buf), _STREAM_PART, _jpg_buf_len);
      res = httpd_resp_send_chunk(req, part_buf, hlen);
    }
    if (res == ESP_OK) {
      res = httpd_resp_send_chunk(req, (const char *)_jpg_buf, _jpg_buf_len);
    }

    if (fb) {
      esp_camera_fb_return(fb);
      fb = NULL;
      _jpg_buf = NULL;
    }

    if (res != ESP_OK) {
      break;
    }
    vTaskDelay(10 / portTICK_PERIOD_MS);
  }
  return res;
}

// ======================================================================================
// 6. SNAPSHOT HANDLER (/capture)
// ======================================================================================
static esp_err_t capture_handler(httpd_req_t *req) {
  camera_fb_t * fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[CAPTURE] Camera capture failed");
    httpd_resp_send_500(req);
    return ESP_FAIL;
  }

  set_cors_headers(req);
  httpd_resp_set_hdr(req, "Content-Disposition", "inline; filename=capture.jpg");
  httpd_resp_set_hdr(req, "Cache-Control", "no-cache, no-store, must-revalidate");
  httpd_resp_set_type(req, "image/jpeg");
  esp_err_t res = httpd_resp_send(req, (const char *)fb->buf, fb->len);
  esp_camera_fb_return(fb);
  return res;
}

// ======================================================================================
// 7. STATUS JSON HANDLER (/status)
// ======================================================================================
static esp_err_t status_handler(httpd_req_t *req) {
  set_cors_headers(req);
  httpd_resp_set_type(req, "application/json");

  int raw_state = digitalRead(IR_SENSOR_PIN);
  bool object_detected = (raw_state == LOW);

  char json_buf[350];
  snprintf(json_buf, sizeof(json_buf),
    "{\"status\":\"ok\",\"ip\":\"%s\",\"wifi_rssi\":%d,\"free_heap\":%u,\"cpu_mhz\":%u,\"psram\":%s,\"ir_detected\":%s,\"ir_trigger_count\":%lu}",
    WiFi.localIP().toString().c_str(),
    WiFi.RSSI(),
    ESP.getFreeHeap(),
    getCpuFrequencyMhz(),
    psramFound() ? "true" : "false",
    object_detected ? "true" : "false",
    ir_trigger_count
  );
  return httpd_resp_send(req, json_buf, strlen(json_buf));
}

// ======================================================================================
// 7B. IR SENSOR REAL-TIME DETECTION HANDLERS (/ir_status, /ir_simulate)
// ======================================================================================
static esp_err_t ir_status_handler(httpd_req_t *req) {
  set_cors_headers(req);
  httpd_resp_set_type(req, "application/json");

  int raw_state = digitalRead(IR_SENSOR_PIN);
  bool object_detected = (raw_state == LOW); // active-low IR obstacle sensor
  bool was_triggered = ir_triggered_flag;
  ir_triggered_flag = false; // Reset latch on read

  char json_buf[320];
  snprintf(json_buf, sizeof(json_buf),
    "{\"status\":\"ok\",\"object_detected\":%s,\"raw_pin\":%d,\"triggered\":%s,\"trigger_count\":%lu,\"last_trigger_ms\":%lu,\"cooldown_ms\":%lu}",
    object_detected ? "true" : "false",
    raw_state,
    (was_triggered || object_detected) ? "true" : "false",
    ir_trigger_count,
    last_ir_trigger_ms,
    IR_COOLDOWN_MS
  );
  return httpd_resp_send(req, json_buf, strlen(json_buf));
}

static esp_err_t ir_simulate_handler(httpd_req_t *req) {
  set_cors_headers(req);
  httpd_resp_set_type(req, "application/json");

  ir_trigger_count++;
  ir_triggered_flag = true;
  last_ir_trigger_ms = millis();

  // Flash LED
  digitalWrite(LED_PIN, LOW);
  delay(80);
  digitalWrite(LED_PIN, HIGH);

  char json_buf[150];
  snprintf(json_buf, sizeof(json_buf),
    "{\"status\":\"ok\",\"simulated\":true,\"trigger_count\":%lu}",
    ir_trigger_count
  );
  return httpd_resp_send(req, json_buf, strlen(json_buf));
}

// ======================================================================================
// 8. DIAGNOSTIC WEB DASHBOARD (/ on Port 80)
// ======================================================================================
static esp_err_t index_handler(httpd_req_t *req) {
  set_cors_headers(req);
  httpd_resp_set_type(req, "text/html");

  String html = R"rawliteral(
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>RoadSight ESP32 Camera Stream</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b0f19; color: #f3f4f6; margin: 0; padding: 20px; }
    .card { max-width: 680px; margin: 0 auto; background: #131b2e; border: 1px solid #1f293d; border-radius: 12px; padding: 25px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }
    h1 { color: #60a5fa; margin-top: 0; font-size: 22px; display: flex; align-items: center; gap: 10px; }
    .badge { background: #10b981; color: #000; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 4px; text-transform: uppercase; }
    .stream-box { width: 100%; border-radius: 8px; overflow: hidden; border: 2px solid #2563eb; background: #000; margin: 15px 0; text-align: center; }
    .stream-box img { width: 100%; max-height: 480px; object-fit: contain; display: block; }
    .url-box { background: #0f172a; border: 1px solid #334155; padding: 12px 15px; border-radius: 6px; font-family: monospace; font-size: 13px; color: #38bdf8; word-break: break-all; margin-bottom: 12px; }
    .btn { background: #2563eb; color: #fff; border: none; padding: 10px 18px; border-radius: 6px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-block; }
    .btn:hover { background: #1d4ed8; }
    .meta { font-size: 12px; color: #94a3b8; margin-top: 15px; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>RoadSight Camera Live Feed <span class="badge">Online</span></h1>
    <p style="color: #cbd5e1; font-size: 14px;">Your ESP32 camera is connected to Wi-Fi and streaming properly.</p>
    
    <div class="stream-box">
      <img src="/stream" alt="Live MJPEG Stream" />
    </div>

    <div style="font-size: 12px; font-weight: 600; color: #94a3b8; margin-bottom: 6px;">URL TO PASTE IN ROADSIGHT WEBSITE:</div>
    <div class="url-box" id="streamUrl">http://)rawliteral" + WiFi.localIP().toString() + R"rawliteral(/stream</div>

    <div style="display: flex; gap: 10px; flex-wrap: wrap;">
      <a href="/capture" target="_blank" class="btn">Test Single Snapshot (/capture)</a>
      <a href="/status" target="_blank" class="btn" style="background: #334155;">Check Status JSON</a>
    </div>

    <div class="meta">
      <b>Troubleshooting Tip:</b> In the RoadSight web interface, enter either <code>http://)rawliteral" + WiFi.localIP().toString() + R"rawliteral(/stream</code> or enable <b>"Backend Stream Relay"</b> for zero-CORS streaming!
    </div>
  </div>
</body>
</html>
)rawliteral";

  return httpd_resp_send(req, html.c_str(), html.length());
}

// ======================================================================================
// 9. START WEB SERVERS (PORT 80 and PORT 81)
// ======================================================================================
void startCameraServer() {
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.server_port = 80;
  config.max_uri_handlers = 14;

  httpd_uri_t index_uri = { .uri = "/", .method = HTTP_GET, .handler = index_handler, .user_ctx = NULL };
  httpd_uri_t stream_p80_uri = { .uri = "/stream", .method = HTTP_GET, .handler = stream_handler, .user_ctx = NULL };
  httpd_uri_t stream_p80_opt = { .uri = "/stream", .method = HTTP_OPTIONS, .handler = options_handler, .user_ctx = NULL };
  httpd_uri_t capture_uri = { .uri = "/capture", .method = HTTP_GET, .handler = capture_handler, .user_ctx = NULL };
  httpd_uri_t capture_opt = { .uri = "/capture", .method = HTTP_OPTIONS, .handler = options_handler, .user_ctx = NULL };
  httpd_uri_t status_uri = { .uri = "/status", .method = HTTP_GET, .handler = status_handler, .user_ctx = NULL };
  httpd_uri_t ir_status_uri = { .uri = "/ir_status", .method = HTTP_GET, .handler = ir_status_handler, .user_ctx = NULL };
  httpd_uri_t ir_status_opt = { .uri = "/ir_status", .method = HTTP_OPTIONS, .handler = options_handler, .user_ctx = NULL };
  httpd_uri_t ir_sim_uri = { .uri = "/ir_simulate", .method = HTTP_GET, .handler = ir_simulate_handler, .user_ctx = NULL };
  httpd_uri_t ir_sim_opt = { .uri = "/ir_simulate", .method = HTTP_OPTIONS, .handler = options_handler, .user_ctx = NULL };

  if (httpd_start(&server_httpd, &config) == ESP_OK) {
    httpd_register_uri_handler(server_httpd, &index_uri);
    httpd_register_uri_handler(server_httpd, &stream_p80_uri);
    httpd_register_uri_handler(server_httpd, &stream_p80_opt);
    httpd_register_uri_handler(server_httpd, &capture_uri);
    httpd_register_uri_handler(server_httpd, &capture_opt);
    httpd_register_uri_handler(server_httpd, &status_uri);
    httpd_register_uri_handler(server_httpd, &ir_status_uri);
    httpd_register_uri_handler(server_httpd, &ir_status_opt);
    httpd_register_uri_handler(server_httpd, &ir_sim_uri);
    httpd_register_uri_handler(server_httpd, &ir_sim_opt);
    Serial.println("[HTTP] Main Web Server started on Port 80 (/stream, /capture, /status, /ir_status)");
  }

  // Port 81 Server
  config.server_port = 81;
  config.ctrl_port = 32769;

  httpd_uri_t stream_p81_uri = { .uri = "/stream", .method = HTTP_GET, .handler = stream_handler, .user_ctx = NULL };
  httpd_uri_t stream_p81_opt = { .uri = "/stream", .method = HTTP_OPTIONS, .handler = options_handler, .user_ctx = NULL };

  if (httpd_start(&stream_httpd, &config) == ESP_OK) {
    httpd_register_uri_handler(stream_httpd, &stream_p81_uri);
    httpd_register_uri_handler(stream_httpd, &stream_p81_opt);
    Serial.println("[HTTP] Dedicated MJPEG Stream Server started on Port 81");
  }
}

// ======================================================================================
// 10. SETUP & INITIALIZATION (STAGGERED ANTI-BROWNOUT BOOT)
// ======================================================================================
void setup() {
  // Step 1: Disable Brownout Detector explicitly
  #if defined(RTC_CNTL_BROWN_OUT_REG) && defined(RTC_CNTL_BROWN_OUT_ENA)
    CLEAR_PERI_REG_MASK(RTC_CNTL_BROWN_OUT_REG, RTC_CNTL_BROWN_OUT_ENA);
  #elif defined(RTC_CNTL_BROWN_OUT_REG)
    WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);
  #endif

  // Step 2: Set CPU clock to 160MHz (draws ~35% less current than 240MHz, preventing voltage drop)
  setCpuFrequencyMhz(160);

  Serial.begin(115200);
  delay(600); // Allow onboard voltage regulators and capacitors to stabilize

  Serial.println("\n========================================================");
  Serial.println("  RoadSight ESP32 Camera Stream & IR Sensor (Stable)    ");
  Serial.println("========================================================");
  Serial.printf("[POWER] CPU Frequency: %u MHz | BOD: Disabled\n", getCpuFrequencyMhz());

  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);

  // Step 3: Configure Camera with safe low-power 10MHz clock
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0       = Y2_GPIO_NUM;
  config.pin_d1       = Y3_GPIO_NUM;
  config.pin_d2       = Y4_GPIO_NUM;
  config.pin_d3       = Y5_GPIO_NUM;
  config.pin_d4       = Y6_GPIO_NUM;
  config.pin_d5       = Y7_GPIO_NUM;
  config.pin_d6       = Y8_GPIO_NUM;
  config.pin_d7       = Y9_GPIO_NUM;
  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;
  config.xclk_freq_hz = 10000000;          // 10MHz XCLK prevents instantaneous power surges
  config.pixel_format = PIXFORMAT_JPEG;

  if (psramFound()) {
    config.frame_size = FRAMESIZE_VGA;      // 640x480
    config.jpeg_quality = 12;               // Good quality
    config.fb_count = 2;
    config.grab_mode = CAMERA_GRAB_LATEST;
    config.fb_location = CAMERA_FB_IN_PSRAM;
    Serial.println("[PSRAM] PSRAM initialized (640x480).");
  } else {
    config.frame_size = FRAMESIZE_QVGA;     // 320x240
    config.jpeg_quality = 14;
    config.fb_count = 1;
    config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
    config.fb_location = CAMERA_FB_IN_DRAM;
    Serial.println("[PSRAM] Internal DRAM mode (320x240).");
  }

  // Initialize Camera Hardware
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[ERROR] Camera init failed (0x%x). Check ribbon cable.\n", err);
    for (int i = 0; i < 6; i++) {
      digitalWrite(LED_PIN, LOW); delay(100);
      digitalWrite(LED_PIN, HIGH); delay(100);
    }
  } else {
    Serial.println("[OK] Camera Initialized.");
  }

  // Delay before radio initialization to avoid simultaneous power draw
  delay(400);

  // Step 4: Configure Wi-Fi with reduced TX power (prevents ~500mA surge)
  Serial.printf("[Wi-Fi] Connecting to '%s'...\n", ssid);
  WiFi.mode(WIFI_STA);
  WiFi.setTxPower(WIFI_POWER_8_5dBm); // Lower RF transmit power saves ~180mA peak current
  WiFi.begin(ssid, password);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
    attempts++;
    if (attempts >= 40) {
      Serial.printf("\n[Wi-Fi] Still attempting to connect to '%s' (2.4 GHz). Retrying...\n", ssid);
      WiFi.disconnect();
      delay(500);
      WiFi.begin(ssid, password);
      attempts = 0;
    }
  }

  Serial.println("\n[Wi-Fi] Connected successfully!");
  startCameraServer();

  Serial.println("\n========================================================");
  Serial.println("           ROADSIGHT ESP32 CAMERA READY!               ");
  Serial.println("========================================================");
  Serial.printf("Connected to Wi-Fi: %s (Signal: %d dBm)\n", ssid, WiFi.RSSI());
  Serial.printf("ESP32 IP Address:   %s\n\n", WiFi.localIP().toString().c_str());
  Serial.println(">>> STREAM URLS FOR ROADSIGHT WEBSITE:");
  Serial.printf("    Option 1: http://%s/stream  (Port 80 - Recommended)\n", WiFi.localIP().toString().c_str());
  Serial.printf("    Option 2: http://%s:81/stream (Port 81)\n\n", WiFi.localIP().toString().c_str());
  Serial.println(">>> IMPORTANT SETUP INSTRUCTIONS:");
  Serial.println("    1. Keep your computer/laptop connected to your regular Wi-Fi / Hotspot.");
  Serial.println("    2. Do NOT connect your computer to the ESP32 (No AP mode needed).");
  Serial.println("    3. Both your computer and ESP32 must be on the same local Wi-Fi.");
  Serial.println("    4. This ensures your computer retains full Internet access for:");
  Serial.println("       - Sending email warnings from gondaliyabhavy29@gmail.com");
  Serial.println("       - Browsing and accessing web services normally");
  Serial.println("========================================================\n");
}

// ======================================================================================
// 11. MAIN LOOP & IR SENSOR DETECTION
// ======================================================================================
void loop() {
  // Auto-reconnect if Wi-Fi connection drops
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long last_reconnect = 0;
    if (millis() - last_reconnect > 8000) {
      last_reconnect = millis();
      Serial.println("[Wi-Fi] Reconnecting to station...");
      WiFi.reconnect();
    }
  }

  int irState = digitalRead(IR_SENSOR_PIN);
  unsigned long now = millis();

  // Active-LOW obstacle avoidance IR sensor: LOW = Object / vehicle detected
  if (irState == LOW) {
    if (now - last_ir_trigger_ms > IR_COOLDOWN_MS) {
      last_ir_trigger_ms = now;
      ir_trigger_count++;
      ir_triggered_flag = true;
      Serial.printf("[IR SENSOR] Vehicle / Obstacle Detected! Trigger #%lu\n", ir_trigger_count);

      // Flash onboard indicator LED to provide visual confirmation
      digitalWrite(LED_PIN, LOW);
      delay(120);
      digitalWrite(LED_PIN, HIGH);
    }
  }

  delay(20);
}
