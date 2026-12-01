# RoadSight 2.1 — Automated Vehicle, Plate Detection & Safety Warnings System

RoadSight is an automated road safety and surveillance prototype designed for college and lab projects. It connects to an **ESP32 Camera** (Seeed Studio XIAO ESP32-S3 Sense or AI-Thinker ESP32-CAM) and **Object IR Sensor**, providing two flexible image capture modes:
1. **IR Sensor Detection Capture:** Automatically triggers snapshot capture and pipeline analysis when a vehicle or object is detected in front of the IR obstacle sensor.
2. **Manual Snapshot Capture:** Triggered immediately at any time by clicking the "Capture Snapshot" button.

Images are captured with **180° rotation** and **horizontal unmirroring**, and processed through a sequential computer vision & notification pipeline.

---

## 🚀 The Automated Pipeline

```
[ ESP32 Camera Live Stream (Port 80 / Port 81 / Backend Relay) ]
            │
            ▼ (Trigger: IR Sensor Object Detection OR Manual Capture)
┌─────────────────────────────────────────────────────────────┐
│ STEP 1: Vehicle Detection (YOLO)                            │
│  - Detects cars, motorcycles, buses, and trucks.            │
│  - Seamless continuation: Proceed even if vehicle is missed!│
└──────────────────────────┬──────────────────────────────────┘
                           │ Scans full frame
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ STEP 2: License Plate Detection (YOLO)                      │
│  - Detects license plate region bounding boxes.             │
│  - ⛔ EARLY RETURN: If 0 plates found -> HALT PIPELINE.     │
└──────────────────────────┬──────────────────────────────────┘
                           │ Plate Detected
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ STEP 3: Character OCR (PaddleOCR)                           │
│  - Crops plate and converts characters to text.             │
│  - Formats Indian standard registration (AA00AA0000).       │
└──────────────────────────┬──────────────────────────────────┘
                           │ Text Extracted
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ STEP 4: SQLite Database Verification                        │
│  - Queries `roadsight.db` for the registered vehicle owner. │
│  - Retrieves owner name, email, phone, and past violations. │
└──────────────────────────┬──────────────────────────────────┘
                           │ Owner Matched
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ STEP 5: 3-Stage Warning & E-Challan Fine Notification       │
│  - 1st Violation -> Stage 1 Courtesy Warning Notice (₹0)    │
│  - 2nd Violation -> Stage 2 Escalated Warning Notice (₹0)   │
│  - 3rd Violation -> Stage 3 FINAL Warning Notice (₹0)       │
│  - >3 Violations -> Stage 4+ E-Challan Fine Notice (₹1,500+)│
│  - Direct dispatch to owner's registered email in database. │
└─────────────────────────────────────────────────────────────┘
```

---

## 📧 Road Safety Warning Notices Framework (Zero Fine Mode)

- **Default Sender Email:** `gondaliyabhavy29@gmail.com`
- **Recipient:** Target person's email found in the database (`roadsight.db`).
- **Policy:** **Strictly Safety Warnings Only — NO FINES.**

| Violation Count | Stage Code | Notice Type | Fine Amount | Notice Content |
|---|---|---|---|---|
| **1st Violation** | `stage_1` | **Stage 1: First Advisory Warning** | **₹0 (Zero Fine)** | Courtesy informational warning notice. Reminds owner of observed infraction. Zero fine. |
| **2nd Violation** | `stage_2` | **Stage 2: Second Repeated Warning** | **₹0 (Zero Fine)** | Escalated cautionary notice. Informs owner of repeated traffic infraction. Zero fine. |
| **3rd Violation** | `stage_3` | **Stage 3: Urgent Safety Warning** | **₹0 (Zero Fine)** | Urgent safety notice requesting strict adherence to speed limits and traffic signage. Zero fine. |
| **> 3 Violations** (4th, 5th...) | `stage_warning` | **Stage 4+: Repeated Safety Warning** | **₹0 (Zero Fine)** | Continued formal safety warning notice from `gondaliyabhavy29@gmail.com`. Zero fine. |

### Email Dispatch Mechanism
- Every notice is addressed directly from **`gondaliyabhavy29@gmail.com`** to the **`owner_email` address stored in the SQLite database**.
- **Live SMTP Mode:** Set your Gmail App Password (16 letters from Google Account Security) in the web UI (or `.env`) to send live emails from `gondaliyabhavy29@gmail.com`.
- **Simulated Test Mode:** Enabled when Google App Password is not yet entered. Warning notices are safely formatted and logged without crashing.

