"""SQLite Database Service for RoadSight.

Manages registered vehicle owners, 3-stage warning violations, and e-challan fine logs.
"""

import sqlite3
import logging
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, Any, List

logger = logging.getLogger(__name__)

# Place DB file in backend/data/roadsight.db
BASE_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "roadsight.db"


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def clean_plate_number(plate: str) -> str:
    """Normalize plate string by stripping spaces and special chars, uppercase."""
    return "".join(ch for ch in str(plate).upper() if ch.isalnum())


def init_db():
    """Initialize database tables, apply schema migrations, and seed sample vehicle records if empty."""
    conn = get_db_connection()
    cursor = conn.cursor()

    # Table 1: Registered Vehicles & Owners
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS vehicles (
            plate_number TEXT PRIMARY KEY,
            owner_name TEXT NOT NULL,
            owner_email TEXT NOT NULL,
            owner_phone TEXT,
            vehicle_model TEXT,
            registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    # Table 2: Violation / Warning Logs with 3-Stage Warning & Fine Columns
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS violations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plate_number TEXT NOT NULL,
            owner_name TEXT,
            owner_email TEXT,
            vehicle_type TEXT,
            violation_type TEXT DEFAULT 'Traffic Rule Notice',
            confidence REAL,
            ocr_confidence REAL,
            stage TEXT DEFAULT 'Stage 1: First Advisory Warning',
            violation_number INTEGER DEFAULT 1,
            fine_amount REAL DEFAULT 0.0,
            challan_id TEXT DEFAULT '',
            email_status TEXT,
            email_details TEXT,
            annotated_image_url TEXT,
            crop_url TEXT,
            timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    # Migration check: Ensure new stage and fine columns exist if table was created previously
    cursor.execute("PRAGMA table_info(violations)")
    columns = [row["name"] for row in cursor.fetchall()]

    if "stage" not in columns:
        cursor.execute("ALTER TABLE violations ADD COLUMN stage TEXT DEFAULT 'Stage 1: First Advisory Warning'")
    if "violation_number" not in columns:
        cursor.execute("ALTER TABLE violations ADD COLUMN violation_number INTEGER DEFAULT 1")
    if "fine_amount" not in columns:
        cursor.execute("ALTER TABLE violations ADD COLUMN fine_amount REAL DEFAULT 0.0")
    if "challan_id" not in columns:
        cursor.execute("ALTER TABLE violations ADD COLUMN challan_id TEXT DEFAULT ''")

    # Seed sample records if vehicles table is empty
    cursor.execute("SELECT COUNT(*) FROM vehicles")
    count = cursor.fetchone()[0]
    if count == 0:
        sample_vehicles = [
            ("GJ10DF0633", "Aarav Patel", "aarav.patel.traffic@gmail.com", "+91 98250 12345", "Maruti Swift (White)"),
            ("MH12DE1433", "Rahul Sharma", "rahul.sharma.test@gmail.com", "+91 98220 54321", "Hyundai Creta (Black)"),
            ("DL1CAB1234", "Vikram Singh", "vikram.singh.alerts@gmail.com", "+91 98110 99887", "Honda City (Silver)"),
            ("KA01AB1234", "Priya Nair", "priya.nair.traffic@gmail.com", "+91 98450 33445", "Tata Nexon (Blue)"),
            ("HR26DQ5551", "Amit Kumar", "amit.kumar.warning@gmail.com", "+91 99100 44556", "Mahindra Thar (Red)"),
            ("UP32AB4321", "Neha Verma", "neha.verma.alerts@gmail.com", "+91 94150 77889", "Toyota Innova (Grey)"),
            ("MH02CB1234", "Suresh Deshmukh", "suresh.deshmukh@example.com", "+91 98200 11223", "Royal Enfield (Black)"),
        ]
        cursor.executemany("""
            INSERT OR IGNORE INTO vehicles (plate_number, owner_name, owner_email, owner_phone, vehicle_model)
            VALUES (?, ?, ?, ?, ?)
        """, sample_vehicles)
        conn.commit()
        logger.info(f"Initialized database with {len(sample_vehicles)} sample vehicle owner records.")

    # Migrate existing rows without violation_number or stage
    cursor.execute("SELECT DISTINCT plate_number FROM violations")
    plates_with_violations = [row[0] for row in cursor.fetchall()]

    for plate in plates_with_violations:
        cursor.execute("SELECT id FROM violations WHERE plate_number = ? ORDER BY timestamp ASC, id ASC", (plate,))
        rows = cursor.fetchall()
        for idx, r in enumerate(rows, start=1):
            v_id = r[0]
            if idx == 1:
                st = "Stage 1: First Advisory Warning"
                fine = 0.0
            elif idx == 2:
                st = "Stage 2: Second Repeated Warning"
                fine = 0.0
            elif idx == 3:
                st = "Stage 3: FINAL Warning Notice"
                fine = 0.0
            else:
                st = f"Stage 4+: Formal Fine Notice (Violation #{idx})"
                fine = 1000.0 + (idx - 3) * 500.0

            cursor.execute("""
                UPDATE violations
                SET violation_number = ?, stage = ?, fine_amount = ?
                WHERE id = ? AND (violation_number IS NULL OR violation_number <= 1)
            """, (idx, st, fine, v_id))

    conn.commit()
    conn.close()


def find_vehicle(plate_number: str) -> Optional[Dict[str, Any]]:
    """Lookup vehicle by plate number (exact and cleaned match)."""
    if not plate_number:
        return None

    cleaned = clean_plate_number(plate_number)
    conn = get_db_connection()
    cursor = conn.cursor()

    # Exact match on cleaned plate
    cursor.execute("SELECT * FROM vehicles WHERE plate_number = ?", (cleaned,))
    row = cursor.fetchone()

    # Fallback: substring match if OCR had slight prefix/suffix variations
    if not row and len(cleaned) >= 6:
        cursor.execute("SELECT * FROM vehicles WHERE plate_number LIKE ?", (f"%{cleaned[-6:]}%",))
        row = cursor.fetchone()

    conn.close()
    if row:
        return dict(row)
    return None


def register_vehicle(
    plate_number: str,
    owner_name: str,
    owner_email: str,
    owner_phone: str = "",
    vehicle_model: str = ""
) -> Dict[str, Any]:
    cleaned = clean_plate_number(plate_number)
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO vehicles (plate_number, owner_name, owner_email, owner_phone, vehicle_model)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(plate_number) DO UPDATE SET
            owner_name=excluded.owner_name,
            owner_email=excluded.owner_email,
            owner_phone=excluded.owner_phone,
            vehicle_model=excluded.vehicle_model
    """, (cleaned, owner_name.strip(), owner_email.strip(), owner_phone.strip(), vehicle_model.strip()))
    conn.commit()
    conn.close()
    return find_vehicle(cleaned)


def get_plate_violation_count(plate_number: str) -> int:
    """Return total number of recorded violations for this plate number."""
    cleaned = clean_plate_number(plate_number)
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT COUNT(*) FROM violations WHERE plate_number = ?", (cleaned,))
    count = cursor.fetchone()[0]
    conn.close()
    return count


def get_next_violation_stage(plate_number: str) -> Dict[str, Any]:
    """Calculate the next violation stage (1st, 2nd, 3rd warning, or fine for >3) for a vehicle."""
    past_count = get_plate_violation_count(plate_number)
    next_num = past_count + 1

    if next_num == 1:
        return {
            "violation_number": 1,
            "stage_code": "stage_1",
            "stage_title": "Stage 1: First Advisory Warning",
            "stage_level": "warning",
            "is_fine": False,
            "fine_amount": 0.0,
            "badge_color": "#f59e0b",
            "summary": "1st Traffic Safety Warning (Notice #1)",
            "action_required": "Adhere to road safety guidelines. No monetary fine is issued."
        }
    elif next_num == 2:
        return {
            "violation_number": 2,
            "stage_code": "stage_2",
            "stage_title": "Stage 2: Second Repeated Warning",
            "stage_level": "warning",
            "is_fine": False,
            "fine_amount": 0.0,
            "badge_color": "#f97316",
            "summary": "2nd Repeated Warning (Notice #2)",
            "action_required": "Escalated Caution. Drive carefully; zero fine."
        }
    elif next_num == 3:
        return {
            "violation_number": 3,
            "stage_code": "stage_3",
            "stage_title": "Stage 3: Urgent Safety Warning",
            "stage_level": "warning",
            "is_fine": False,
            "fine_amount": 0.0,
            "badge_color": "#ef4444",
            "summary": "3rd Urgent Warning Notice",
            "action_required": "Urgent caution: Follow speed limits and traffic rules. Zero fine."
        }
    else:
        # Violation count > 3 -> Warning only! No fine!
        return {
            "violation_number": next_num,
            "stage_code": "stage_warning",
            "stage_title": f"Repeated Safety Warning (Notice #{next_num})",
            "stage_level": "warning",
            "is_fine": False,
            "fine_amount": 0.0,
            "badge_color": "#e11d48",
            "summary": f"Repeated Safety Warning #{next_num} (Zero Fine)",
            "action_required": "Strict compliance requested. No monetary fine is issued."
        }


def get_all_vehicles() -> List[Dict[str, Any]]:
    """Return all vehicles with their current total violation count and active stage."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM vehicles ORDER BY registered_at DESC")
    vehicles = [dict(r) for r in cursor.fetchall()]

    for v in vehicles:
        plate = v["plate_number"]
        cursor.execute("SELECT COUNT(*) FROM violations WHERE plate_number = ?", (plate,))
        count = cursor.fetchone()[0]
        v["violation_count"] = count

        if count == 0:
            v["status_label"] = "Clean Record (0 Violations)"
            v["stage_code"] = "clean"
            v["badge_color"] = "#10b981"
        elif count == 1:
            v["status_label"] = "Stage 1: 1st Warning Issued"
            v["stage_code"] = "stage_1"
            v["badge_color"] = "#f59e0b"
        elif count == 2:
            v["status_label"] = "Stage 2: 2nd Warning Issued"
            v["stage_code"] = "stage_2"
            v["badge_color"] = "#f97316"
        elif count == 3:
            v["status_label"] = "Stage 3: FINAL Warning Issued"
            v["stage_code"] = "stage_3"
            v["badge_color"] = "#ef4444"
        else:
            v["status_label"] = f"Stage 4+: Fine Imposed ({count} Violations)"
            v["stage_code"] = "stage_fine"
            v["badge_color"] = "#dc2626"

    conn.close()
    return vehicles


