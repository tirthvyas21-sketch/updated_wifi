"""Image analysis pipeline for RoadSight.

Vehicle and plate regions are detected with Ultralytics YOLO.
Optional OCR uses PaddleOCR 3.x; OCR text is verified against the SQLite vehicle database,
and an automated warning email notice is dispatched to registered owners.

Execution Pipeline:
1. Detect Vehicles (YOLO) -> Records detected vehicles (does not halt if no vehicle body is detected).
2. Detect Number Plates (YOLO) -> Scans full image for plates. If 0 plates found -> Return early (status: no_plate_detected).
3. OCR Plate Text (PaddleOCR).
4. Database Lookup (SQLite) -> Find registered owner.
5. Send Warning Notice (Email / Test Mode Log) -> Record violation.
"""

import io
import logging
import os
import uuid
from pathlib import Path
from typing import Any, Optional

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError
from ultralytics import YOLO

from app.services.database import find_vehicle, log_violation, get_next_violation_stage
from app.services.email_service import send_owner_stage_email, send_owner_warning

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parents[2]
RESULTS_DIR = BASE_DIR / "results"
PLATE_CROPS_DIR = RESULTS_DIR / "plate_crops"
RESULTS_DIR.mkdir(parents=True, exist_ok=True)
PLATE_CROPS_DIR.mkdir(parents=True, exist_ok=True)

# Resolve the bundled vehicle model relative to the backend folder
_vehicle_model_setting = os.getenv("VEHICLE_MODEL", "yolo11n.pt")
_vehicle_model_path = Path(_vehicle_model_setting)
if not _vehicle_model_path.is_absolute():
    bundled_vehicle_model = BASE_DIR / _vehicle_model_path
    if bundled_vehicle_model.exists():
        _vehicle_model_path = bundled_vehicle_model
VEHICLE_MODEL_NAME = str(_vehicle_model_path)

_plate_model_setting = os.getenv("PLATE_MODEL", "models/license_plate.pt").strip()
PLATE_MODEL_PATH = Path(_plate_model_setting) if _plate_model_setting else None
if PLATE_MODEL_PATH and not PLATE_MODEL_PATH.is_absolute():
    PLATE_MODEL_PATH = BASE_DIR / PLATE_MODEL_PATH

OCR_ENABLED = os.getenv("ENABLE_OCR", "1").strip() == "1"
PLATE_CLASS_NAMES = [
    item.strip().lower()
    for item in os.getenv(
        "PLATE_CLASS_NAMES",
        "license-plate,license plate,number plate,plate,license_plate",
    ).split(",")
    if item.strip()
]
VEHICLE_CLASSES = {"car", "motorcycle", "bus", "truck"}

_vehicle_model = None
_plate_model = None
_ocr = None
_ocr_attempted = False
_ocr_init_error: str | None = None


def get_vehicle_model():
    """Load the vehicle detector on first use."""
    global _vehicle_model
    if _vehicle_model is None:
        _vehicle_model = YOLO(VEHICLE_MODEL_NAME)
    return _vehicle_model


def get_plate_model():
    """Load the dedicated plate detector, if configured and present."""
    global _plate_model
    if not PLATE_MODEL_PATH or not PLATE_MODEL_PATH.is_file():
        return None
    if _plate_model is None:
        _plate_model = YOLO(str(PLATE_MODEL_PATH))
    return _plate_model


def get_ocr():
    """Initialize PaddleOCR 3.x once; OCR failure must not disable detection."""
    global _ocr, _ocr_attempted, _ocr_init_error
    if not OCR_ENABLED:
        return None
    if _ocr_attempted:
        return _ocr

    _ocr_attempted = True
    try:
        from paddleocr import PaddleOCR

        _ocr = PaddleOCR(
            lang="en",
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )
    except Exception as exc:
        _ocr_init_error = f"{type(exc).__name__}: {exc}"
        logger.exception("PaddleOCR initialization failed")
        _ocr = None
    return _ocr


def normalize_indian_plate(text: str) -> str:
    """Normalize a standard 10-character Indian registration: AA00AA0000.

    OCR often confuses visually similar letters and digits. Correct only by
    position, and only when exactly 10 alphanumeric characters were read.
    """
    plate = "".join(ch for ch in str(text).upper() if ch.isalnum())
    if len(plate) != 10:
        return plate

    # Positions 0-1 and 4-5 are letters; 2-3 and 6-9 are digits.
    letter_map = {"0": "O", "1": "I", "2": "Z", "5": "S", "6": "G", "8": "B"}
    digit_map = {
        "O": "0", "Q": "0", "D": "0", "I": "1", "L": "1",
        "Z": "2", "S": "5", "G": "6", "B": "8"
    }
    chars = list(plate)
    for i in (0, 1, 4, 5):
        chars[i] = letter_map.get(chars[i], chars[i])
    for i in (2, 3, 6, 7, 8, 9):
        chars[i] = digit_map.get(chars[i], chars[i])
    return "".join(chars)


