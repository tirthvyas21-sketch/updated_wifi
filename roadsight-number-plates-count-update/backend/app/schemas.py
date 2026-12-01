from typing import Any, Optional, List
from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    vehicle_model: str
    plate_model_configured: bool
    ocr_enabled: bool
    email_service_configured: bool
    database_connected: bool


class VehicleRegisterRequest(BaseModel):
    plate_number: str
    owner_name: str
    owner_email: str
    owner_phone: Optional[str] = ""
    vehicle_model: Optional[str] = ""


class VehicleRecord(BaseModel):
    plate_number: str
    owner_name: str
    owner_email: str
    owner_phone: Optional[str] = None
    vehicle_model: Optional[str] = None
    registered_at: Optional[str] = None
    violation_count: Optional[int] = 0
    status_label: Optional[str] = None
    stage_code: Optional[str] = None
    badge_color: Optional[str] = None


class ViolationRecord(BaseModel):
    id: int
    plate_number: str
    owner_name: Optional[str] = None
    owner_email: Optional[str] = None
    vehicle_type: Optional[str] = None
    violation_type: Optional[str] = None
    confidence: Optional[float] = None
    ocr_confidence: Optional[float] = None
    stage: Optional[str] = None
    violation_number: Optional[int] = None
    fine_amount: Optional[float] = 0.0
    challan_id: Optional[str] = None
    email_status: Optional[str] = None
    email_details: Optional[str] = None
    annotated_image_url: Optional[str] = None
    crop_url: Optional[str] = None
    timestamp: Optional[str] = None


class EmailConfigRequest(BaseModel):
    smtp_user: str
    smtp_password: str
    smtp_host: Optional[str] = "smtp.gmail.com"
    smtp_port: Optional[int] = 587
    test_mode: Optional[bool] = False


class EmailSendRequest(BaseModel):
    plate_number: str
    violation_number: Optional[int] = None
    violation_reason: Optional[str] = "Automated Traffic Safety Rule Observation"


class AnalyzeResponse(BaseModel):
    image_id: str
    annotated_image_url: str
    pipeline_step: Optional[str] = "complete"
    status: Optional[str] = "success"
    message: Optional[str] = "Analysis complete."
    vehicle_count: int
    plate_count: int
    vehicles: list[dict[str, Any]] = []
    plates: list[dict[str, Any]] = []
    plate_detection_available: bool = True
    ocr_available: bool = True
    review_required: bool = True
    direction_status: str = "not_verifiable_from_single_image"
    warning_sent: bool = False
    warning_details: Optional[Any] = None
    notes: list[str] = []
