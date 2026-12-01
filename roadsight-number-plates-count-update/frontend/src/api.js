export const API_BASE = (import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000").replace(/\/$/, "");

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new Error(
      `Cannot connect to the RoadSight backend at ${API_BASE}. Start the backend in a separate terminal on port 8000. (${error?.message || "Network error"})`
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.detail || `Backend request failed with HTTP ${response.status}.`);
  }
  return data;
}

export async function getHealth() {
  return requestJson(`${API_BASE}/api/health`);
}

export async function analyzeImage(file, { rotate180 = false, unmirror = false } = {}) {
  const form = new FormData();
  form.append("file", file);

  const queryParams = new URLSearchParams();
  if (rotate180) queryParams.set("rotate_180", "true");
  if (unmirror) queryParams.set("unmirror", "true");

  const queryString = queryParams.toString() ? `?${queryParams.toString()}` : "";
  const data = await requestJson(`${API_BASE}/api/analyze${queryString}`, {
    method: "POST",
    body: form,
  });

  return {
    ...data,
    annotated_image_url: data.annotated_image_url
      ? `${API_BASE}${data.annotated_image_url}`
      : "",
    plates: (data.plates || []).map((plate) => ({
      ...plate,
      crop_url: plate.crop_url ? `${API_BASE}${plate.crop_url}` : "",
    })),
  };
}

export async function getRegisteredVehicles() {
  return requestJson(`${API_BASE}/api/database/vehicles`);
}

export async function registerVehicle(vehicleData) {
  return requestJson(`${API_BASE}/api/database/vehicles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(vehicleData),
  });
}

export async function getViolationsLog() {
  return requestJson(`${API_BASE}/api/database/violations`);
}

export async function testWarningEmail(plateNumber) {
  return requestJson(`${API_BASE}/api/test-warning-email?plate_number=${encodeURIComponent(plateNumber)}`, {
    method: "POST",
  });
}

// -------------------------------------------------------------------------
// 3-Stage Warning & Fine Email API
// -------------------------------------------------------------------------

export async function getViolationStages() {
  return requestJson(`${API_BASE}/api/email/stages`);
}

export async function getEmailDraft(plateNumber, violationNumber = null) {
  let url = `${API_BASE}/api/email/draft?plate_number=${encodeURIComponent(plateNumber)}`;
  if (violationNumber !== null && violationNumber !== undefined) {
    url += `&violation_number=${encodeURIComponent(violationNumber)}`;
  }
  return requestJson(url);
}

export async function sendStageEmail(plateNumber, violationNumber = null, violationReason = "") {
  return requestJson(`${API_BASE}/api/email/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      plate_number: plateNumber,
      violation_number: violationNumber,
      violation_reason: violationReason || "Automated RoadSight Surveillance Infraction"
    }),
  });
}

export async function getEmailConfig() {
  return requestJson(`${API_BASE}/api/email/config`);
}

export async function updateEmailConfig(config) {
  return requestJson(`${API_BASE}/api/email/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
}

// -------------------------------------------------------------------------
// ESP32 Camera Stream & Relay Helpers
// -------------------------------------------------------------------------

export async function probeStreamUrl(rawUrl) {
  return requestJson(`${API_BASE}/api/stream/probe?url=${encodeURIComponent(rawUrl)}`);
}

export function getStreamProxyUrl(rawUrl) {
  if (!rawUrl) return "";
  return `${API_BASE}/api/stream/proxy?url=${encodeURIComponent(rawUrl)}`;
}

export function getStreamCaptureUrl(rawUrl) {
  if (!rawUrl) return "";
  return `${API_BASE}/api/stream/capture?url=${encodeURIComponent(rawUrl)}`;
}

export async function getIrStatus(rawUrl) {
  if (!rawUrl) return { status: "no_url", object_detected: false, triggered: false };
  return requestJson(`${API_BASE}/api/stream/ir_status?url=${encodeURIComponent(rawUrl)}`);
}

export async function simulateIrTrigger(rawUrl = "") {
  const query = rawUrl ? `?url=${encodeURIComponent(rawUrl)}` : "";
  return requestJson(`${API_BASE}/api/stream/simulate_ir${query}`, { method: "POST" });
}