def read_ocr(ocr, crop: np.ndarray) -> tuple[str | None, float | None]:
    """Recognize all useful text lines in a plate crop using PaddleOCR 3.x."""
    if ocr is None or crop is None or crop.size == 0:
        return None, None

    try:
        h, w = crop.shape[:2]
        if w < 320 or h < 100:
            scale = min(2.5, max(1.0, 320 / max(w, 1), 100 / max(h, 1)))
            if scale > 1.0:
                crop = cv2.resize(
                    crop, None, fx=scale, fy=scale,
                    interpolation=cv2.INTER_CUBIC,
                )

        results = ocr.predict(crop)
        candidates: list[tuple[str, float, float, float]] = []

        for result in results or []:
            if not hasattr(result, "get"):
                continue
            texts = result.get("rec_texts") or []
            scores = result.get("rec_scores") or []
            boxes = result.get("rec_boxes")

            for i, (raw_text, raw_score) in enumerate(zip(texts, scores)):
                text = "".join(str(raw_text).upper().split())
                if not text or text in {"IND", "INDIA"}:
                    continue
                if not any(ch.isalnum() for ch in text):
                    continue

                y_center = float(i)
                x_center = float(i)
                try:
                    if boxes is not None and len(boxes) > i:
                        bx = boxes[i]
                        x_center = (float(bx[0]) + float(bx[2])) / 2.0
                        y_center = (float(bx[1]) + float(bx[3])) / 2.0
                except (TypeError, ValueError, IndexError):
                    pass

                candidates.append((text, float(raw_score), y_center, x_center))

        if not candidates:
            logger.info("OCR returned no usable text for a detected plate crop")
            return None, None

        candidates.sort(key=lambda item: (item[2], item[3]))
        combined_text = "".join(item[0] for item in candidates)
        combined_text = normalize_indian_plate(combined_text)
        mean_confidence = sum(item[1] for item in candidates) / len(candidates)
        return combined_text or None, mean_confidence

    except Exception:
        logger.exception("OCR prediction failed for a plate crop")
        return None, None


def _class_name(names: Any, class_id: int) -> str:
    if isinstance(names, dict):
        value = names.get(class_id, class_id)
    elif isinstance(names, (list, tuple)) and 0 <= class_id < len(names):
        value = names[class_id]
    else:
        value = class_id
    return str(value).strip().lower().replace("_", " ")


def _safe_box(box: Any, width: int, height: int) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = (int(v) for v in box.xyxy[0].tolist())
    x1 = max(0, min(x1, width - 1))
    y1 = max(0, min(y1, height - 1))
    x2 = max(0, min(x2, width))
    y2 = max(0, min(y2, height))
    return x1, y1, x2, y2


