import logging
import os
import time
from pathlib import Path
from typing import Optional, Dict, Any

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse

from app.schemas import (
    AnalyzeResponse,
    HealthResponse,
    VehicleRegisterRequest,
    VehicleRecord,
    ViolationRecord,
    EmailConfigRequest,
    EmailSendRequest
)
from app.services.image_pipeline import (
    BASE_DIR,
    OCR_ENABLED,
    PLATE_CROPS_DIR,
    PLATE_MODEL_PATH,
    RESULTS_DIR,
    VEHICLE_MODEL_NAME,
    analyze_image,
)
from app.services.database import (
    get_all_vehicles,
    register_vehicle,
    get_all_violations,
    find_vehicle,
    get_plate_violation_count,
    get_next_violation_stage,
    log_violation
)
from app.services.email_service import (
    send_owner_stage_email,
    generate_stage_email_content,
    get_email_config,
    update_email_config,
    send_owner_warning,
    EMAIL_TEST_MODE,
    SMTP_USER,
    SMTP_HOST,
    SMTP_PORT
)

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper())
logger = logging.getLogger("roadsight.api")

app = FastAPI(
    title="RoadSight Automated Vehicle & Number-Plate Pipeline API",
    version="2.1.0",
    description="Automated traffic safety pipeline with early returns, OCR, SQLite DB, 3-Stage Warnings, E-Challan Fines, and ESP32 streaming."
)

_default_origins = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"
origins = [
    item.strip().rstrip("/")
    for item in os.getenv("FRONTEND_ORIGINS", _default_origins).split(",")
    if item.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allow all for local lab/embedded testing & ESP32
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

MAX_FILE_BYTES = 15 * 1024 * 1024
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}


@app.get("/")
def root():
    cfg = get_email_config()
    return {
        "service": "RoadSight Automated Vehicle & Number-Plate Pipeline API",
        "status": "ok",
        "version": "2.1.0",
        "docs": "/docs",
        "health": "/api/health",
        "features": [
            "Full-frame scan: Plate detection continues even if vehicle body is not detected",
            "Early return: Stop if no plate detected",
            "PaddleOCR plate text extraction",
            "SQLite database lookup for registered vehicle owners",
            "3-Stage Warning Notice System (Stage 1, Stage 2, Stage 3)",
            "Stage 4+ Monetary Fine Notice & E-Challan payment demand (>3 violations)",
            "Direct email dispatch to database owner email (Live SMTP or Simulated Test Mode)",
            "ESP32-S3 Sense live stream proxy & IR sensor obstacle detection auto-capture"
        ],
        "email_status": cfg["status_message"]
    }


@app.get("/api/health", response_model=HealthResponse)
def health():
    cfg = get_email_config()
    return {
        "status": "ok",
        "vehicle_model": VEHICLE_MODEL_NAME,
        "plate_model_configured": bool(PLATE_MODEL_PATH and PLATE_MODEL_PATH.is_file()),
        "ocr_enabled": OCR_ENABLED,
        "email_service_configured": cfg["is_live_ready"],
        "database_connected": True
    }


@app.post("/api/analyze", response_model=AnalyzeResponse)
async def analyze(
    file: UploadFile = File(...),
    rotate_180: bool = Query(False, description="Apply 180-degree rotation on backend"),
    unmirror: bool = Query(False, description="Apply horizontal unmirror flip on backend")
):
    """Analyze image with strict early return logic, OCR, and 3-stage / fine email notification."""
    content_type = (file.content_type or "").lower().split(";")[0].strip()
    if content_type and content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG, or WebP image.")

    data = await file.read(MAX_FILE_BYTES + 1)
    await file.close()
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Image must be 15 MB or smaller.")
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    try:
        return analyze_image(data, rotate_180=rotate_180, unmirror=unmirror)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Image analysis failed")
        raise HTTPException(
            status_code=500,
            detail=f"Analysis failed ({type(exc).__name__}): {exc}",
        ) from exc


# -------------------------------------------------------------------------
# Database & Owner Registry Endpoints
# -------------------------------------------------------------------------

@app.get("/api/database/vehicles")
def list_registered_vehicles():
    """List all registered vehicles, owners, violation counts, and active warning/fine stages."""
    return get_all_vehicles()


@app.post("/api/database/vehicles")
def register_new_vehicle(payload: VehicleRegisterRequest):
    """Register or update a vehicle plate with owner details in SQLite."""
    if not payload.plate_number.strip() or not payload.owner_name.strip() or not payload.owner_email.strip():
        raise HTTPException(status_code=400, detail="Plate number, owner name, and owner email are required.")
    
    vehicle = register_vehicle(
        plate_number=payload.plate_number,
        owner_name=payload.owner_name,
        owner_email=payload.owner_email,
        owner_phone=payload.owner_phone or "",
        vehicle_model=payload.vehicle_model or ""
    )
    return {"status": "success", "vehicle": vehicle}


