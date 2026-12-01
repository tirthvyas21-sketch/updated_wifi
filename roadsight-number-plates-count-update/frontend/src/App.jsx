import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileImage,
  ImagePlus,
  LoaderCircle,
  ScanLine,
  ShieldCheck,
  Upload,
  X,
  CarFront,
  Bike,
  Bus,
  Truck,
  Hash,
  Eye,
  Radio,
  RotateCw,
  FlipHorizontal,
  Mail,
  Database,
  Cpu,
  UserCheck,
  Send,
  Video,
  FileText,
  CreditCard,
  Settings,
  ExternalLink,
  ShieldAlert,
  RefreshCw,
  Check,
  Sliders
} from "lucide-react";
import {
  analyzeImage,
  getHealth,
  getRegisteredVehicles,
  registerVehicle,
  getViolationsLog,
  testWarningEmail,
  getViolationStages,
  getEmailDraft,
  sendStageEmail,
  getEmailConfig,
  updateEmailConfig,
  probeStreamUrl,
  getStreamProxyUrl,
  getStreamCaptureUrl,
  getIrStatus,
  simulateIrTrigger,
  API_BASE
} from "./api";

const ACCEPT = ["image/jpeg", "image/png", "image/webp"];
const MAX = 15 * 1024 * 1024;

function VehicleIcon({ type }) {
  const p = { size: 17 };
  if (type === "motorcycle") return <Bike {...p} />;
  if (type === "bus") return <Bus {...p} />;
  if (type === "truck") return <Truck {...p} />;
  return <CarFront {...p} />;
}