def log_violation(
    plate_number: str,
    owner_name: str,
    owner_email: str,
    vehicle_type: str,
    confidence: float,
    ocr_confidence: Optional[float],
    stage: str,
    violation_number: int,
    fine_amount: float,
    challan_id: str,
    email_status: str,
    email_details: str,
    annotated_image_url: str = "",
    crop_url: str = "",
    violation_type: str = "Automated RoadSight Notice"
) -> int:
    """Record a logged violation into the SQLite database with full stage and email tracking."""
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO violations (
            plate_number, owner_name, owner_email, vehicle_type, violation_type,
            confidence, ocr_confidence, stage, violation_number, fine_amount,
            challan_id, email_status, email_details, annotated_image_url, crop_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        clean_plate_number(plate_number),
        owner_name,
        owner_email,
        vehicle_type,
        violation_type,
        confidence,
        ocr_confidence,
        stage,
        violation_number,
        fine_amount,
        challan_id,
        email_status,
        email_details,
        annotated_image_url,
        crop_url
    ))
    conn.commit()
    violation_id = cursor.lastrowid
    conn.close()
    return violation_id


def get_all_violations(limit: int = 50) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM violations ORDER BY timestamp DESC LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]


# Auto-initialize database on module import
try:
    init_db()
except Exception as e:
    logger.error(f"Error initializing database: {e}")