@app.get("/api/database/violations")
def list_violations(limit: int = 50):
    """Retrieve history of logged violations, stage levels, fines, and email delivery receipts."""
    return get_all_violations(limit=limit)


# -------------------------------------------------------------------------
# 3-Stage Warning & Fine Email Endpoints
# -------------------------------------------------------------------------

@app.get("/api/email/stages")
def get_violation_stages_overview():
    """Returns overview of the 3 warning stages and fine stage rules."""
    return {
        "system": "RoadSight Traffic Safety Warning System (Zero Fine Mode · Sender: gondaliyabhavy29@gmail.com)",
        "sender": "gondaliyabhavy29@gmail.com",
        "stages": [
            {
                "violation_number": 1,
                "stage_code": "stage_1",
                "title": "Stage 1: First Advisory Warning",
                "badge_color": "#f59e0b",
                "fine_amount": 0.0,
                "is_fine": False,
                "description": "Official first warning notice informing owner of rule infraction. Courtesy advisory; zero fine."
            },
            {
                "violation_number": 2,
                "stage_code": "stage_2",
                "title": "Stage 2: Second Repeated Warning",
                "badge_color": "#f97316",
                "fine_amount": 0.0,
                "is_fine": False,
                "description": "Escalated cautionary notice. Informs owner of repeated traffic infraction. Zero fine."
            },
            {
                "violation_number": 3,
                "stage_code": "stage_3",
                "title": "Stage 3: Urgent Safety Warning",
                "badge_color": "#ef4444",
                "fine_amount": 0.0,
                "is_fine": False,
                "description": "Urgent safety notice informing owner of multiple infractions. Zero fine."
            },
            {
                "violation_number": "4+",
                "stage_code": "stage_warning",
                "title": "Stage 4+: Repeated Safety Warning Notice",
                "badge_color": "#e11d48",
                "fine_amount": 0.0,
                "is_fine": False,
                "description": "Continued formal safety warning notice issued from gondaliyabhavy29@gmail.com. Zero monetary fine."
            }
        ]
    }


@app.get("/api/email/draft")
def get_email_draft(plate_number: str = Query(...), violation_number: Optional[int] = Query(None)):
    """Preview drafted email (Subject, HTML, PlainText, Fine, Challan ID) for a plate."""
    owner = find_vehicle(plate_number)
    if not owner:
        raise HTTPException(status_code=404, detail=f"Plate '{plate_number}' is not registered in the database.")

    if violation_number is None or violation_number < 1:
        next_stage = get_next_violation_stage(plate_number)
        violation_number = next_stage["violation_number"]

    draft = generate_stage_email_content(
        plate_number=plate_number,
        owner=owner,
        violation_number=violation_number,
        violation_reason="Surveillance Area Observation / Traffic Safety Infraction"
    )
    return draft


@app.post("/api/email/send")
def send_email_to_database_address(payload: EmailSendRequest):
    """Directly send drafted email (Stage 1, 2, 3 Warning or Stage 4+ Fine) to owner's email in database."""
    owner = find_vehicle(payload.plate_number)
    if not owner:
        raise HTTPException(status_code=404, detail=f"Plate '{payload.plate_number}' is not registered in the database.")

    v_num = payload.violation_number
    if v_num is None or v_num < 1:
        next_stage = get_next_violation_stage(payload.plate_number)
        v_num = next_stage["violation_number"]

    result = send_owner_stage_email(
        plate_number=payload.plate_number,
        owner=owner,
        violation_number=v_num,
        violation_reason=payload.violation_reason or "Automated Traffic Safety Rule Observation"
    )

    # If successful or simulated, also log to violations table
    log_violation(
        plate_number=payload.plate_number,
        owner_name=owner["owner_name"],
        owner_email=owner["owner_email"],
        vehicle_type=owner.get("vehicle_model", "vehicle"),
        confidence=1.0,
        ocr_confidence=1.0,
        stage=result.get("stage_name", "Manual Notice"),
        violation_number=v_num,
        fine_amount=result.get("fine_amount", 0.0),
        challan_id=result.get("challan_id", ""),
        email_status=result.get("status", "UNKNOWN"),
        email_details=result.get("message", ""),
        violation_type="Manual / Web Portal Dispatch"
    )

    return result


@app.get("/api/email/config")
def read_email_configuration():
    """Retrieve SMTP and test mode settings."""
    return get_email_config()