export default function App() {
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamImgRef = useRef(null);
  const irPollTimerRef = useRef(null);
  const lastTriggerCountRef = useRef(0);
  const irCooldownRef = useRef(false);
  const isAutoCapturingRef = useRef(false);

  // App Navigation: "analysis" | "email_center" | "database" | "violations" | "hardware"
  const [navTab, setNavTab] = useState("analysis");

  // Input Mode: "stream" | "upload"
  const [inputMode, setInputMode] = useState("stream");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");

  // ESP32-S3 Stream & Transform Settings
  const [streamUrl, setStreamUrl] = useState("http://192.168.1.100/stream");
  const [useProxy, setUseProxy] = useState(true); // Backend relay enabled by default to prevent CORS/PNA blocks
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamType, setStreamType] = useState("mjpeg"); // "mjpeg" | "webcam"
  const [webcamStream, setWebcamStream] = useState(null);
  const [rotate180, setRotate180] = useState(true); // Rotated 180° by default
  const [unmirror, setUnmirror] = useState(true); // Unmirrored / flipped by default
  const [probeResult, setProbeResult] = useState(null);
  const [probing, setProbing] = useState(false);

  // Capture Modes:
  // 1. Manual Capture (Always available via button)
  // 2. 45s Timer Auto-Capture (The initial setting)
  // 3. IR Sensor Auto-Capture (Object-triggered)
  const [timerAutoCapture, setTimerAutoCapture] = useState(false);
  const [timerCountdown, setTimerCountdown] = useState(45);
  const [irAutoCapture, setIrAutoCapture] = useState(false);
  const [irDetected, setIrDetected] = useState(false);
  const [irFeedbackText, setIrFeedbackText] = useState("Standby");
  const [lastCaptureTime, setLastCaptureTime] = useState(null);
  const [flashEffect, setFlashEffect] = useState(false);

  // Analysis State
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState(null);
  const [resultTab, setResultTab] = useState("plates");

  // Database & Registry State
  const [vehiclesDb, setVehiclesDb] = useState([]);
  const [violationsDb, setViolationsDb] = useState([]);
  const [newPlate, setNewPlate] = useState("");
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newModel, setNewModel] = useState("");
  const [dbNotice, setDbNotice] = useState("");

  // 3-Stage Warning & Fine Email Center State
  const [selectedVehiclePlate, setSelectedVehiclePlate] = useState("");
  const [selectedStageNum, setSelectedStageNum] = useState(null); // null = auto next stage, or 1, 2, 3, 4
  const [currentDraft, setCurrentDraft] = useState(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailSendNotice, setEmailSendNotice] = useState(null);
  const [smtpConfig, setSmtpConfig] = useState(null);
  const [showSmtpModal, setShowSmtpModal] = useState(false);
  const [smtpUser, setSmtpUser] = useState("gondaliyabhavy29@gmail.com");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpTestMode, setSmtpTestMode] = useState(true);

  // Initial Health & DB load
  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth({ status: "offline" }));
    loadDatabase();
    loadSmtpConfig();
  }, []);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
      if (webcamStream) webcamStream.getTracks().forEach((t) => t.stop());
      if (irPollTimerRef.current) clearInterval(irPollTimerRef.current);
    };
  }, [preview, webcamStream]);

  // Load database tables
  async function loadDatabase() {
    try {
      const v = await getRegisteredVehicles();
      if (Array.isArray(v)) {
        setVehiclesDb(v);
        if (!selectedVehiclePlate && v.length > 0) {
          setSelectedVehiclePlate(v[0].plate_number);
        }
      }
      const l = await getViolationsLog();
      if (Array.isArray(l)) setViolationsDb(l);
    } catch (e) {
      console.warn("Could not load database records:", e);
    }
  }

  // Load SMTP config
  async function loadSmtpConfig() {
    try {
      const cfg = await getEmailConfig();
      setSmtpConfig(cfg);
      if (cfg) {
        setSmtpHost(cfg.smtp_host || "smtp.gmail.com");
        setSmtpPort(cfg.smtp_port || 587);
        setSmtpUser(cfg.smtp_user !== "(Not set)" ? cfg.smtp_user : "");
        setSmtpTestMode(Boolean(cfg.test_mode));
      }
    } catch (e) {
      console.warn("Could not load SMTP config:", e);
    }
  }

  // Reload draft whenever selected plate or stage changes
  useEffect(() => {
    if (navTab === "email_center" && selectedVehiclePlate) {
      fetchDraftPreview(selectedVehiclePlate, selectedStageNum);
    }
  }, [navTab, selectedVehiclePlate, selectedStageNum]);

  async function fetchDraftPreview(plate, vNum) {
    if (!plate) return;
    setDraftLoading(true);
    setEmailSendNotice(null);
    try {
      const draft = await getEmailDraft(plate, vNum);
      setCurrentDraft(draft);
    } catch (err) {
      console.error("Failed to load email draft:", err);
    } finally {
      setDraftLoading(false);
    }
  }

  // File Upload Handlers
  function chooseFile(f) {
    setError("");
    setResult(null);
    if (!f) return;
    if (!ACCEPT.includes(f.type)) {
      setError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (f.size > MAX) {
      setError("Image must be 15 MB or smaller.");
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  function clearFile() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview("");
    setResult(null);
    setError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // Stream Connect / Disconnect
  async function toggleStream() {
    if (isStreaming) {
      // Disconnect
      if (webcamStream) {
        webcamStream.getTracks().forEach((t) => t.stop());
        setWebcamStream(null);
      }
      setIsStreaming(false);
      setTimerAutoCapture(false);
      setIrAutoCapture(false);
    } else {
      // Connect
      if (streamType === "webcam") {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
          setWebcamStream(stream);
          if (videoRef.current) videoRef.current.srcObject = stream;
          setIsStreaming(true);
        } catch (err) {
          setError(`Webcam access denied: ${err.message}`);
        }
      } else {
        // MJPEG stream from ESP32
        setIsStreaming(true);
      }
    }
  }

  // Test ESP32 stream connection via backend probe
  async function testStreamConnection() {
    setProbing(true);
    setProbeResult(null);
    setError("");
    try {
      const res = await probeStreamUrl(streamUrl);
      setProbeResult(res);
      if (res.status === "offline") {
        setError(`ESP32 Connection Error: ${res.message}`);
      }
    } catch (err) {
      setProbeResult({ status: "offline", message: err.message });
      setError(`Cannot probe ESP32: ${err.message}`);
    } finally {
      setProbing(false);
    }
  }

  // Quick preset helper
  function applyUrlPreset(portType) {
    try {
      const parsed = new URL(streamUrl);
      const host = parsed.hostname;
      if (portType === "port80") {
        setStreamUrl(`http://${host}/stream`);
      } else if (portType === "port81") {
        setStreamUrl(`http://${host}:81/stream`);
      }
    } catch {
      if (portType === "port80") setStreamUrl("http://192.168.1.100/stream");
      if (portType === "port81") setStreamUrl("http://192.168.1.100:81/stream");
    }
  }

  function getEsp32BaseUrl() {
    try {
      const parsed = new URL(streamUrl);
      return `http://${parsed.hostname}/`;
    } catch {
      return "http://192.168.1.100/";
    }
  }

  // 45-Second Interval Auto-Capture (Initial Project Setting)
  useEffect(() => {
    let timer = null;
    if (timerAutoCapture && isStreaming) {
      timer = setInterval(async () => {
        setTimerCountdown((prev) => {
          if (prev <= 1) {
            if (!isAutoCapturingRef.current && !busy) {
              isAutoCapturingRef.current = true;
              captureFrameAndAnalyze({ triggerSource: "timer_45s" }).finally(() => {
                isAutoCapturingRef.current = false;
              });
            }
            return 45;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      setTimerCountdown(45);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [timerAutoCapture, isStreaming, streamUrl, busy]);

  // IR Sensor Object Detection Polling & Trigger
  useEffect(() => {
    let isSubscribed = true;

    if (irAutoCapture && isStreaming) {
      irPollTimerRef.current = setInterval(async () => {
        if (isAutoCapturingRef.current || busy) return;

        try {
          const data = await getIrStatus(streamUrl);
          if (!isSubscribed) return;

          const detectedNow = Boolean(data.object_detected);
          setIrDetected(detectedNow);

          const currentCount = Number(data.trigger_count || 0);
          const wasTriggered = Boolean(data.triggered);

          // If object detected or new trigger fired
          if ((wasTriggered || currentCount > lastTriggerCountRef.current) && !irCooldownRef.current) {
            lastTriggerCountRef.current = currentCount;
            irCooldownRef.current = true;
            // Cooldown of 3 seconds prevents double-capturing the same vehicle
            setTimeout(() => { irCooldownRef.current = false; }, 3000);

            setIrFeedbackText("Object Detected! Capturing...");
            isAutoCapturingRef.current = true;
            try {
              await captureFrameAndAnalyze({ triggerSource: "ir_sensor" });
            } finally {
              isAutoCapturingRef.current = false;
              setTimeout(() => {
                if (isSubscribed) setIrFeedbackText("Standby");
              }, 1200);
            }
          }
        } catch (err) {
          // Ignore polling errors
        }
      }, 400); // 400ms polling rate for responsive obstacle detection
    } else {
      if (irPollTimerRef.current) clearInterval(irPollTimerRef.current);
      setIrDetected(false);
      setIrFeedbackText("OFF");
    }

    return () => {
      isSubscribed = false;
      if (irPollTimerRef.current) clearInterval(irPollTimerRef.current);
    };
  }, [irAutoCapture, isStreaming, streamUrl, busy]);

  // Simulate IR Trigger Handler (useful for demo/testing)
  async function handleSimulateIr() {
    try {
      setIrFeedbackText("Simulating IR trigger...");
      await simulateIrTrigger(streamUrl);
    } catch (e) {
      console.warn("Could not simulate IR trigger:", e);
    }
  }

  // Capture Screenshot (Direct backend snapshot OR canvas)
  async function captureFrameAndAnalyze({ triggerSource = "manual" } = {}) {
    // Trigger visual shutter flash
    setFlashEffect(true);
    setTimeout(() => setFlashEffect(false), 300);

    const timeLabel = `${new Date().toLocaleTimeString()} (${triggerSource === "ir_sensor" ? "IR Sensor" : "Manual"})`;

    // METHOD A: For MJPEG Stream -> Fetch directly through backend frame extractor (Zero tainted canvas!)
    if (streamType === "mjpeg" && streamUrl) {
      try {
        const captureUrl = getStreamCaptureUrl(streamUrl);
        const resp = await fetch(captureUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob && blob.size > 200) {
            const snapshotFile = new File([blob], `esp32_snapshot_${Date.now()}.jpg`, { type: "image/jpeg" });
            setLastCaptureTime(timeLabel);
            await executeAnalysis(snapshotFile, { rotate180, unmirror });
            return;
          }
        }
      } catch (err) {
        console.warn("Backend snapshot fetch fallback to canvas:", err);
      }
    }

    // METHOD B: Canvas capture fallback (for Webcam or direct feed)
    let source = null;
    let width = 640;
    let height = 480;

    if (streamType === "webcam" && videoRef.current) {
      source = videoRef.current;
      width = source.videoWidth || 640;
      height = source.videoHeight || 480;
    } else if (streamImgRef.current) {
      source = streamImgRef.current;
      width = source.naturalWidth || 640;
      height = source.naturalHeight || 480;
    }

    if (!source) {
      setError("No active video feed found to capture.");
      return;
    }

    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      if (rotate180) ctx.rotate(Math.PI);
      if (unmirror) ctx.scale(-1, 1);
      ctx.drawImage(source, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
      ctx.restore();

      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            setError("Failed to generate image snapshot from canvas.");
            return;
          }
          const snapshotFile = new File([blob], `camera_snapshot_${Date.now()}.jpg`, { type: "image/jpeg" });
          setLastCaptureTime(timeLabel);
          await executeAnalysis(snapshotFile, { rotate180: false, unmirror: false });
        },
        "image/jpeg",
        0.92
      );
    } catch (err) {
      console.error("Snapshot capture error:", err);
      // If canvas was tainted, try once more through backend snapshot
      if (streamUrl) {
        try {
          const captureUrl = getStreamCaptureUrl(streamUrl);
          const resp = await fetch(captureUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            const snapshotFile = new File([blob], `esp32_snapshot_${Date.now()}.jpg`, { type: "image/jpeg" });
            setLastCaptureTime(timeLabel);
            await executeAnalysis(snapshotFile, { rotate180, unmirror });
            return;
          }
        } catch (e) {
          // ignore
        }
      }
      setError(`Snapshot capture error: ${err.message}. Ensure backend is running and 'Backend Stream Relay' is enabled.`);
    }
  }

  // Execute Analysis Pipeline
  async function executeAnalysis(fileToAnalyze, { rotate180: r180 = false, unmirror: unm = false } = {}) {
    setBusy(true);
    setError("");
    try {
      const res = await analyzeImage(fileToAnalyze, {
        rotate180: r180,
        unmirror: unm
      });
      setResult(res);
      setResultTab("plates");
      loadDatabase(); // reload violations list
    } catch (e) {
      setError(`${e.message}. Ensure backend is running on port 8000.`);
    } finally {
      setBusy(false);
    }
  }

  // Handle Manual Analyze button (for uploaded file)
  async function analyzeManual() {
    if (!file) {
      setError("Upload an image first.");
      return;
    }
    await executeAnalysis(file, { rotate180, unmirror });
  }

  // Register New Vehicle to DB
  async function handleAddVehicle(e) {
    e.preventDefault();
    if (!newPlate || !newName || !newEmail) {
      setDbNotice("Plate number, owner name, and email are required.");
      return;
    }
    try {
      const res = await registerVehicle({
        plate_number: newPlate,
        owner_name: newName,
        owner_email: newEmail,
        owner_phone: newPhone,
        vehicle_model: newModel
      });
      setDbNotice(`Vehicle ${res.vehicle.plate_number} (${res.vehicle.owner_name}) registered successfully!`);
      setNewPlate("");
      setNewName("");
      setNewEmail("");
      setNewPhone("");
      setNewModel("");
      loadDatabase();
    } catch (err) {
      setDbNotice(`Registration error: ${err.message}`);
    }
  }

  // Send Stage Email to Database Address
  async function handleSendDraftEmail() {
    if (!selectedVehiclePlate) {
      setEmailSendNotice({ type: "error", message: "Please select a vehicle plate from the database." });
      return;
    }
    setSendingEmail(true);
    setEmailSendNotice(null);
    try {
      const res = await sendStageEmail(selectedVehiclePlate, selectedStageNum, "Manual Verification of Traffic Safety Pipeline");
      if (res.sent) {
        setEmailSendNotice({
          type: "success",
          message: res.test_mode
            ? `Simulated ${res.stage_name} notice recorded for database email: ${res.recipient} (Test Mode active).`
            : `Live ${res.stage_name} notice successfully delivered via SMTP to database email: ${res.recipient}!`
        });
        loadDatabase();
        fetchDraftPreview(selectedVehiclePlate, selectedStageNum);
      } else {
        setEmailSendNotice({
          type: "error",
          message: res.message || "Failed to send email."
        });
      }
    } catch (err) {
      setEmailSendNotice({ type: "error", message: `Error sending email: ${err.message}` });
    } finally {
      setSendingEmail(false);
    }
  }

  // Save SMTP Settings
  async function handleSaveSmtp(e) {
    e.preventDefault();
    try {
      const res = await updateEmailConfig({
        smtp_user: smtpUser,
        smtp_password: smtpPassword,
        smtp_host: smtpHost,
        smtp_port: Number(smtpPort),
        test_mode: smtpTestMode
      });
      setSmtpConfig(res.config);
      setShowSmtpModal(false);
      setEmailSendNotice({
        type: "success",
        message: `SMTP settings saved! Mode: ${res.config.status_message}`
      });
    } catch (err) {
      alert(`Could not save SMTP settings: ${err.message}`);
    }
  }

  const plates = result?.plates || [];
  const vehicles = result?.vehicles || [];
  const activeStreamSrc = useProxy ? getStreamProxyUrl(streamUrl) : streamUrl;

  // Find currently selected vehicle in DB
  const selectedVehicleObj = vehiclesDb.find((v) => v.plate_number === selectedVehiclePlate);

  return (
    <div className="shell">
      {/* Sidebar Navigation */}
      <aside className="sidebar">
        <div className="brand">
          <div className="logo"><ScanLine /></div>
          <div>
            <b>RoadSight</b>
            <small>VISION LAB 2.1</small>
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>
        <div
          className={`nav ${navTab === "analysis" ? "active" : ""}`}
          onClick={() => setNavTab("analysis")}
          style={{ cursor: "pointer" }}
        >
          <Activity size={17} /> Live Stream & Analysis
          <ChevronRight size={15} className="push" />
        </div>

        <div
          className={`nav ${navTab === "email_center" ? "active" : ""}`}
          onClick={() => { setNavTab("email_center"); loadDatabase(); }}
          style={{ cursor: "pointer" }}
        >
          <Mail size={17} /> Safety Warning Notices
          <ChevronRight size={15} className="push" />
        </div>

        <div
          className={`nav ${navTab === "database" ? "active" : ""}`}
          onClick={() => { setNavTab("database"); loadDatabase(); }}
          style={{ cursor: "pointer" }}
        >
          <Database size={17} /> Vehicle Registry ({vehiclesDb.length})
          <ChevronRight size={15} className="push" />
        </div>

        <div
          className={`nav ${navTab === "violations" ? "active" : ""}`}
          onClick={() => { setNavTab("violations"); loadDatabase(); }}
          style={{ cursor: "pointer" }}
        >
          <FileText size={17} /> Violations History ({violationsDb.length})
          <ChevronRight size={15} className="push" />
        </div>

        <div
          className={`nav ${navTab === "hardware" ? "active" : ""}`}
          onClick={() => setNavTab("hardware")}
          style={{ cursor: "pointer" }}
        >
          <Cpu size={17} /> ESP32 & Hardware Guide
          <ChevronRight size={15} className="push" />
        </div>

        <div className="side-bottom">
          <ShieldCheck size={18} />
          <b>Automated Safety Pipeline</b>
          <p>Dispatches traffic safety warnings from gondaliyabhavy29@gmail.com directly to database emails. Zero fine.</p>
          <span className={health?.status === "ok" ? "online" : "offline"} /> API{" "}
          {health?.status === "ok" ? "connected" : "not connected"}
        </div>
      </aside>

      {/* Main Workspace Area */}
      <main>
        <header className="top">
          <span>
            Workspace <ChevronRight size={13} /> <b>{navTab.toUpperCase()}</b>
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span
              style={{
                font: "10px 'DM Mono'",
                background: smtpConfig?.is_live_ready ? "rgba(16, 185, 129, 0.15)" : "rgba(245, 158, 11, 0.15)",
                color: smtpConfig?.is_live_ready ? "#34d399" : "#fbbf24",
                border: `1px solid ${smtpConfig?.is_live_ready ? "#10b981" : "#f59e0b"}`,
                padding: "4px 8px",
                borderRadius: "4px"
              }}
            >
              Sender: gondaliyabhavy29@gmail.com ({smtpConfig?.is_live_ready ? "LIVE SMTP" : "TEST MODE"})
            </span>
            <label className="tag"><i /> COLLEGE PROTOTYPE · XIAO ESP32-S3 / AI-THINKER</label>
          </div>
        </header>

        {/* ---------------- VIEW 1: ANALYSIS & LIVE STREAM ---------------- */}
        {navTab === "analysis" && (
          <>
            <section className="heading">
              <div>
                <div className="eyebrow">COMPUTER VISION / AUTOMATED SURVEILLANCE</div>
                <h1>Vehicle & Plate <em>Safety Analysis.</em></h1>
                <p>Hardware-triggered IR obstacle detection capture & manual snapshot, 180° rotation, unmirror, and safety warning notices dispatched from gondaliyabhavy29@gmail.com (Zero Fine).</p>
              </div>
              <div className="heading-logo"><ScanLine size={25} /></div>
            </section>

            {/* Quick Metrics Bar */}
            <section className="stats">
              <Stat icon={<CarFront />} label="Vehicles detected" value={result ? result.vehicle_count : "—"} hint="Step 1: YOLO Detector" />
              <Stat icon={<Hash />} label="Number plates" value={result ? (result.plate_detection_available ? plates.length : "Not configured") : "—"} hint="Step 2: Plate Detector" />
              <Stat icon={<Eye />} label="OCR Status" value={result ? (result.ocr_available ? "Active" : "Disabled") : "—"} hint="Step 3: PaddleOCR Text" />
              <Stat icon={<Mail />} label="Warning Email" value={result?.warning_sent ? "Dispatched" : "None"} hint="Step 4 & 5: Database & Email" />
            </section>

            {/* Error Banner */}
            {error && (
              <div className="error-banner">
                <AlertTriangle size={17} />
                <span>{error}</span>
                <button onClick={() => setError("")}><X size={14} /></button>
              </div>
            )}

            {/* Dual Column Layout: Left Input Panel, Right Results Panel */}
            <section className="columns">
              {/* Left Column: Stream / Upload Card */}
              <div className="panel">
                <PanelTitle step="01" title="Input Source: ESP32 Stream or Upload" icon={<Camera />} />

                {/* Mode Selector */}
                <div className="mode-selector">
                  <button
                    className={`mode-btn ${inputMode === "stream" ? "active" : ""}`}
                    onClick={() => setInputMode("stream")}
                  >
                    <Radio size={14} /> XIAO ESP32-S3 Stream
                  </button>
                  <button
                    className={`mode-btn ${inputMode === "upload" ? "active" : ""}`}
                    onClick={() => { setInputMode("upload"); if (isStreaming) toggleStream(); }}
                  >
                    <Upload size={14} /> Upload Image File
                  </button>
                </div>

                {/* --- INPUT MODE A: ESP32 CAMERA STREAM --- */}
                {inputMode === "stream" && (
                  <div>
                    {/* Stream Type Selector */}
                    <div style={{ background: "#0d1725", border: "1px solid #28374a", borderRadius: "8px", padding: "10px", marginBottom: "12px" }}>
                      <div style={{ display: "flex", gap: "10px", fontSize: "11px", marginBottom: "8px" }}>
                        <label style={{ display: "flex", alignItems: "center", gap: "4px", color: "#9cb0c7", cursor: "pointer" }}>
                          <input
                            type="radio"
                            name="stype"
                            checked={streamType === "mjpeg"}
                            onChange={() => { setStreamType("mjpeg"); if (isStreaming) toggleStream(); }}
                          />
                          ESP32 Camera Stream (MJPEG)
                        </label>
                        <label style={{ display: "flex", alignItems: "center", gap: "4px", color: "#9cb0c7", cursor: "pointer" }}>
                          <input
                            type="radio"
                            name="stype"
                            checked={streamType === "webcam"}
                            onChange={() => { setStreamType("webcam"); if (isStreaming) toggleStream(); }}
                          />
                          Device Webcam (Fallback Test)
                        </label>
                      </div>

                      {streamType === "mjpeg" && (
                        <>
                          <div className="stream-input-group" style={{ display: "flex", gap: "6px", marginBottom: "8px" }}>
                            <input
                              type="text"
                              className="stream-input"
                              value={streamUrl}
                              onChange={(e) => setStreamUrl(e.target.value)}
                              placeholder="http://192.168.1.100/stream"
                              style={{ flex: 1 }}
                            />
                            <button
                              type="button"
                              className="stream-preset-btn"
                              onClick={testStreamConnection}
                              disabled={probing}
                              title="Probe ESP32 stream URL over network"
                            >
                              {probing ? <LoaderCircle size={12} className="spin" /> : "Probe IP"}
                            </button>
                            <button
                              type="button"
                              className={`stream-btn ${isStreaming ? "connected" : ""}`}
                              onClick={toggleStream}
                            >
                              {isStreaming ? "Disconnect" : "Connect"}
                            </button>
                          </div>

                          {/* Quick Port Presets & Diagnostic Dashboard Link */}
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px", fontSize: "10px" }}>
                            <div style={{ display: "flex", gap: "5px" }}>
                              <span style={{ color: "#76879c", alignSelf: "center" }}>Presets:</span>
                              <button type="button" className="stream-preset-btn" onClick={() => applyUrlPreset("port80")}>Port 80 (/stream)</button>
                              <button type="button" className="stream-preset-btn" onClick={() => applyUrlPreset("port81")}>Port 81 (:81/stream)</button>
                            </div>

                            <a
                              href={getEsp32BaseUrl()}
                              target="_blank"
                              rel="noreferrer"
                              style={{ display: "inline-flex", alignItems: "center", gap: "3px", color: "#60a5fa", textDecoration: "none" }}
                            >
                              Open ESP32 Dashboard <ExternalLink size={10} />
                            </a>
                          </div>

                          {/* Backend Stream Relay Toggle */}
                          <div style={{ marginTop: "10px", padding: "8px", background: "#111f30", borderRadius: "6px", border: "1px solid #1e3147" }}>
                            <label style={{ display: "flex", alignItems: "center", gap: "7px", cursor: "pointer", fontSize: "11px", color: "#e2edf8" }}>
                              <input
                                type="checkbox"
                                checked={useProxy}
                                onChange={(e) => setUseProxy(e.target.checked)}
                              />
                              <b style={{ color: "var(--lime)" }}>Use Backend Stream Relay</b> (Bypasses Browser CORS & Private Network blocks)
                            </label>
                          </div>

                          {/* Probe feedback */}
                          {probeResult && (
                            <div style={{ marginTop: "8px" }}>
                              <span className={`probe-badge ${probeResult.status}`}>
                                {probeResult.status === "online" ? `🟢 Reachable (${probeResult.latency_ms}ms) · ${probeResult.content_type || "Stream OK"}` : `🔴 Offline: ${probeResult.error || "Cannot reach ESP32"}`}
                              </span>
                            </div>
                          )}
                        </>
                      )}

                      {streamType === "webcam" && (
                        <button
                          className={`stream-btn ${isStreaming ? "connected" : ""}`}
                          onClick={toggleStream}
                          style={{ width: "100%", justifyContent: "center", padding: "8px" }}
                        >
                          <Video size={14} /> {isStreaming ? "Stop Webcam" : "Start Webcam Feed"}
                        </button>
                      )}
                    </div>

                    {/* Image Orientation Controls (Rotate 180° & Unmirror) */}
                    <div className="controls-row">
                      <label className="toggle-label" title="Rotate camera image by 180 degrees">
                        <input
                          type="checkbox"
                          checked={rotate180}
                          onChange={(e) => setRotate180(e.target.checked)}
                        />
                        <RotateCw size={13} /> Rotate 180°
                      </label>

                      <label className="toggle-label" title="Unmirror / flip horizontally">
                        <input
                          type="checkbox"
                          checked={unmirror}
                          onChange={(e) => setUnmirror(e.target.checked)}
                        />
                        <FlipHorizontal size={13} /> Unmirror (Flip Horizontal)
                      </label>
                    </div>

                    {/* Live Stream Viewport with Transforms */}
                    <div className={`camera-viewport ${flashEffect ? "snapshot-flash" : ""}`}>
                      {isStreaming ? (
                        <>
                          <div className="camera-overlay-badge">
                            <span className="live-dot" /> {useProxy && streamType === "mjpeg" ? "LIVE STREAM (RELAY)" : "LIVE STREAM"}
                          </div>

                          <div className={`timer-pill ${irAutoCapture ? (irDetected ? "ir-active" : "") : (timerAutoCapture ? "timer-active" : "inactive")}`}>
                            {irAutoCapture ? (
                              <>
                                <Radio size={13} className={irDetected ? "spin" : ""} />
                                {irDetected ? "🔴 IR: OBJECT DETECTED!" : `🟢 IR: ACTIVE (${irFeedbackText})`}
                              </>
                            ) : timerAutoCapture ? (
                              <>
                                <Clock3 size={13} />
                                Auto-Capture in: {timerCountdown}s
                              </>
                            ) : (
                              <>
                                <Camera size={13} />
                                Manual Capture Ready
                              </>
                            )}
                          </div>

                          {streamType === "mjpeg" ? (
                            <img
                              ref={streamImgRef}
                              src={activeStreamSrc}
                              crossOrigin="anonymous"
                              alt="ESP32 Stream Feed"
                              className="camera-feed"
                              style={{
                                transform: `${rotate180 ? "rotate(180deg)" : ""} ${unmirror ? "scaleX(-1)" : ""}`
                              }}
                              onError={() => {
                                setError(`Could not load ESP32 stream from ${streamUrl}. Make sure ESP32 is powered on and Wi-Fi connected, or enable 'Backend Stream Relay'.`);
                              }}
                            />
                          ) : (
                            <video
                              ref={videoRef}
                              autoPlay
                              playsInline
                              muted
                              className="camera-feed"
                              style={{
                                transform: `${rotate180 ? "rotate(180deg)" : ""} ${unmirror ? "scaleX(-1)" : ""}`
                              }}
                            />
                          )}
                        </>
                      ) : (
                        <div className="empty" style={{ minHeight: "200px" }}>
                          <div><Radio size={24} /></div>
                          <b>Camera Feed Offline</b>
                          <p>Enter your ESP32 stream URL and click Connect, or select Device Webcam for local testing.</p>
                        </div>
                      )}
                    </div>

                    {/* Capture Modes Selection Bar */}
                    <div className="autocapture-bar" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "15px" }}>
                          {/* Option A: 45-Second Interval Auto-Capture (Initial Setting) */}
                          <label className="toggle-label" style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "12px" }}>
                            <input
                              type="checkbox"
                              disabled={!isStreaming}
                              checked={timerAutoCapture}
                              onChange={(e) => {
                                const val = e.target.checked;
                                setTimerAutoCapture(val);
                                if (val) setIrAutoCapture(false);
                              }}
                            />
                            <span style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                              <Clock3 size={14} style={{ color: timerAutoCapture ? "var(--lime)" : "#94a3b8" }} />
                              <b>45s Auto-Capture Timer</b> {timerAutoCapture && <span style={{ color: "var(--lime)" }}>({timerCountdown}s)</span>}
                            </span>
                          </label>

                          {/* Option B: IR Sensor Detection Auto-Capture */}
                          <label className="toggle-label" style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "12px" }}>
                            <input
                              type="checkbox"
                              disabled={!isStreaming}
                              checked={irAutoCapture}
                              onChange={(e) => {
                                const val = e.target.checked;
                                setIrAutoCapture(val);
                                if (val) setTimerAutoCapture(false);
                              }}
                            />
                            <span style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                              <Radio size={14} style={{ color: irAutoCapture ? "var(--lime)" : "#94a3b8" }} />
                              <b>IR Sensor Auto-Capture</b>
                            </span>
                          </label>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          {isStreaming && irAutoCapture && (
                            <button
                              type="button"
                              className="stream-preset-btn"
                              onClick={handleSimulateIr}
                              style={{ padding: "4px 10px", fontSize: "11px", background: "#1c2b3f", color: "#60a5fa" }}
                              title="Simulate vehicle or obstacle passing in front of IR sensor"
                            >
                              ⚡ Test / Simulate IR Trigger
                            </button>
                          )}
                          {lastCaptureTime && <small className="last-capture">Last: {lastCaptureTime}</small>}
                        </div>
                      </div>
                    </div>

                    {/* Mode 2: Manual Capture & Analyze Button */}
                    <button
                      className="primary"
                      disabled={!isStreaming || busy}
                      onClick={() => captureFrameAndAnalyze({ triggerSource: "manual" })}
                    >
                      {busy ? (
                        <>
                          <LoaderCircle size={15} className="spin" /> Executing 5-Step Pipeline...
                        </>
                      ) : (
                        <>
                          <Camera size={15} /> Capture Snapshot & Run Pipeline (Manual Capture)
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* --- INPUT MODE B: IMAGE FILE UPLOAD --- */}
                {inputMode === "upload" && (
                  <div>
                    {!preview ? (
                      <div
                        className="drop"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <div className="upload-icon"><Upload size={22} /></div>
                        <b>Upload vehicle photo</b>
                        <span>Drop an image here or click to browse</span>
                        <div className="formats">
                          <i>JPG</i><i>PNG</i><i>WEBP</i>
                          <small>Up to 15 MB</small>
                        </div>
                      </div>
                    ) : (
                      <div className="preview">
                        <img
                          src={preview}
                          alt="Uploaded frame"
                          style={{
                            transform: `${rotate180 ? "rotate(180deg)" : ""} ${unmirror ? "scaleX(-1)" : ""}`
                          }}
                        />
                        <button type="button" onClick={clearFile} aria-label="Remove image">
                          <X size={15} />
                        </button>
                      </div>
                    )}

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => chooseFile(e.target.files?.[0])}
                      style={{ display: "none" }}
                    />

                    {/* Image Orientation Controls */}
                    <div className="controls-row">
                      <label className="toggle-label">
                        <input
                          type="checkbox"
                          checked={rotate180}
                          onChange={(e) => setRotate180(e.target.checked)}
                        />
                        <RotateCw size={13} /> Rotate 180°
                      </label>

                      <label className="toggle-label">
                        <input
                          type="checkbox"
                          checked={unmirror}
                          onChange={(e) => setUnmirror(e.target.checked)}
                        />
                        <FlipHorizontal size={13} /> Unmirror (Flip Horizontal)
                      </label>
                    </div>

                    <button
                      className="primary"
                      disabled={!file || busy}
                      onClick={analyzeManual}
                    >
                      {busy ? (
                        <>
                          <LoaderCircle size={15} className="spin" /> Executing 5-Step Pipeline...
                        </>
                      ) : (
                        <>
                          <ScanLine size={15} /> Run RoadSight Pipeline
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Right Column: Execution Output & Pipeline Details */}
              <div className="panel">
                <div className="result-nav">
                  <button
                    className={resultTab === "plates" ? "active" : ""}
                    onClick={() => setResultTab("plates")}
                  >
                    Number Plates ({plates.length})
                  </button>
                  <button
                    className={resultTab === "vehicles" ? "active" : ""}
                    onClick={() => setResultTab("vehicles")}
                  >
                    Vehicles ({vehicles.length})
                  </button>
                  <button
                    className={resultTab === "annotated" ? "active" : ""}
                    onClick={() => setResultTab("annotated")}
                  >
                    Annotated View
                  </button>
                </div>

                {/* Pipeline Execution Flow Status Card */}
                {result && (
                  <div
                    style={{
                      border: `1px solid ${result.status === "success" ? "#28583c" : "#61401f"}`,
                      background: result.status === "success" ? "#10261b" : "#281c10",
                      borderRadius: "8px",
                      padding: "12px",
                      marginBottom: "14px"
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 700, fontSize: "12px", color: result.status === "success" ? "#8de3b0" : "#f1bd6e" }}>
                      {result.status === "success" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                      Pipeline Status: {result.status.toUpperCase()} (Step: {result.pipeline_step})
                    </div>
                    <div style={{ fontSize: "11px", color: "#cbd5e1", marginTop: "4px" }}>
                      {result.message}
                    </div>
                  </div>
                )}

                {/* TAB 1: Plates & Owner Warnings */}
                {resultTab === "plates" && (
                  <div>
                    {!result ? (
                      <Empty title="Plates will appear here" text="Capture a frame or upload an image to run plate detection." />
                    ) : plates.length === 0 ? (
                      <Empty
                        title="No plate detected"
                        text={vehicles.length > 0 ? "Vehicles were detected, but no license plate region exceeded confidence threshold." : "No license plate was detected in the scanned frame."}
                      />
                    ) : (
                      <div className="plate-grid">
                        {plates.map((plate) => (
                          <div key={plate.id} className="plate-card">
                            <div className="plate-image">
                              <img src={plate.crop_url} alt={plate.id} />
                            </div>
                            <div className="plate-body">
                              <div className="plate-heading-row">
                                <b>{plate.id}</b>
                                <span className="detected-pill">{Math.round(plate.confidence * 100)}% DETECT</span>
                              </div>

                              <div className="ocr-value" style={{ margin: "6px 0" }}>
                                <span className="plate-pill" style={{ fontSize: "14px" }}>
                                  {plate.ocr_text_suggestion || "UNREADABLE"}
                                </span>
                                {plate.ocr_confidence && (
                                  <small style={{ display: "block", color: "#8ca1b8", marginTop: "2px" }}>
                                    OCR Confidence: {Math.round(plate.ocr_confidence * 100)}%
                                  </small>
                                )}
                              </div>

                              {/* Owner Match & 3-Stage Warning Status */}
                              {plate.owner_matched ? (
                                <div style={{ background: "#0a1827", border: "1px solid #1e3a58", borderRadius: "6px", padding: "8px", marginTop: "8px" }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: "5px", color: "#60a5fa", fontWeight: 700, fontSize: "11px" }}>
                                    <UserCheck size={14} /> Registered Owner Matched
                                  </div>
                                  <div style={{ fontSize: "11px", color: "#e2e8f0", marginTop: "4px" }}>
                                    <b>{plate.owner_info.owner_name}</b> · {plate.owner_info.vehicle_model}
                                  </div>
                                  <div style={{ fontSize: "10px", color: "#93c5fd" }}>
                                    DB Email: <code>{plate.owner_info.owner_email}</code>
                                  </div>

                                  {/* Warning Notice Tag */}
                                  {plate.violation_stage && (
                                    <div style={{ marginTop: "6px", fontSize: "10px" }}>
                                      <span
                                        className="stage-badge"
                                        style={{
                                          background: "rgba(245, 158, 11, 0.2)",
                                          color: "#fbbf24",
                                          border: `1px solid ${plate.violation_stage.badge_color || "#f59e0b"}`
                                        }}
                                      >
                                        {plate.violation_stage.stage_title}
                                      </span>
                                      <span style={{ color: "#34d399", marginLeft: "6px", fontWeight: "700" }}>Rs. 0 (Warning Only)</span>
                                    </div>
                                  )}

                                  {plate.warning_email && (
                                    <div style={{ marginTop: "6px", font: "9px 'DM Mono'", color: plate.warning_email.sent ? "#34d399" : "#fbbf24" }}>
                                      Notice Status: {plate.warning_email.status} ({plate.warning_email.test_mode ? "Test Mode" : "Live Sent"})
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div style={{ background: "#1c1410", border: "1px solid #4a301a", borderRadius: "6px", padding: "6px 8px", marginTop: "6px", fontSize: "10px", color: "#f3c27e" }}>
                                  Plate not registered in database. No email notice dispatched.
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: Vehicles Detected */}
                {resultTab === "vehicles" && (
                  <div>
                    {!result ? (
                      <Empty title="Vehicles will appear here" text="Capture a frame or upload an image to detect vehicles." />
                    ) : vehicles.length === 0 ? (
                      <Empty title="No vehicles found" text="No supported vehicle categories were detected." />
                    ) : (
                      <div className="vehicle-list">
                        {vehicles.map((v) => (
                          <div key={v.id} className="vehicle-row">
                            <VehicleIcon type={v.type} />
                            <div>
                              <b>{v.type.toUpperCase()}</b>
                              <small>Confidence: {Math.round(v.confidence * 100)}%</small>
                            </div>
                            <strong>Box: [{v.box.join(", ")}]</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: Annotated View */}
                {resultTab === "annotated" && (
                  <div className="annotated">
                    {result?.annotated_image_url ? (
                      <>
                        <img src={result.annotated_image_url} alt="Annotated Pipeline Result" />
                        <a href={result.annotated_image_url} target="_blank" rel="noreferrer">
                          Open high-res annotated result <ArrowUpRight size={13} />
                        </a>
                      </>
                    ) : (
                      <Empty title="No annotated result yet" text="Run detection to view bounding boxes and OCR overlay." />
                    )}
                  </div>
                )}

                {/* Pipeline Notes Log */}
                {result?.notes && result.notes.length > 0 && (
                  <div className="notes" style={{ marginTop: "20px" }}>
                    <div className="note-title">
                      <ShieldCheck size={16} />
                      <div>
                        <b>Pipeline Execution Trace</b>
                        <p>Sequential log of executed early returns, YOLO models, and email dispatch</p>
                      </div>
                    </div>
                    {result.notes.map((n, i) => (
                      <div key={i} className="note">
                        <span>[Step {i + 1}]</span>
                        <p>{n}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {/* ---------------- VIEW 2: 3-STAGE WARNING & E-CHALLAN EMAIL CENTER ---------------- */}
        {navTab === "email_center" && (
          <div className="panel db-tab-container">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "16px" }}>
              <div>
                <PanelTitle step="STAGE" title="Traffic Safety Warning System (Zero Fine Mode)" icon={<Mail />} />
                <p style={{ fontSize: "11px", color: "#8fa2b8", margin: "4px 0 0 0" }}>
                  Dispatches official traffic safety warnings from <b>gondaliyabhavy29@gmail.com</b> directly to the violating person's email in the database. Warnings only, zero fine.
                </p>
              </div>

              <button
                className="stream-preset-btn"
                onClick={() => setShowSmtpModal(true)}
                style={{ display: "flex", alignItems: "center", gap: "6px", padding: "6px 12px", background: "#1c2b3f", color: "#f1f5fa" }}
              >
                <Settings size={13} /> SMTP Server Settings
              </button>
            </div>

            {/* Visual 4-Stage Tier Grid */}
            <div className="stage-pipeline-grid">
              <div className={`stage-card ${selectedStageNum === 1 ? "active" : ""}`} onClick={() => setSelectedStageNum(1)} style={{ cursor: "pointer" }}>
                <div className="stage-card-header">
                  <span className="stage-badge badge-stage-1">Stage 1: Warning</span>
                  <span style={{ font: "10px 'DM Mono'", color: "#fbbf24" }}>Notice #1</span>
                </div>
                <div className="stage-title">First Advisory Notice</div>
                <div className="stage-desc">Official courtesy warning notice dispatched from gondaliyabhavy29@gmail.com. Zero monetary penalty.</div>
                <span className="stage-fine-tag" style={{ background: "rgba(52, 211, 153, 0.15)", color: "#34d399" }}>Penalty: Rs. 0</span>
              </div>

              <div className={`stage-card ${selectedStageNum === 2 ? "active" : ""}`} onClick={() => setSelectedStageNum(2)} style={{ cursor: "pointer" }}>
                <div className="stage-card-header">
                  <span className="stage-badge badge-stage-2">Stage 2: Caution</span>
                  <span style={{ font: "10px 'DM Mono'", color: "#fb923c" }}>Notice #2</span>
                </div>
                <div className="stage-title">Second Repeated Notice</div>
                <div className="stage-desc">Escalated cautionary warning highlighting repeated observation. Zero fine.</div>
                <span className="stage-fine-tag" style={{ background: "rgba(52, 211, 153, 0.15)", color: "#34d399" }}>Penalty: Rs. 0</span>
              </div>

              <div className={`stage-card ${selectedStageNum === 3 ? "active" : ""}`} onClick={() => setSelectedStageNum(3)} style={{ cursor: "pointer" }}>
                <div className="stage-card-header">
                  <span className="stage-badge badge-stage-3">Stage 3: Urgent</span>
                  <span style={{ font: "10px 'DM Mono'", color: "#f87171" }}>Notice #3</span>
                </div>
                <div className="stage-title">Urgent Warning Notice</div>
                <div className="stage-desc">Urgent safety warning notice advising strict adherence to facility and road traffic rules. Zero fine.</div>
                <span className="stage-fine-tag" style={{ background: "rgba(52, 211, 153, 0.15)", color: "#34d399" }}>Penalty: Rs. 0</span>
              </div>

              <div className={`stage-card ${selectedStageNum === 4 ? "active" : ""}`} onClick={() => setSelectedStageNum(4)} style={{ cursor: "pointer" }}>
                <div className="stage-card-header">
                  <span className="stage-badge" style={{ background: "rgba(225, 29, 72, 0.25)", color: "#fca5a5", border: "1px solid #e11d48" }}>Stage 4+: Continued</span>
                  <span style={{ font: "10px 'DM Mono'", color: "#fca5a5" }}>Notice &gt; 3</span>
                </div>
                <div className="stage-title">Repeated Safety Warning</div>
                <div className="stage-desc">Formal repeated safety warning notice. Dispatched from gondaliyabhavy29@gmail.com with zero fine.</div>
                <span className="stage-fine-tag" style={{ background: "rgba(52, 211, 153, 0.15)", color: "#34d399" }}>Penalty: Rs. 0</span>
              </div>
            </div>

            {/* Email Dispatch Result Notice */}
            {emailSendNotice && (
              <div
                style={{
                  border: `1px solid ${emailSendNotice.type === "success" ? "#10b981" : "#ef4444"}`,
                  background: emailSendNotice.type === "success" ? "rgba(16, 185, 129, 0.12)" : "rgba(239, 68, 68, 0.12)",
                  color: emailSendNotice.type === "success" ? "#6ee7b7" : "#fca5a5",
                  padding: "12px 16px",
                  borderRadius: "8px",
                  marginBottom: "16px",
                  fontSize: "12px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between"
                }}
              >
                <span>{emailSendNotice.message}</span>
                <button onClick={() => setEmailSendNotice(null)} style={{ background: "transparent", border: 0, color: "inherit" }}><X size={14} /></button>
              </div>
            )}

            {/* Split Screen: Controls & Live Draft Preview */}
            <div className="email-draft-container">
              {/* Left Column: Select Vehicle & Stage Controls */}
              <div className="draft-control-panel">
                <b style={{ color: "#f0f4fb", fontSize: "13px", display: "block", marginBottom: "12px" }}>
                  1. Select Vehicle from Database:
                </b>

                <div className="form-group" style={{ marginBottom: "14px" }}>
                  <label>REGISTERED VEHICLE PLATE</label>
                  <select
                    value={selectedVehiclePlate}
                    onChange={(e) => setSelectedVehiclePlate(e.target.value)}
                    style={{
                      width: "100%",
                      background: "#08101a",
                      border: "1px solid #26384f",
                      borderRadius: "6px",
                      padding: "8px 10px",
                      color: "#e2edf8",
                      fontSize: "12px"
                    }}
                  >
                    {vehiclesDb.map((v) => (
                      <option key={v.plate_number} value={v.plate_number}>
                        {v.plate_number} — {v.owner_name} ({v.violation_count || 0} violations)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Selected Vehicle Card */}
                {selectedVehicleObj && (
                  <div style={{ background: "#0a1320", border: "1px solid #1e3048", borderRadius: "8px", padding: "12px", marginBottom: "16px" }}>
                    <div style={{ fontSize: "10px", color: "#8fa1b8", textTransform: "uppercase", letterSpacing: "1px" }}>Database Record Info</div>
                    <div style={{ fontSize: "14px", fontWeight: 700, color: "#f1f5fa", marginTop: "3px" }}>
                      {selectedVehicleObj.owner_name}
                    </div>
                    <div style={{ fontSize: "11px", color: "#60a5fa", marginTop: "2px" }}>
                      Database Email: <b>{selectedVehicleObj.owner_email}</b>
                    </div>
                    <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "2px" }}>
                      Model: {selectedVehicleObj.vehicle_model} · Phone: {selectedVehicleObj.owner_phone || "N/A"}
                    </div>

                    <div style={{ marginTop: "10px", display: "flex", gap: "6px", alignItems: "center" }}>
                      <span className="stage-badge" style={{ background: selectedVehicleObj.badge_color || "#3b82f6", color: "#000" }}>
                        {selectedVehicleObj.status_label || "Active"}
                      </span>
                      <span style={{ fontSize: "10px", color: "#cbd5e1" }}>
                        Total Recorded: <b>{selectedVehicleObj.violation_count || 0}</b>
                      </span>
                    </div>
                  </div>
                )}

                <b style={{ color: "#f0f4fb", fontSize: "13px", display: "block", marginBottom: "10px" }}>
                  2. Choose Stage Notice to Draft & Send:
                </b>

                <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "18px" }}>
                  <button
                    type="button"
                    className={`stream-preset-btn ${selectedStageNum === null ? "active" : ""}`}
                    onClick={() => setSelectedStageNum(null)}
                    style={{ textAlign: "left", padding: "8px 12px", background: selectedStageNum === null ? "#1a2c42" : "#0d1726" }}
                  >
                    ⚡ <b>Auto (Next In Sequence)</b>
                  </button>
                  <button
                    type="button"
                    className={`stream-preset-btn ${selectedStageNum === 1 ? "active" : ""}`}
                    onClick={() => setSelectedStageNum(1)}
                    style={{ textAlign: "left", padding: "8px 12px", background: selectedStageNum === 1 ? "#1a2c42" : "#0d1726" }}
                  >
                    🟡 <b>Stage 1:</b> 1st Advisory Warning (Rs. 0)
                  </button>
                  <button
                    type="button"
                    className={`stream-preset-btn ${selectedStageNum === 2 ? "active" : ""}`}
                    onClick={() => setSelectedStageNum(2)}
                    style={{ textAlign: "left", padding: "8px 12px", background: selectedStageNum === 2 ? "#1a2c42" : "#0d1726" }}
                  >
                    🟠 <b>Stage 2:</b> 2nd Repeated Warning (Rs. 0)
                  </button>
                  <button
                    type="button"
                    className={`stream-preset-btn ${selectedStageNum === 3 ? "active" : ""}`}
                    onClick={() => setSelectedStageNum(3)}
                    style={{ textAlign: "left", padding: "8px 12px", background: selectedStageNum === 3 ? "#1a2c42" : "#0d1726" }}
                  >
                    🔴 <b>Stage 3:</b> FINAL Warning (3/3 Limit - Rs. 0)
                  </button>
                  <button
                    type="button"
                    className={`stream-preset-btn ${selectedStageNum === 4 ? "active" : ""}`}
                    onClick={() => setSelectedStageNum(4)}
                    style={{ textAlign: "left", padding: "8px 12px", background: selectedStageNum === 4 ? "#1a2c42" : "#0d1726" }}
                  >
                    🚨 <b>Stage 4+:</b> Repeated Safety Warning (Notice &gt; 3 - Rs. 0)
                  </button>
                </div>

                {/* Dispatch Button */}
                <button
                  type="button"
                  className="primary"
                  disabled={sendingEmail || !selectedVehiclePlate}
                  onClick={handleSendDraftEmail}
                  style={{ width: "100%", justifyContent: "center" }}
                >
                  {sendingEmail ? (
                    <>
                      <LoaderCircle size={15} className="spin" /> Dispatching Warning to Database Email...
                    </>
                  ) : (
                    <>
                      <Send size={15} /> Send Warning Notice to {selectedVehicleObj?.owner_email || "Database Email"}
                    </>
                  )}
                </button>
              </div>

              {/* Right Column: Interactive HTML Draft Preview */}
              <div className="draft-preview-panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                  <b style={{ color: "var(--lime)", fontSize: "12px", textTransform: "uppercase", letterSpacing: "1px" }}>
                    Live Email Draft Preview
                  </b>
                  {draftLoading && <span style={{ fontSize: "10px", color: "#8fa2b8" }}>Loading draft...</span>}
                </div>

                {currentDraft ? (
                  <>
                    <div className="draft-subject-bar">
                      <div style={{ font: "9px 'DM Mono'", color: "#7992ad" }}>EMAIL SUBJECT LINE:</div>
                      <b style={{ color: "#f0f4fb" }}>{currentDraft.subject}</b>
                    </div>

                    <table className="draft-meta-table">
                      <tbody>
                        <tr>
                          <td style={{ color: "#8195ac", width: "30%" }}>Sender Email:</td>
                          <td><b style={{ color: "#38bdf8" }}>gondaliyabhavy29@gmail.com</b></td>
                        </tr>
                        <tr>
                          <td style={{ color: "#8195ac" }}>Violating Person Email (From DB):</td>
                          <td><b style={{ color: "#60a5fa" }}>{currentDraft.recipient_email}</b></td>
                        </tr>
                        <tr>
                          <td style={{ color: "#8195ac" }}>Warning Stage:</td>
                          <td><b>{currentDraft.stage_name}</b></td>
                        </tr>
                        <tr>
                          <td style={{ color: "#8195ac" }}>Penalty Amount:</td>
                          <td>
                            <b style={{ color: "#34d399" }}>
                              Rs. 0 (Warning Notice Only - Zero Fine)
                            </b>
                          </td>
                        </tr>
                        <tr>
                          <td style={{ color: "#8195ac" }}>Dispatch Mode:</td>
                          <td style={{ color: smtpConfig?.is_live_ready ? "#34d399" : "#fbbf24" }}>
                            {smtpConfig?.is_live_ready ? "Live SMTP via gondaliyabhavy29@gmail.com" : "Simulated Test Mode (Logged Safely)"}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    {/* Rendered HTML Notice Box */}
                    <div
                      style={{
                        background: "#0b0f19",
                        border: "1px solid #1f293d",
                        borderRadius: "8px",
                        padding: "16px",
                        boxShadow: "inset 0 2px 8px rgba(0,0,0,0.4)"
                      }}
                      dangerouslySetInnerHTML={{ __html: currentDraft.html_content }}
                    />
                  </>
                ) : (
                  <div className="empty">
                    <p>Select a vehicle above to preview its stage-specific warning or fine notice draft.</p>
                  </div>
                )}
              </div>
            </div>

            {/* SMTP Settings Modal */}
            {showSmtpModal && (
              <div
                style={{
                  position: "fixed",
                  inset: 0,
                  background: "rgba(0,0,0,0.75)",
                  backdropFilter: "blur(4px)",
                  display: "grid",
                  placeItems: "center",
                  zIndex: 9999,
                  padding: "15px"
                }}
              >
                <div style={{ background: "#111b2a", border: "1px solid #28364a", borderRadius: "12px", width: "100%", maxWidth: "520px", padding: "24px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                    <b style={{ fontSize: "16px", color: "#f0f4fb" }}>SMTP Live Email Configuration</b>
                    <button type="button" onClick={() => setShowSmtpModal(false)} style={{ background: "transparent", border: 0, color: "#8fa2b8" }}>
                      <X size={18} />
                    </button>
                  </div>

                  <p style={{ fontSize: "11px", color: "#94a3b8", lineHeight: "1.6", marginBottom: "16px" }}>
                    Configure your Gmail or custom SMTP server to dispatch live warning emails and fine notices directly to vehicle owners' email addresses. For Gmail, use an <b>App Password</b> (16 letters).
                  </p>

                  <form onSubmit={handleSaveSmtp}>
                    <div className="form-group" style={{ marginBottom: "10px" }}>
                      <label>SMTP HOST</label>
                      <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} required />
                    </div>

                    <div className="form-group" style={{ marginBottom: "10px" }}>
                      <label>SMTP PORT</label>
                      <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} required />
                    </div>

                    <div className="form-group" style={{ marginBottom: "10px" }}>
                      <label>GMAIL / SENDER EMAIL ID</label>
                      <input type="email" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} placeholder="gondaliyabhavy29@gmail.com" required />
                    </div>

                    <div className="form-group" style={{ marginBottom: "14px" }}>
                      <label>GOOGLE APP PASSWORD (16 CHARACTERS)</label>
                      <input type="password" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} placeholder="abcd efgh ijkl mnop" required />
                    </div>

                    <div style={{ marginBottom: "16px", background: "#0c1524", padding: "10px", borderRadius: "6px" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "11px", color: "#e2edf8" }}>
                        <input type="checkbox" checked={smtpTestMode} onChange={(e) => setSmtpTestMode(e.target.checked)} />
                        Simulated Test Mode (Logs emails safely without sending via SMTP)
                      </label>
                    </div>

                    <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                      <button type="button" onClick={() => setShowSmtpModal(false)} className="stream-preset-btn">Cancel</button>
                      <button type="submit" className="primary" style={{ padding: "8px 16px" }}>Save Configuration</button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---------------- VIEW 3: VEHICLE REGISTRY (DATABASE) ---------------- */}
        {navTab === "database" && (
          <div className="panel db-tab-container">
            <PanelTitle step="DB" title="Registered Vehicle Owners Database (SQLite)" icon={<Database />} />
            <p style={{ fontSize: "11px", color: "#8fa2b8", marginBottom: "15px" }}>
              When a license plate is recognized by PaddleOCR, RoadSight matches it against this registry to retrieve owner contact details and calculate active violation warning tiers.
            </p>

            {/* Registration Form Box */}
            <div className="add-vehicle-box">
              <b style={{ color: "#f0f4fb", fontSize: "12px", display: "block", marginBottom: "10px" }}>
                Add New Vehicle / Owner Record:
              </b>

              <form onSubmit={handleAddVehicle}>
                <div className="form-grid">
                  <div className="form-group">
                    <label>NUMBER PLATE *</label>
                    <input
                      type="text"
                      placeholder="e.g. GJ10DF0633"
                      value={newPlate}
                      onChange={(e) => setNewPlate(e.target.value.toUpperCase())}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>OWNER FULL NAME *</label>
                    <input
                      type="text"
                      placeholder="e.g. Aarav Patel"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>OWNER EMAIL ID *</label>
                    <input
                      type="email"
                      placeholder="e.g. owner@example.com"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>PHONE NUMBER</label>
                    <input
                      type="text"
                      placeholder="+91 98250 12345"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label>VEHICLE MODEL / COLOR</label>
                    <input
                      type="text"
                      placeholder="Maruti Swift (White)"
                      value={newModel}
                      onChange={(e) => setNewModel(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "11px", color: "var(--lime)" }}>{dbNotice}</span>
                  <button type="submit" className="primary" style={{ padding: "8px 16px" }}>
                    <UserCheck size={14} /> Register Vehicle
                  </button>
                </div>
              </form>
            </div>

            {/* Table of Registered Vehicles */}
            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>PLATE NUMBER</th>
                    <th>OWNER NAME</th>
                    <th>EMAIL ADDRESS</th>
                    <th>PHONE</th>
                    <th>VEHICLE MODEL</th>
                    <th>VIOLATIONS COUNT</th>
                    <th>ACTIVE STATUS</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {vehiclesDb.length === 0 ? (
                    <tr>
                      <td colSpan="8" style={{ textAlign: "center", padding: "20px", color: "#74869c" }}>
                        No vehicles registered yet. Add one above!
                      </td>
                    </tr>
                  ) : (
                    vehiclesDb.map((v) => (
                      <tr key={v.plate_number}>
                        <td><span className="plate-pill">{v.plate_number}</span></td>
                        <td><b>{v.owner_name}</b></td>
                        <td style={{ color: "#93c5fd" }}>{v.owner_email}</td>
                        <td style={{ color: "#8da0b6" }}>{v.owner_phone || "—"}</td>
                        <td>{v.vehicle_model || "—"}</td>
                        <td><b>{v.violation_count || 0} Incident(s)</b></td>
                        <td>
                          <span
                            className="stage-badge"
                            style={{
                              background: v.badge_color ? `${v.badge_color}22` : "rgba(59, 130, 246, 0.2)",
                              color: v.badge_color || "#60a5fa",
                              border: `1px solid ${v.badge_color || "#3b82f6"}`
                            }}
                          >
                            {v.status_label || "Clean Record"}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="stream-preset-btn"
                            onClick={() => {
                              setSelectedVehiclePlate(v.plate_number);
                              setNavTab("email_center");
                            }}
                          >
                            Draft Email
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ---------------- VIEW 4: WARNING NOTICES & VIOLATIONS LOG ---------------- */}
        {navTab === "violations" && (
          <div className="panel db-tab-container">
            <PanelTitle step="LOG" title="Automated Warning Notices & Violations Log" icon={<FileText />} />
            <p style={{ fontSize: "11px", color: "#8fa2b8", marginBottom: "15px" }}>
              Complete history of recorded vehicle infractions, active warning tiers (Stage 1, 2, 3), fine payment notices (&gt;3 violations), and owner email delivery receipts.
            </p>

            <div className="table-wrapper">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>TIMESTAMP</th>
                    <th>PLATE</th>
                    <th>OWNER</th>
                    <th>RECIPIENT EMAIL</th>
                    <th>STAGE / TIER</th>
                    <th>PENALTY</th>
                    <th>SENDER EMAIL</th>
                    <th>EMAIL DELIVERY</th>
                  </tr>
                </thead>
                <tbody>
                  {violationsDb.length === 0 ? (
                    <tr>
                      <td colSpan="9" style={{ textAlign: "center", padding: "25px", color: "#74869c" }}>
                        No warning notices have been logged yet. Connect the ESP32 camera stream to start detections!
                      </td>
                    </tr>
                  ) : (
                    violationsDb.map((log) => (
                      <tr key={log.id}>
                        <td>#{log.id}</td>
                        <td style={{ fontSize: "10px", color: "#889cb2" }}>{log.timestamp}</td>
                        <td><span className="plate-pill">{log.plate_number}</span></td>
                        <td><b>{log.owner_name}</b></td>
                        <td style={{ color: "#93c5fd" }}>{log.owner_email}</td>
                        <td>
                          <span
                            className="stage-badge"
                            style={{
                              background: "rgba(245, 158, 11, 0.2)",
                              color: "#fbbf24",
                              border: "1px solid #f59e0b"
                            }}
                          >
                            {log.stage || `Notice #${log.violation_number || 1}`}
                          </span>
                        </td>
                        <td>
                          <b style={{ color: "#34d399", fontSize: "11px" }}>
                            Rs. 0 (Warning)
                          </b>
                        </td>
                        <td>
                          <code style={{ fontSize: "10px", color: "#38bdf8" }}>gondaliyabhavy29@gmail.com</code>
                        </td>
                        <td>
                          <span
                            style={{
                              background: log.email_status?.includes("SENT") ? "#173623" : "#322915",
                              color: log.email_status?.includes("SENT") ? "#7ee1a7" : "#f1c372",
                              padding: "3px 7px",
                              borderRadius: "4px",
                              fontSize: "9px",
                              fontWeight: "700"
                            }}
                          >
                            {log.email_status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ---------------- VIEW 5: HARDWARE SETUP GUIDE ---------------- */}
        {navTab === "hardware" && (
          <div className="panel db-tab-container">
            <PanelTitle step="HW" title="Seeed Studio XIAO ESP32-S3 Sense & AI-Thinker Guide" icon={<Cpu />} />

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "15px" }}>
              <div style={{ background: "#0c1524", border: "1px solid #23344a", borderRadius: "9px", padding: "15px" }}>
                <b style={{ color: "var(--lime)", fontSize: "13px" }}>1. Hardware Connections (IR Sensor)</b>
                <p style={{ fontSize: "11px", color: "#99abbf", lineHeight: "1.6", marginTop: "8px" }}>
                  Connect your 3-pin Object IR Obstacle Avoidance Sensor to the XIAO ESP32-S3 expansion board or AI-Thinker board:
                </p>
                <ul style={{ fontSize: "11px", color: "#cbd7e5", paddingLeft: "18px", lineHeight: "1.8" }}>
                  <li><b>VCC:</b> 3.3V or 5V pin on Xiao ESP32-S3</li>
                  <li><b>GND:</b> GND pin on Xiao ESP32-S3</li>
                  <li><b>OUT / Digital Signal:</b> GPIO 1 (Pin D0 or D1)</li>
                </ul>
              </div>

              <div style={{ background: "#0c1524", border: "1px solid #23344a", borderRadius: "9px", padding: "15px" }}>
                <b style={{ color: "var(--lime)", fontSize: "13px" }}>2. Stream Troubleshooting Checklist</b>
                <p style={{ fontSize: "11px", color: "#99abbf", lineHeight: "1.6", marginTop: "8px" }}>
                  If the stream does not connect:
                </p>
                <ul style={{ fontSize: "11px", color: "#cbd7e5", paddingLeft: "18px", lineHeight: "1.8" }}>
                  <li><b>1. Open in Browser:</b> Open <code>{getEsp32BaseUrl()}</code> directly in your browser. If you can see the stream there, the camera is working 100%!</li>
                  <li><b>2. Backend Stream Relay:</b> Keep <b>"Use Backend Stream Relay"</b> checked. This bypasses Chrome CORS and Private Network Access limitations.</li>
                  <li><b>3. Correct 2.4 GHz Wi-Fi:</b> ESP32 microcontrollers only connect to 2.4 GHz Wi-Fi networks (not 5 GHz).</li>
                  <li><b>4. Station-Only Wi-Fi:</b> Your computer stays connected to your regular Wi-Fi / Hotspot with internet so warning emails can be dispatched. Only the ESP32 connects to that same Wi-Fi.</li>
                </ul>
              </div>
            </div>

            <div style={{ marginTop: "18px", background: "#0c1524", border: "1px solid #23344a", borderRadius: "9px", padding: "15px" }}>
              <b style={{ color: "#f0f4fb", fontSize: "13px" }}>Arduino IDE Board & Camera Settings:</b>
              <div style={{ font: "11px 'DM Mono'", color: "#a6b9ce", background: "#060b13", padding: "12px", borderRadius: "6px", marginTop: "10px", lineHeight: "1.7" }}>
                Board: "XIAO_ESP32S3"<br />
                PSRAM: "OPI PSRAM"<br />
                Flash Size: "8MB (64Mb)"<br />
                Check sketch file: <code>esp32_arduino/roadsight_xiao_esp32s3_sense/roadsight_xiao_esp32s3_sense.ino</code>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <footer>
          <b>RoadSight Vision Lab</b>
          <span>College prototype · ESP32-S3 Sense + Ultralytics YOLO + PaddleOCR + 3-Stage Warning Notice System</span>
          <a href="https://docs.ultralytics.com/" target="_blank" rel="noreferrer">
            Model docs <ArrowUpRight size={12} />
          </a>
        </footer>
      </main>
    </div>
  );
}

function PanelTitle({ step, title, icon }) {
  return (
    <div className="panel-title">
      <div>
        <small>STEP {step}</small>
        <h2>{title}</h2>
      </div>
      <span>{icon}</span>
    </div>
  );
}

function Stat({ icon, label, value, hint }) {
  return (
    <div className="stat">
      <div className="stat-label">{icon} <span>{label}</span></div>
      <strong>{value}</strong>
      <small>{hint}</small>
    </div>
  );
}

function Empty({ title, text }) {
  return (
    <div className="empty">
      <div><FileImage size={24} /></div>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  );
}
