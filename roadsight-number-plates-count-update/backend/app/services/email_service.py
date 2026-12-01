"""Email Notification Service for RoadSight.

Manages 3-stage warning notices and official e-challan fine payment emails.
Directly delivers notifications to the owner's email address in the database.
Supports live SMTP (TLS 587 / SSL 465) and simulated test mode.
"""

import os
import smtplib
import logging
from datetime import datetime, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Dict, Any, Optional

logger = logging.getLogger(__name__)

# Config from environment or .env
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"
if ENV_FILE.is_file():
    try:
        with open(ENV_FILE, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, val = line.split("=", 1)
                    os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))
    except Exception as exc:
        logger.warning(f"Could not read .env file: {exc}")

DEFAULT_SENDER = "gondaliyabhavy29@gmail.com"

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", DEFAULT_SENDER).strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").strip()
SMTP_FROM = os.getenv("SMTP_FROM", DEFAULT_SENDER).strip() or DEFAULT_SENDER

# If SMTP_USER or SMTP_PASSWORD is not provided, default to test mode
EMAIL_TEST_MODE = os.getenv("EMAIL_TEST_MODE", "1").strip() == "1" or not bool(SMTP_USER and SMTP_PASSWORD)


def get_email_config() -> Dict[str, Any]:
    """Return active email service configuration and live SMTP status."""
    is_live_ready = bool(SMTP_USER and SMTP_PASSWORD) and not EMAIL_TEST_MODE
    return {
        "smtp_host": SMTP_HOST,
        "smtp_port": SMTP_PORT,
        "smtp_user": SMTP_USER if SMTP_USER else DEFAULT_SENDER,
        "smtp_from": SMTP_FROM if SMTP_FROM else DEFAULT_SENDER,
        "test_mode": EMAIL_TEST_MODE,
        "is_live_ready": is_live_ready,
        "status_message": f"Live SMTP Active (From: {SMTP_FROM})" if is_live_ready else f"Sender: {SMTP_FROM} (Simulated Test Mode Active until App Password is set)"
    }


def update_email_config(user: str, password: str, host: str = "smtp.gmail.com", port: int = 587, test_mode: bool = False) -> Dict[str, Any]:
    """Update runtime SMTP credentials and persist to .env."""
    global SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, EMAIL_TEST_MODE
    SMTP_HOST = host.strip() or "smtp.gmail.com"
    SMTP_PORT = port
    SMTP_USER = user.strip() or DEFAULT_SENDER
    SMTP_PASSWORD = password.strip()
    SMTP_FROM = SMTP_USER
    EMAIL_TEST_MODE = test_mode or not bool(SMTP_USER and SMTP_PASSWORD)

    try:
        with open(ENV_FILE, "w", encoding="utf-8") as f:
            f.write(f"SMTP_HOST={SMTP_HOST}\n")
            f.write(f"SMTP_PORT={SMTP_PORT}\n")
            f.write(f"SMTP_USER={SMTP_USER}\n")
            f.write(f"SMTP_PASSWORD={SMTP_PASSWORD}\n")
            f.write(f"SMTP_FROM={SMTP_FROM}\n")
            f.write(f"EMAIL_TEST_MODE={'1' if EMAIL_TEST_MODE else '0'}\n")
    except Exception as e:
        logger.warning(f"Could not save .env: {e}")

    return get_email_config()

    return get_email_config()


def generate_challan_id(plate_number: str, violation_number: int) -> str:
    """Generate official E-Challan Reference Number: CHL-YYYYMMDD-PLATE-XXX."""
    date_str = datetime.now().strftime("%Y%m%d")
    clean_plate = "".join(ch for ch in plate_number.upper() if ch.isalnum())
    return f"CHL-{date_str}-{clean_plate}-{violation_number:03d}"