@app.post("/api/email/config")
def update_email_configuration(payload: EmailConfigRequest):
    """Update SMTP settings (e.g. Gmail App Password) to activate live email delivery."""
    updated = update_email_config(
        user=payload.smtp_user,
        password=payload.smtp_password,
        host=payload.smtp_host or "smtp.gmail.com",
        port=payload.smtp_port or 587,
        test_mode=bool(payload.test_mode)
    )
    return {"status": "success", "config": updated}


@app.post("/api/test-warning-email")
def test_warning_email(plate_number: str = Query(...)):
    """Backwards compatible test endpoint: sends next appropriate stage email to owner's email in DB."""
    owner = find_vehicle(plate_number)
    if not owner:
        raise HTTPException(status_code=404, detail=f"No owner registered for plate '{plate_number}' in database.")
    
    next_stage = get_next_violation_stage(plate_number)
    result = send_owner_stage_email(
        plate_number=plate_number,
        owner=owner,
        violation_number=next_stage["violation_number"],
        violation_reason="Verification of Warning/Fine Notification Pipeline"
    )
    return result


# -------------------------------------------------------------------------
# ESP32 Camera Stream Relay & Diagnostic Endpoints
# -------------------------------------------------------------------------

@app.get("/api/stream/proxy")
async def stream_proxy(url: str = Query(..., description="ESP32 MJPEG Stream URL")):
    """Proxy an MJPEG stream from an ESP32 or network camera to bypass browser CORS / PNA restrictions."""
    clean_url = url.strip()
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = f"http://{clean_url}"

    async def stream_generator():
        try:
            async with httpx.AsyncClient(timeout=None) as client:
                async with client.stream("GET", clean_url) as resp:
                    async for chunk in resp.aiter_bytes():
                        yield chunk
        except Exception as exc:
            logger.warning(f"Stream proxy connection lost for {clean_url}: {exc}")

    return StreamingResponse(
        stream_generator(),
        media_type="multipart/x-mixed-replace;boundary=123456789000000000000987654321",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Private-Network": "true"
        }
    )


@app.get("/api/stream/capture")
async def stream_capture(url: str = Query(..., description="ESP32 snapshot or capture URL")):
    """Fetch single snapshot frame from ESP32 by extracting 1 frame from MJPEG stream or querying /capture."""
    clean_url = url.strip()
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = f"http://{clean_url}"

    # Strategy 1: If it's a stream URL, extract 1 complete JPEG frame directly from the MJPEG stream
    # This works concurrently even while the browser is viewing the stream (no socket lockups)
    if "/stream" in clean_url:
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                async with client.stream("GET", clean_url) as resp:
                    buffer = bytearray()
                    async for chunk in resp.aiter_bytes():
                        buffer.extend(chunk)
                        soi = buffer.find(b"\xff\xd8")
                        if soi != -1:
                            eoi = buffer.find(b"\xff\xd9", soi + 2)
                            if eoi != -1:
                                jpeg_bytes = bytes(buffer[soi : eoi + 2])
                                return Response(
                                    content=jpeg_bytes,
                                    media_type="image/jpeg",
                                    headers={
                                        "Cache-Control": "no-cache, no-store, must-revalidate",
                                        "Access-Control-Allow-Origin": "*",
                                        "Access-Control-Allow-Private-Network": "true"
                                    }
                                )
                        if len(buffer) > 3 * 1024 * 1024:
                            break
        except Exception as exc:
            logger.warning(f"Could not extract frame from MJPEG stream {clean_url}: {exc}")

    # Strategy 2: Query single snapshot /capture endpoint
    capture_url = clean_url.replace(":81/stream", "/capture").replace("/stream", "/capture")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(capture_url)
            if resp.status_code == 200 and len(resp.content) > 100:
                return Response(
                    content=resp.content,
                    media_type="image/jpeg",
                    headers={
                        "Cache-Control": "no-cache, no-store, must-revalidate",
                        "Access-Control-Allow-Origin": "*",
                        "Access-Control-Allow-Private-Network": "true"
                    }
                )
    except Exception as exc:
        logger.warning(f"Could not query /capture on {capture_url}: {exc}")

    raise HTTPException(status_code=502, detail="Could not capture frame from ESP32 stream or snapshot endpoint.")