def analyze_image(
    image_bytes: bytes,
    rotate_180: bool = False,
    unmirror: bool = False
) -> dict[str, Any]:
    """Analyze one uploaded image with sequential early returns, OCR, and owner warning."""
    try:
        pil = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError("The uploaded file is not a valid image.") from exc

    image = cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)

    # Optional server-side orientation correction (if client didn't already transform)
    if rotate_180:
        image = cv2.rotate(image, cv2.ROTATE_180)
    if unmirror:
        image = cv2.flip(image, 1)  # horizontal flip

    height, width = image.shape[:2]
    if width < 32 or height < 32:
        raise ValueError("Image is too small. Upload an image at least 32x32 pixels.")

    annotated = image.copy()
    vehicles: list[dict[str, Any]] = []
    plates: list[dict[str, Any]] = []

    # =========================================================================
    # STEP 1: VEHICLE DETECTION (YOLO)
    # =========================================================================
    vehicle_result = get_vehicle_model().predict(
        image, verbose=False, conf=0.25
    )[0]
    for box in vehicle_result.boxes:
        class_id = int(box.cls[0].item())
        label = _class_name(vehicle_result.names, class_id)
        if label not in VEHICLE_CLASSES:
            continue

        x1, y1, x2, y2 = _safe_box(box, width, height)
        if x2 <= x1 or y2 <= y1:
            continue
        confidence = float(box.conf[0].item())
        vehicles.append({
            "id": f"vehicle-{len(vehicles) + 1}",
            "type": label,
            "confidence": round(confidence, 4),
            "box": [x1, y1, x2, y2],
            "plate_detection": "pending",
            "ocr_status": "pending",
            "ocr_text_suggestion": None,
            "ocr_confidence": None,
            "review_required": True,
        })
        cv2.rectangle(annotated, (x1, y1), (x2, y2), (65, 210, 155), 2)
        cv2.putText(
            annotated, f"{label} {confidence:.2f}",
            (x1, max(20, y1 - 7)), cv2.FONT_HERSHEY_SIMPLEX,
            0.55, (65, 210, 155), 2, cv2.LINE_AA,
        )

    if len(vehicles) == 0:
        logger.info("Step 1: No vehicle body detected above threshold; proceeding directly to number plate detection.")
    else:
        logger.info("Step 1: Detected %d vehicle(s); proceeding to number plate detection.", len(vehicles))

    # =========================================================================
    # STEP 2: NUMBER PLATE DETECTION (YOLO)
    # =========================================================================
    plate_model = get_plate_model()
    ocr = get_ocr() if OCR_ENABLED else None

    if plate_model is not None:
        plate_result = plate_model.predict(
            image, verbose=False, conf=0.20, imgsz=640
        )[0]
        for box in plate_result.boxes:
            class_id = int(box.cls[0].item())
            class_name = _class_name(plate_result.names, class_id)
            if not any(name in class_name for name in PLATE_CLASS_NAMES):
                continue

            x1, y1, x2, y2 = _safe_box(box, width, height)
            if x2 <= x1 or y2 <= y1:
                continue
            confidence = float(box.conf[0].item())
            crop = image[y1:y2, x1:x2]

            # Save crop immediately
            crop_name = f"{uuid.uuid4().hex}.jpg"
            crop_path = PLATE_CROPS_DIR / crop_name
            if not cv2.imwrite(str(crop_path), crop):
                logger.warning("Could not save detected plate crop: %s", crop_path)

            plates.append({
                "id": f"plate-{len(plates) + 1}",
                "type": "license_plate_region",
                "confidence": round(confidence, 4),
                "box": [x1, y1, x2, y2],
                "crop_name": crop_name,
                "crop_url": f"/api/plate-crops/{crop_name}",
                "crop_image": crop,
                "ocr_text_suggestion": None,
                "ocr_confidence": None,
                "ocr_status": "pending",
                "owner_matched": False,
                "owner_info": None,
                "warning_email": None,
                "review_required": True,
            })

    # --- EARLY RETURN: IF NO PLATE DETECTED, RETURN IMMEDIATELY ---
    if len(plates) == 0:
        output_name = f"{uuid.uuid4().hex}.jpg"
        output_path = RESULTS_DIR / output_name
        label_text = (
            f"VEHICLE DETECTED ({len(vehicles)}) - NO PLATE FOUND"
            if len(vehicles) > 0
            else "NO LICENSE PLATE DETECTED"
        )
        cv2.putText(
            annotated, label_text,
            (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 140, 255), 2, cv2.LINE_AA
        )
        cv2.imwrite(str(output_path), annotated)

        msg = (
            f"{len(vehicles)} vehicle(s) detected, but no license plate was identified. Pipeline terminated after Step 2."
            if len(vehicles) > 0
            else "No license plate was identified in the image. Pipeline terminated."
        )

        notes = [
            f"Pipeline Step 1: Found {len(vehicles)} vehicle(s)." if len(vehicles) > 0 else "Pipeline Step 1: No vehicle body detected; scanned full frame for license plates.",
            "Pipeline Step 2: No number plate was detected above threshold.",
            "OCR, database verification, and warning notifications were bypassed."
        ]

        return {
            "image_id": output_path.stem,
            "annotated_image_url": f"/api/results/{output_name}",
            "pipeline_step": "plate_detection",
            "status": "no_plate_detected",
            "message": msg,
            "vehicle_count": len(vehicles),
            "plate_count": 0,
            "vehicles": vehicles,
            "plates": [],
            "plate_detection_available": plate_model is not None,
            "ocr_available": OCR_ENABLED,
            "review_required": True,
            "direction_status": "not_verifiable_from_single_image",
            "warning_sent": False,
            "warning_details": None,
            "notes": notes,
        }

    # =========================================================================
    # STEP 3: OCR & TEXT CONVERSION (PaddleOCR)
    # STEP 4: DATABASE LOOKUP (SQLite)
    # STEP 5: WARNING EMAIL DISPATCH
    # =========================================================================
    output_name = f"{uuid.uuid4().hex}.jpg"
    output_path = RESULTS_DIR / output_name
    annotated_url = f"/api/results/{output_name}"

    any_owner_matched = False
    warning_dispatch_summary: list[dict[str, Any]] = []

    for p in plates:
        crop = p.pop("crop_image")
        x1, y1, x2, y2 = p["box"]

        # Run OCR
        text_suggestion, text_confidence = read_ocr(ocr, crop)
        p["ocr_text_suggestion"] = text_suggestion
        p["ocr_confidence"] = (
            round(text_confidence, 4) if text_confidence is not None else None
        )

        if not OCR_ENABLED:
            p["ocr_status"] = "ocr_disabled"
        elif ocr is None:
            p["ocr_status"] = "ocr_unavailable"
        elif text_suggestion:
            p["ocr_status"] = "recognized"
        else:
            p["ocr_status"] = "unreadable"

        # Check database if OCR produced a plate text
        if text_suggestion:
            matched_owner = find_vehicle(text_suggestion)
            if matched_owner:
                any_owner_matched = True
                p["owner_matched"] = True
                p["owner_info"] = {
                    "owner_name": matched_owner["owner_name"],
                    "owner_email": matched_owner["owner_email"],
                    "owner_phone": matched_owner.get("owner_phone"),
                    "vehicle_model": matched_owner.get("vehicle_model"),
                }

                # Determine 3-stage warning level or fine notice for > 3 violations
                stage_info = get_next_violation_stage(text_suggestion)
                violation_number = stage_info["violation_number"]
                stage_name = stage_info["stage_title"]
                fine_amount = stage_info["fine_amount"]

                # Dispatch stage-specific email (Warning for 1-3, Fine for >3) directly to owner's email in DB
                email_result = send_owner_stage_email(
                    plate_number=text_suggestion,
                    owner=matched_owner,
                    violation_number=violation_number,
                    violation_reason="Surveillance Area Observation / Traffic Safety Infraction",
                    annotated_image_url=annotated_url,
                    crop_url=p["crop_url"]
                )
                p["warning_email"] = email_result
                p["violation_stage"] = stage_info
                warning_dispatch_summary.append(email_result)

                # Log into database violations table
                log_violation(
                    plate_number=text_suggestion,
                    owner_name=matched_owner["owner_name"],
                    owner_email=matched_owner["owner_email"],
                    vehicle_type=vehicles[0]["type"] if vehicles else "vehicle",
                    confidence=p["confidence"],
                    ocr_confidence=p["ocr_confidence"],
                    stage=stage_name,
                    violation_number=violation_number,
                    fine_amount=fine_amount,
                    challan_id=email_result.get("challan_id", ""),
                    email_status=email_result.get("status", "UNKNOWN"),
                    email_details=email_result.get("message", ""),
                    annotated_image_url=annotated_url,
                    crop_url=p["crop_url"],
                    violation_type="Automated ESP32 RoadSight Detection"
                )
            else:
                p["owner_matched"] = False
                p["owner_info"] = None
                p["warning_email"] = {
                    "sent": False,
                    "status": "NOT_REGISTERED",
                    "message": f"Plate '{text_suggestion}' not registered in database."
                }

        # Draw plate bounding box and label
        overlay_label = text_suggestion or f"plate {p['confidence']:.2f}"
        box_color = (0, 200, 255) if p.get("owner_matched") else (70, 155, 255)
        cv2.rectangle(annotated, (x1, y1), (x2, y2), box_color, 2)
        cv2.putText(
            annotated, overlay_label[:40], (x1, max(20, y1 - 7)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.55, box_color, 2, cv2.LINE_AA,
        )

    # Save final annotated image
    if not cv2.imwrite(str(output_path), annotated):
        raise RuntimeError("Could not save annotated image.")

    notes = [
        f"Pipeline Step 1: Detected {len(vehicles)} vehicle(s)." if len(vehicles) > 0 else "Pipeline Step 1: Vehicle body not detected; plate detected independently.",
        f"Pipeline Step 2: Detected {len(plates)} license plate region(s).",
    ]
    if OCR_ENABLED and ocr:
        notes.append("Pipeline Step 3: OCR converted plate crop(s) to text.")
    if any_owner_matched:
        notes.append("Pipeline Step 4 & 5: Registered vehicle owner matched in database. Warning notice dispatched.")
    else:
        notes.append("Pipeline Step 4: Plate was not matched in the database registry.")

    pipeline_msg = (
        "Full pipeline completed: Vehicle detected -> Plate detected -> OCR converted -> Database checked -> Owner warning dispatched."
        if len(vehicles) > 0
        else "Full pipeline completed: Plate detected -> OCR converted -> Database checked -> Owner warning dispatched."
    )

    return {
        "image_id": output_path.stem,
        "annotated_image_url": annotated_url,
        "pipeline_step": "complete",
        "status": "success",
        "message": pipeline_msg,
        "vehicle_count": len(vehicles),
        "plate_count": len(plates),
        "vehicles": vehicles,
        "plates": plates,
        "plate_detection_available": True,
        "ocr_available": ocr is not None,
        "review_required": True,
        "direction_status": "not_verifiable_from_single_image",
        "warning_sent": any_owner_matched,
        "warning_details": warning_dispatch_summary,
        "notes": notes,
    }