---

## 📷 ESP32 Camera Stream Connection Fix

### Common Stream Connection Causes & How They Are Resolved:
1. **Multipart Boundary Order:** The firmware now follows the official MJPEG standard: sends boundary first (`\r\n--123...`), followed by `Content-Type: image/jpeg\r\nContent-Length: ...\r\n\r\n`, and then JPEG binary data. This eliminates Chrome `ERR_CONTENT_DECODING_FAILED` errors.
2. **Browser CORS & Private Network Access (PNA):** Chrome 104+ blocks web pages on `localhost` from accessing private IPs (`192.168.x.x`). We implemented:
   - Full CORS and PNA headers on ESP32 (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Private-Network: true`).
   - `OPTIONS` preflight request handlers on `/stream` and `/capture`.
   - **Backend Stream Relay (`/api/stream/proxy?url=...`):** Proxies the video feed through FastAPI, guaranteeing 100% connection success regardless of browser network policies.
3. **Dual Port Streaming:** The ESP32 serves `/stream` and `/capture` simultaneously on **Port 80** and **Port 81**:
   - `http://<ESP32_IP>/stream` (Port 80 - Recommended)
   - `http://<ESP32_IP>:81/stream` (Port 81)
4. **Diagnostic Web Dashboard on `http://<ESP32_IP>/`:** Open `http://<ESP32_IP>/` in any browser to view live camera output, RSSI signal, free heap, and copy the stream URL directly.
5. **Safe PSRAM Fallback:** Automatically checks `psramFound()`. If PSRAM is not enabled in Arduino IDE, it falls back to internal DRAM instead of crashing.
6. **Station-Only Wi-Fi Connection:** Connects directly as a station client to your 2.4 GHz local Wi-Fi router or phone hotspot. Your computer stays connected to your regular internet Wi-Fi so email alerts from `gondaliyabhavy29@gmail.com` and web access work seamlessly without switching networks.

---

## 🛠️ Project Structure

- `backend/app/main.py` — FastAPI server with 3-stage email routes, stream proxy, probe, and detection endpoints.
- `backend/app/services/email_service.py` — 3-stage warning templates, e-challan generator, and SMTP delivery.
- `backend/app/services/database.py` — SQLite manager for vehicle owners, violation counters, and active stages.
- `backend/app/services/image_pipeline.py` — 5-step pipeline with strict early returns, YOLO models, and OCR.
- `backend/models/license_plate.pt` — YOLO plate-detector weights.
- `backend/yolo11n.pt` — YOLO vehicle-detector weights.
- `frontend/src/App.jsx` — React dashboard featuring:
  - Live Stream Viewport with Backend Stream Relay toggle, Port 80/81 presets, and Probe IP diagnostic tool.
  - Interactive **3-Stage Warning & E-Challan Fine Center** with live HTML draft preview and test sender.
  - SQLite Vehicle Registry and Violations History with stage badges and fine tracking.
- `esp32_arduino/roadsight_xiao_esp32s3_sense/` — Multi-board Arduino firmware (Seeed XIAO ESP32-S3 Sense & AI-Thinker).

---

## ⚡ Quick Start

### 1. Install Backend Dependencies
Double-click:
```bat
install_backend.bat
```

### 2. Start the Backend
Double-click:
```bat
start_backend.bat
```
*(Runs on `http://127.0.0.1:8000`)*

### 3. Start the Frontend
Double-click:
```bat
start_frontend.bat
```
Open **`http://127.0.0.1:5173`** in your browser.

---

## 🔌 Arduino IDE Setup & Flashing

1. Install the **ESP32** board package in Arduino IDE (by Espressif).
2. Select your board:
   - For Seeed Studio: **"XIAO_ESP32S3"**, PSRAM: **"OPI PSRAM"**, Flash Size: **"8MB"**.
   - For AI-Thinker: **"AI Thinker ESP32-CAM"**.
3. Open `esp32_arduino/roadsight_xiao_esp32s3_sense/roadsight_xiao_esp32s3_sense.ino`.
4. Enter your Wi-Fi credentials:
   ```cpp
   const char* ssid = "YOUR_2.4GHZ_WIFI";
   const char* password = "YOUR_PASSWORD";
   ```
5. Click **Upload**, open the Serial Monitor at **115200 baud**, and note the stream URL printed on screen.