@app.get("/api/stream/probe")
async def stream_probe(url: str = Query(..., description="ESP32 stream or IP address to probe")):
    """Test connection to ESP32 stream URL and report latency and content type."""
    clean_url = url.strip()
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = f"http://{clean_url}"

    t0 = time.time()
    try:
        # Use stream request to just read initial headers
        async with httpx.AsyncClient(timeout=4.0) as client:
            async with client.stream("GET", clean_url) as resp:
                latency_ms = int((time.time() - t0) * 1000)
                content_type = resp.headers.get("content-type", "")
                return {
                    "status": "online",
                    "status_code": resp.status_code,
                    "latency_ms": latency_ms,
                    "content_type": content_type,
                    "url": clean_url,
                    "message": f"ESP32 Camera Stream Reachable ({latency_ms}ms)"
                }
    except Exception as exc:
        latency_ms = int((time.time() - t0) * 1000)
        return {
            "status": "offline",
            "latency_ms": latency_ms,
            "error": str(exc),
            "url": clean_url,
            "message": f"Connection failed: {exc}. Verify ESP32 IP, Wi-Fi connection, or use Backend Relay."
        }


# Global state for manual/simulated IR trigger
_simulated_ir_triggered = False
_simulated_ir_count = 0


@app.get("/api/stream/ir_status")
async def stream_ir_status(url: str = Query(..., description="ESP32 stream or base URL to check IR sensor")):
    """Check real-time IR sensor detection status from ESP32."""
    clean_url = url.strip()
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = f"http://{clean_url}"

    # Extract base URL (remove :81/stream, /stream, /capture)
    base_url = clean_url.replace(":81/stream", "").replace("/stream", "").replace("/capture", "").rstrip("/")
    ir_url = f"{base_url}/ir_status"
    status_url = f"{base_url}/status"

    # Strategy 1: Query dedicated /ir_status on ESP32
    try:
        async with httpx.AsyncClient(timeout=1.8) as client:
            try:
                resp = await client.get(ir_url)
                if resp.status_code == 200:
                    data = resp.json()
                    return {
                        "status": "ok",
                        "object_detected": bool(data.get("object_detected", False)),
                        "triggered": bool(data.get("triggered", False)),
                        "trigger_count": data.get("trigger_count", 0),
                        "raw_pin": data.get("raw_pin", -1),
                        "source": "esp32_hardware"
                    }
            except Exception:
                pass

            # Strategy 2: Fallback to general /status on ESP32
            try:
                resp = await client.get(status_url)
                if resp.status_code == 200:
                    data = resp.json()
                    det = bool(data.get("ir_detected", data.get("ir_object_detected", False)))
                    return {
                        "status": "ok",
                        "object_detected": det,
                        "triggered": det,
                        "trigger_count": data.get("ir_trigger_count", 0),
                        "source": "esp32_status_fallback"
                    }
            except Exception:
                pass
    except Exception as exc:
        logger.debug(f"Could not reach ESP32 at {base_url}: {exc}")

    # Strategy 3: Check local simulated IR trigger
    global _simulated_ir_triggered, _simulated_ir_count
    if _simulated_ir_triggered:
        _simulated_ir_triggered = False
        return {
            "status": "simulated",
            "object_detected": True,
            "triggered": True,
            "trigger_count": _simulated_ir_count,
            "source": "simulated"
        }

    return {
        "status": "idle",
        "object_detected": False,
        "triggered": False,
        "trigger_count": _simulated_ir_count,
        "source": "idle"
    }


@app.post("/api/stream/simulate_ir")
async def simulate_ir(url: Optional[str] = Query(None, description="Optional ESP32 URL to also trigger hardware")):
    """Simulate an IR obstacle detection event on demand for testing."""
    global _simulated_ir_triggered, _simulated_ir_count
    _simulated_ir_count += 1
    _simulated_ir_triggered = True

    # If ESP32 URL provided, attempt to notify ESP32 /ir_simulate as well
    if url:
        clean_url = url.strip()
        if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
            clean_url = f"http://{clean_url}"
        base_url = clean_url.replace(":81/stream", "").replace("/stream", "").replace("/capture", "").rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=1.5) as client:
                await client.get(f"{base_url}/ir_simulate")
        except Exception:
            pass

    return {
        "status": "ok",
        "triggered": True,
        "trigger_count": _simulated_ir_count,
        "message": f"Simulated IR Sensor trigger #{_simulated_ir_count} dispatched."
    }


# -------------------------------------------------------------------------
# Static File Delivery Endpoints
# -------------------------------------------------------------------------

def _safe_result_path(directory: Path, filename: str, label: str) -> Path:
    if Path(filename).name != filename or not filename.lower().endswith(".jpg"):
        raise HTTPException(status_code=400, detail=f"Invalid {label} filename.")
    path = directory / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"{label.capitalize()} not found.")
    return path


@app.get("/api/results/{filename}")
def result_image(filename: str):
    path = _safe_result_path(RESULTS_DIR, filename, "result image")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/api/plate-crops/{filename}")
def plate_crop(filename: str):
    path = _safe_result_path(PLATE_CROPS_DIR, filename, "plate crop")
    return FileResponse(path, media_type="image/jpeg")