def generate_stage_email_content(
    plate_number: str,
    owner: Dict[str, Any],
    violation_number: int,
    violation_reason: str = "Automated Traffic Rule Observation",
    timestamp_str: Optional[str] = None,
    annotated_image_url: str = "",
    crop_url: str = ""
) -> Dict[str, Any]:
    """Generate stage-specific drafted email with HTML, Plain Text, Subject, and Fine terms."""
    if not timestamp_str:
        timestamp_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    owner_name = owner.get("owner_name", "Registered Vehicle Owner")
    recipient_email = owner.get("owner_email", "")
    vehicle_model = owner.get("vehicle_model", "Registered Vehicle")
    owner_phone = owner.get("owner_phone", "N/A")

    due_date = (datetime.now() + timedelta(days=7)).strftime("%Y-%m-%d")

    # -------------------------------------------------------------------------
    # STAGE 1: FIRST ADVISORY WARNING (Notice #1)
    # -------------------------------------------------------------------------
    if violation_number == 1:
        stage_code = "stage_1"
        stage_name = "Stage 1: First Advisory Warning"
        fine_amount = 0.0
        challan_id = ""
        subject = f"[RoadSight Warning #1] Traffic Safety Advisory: Vehicle {plate_number}"
        badge_title = "STAGE 1: COURTESY SAFETY WARNING"
        badge_bg = "#f59e0b"

        headline = "First Traffic Safety Observation Recorded"
        summary_text = (
            f"This is an official courtesy warning notice dispatched from <b>gondaliyabhavy29@gmail.com</b>. "
            f"Your vehicle was observed violating traffic regulations in a monitored surveillance zone. "
            f"<b>No monetary fine is issued. This is an advisory warning only.</b>"
        )
        escalation_notice = (
            "<b>Traffic Safety Advisory:</b> RoadSight monitors vehicular safety to ensure accident prevention. "
            "Please ensure careful driving, compliance with posted speed limits, and adherence to traffic lanes. "
            "<b>No monetary fine or payment is required.</b>"
        )
        call_to_action = "Please review your driving practices. No financial penalty or payment is required."

    # -------------------------------------------------------------------------
    # STAGE 2: SECOND REPEATED WARNING (Notice #2)
    # -------------------------------------------------------------------------
    elif violation_number == 2:
        stage_code = "stage_2"
        stage_name = "Stage 2: Second Repeated Warning"
        fine_amount = 0.0
        challan_id = ""
        subject = f"[RoadSight Warning #2] Traffic Safety Caution: Vehicle {plate_number}"
        badge_title = "STAGE 2: ESCALATED WARNING NOTICE"
        badge_bg = "#f97316"

        headline = "Second Repeated Traffic Infraction Observed"
        summary_text = (
            f"A second traffic rule infraction has been recorded for your vehicle by our camera surveillance system. "
            f"Dispatched from <b>gondaliyabhavy29@gmail.com</b>. <b>No monetary fine is charged.</b>"
        )
        escalation_notice = (
            "<b>Caution Notice:</b> This is your second recorded traffic safety observation. "
            "Strict adherence to facility and campus traffic guidelines is requested to keep roadways safe. "
            "<b>Zero fine is imposed.</b>"
        )
        call_to_action = "Please drive carefully and adhere to traffic regulations. No payment is required."

    # -------------------------------------------------------------------------
    # STAGE 3: THIRD SAFETY WARNING NOTICE (Notice #3)
    # -------------------------------------------------------------------------
    elif violation_number == 3:
        stage_code = "stage_3"
        stage_name = "Stage 3: Urgent Safety Warning"
        fine_amount = 0.0
        challan_id = ""
        subject = f"[RoadSight Warning #3] URGENT Safety Warning: Vehicle {plate_number}"
        badge_title = "STAGE 3: URGENT SAFETY WARNING"
        badge_bg = "#ef4444"

        headline = "URGENT: Third Traffic Safety Warning Recorded"
        summary_text = (
            f"Your vehicle has been recorded committing a 3rd traffic safety infraction. "
            f"Dispatched from <b>gondaliyabhavy29@gmail.com</b>. <b>No monetary fine is charged.</b>"
        )
        escalation_notice = (
            "<b>Urgent Caution:</b> Multiple infractions have now been observed for this vehicle. "
            "Please ensure strict compliance with speed controls, stop markers, and pedestrian crossings. "
            "This system operates on safety warnings only without financial penalties."
        )
        call_to_action = "Urgent safety caution advised. Please respect campus and roadway safety norms."

    # -------------------------------------------------------------------------
    # STAGE 4+: REPEATED WARNING NOTICE (Notice #4, #5, etc. - ZERO FINE)
    # -------------------------------------------------------------------------
    else:
        stage_code = "stage_warning"
        stage_name = f"Repeated Safety Warning (Notice #{violation_number})"
        fine_amount = 0.0
        challan_id = ""
        subject = f"[RoadSight Warning #{violation_number}] Repeated Traffic Safety Caution: Vehicle {plate_number}"
        badge_title = f"SAFETY WARNING #{violation_number} (ZERO FINE)"
        badge_bg = "#e11d48"

        headline = f"Repeated Traffic Infraction Observed (Notice #{violation_number})"
        summary_text = (
            f"Your vehicle has been recorded for violation #{violation_number}. "
            f"Dispatched from <b>gondaliyabhavy29@gmail.com</b>. "
            f"<b>This notice is strictly an educational warning. NO monetary fine is charged.</b>"
        )
        escalation_notice = (
            f"<b>Persistent Observation Notice:</b> A total of {violation_number} traffic safety infractions have been recorded. "
            f"RoadSight operates on a traffic safety warning framework. No monetary fines or financial penalties are issued."
        )
        call_to_action = (
            "Please ensure strict adherence to all posted safety rules and facility guidelines. Drive safely!"
        )

    # Build High-Contrast HTML Email Template
    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
            body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f19; color: #f3f4f6; margin: 0; padding: 20px; }}
            .container {{ max-width: 620px; margin: 0 auto; background: #131b2e; border: 1px solid #1f293d; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5); }}
            .header {{ background: linear-gradient(135deg, {badge_bg} 0%, #0f172a 100%); padding: 24px 28px; text-align: left; }}
            .header h1 {{ margin: 0; color: #ffffff; font-size: 21px; font-weight: 700; letter-spacing: 0.5px; }}
            .header p {{ margin: 4px 0 0 0; color: #f1f5f9; font-size: 12px; text-transform: uppercase; letter-spacing: 1px; font-weight: 600; }}
            .stage-pill {{ display: inline-block; background: {badge_bg}; color: #ffffff; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 4px; letter-spacing: 0.5px; margin-bottom: 10px; text-shadow: 0 1px 2px rgba(0,0,0,0.4); }}
            .content {{ padding: 28px; line-height: 1.6; color: #cbd5e1; font-size: 14px; }}
            .alert-box {{ background: rgba(15, 23, 42, 0.7); border-left: 4px solid {badge_bg}; padding: 16px 20px; border-radius: 6px; margin-bottom: 22px; border: 1px solid #1e293b; border-left-width: 4px; }}
            .alert-box b {{ color: #ffffff; font-size: 15px; display: block; margin-bottom: 6px; }}
            .plate-card {{ background: #0f172a; border: 2px dashed #3b82f6; border-radius: 10px; padding: 18px; text-align: center; margin: 20px 0; }}
            .plate-number {{ font-family: 'Courier New', monospace; font-size: 28px; font-weight: 900; color: #60a5fa; letter-spacing: 3px; margin: 4px 0; }}
            .details-table {{ width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }}
            .details-table td {{ padding: 9px 12px; border-bottom: 1px solid #1e293b; }}
            .details-table td.label {{ color: #94a3b8; font-weight: 600; width: 38%; }}
            .details-table td.val {{ color: #f8fafc; font-weight: 500; }}
            .footer {{ background: #0b1120; padding: 20px 28px; text-align: center; font-size: 12px; color: #64748b; border-top: 1px solid #1f293d; }}
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <div class="stage-pill">{badge_title}</div>
                <h1>RoadSight Traffic Safety System</h1>
                <p>Dispatched From: gondaliyabhavy29@gmail.com · Advisory Warning Notice</p>
            </div>
            <div class="content">
                <div class="alert-box">
                    <b>{headline}</b>
                    <div>{summary_text}</div>
                </div>

                <p>Dear <strong>{owner_name}</strong>,</p>
                <p>This automated safety warning notice was dispatched to your registered email (<code>{recipient_email}</code>) on file in our vehicle database.</p>

                <div class="plate-card">
                    <div style="font-size: 11px; text-transform: uppercase; color: #94a3b8; letter-spacing: 1px;">Observed Vehicle Registration</div>
                    <div class="plate-number">{plate_number}</div>
                    <div style="font-size: 13px; color: #93c5fd;">{vehicle_model}</div>
                </div>

                <div style="background: #0f172a; padding: 14px 18px; border-radius: 6px; border: 1px solid #1e293b; margin: 18px 0; font-size: 13px; color: #e2e8f0;">
                    {escalation_notice}
                </div>

                <table class="details-table">
                    <tr>
                        <td class="label">Dispatched From:</td>
                        <td class="val"><code style="color: #38bdf8;">gondaliyabhavy29@gmail.com</code></td>
                    </tr>
                    <tr>
                        <td class="label">Registered Owner:</td>
                        <td class="val">{owner_name}</td>
                    </tr>
                    <tr>
                        <td class="label">Violating Person Email:</td>
                        <td class="val"><code>{recipient_email}</code></td>
                    </tr>
                    <tr>
                        <td class="label">Total Violations:</td>
                        <td class="val"><b>{violation_number} Recorded Incident(s)</b></td>
                    </tr>
                    <tr>
                        <td class="label">Notice Type:</td>
                        <td class="val" style="color: {badge_bg}; font-weight: 700;">{stage_name}</td>
                    </tr>
                    <tr>
                        <td class="label">Date & Time:</td>
                        <td class="val">{timestamp_str}</td>
                    </tr>
                    <tr>
                        <td class="label">Observation Type:</td>
                        <td class="val">{violation_reason}</td>
                    </tr>
                    <tr>
                        <td class="label">Penalty Fine:</td>
                        <td class="val" style="color: #34d399; font-weight: 700;">
                            Rs. 0 (Warning Notice Only - Zero Fine)
                        </td>
                    </tr>
                </table>

                <p style="margin-top: 22px; font-size: 13px; color: #cbd5e1; background: #0f172a; padding: 12px 16px; border-radius: 6px;">
                    {call_to_action}
                </p>
            </div>
            <div class="footer">
                RoadSight Automated Traffic Safety System · Dispatched by gondaliyabhavy29@gmail.com · Advisory Warning Only
            </div>
        </div>
    </body>
    </html>
    """

    # Plain text alternative
    text_content = f"""
ROADSIGHT TRAFFIC SAFETY SYSTEM - {badge_title}
=============================================================
Sender:           gondaliyabhavy29@gmail.com
Notice:           {headline}
Registered Owner: {owner_name}
Violating Email:  {recipient_email}
Plate Number:     {plate_number} ({vehicle_model})
Violation Number: #{violation_number}
Notice Type:      {stage_name}
Penalty Fine:     Rs. 0 (Warning Only - Zero Fine)
Date & Time:      {timestamp_str}
Observation:      {violation_reason}

{call_to_action}
=============================================================
RoadSight Safety Authority (gondaliyabhavy29@gmail.com)
"""

    return {
        "stage_code": stage_code,
        "stage_name": stage_name,
        "violation_number": violation_number,
        "fine_amount": fine_amount,
        "challan_id": challan_id,
        "due_date": due_date,
        "recipient_email": recipient_email,
        "owner_name": owner_name,
        "plate_number": plate_number,
        "subject": subject,
        "html_content": html_content,
        "text_content": text_content,
        "timestamp": timestamp_str
    }


def send_owner_stage_email(
    plate_number: str,
    owner: Dict[str, Any],
    violation_number: int,
    violation_reason: str = "Automated Traffic Safety Notice",
    annotated_image_url: str = "",
    crop_url: str = ""
) -> Dict[str, Any]:
    """Send stage-specific email (Stage 1, 2, 3 warnings or Stage 4+ fine notice) to owner's DB email."""
    recipient_email = (owner.get("owner_email") or "").strip()
    owner_name = owner.get("owner_name", "Vehicle Owner")

    if not recipient_email:
        logger.warning(f"No owner email registered in database for plate '{plate_number}'.")
        return {
            "sent": False,
            "status": "NO_EMAIL_IN_DATABASE",
            "message": f"Plate '{plate_number}' has no registered owner email in database.",
            "recipient": None,
            "violation_number": violation_number
        }

    # Generate drafted content for this stage
    draft = generate_stage_email_content(
        plate_number=plate_number,
        owner=owner,
        violation_number=violation_number,
        violation_reason=violation_reason,
        annotated_image_url=annotated_image_url,
        crop_url=crop_url
    )

    subject = draft["subject"]
    html_body = draft["html_content"]
    text_body = draft["text_content"]
    stage_name = draft["stage_name"]
    fine_amount = draft["fine_amount"]
    challan_id = draft["challan_id"]

    # Check if simulated test mode is active
    if EMAIL_TEST_MODE or not SMTP_USER or not SMTP_PASSWORD:
        logger.info(
            f"[EMAIL TEST MODE] Simulated {stage_name} dispatched to database email '{recipient_email}' "
            f"for plate '{plate_number}' (Owner: {owner_name}, Fine: Rs. {fine_amount})."
        )
        return {
            "sent": True,
            "test_mode": True,
            "status": "SIMULATED_TEST_MODE",
            "recipient": recipient_email,
            "owner_name": owner_name,
            "plate_number": plate_number,
            "stage_code": draft["stage_code"],
            "stage_name": stage_name,
            "violation_number": violation_number,
            "fine_amount": fine_amount,
            "challan_id": challan_id,
            "subject": subject,
            "timestamp": draft["timestamp"],
            "message": f"Simulated {stage_name} email recorded for database address {recipient_email} (Test Mode active)."
        }

    # Live SMTP send
    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"RoadSight Safety System <{SMTP_FROM}>"
        msg["To"] = recipient_email

        # Attach text and html alternatives
        msg.attach(MIMEText(text_body, "plain"))
        msg.attach(MIMEText(html_body, "html"))

        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=12) as server:
            server.ehlo()
            server.starttls()
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.sendmail(SMTP_FROM, [recipient_email], msg.as_string())

        logger.info(f"Live {stage_name} email successfully sent to {recipient_email} for plate {plate_number}.")
        return {
            "sent": True,
            "test_mode": False,
            "status": "SENT_LIVE",
            "recipient": recipient_email,
            "owner_name": owner_name,
            "plate_number": plate_number,
            "stage_code": draft["stage_code"],
            "stage_name": stage_name,
            "violation_number": violation_number,
            "fine_amount": fine_amount,
            "challan_id": challan_id,
            "subject": subject,
            "timestamp": draft["timestamp"],
            "message": f"Live email successfully dispatched via SMTP to database address {recipient_email}."
        }
    except Exception as exc:
        logger.exception(f"Failed to send email to {recipient_email} via SMTP: {exc}")
        return {
            "sent": False,
            "test_mode": False,
            "status": "FAILED",
            "recipient": recipient_email,
            "owner_name": owner_name,
            "plate_number": plate_number,
            "stage_code": draft["stage_code"],
            "stage_name": stage_name,
            "violation_number": violation_number,
            "fine_amount": fine_amount,
            "error": str(exc),
            "message": f"SMTP dispatch failed to {recipient_email}: {exc}"
        }


# Backwards compatibility alias
def send_owner_warning(
    plate_number: str,
    owner: Dict[str, Any],
    violation_reason: str = "Automated Safety Notice",
    annotated_image_url: str = "",
    crop_url: str = ""
) -> Dict[str, Any]:
    from app.services.database import get_next_violation_stage
    next_stage = get_next_violation_stage(plate_number)
    return send_owner_stage_email(
        plate_number=plate_number,
        owner=owner,
        violation_number=next_stage["violation_number"],
        violation_reason=violation_reason,
        annotated_image_url=annotated_image_url,
        crop_url=crop_url
    )
