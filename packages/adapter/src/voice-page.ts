/**
 * 本地实时语音通话页（挂在 http://127.0.0.1:7788/voice）。
 * 直连本地 voice-sidecar (ws://127.0.0.1:7790/ws/call)，自带浏览器硬件回声消除 (AEC)。
 */
export const VOICE_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>索拉里斯 · 实时语音通话</title>
<style>
  :root { color-scheme: dark; --bg: #0f1219; --card: #171c28; --border: #273046; --text: #e8eefc; --muted: #8b97b3; --accent: #5b8cff; --ok: #34d399; --warn: #fbbf24; --danger: #f87171; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: flex; flex-direction: column; align-items: center; padding: 24px 16px; }
  .wrap { width: 100%; max-width: 720px; display: flex; flex-direction: column; gap: 16px; }
  .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .header h1 { font-size: 20px; margin: 0; }
  .tabs { display: inline-flex; gap: 4px; padding: 4px; background: #0b111d; border: 1px solid var(--border); border-radius: 12px; }
  .tabs a { display: inline-flex; align-items: center; color: var(--muted); text-decoration: none; border: 1px solid transparent; border-radius: 8px; padding: 5px 14px; font-size: 13px; font-weight: 500; transition: all .15s ease; }
  .tabs a:hover { color: var(--text); background: rgba(255,255,255,0.05); }
  .tabs a.active { color: #fff; background: linear-gradient(180deg, rgba(91,140,255,0.24), rgba(91,140,255,0.12)); border-color: rgba(91,140,255,0.45); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; }
  .orb-row { display: flex; align-items: center; gap: 18px; }
  .orb { width: 68px; height: 68px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #7da4ff, #2f4b8c); box-shadow: 0 0 24px rgba(91,140,255,0.35); transition: transform 0.08s ease, box-shadow 0.15s ease; flex-shrink: 0; }
  .orb.speaking { background: radial-gradient(circle at 35% 35%, #6ee7b7, #059669); box-shadow: 0 0 32px rgba(52,211,153,0.55); }
  .orb.thinking { background: radial-gradient(circle at 35% 35%, #fde68a, #d97706); box-shadow: 0 0 28px rgba(251,191,36,0.45); }
  .orb.idle { background: #2a3245; box-shadow: none; }
  .status-title { font-size: 17px; font-weight: 600; }
  .status-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .controls { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; align-items: center; }
  button, select { background: #222a3c; color: var(--text); border: 1px solid var(--border); border-radius: 9px; padding: 9px 14px; font-size: 14px; cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  button.danger { background: rgba(248,113,113,0.16); border-color: var(--danger); color: #fecaca; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .meter { height: 6px; background: #10141f; border-radius: 99px; overflow: hidden; margin-top: 12px; }
  .meter > div { height: 100%; width: 0%; background: linear-gradient(90deg, var(--accent), var(--ok)); transition: width 0.06s linear; }
  .log { display: flex; flex-direction: column; gap: 10px; max-height: 360px; overflow-y: auto; }
  .bubble { padding: 10px 13px; border-radius: 10px; font-size: 14px; line-height: 1.5; max-width: 88%; }
  .bubble.user { align-self: flex-end; background: #253659; }
  .bubble.assistant { align-self: flex-start; background: #1f2738; border: 1px solid var(--border); }
  .bubble .meta { font-size: 11px; color: var(--muted); margin-top: 4px; }
  .text-row { display: flex; gap: 8px; }
  .text-row input { flex: 1; background: #10141f; color: var(--text); border: 1px solid var(--border); border-radius: 9px; padding: 9px 12px; font-size: 14px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <h1>索拉里斯 · 实时语音通话</h1>
    <div class="tabs"><a href="/">状态</a><a href="/tools">工具</a><a class="active" href="/voice">语音</a></div>
  </div>

  <div class="card">
    <div class="orb-row">
      <div id="orb" class="orb idle"></div>
      <div>
        <div id="stateText" class="status-title">正在检测语音服务…</div>
        <div id="metricsText" class="status-sub">本地 Sidecar：ws://127.0.0.1:7790/ws/call</div>
      </div>
    </div>
    <div class="meter"><div id="rmsBar"></div></div>
    <div class="controls">
      <button id="svcToggleBtn">语音服务：检测中…</button>
      <button id="callBtn" class="primary">开始通话</button>
      <button id="muteBtn" disabled>静音</button>
      <button id="interruptBtn" disabled>打断</button>
      <select id="styleSel" title="声线选择">
        <option value="solaris" selected>声线：索拉里斯（微调自然）</option>
        <option value="cute">声线：可爱 (cute)</option>
        <option value="gentle">声线：温柔 (gentle)</option>
      </select>
      <select id="micSel" title="选择麦克风" style="max-width:220px;">
        <option value="">麦克风：系统默认</option>
      </select>
    </div>
  </div>

  <div class="card">
    <div id="log" class="log"></div>
  </div>

  <div class="card">
    <div class="text-row">
      <input id="textInput" placeholder="也可以直接打字发给她，听她用语音回复…" />
      <button id="sendTextBtn">发送</button>
    </div>
  </div>

  <div class="card" id="qqCard">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap">
      <div style="font-size:14px;font-weight:600">QQ 实时语音通话桥接</div>
      <div id="qqVbBadge" style="font-size:12px;color:var(--muted)">检测音频设备中…</div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
      <label style="font-size:12px;color:var(--muted);display:flex;flex-direction:column;gap:4px">
        QQ 扬声器（采集对方声音）
        <select id="qqLoopbackSel" style="width:100%"></select>
      </label>
      <label style="font-size:12px;color:var(--muted);display:flex;flex-direction:column;gap:4px">
        QQ 麦克风（送出 Solaris 声音）
        <select id="qqOutputSel" style="width:100%"></select>
      </label>
    </div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <button id="qqBridgeBtn" class="primary">开始接管 QQ 通话</button>
      <button id="qqRefreshBtn">刷新设备</button>
      <label style="font-size:12px;color:var(--muted);display:inline-flex;align-items:center;gap:6px;cursor:pointer">
        <input id="qqAutoChk" type="checkbox" />
        自动检测 NTQQ 通话窗口
      </label>
      <span id="qqStatusText" style="font-size:12px;color:var(--muted);margin-left:auto">待机</span>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;font-size:11px;color:var(--muted)">
      <div>对方音量 <div class="meter" style="margin-top:4px"><i id="qqInBar"></i></div></div>
      <div>Solaris 音量 <div class="meter" style="margin-top:4px"><i id="qqOutBar"></i></div></div>
    </div>
  </div>
</div>

<script>
(() => {
  const WS_URL = "ws://127.0.0.1:7790/ws/call";
  const orb = document.getElementById("orb");
  const stateText = document.getElementById("stateText");
  const metricsText = document.getElementById("metricsText");
  const rmsBar = document.getElementById("rmsBar");
  const callBtn = document.getElementById("callBtn");
  const muteBtn = document.getElementById("muteBtn");
  const interruptBtn = document.getElementById("interruptBtn");
  const styleSel = document.getElementById("styleSel");
  const micSel = document.getElementById("micSel");
  const logEl = document.getElementById("log");
  const textInput = document.getElementById("textInput");
  const sendTextBtn = document.getElementById("sendTextBtn");

  let ws = null;
  let audioCtx = null;
  let mediaStream = null;
  let processor = null;
  let muted = false;
  let outRate = 24000;
  let nextPlayTime = 0;
  let activeSources = [];

  const STATE_LABEL = {
    idle: "语音服务已就绪 · 点击「开始通话」",
    listening: "正在听你说话…",
    thinking: "她在想怎么回…",
    speaking: "她正在说话…",
  };

  async function probeHealth() {
    if (ws) return;
    try {
      const r = await fetch("http://127.0.0.1:7790/health", { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json();
      if (d && d.ok) {
        stateText.textContent = "语音服务已就绪 · 点击「开始通话」";
        metricsText.textContent = "本地 Sidecar 在线 · 当前声线：" + (d.style || "solaris") + " · 24 kHz";
        if (d.style) styleSel.value = d.style;
        return;
      }
      stateText.textContent = "语音模型加载中…";
    } catch {
      stateText.textContent = "语音服务未启动";
      metricsText.textContent = "未连上 127.0.0.1:7790，请先运行 scripts/start-voice-sidecar.vbs";
    }
  }
  void probeHealth();

  function setState(st) {
    orb.className = "orb " + (st || "idle");
    stateText.textContent = STATE_LABEL[st] || st;
  }

  function addBubble(role, text, meta) {
    const div = document.createElement("div");
    div.className = "bubble " + role;
    div.textContent = text;
    if (meta) {
      const m = document.createElement("div");
      m.className = "meta";
      m.textContent = meta;
      div.appendChild(m);
    }
    logEl.appendChild(div);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function flushPlayback() {
    for (const s of activeSources) {
      try { s.stop(); } catch {}
    }
    activeSources = [];
    if (audioCtx) nextPlayTime = audioCtx.currentTime;
  }

  function playPcm16(arrayBuffer) {
    if (!audioCtx) return;
    const i16 = new Int16Array(arrayBuffer);
    if (i16.length === 0) return;
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    const buf = audioCtx.createBuffer(1, f32.length, outRate);
    buf.getChannelData(0).set(f32);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    const now = audioCtx.currentTime;
    if (nextPlayTime < now + 0.02) nextPlayTime = now + 0.02;
    src.start(nextPlayTime);
    nextPlayTime += buf.duration;
    activeSources.push(src);
    src.onended = () => {
      activeSources = activeSources.filter((x) => x !== src);
    };
  }

  function downsampleTo16k(input, inRate) {
    if (inRate === 16000) return input;
    const ratio = inRate / 16000;
    const outLen = Math.floor(input.length / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      out[i] = input[Math.floor(i * ratio)];
    }
    return out;
  }

  function ensureWs(onReady) {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    if (ws && ws.readyState === WebSocket.OPEN) {
      if (onReady) onReady();
      return;
    }
    if (ws) { try { ws.close(); } catch {} ws = null; }
    ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "style", style: styleSel.value }));
      interruptBtn.disabled = false;
      if (onReady) onReady();
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        playPcm16(ev.data);
        return;
      }
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "ready") {
          outRate = msg.sampleRateOut || 24000;
          styleSel.value = msg.style || "solaris";
        } else if (msg.type === "state") {
          setState(msg.state);
        } else if (msg.type === "interrupt") {
          flushPlayback();
        } else if (msg.type === "hangup") {
          const waitMs = audioCtx ? Math.max(200, Math.round((nextPlayTime - audioCtx.currentTime) * 1000) + 250) : 200;
          setTimeout(() => {
            stopCall();
            metricsText.textContent = "她主动挂断了通话";
          }, waitMs);
        } else if (msg.type === "rms") {
          const pct = Math.min(100, Math.round((msg.value || 0) * 320));
          rmsBar.style.width = pct + "%";
          orb.style.transform = "scale(" + (1 + Math.min(0.22, (msg.value || 0) * 0.9)) + ")";
        } else if (msg.type === "transcript") {
          const meta = msg.role === "user"
            ? (msg.asrMs ? "ASR " + msg.asrMs + " ms" : "文字输入")
            : (msg.brainMs ? "主会话 " + msg.brainMs + " ms" : "");
          addBubble(msg.role, msg.text, meta);
        } else if (msg.type === "metrics") {
          metricsText.textContent = "ASR " + msg.asrMs + " ms · 主会话 " + msg.brainMs + " ms · 首包 " + msg.ttsFirstChunkMs + " ms";
        }
      } catch {}
    };
    ws.onclose = () => stopCall();
    ws.onerror = () => {
      metricsText.textContent = "连不上本地 voice-sidecar (127.0.0.1:7790)，请确认语音服务已启动。";
      stopCall();
    };
  }

  async function refreshMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      const prev = micSel.value;
      micSel.innerHTML = '<option value="">麦克风：系统默认</option>';
      for (const d of inputs) {
        const opt = document.createElement("option");
        opt.value = d.deviceId;
        opt.textContent = "麦：" + (d.label || ("设备 " + d.deviceId.slice(0, 6)));
        micSel.appendChild(opt);
      }
      if (prev) micSel.value = prev;
    } catch {}
  }
  void refreshMics();

  async function startCall() {
    callBtn.disabled = true;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") await audioCtx.resume();
      const audioConstraint = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };
      if (micSel.value) audioConstraint.deviceId = { exact: micSel.value };
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
      void refreshMics();
      const trackLabel = (mediaStream.getAudioTracks()[0] && mediaStream.getAudioTracks()[0].label) || "默认麦克风";
      metricsText.textContent = "已打开：" + trackLabel;
      ensureWs(() => {
        ws.send(JSON.stringify({ type: "mode", mode: "call" }));
        const source = audioCtx.createMediaStreamSource(mediaStream);
        processor = audioCtx.createScriptProcessor(2048, 1, 1);
        source.connect(processor);
        processor.connect(audioCtx.destination);
        processor.onaudioprocess = (ev) => {
          if (muted || !ws || ws.readyState !== WebSocket.OPEN) return;
          const raw = ev.inputBuffer.getChannelData(0);
          // 本地直接驱动音量条，方便立刻确认麦克风是否收到声音
          let sumSq = 0;
          for (let i = 0; i < raw.length; i++) sumSq += raw[i] * raw[i];
          const localRms = Math.sqrt(sumSq / Math.max(1, raw.length));
          if (activeSources.length === 0) {
            const pct = Math.min(100, Math.round(localRms * 350));
            rmsBar.style.width = pct + "%";
            orb.style.transform = "scale(" + (1 + Math.min(0.22, localRms * 1.1)) + ")";
          }
          const f16 = downsampleTo16k(raw, audioCtx.sampleRate);
          const i16 = new Int16Array(f16.length);
          for (let i = 0; i < f16.length; i++) {
            const s = Math.max(-1, Math.min(1, f16[i]));
            i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
          }
          ws.send(i16.buffer);
        };
        callBtn.textContent = "挂断";
        callBtn.className = "danger";
        callBtn.disabled = false;
        muteBtn.disabled = false;
        interruptBtn.disabled = false;
      });
    } catch (e) {
      metricsText.textContent = "无法启动麦克风或连接：" + (e && e.message ? e.message : e);
      stopCall();
    }
  }

  function stopCall() {
    flushPlayback();
    if (processor) { try { processor.disconnect(); } catch {} processor = null; }
    if (mediaStream) { mediaStream.getTracks().forEach((t) => t.stop()); mediaStream = null; }
    if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
    if (ws) { try { ws.close(); } catch {} ws = null; }
    muted = false;
    setState("idle");
    rmsBar.style.width = "0%";
    orb.style.transform = "scale(1)";
    callBtn.textContent = "开始通话";
    callBtn.className = "primary";
    callBtn.disabled = false;
    muteBtn.textContent = "静音";
    muteBtn.disabled = true;
    interruptBtn.disabled = true;
  }

  callBtn.addEventListener("click", () => { if (mediaStream) stopCall(); else void startCall(); });
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    muteBtn.textContent = muted ? "取消静音" : "静音";
  });
  interruptBtn.addEventListener("click", () => {
    flushPlayback();
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "interrupt" }));
  });
  styleSel.addEventListener("change", () => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "style", style: styleSel.value }));
  });
  function sendText() {
    const t = textInput.value.trim();
    if (!t) return;
    textInput.value = "";
    ensureWs(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "text", text: t }));
      }
    });
  }
  sendTextBtn.addEventListener("click", sendText);
  textInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendText(); });

  // --- QQ Real-Time Call Bridge UI ---
  const qqVbBadge = document.getElementById("qqVbBadge");
  const qqLoopbackSel = document.getElementById("qqLoopbackSel");
  const qqOutputSel = document.getElementById("qqOutputSel");
  const qqBridgeBtn = document.getElementById("qqBridgeBtn");
  const qqRefreshBtn = document.getElementById("qqRefreshBtn");
  const qqAutoChk = document.getElementById("qqAutoChk");
  const qqStatusText = document.getElementById("qqStatusText");
  const qqInBar = document.getElementById("qqInBar");
  const qqOutBar = document.getElementById("qqOutBar");
  let qqRunning = false;

  async function loadQqDevices() {
    try {
      const r = await fetch("http://127.0.0.1:7790/api/audio-devices", { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      const prevLb = qqLoopbackSel.value;
      const prevOut = qqOutputSel.value;
      qqLoopbackSel.innerHTML = "";
      for (const dev of (d.loopbacks || [])) {
        const opt = document.createElement("option");
        opt.value = dev.name;
        opt.textContent = dev.name;
        qqLoopbackSel.appendChild(opt);
      }
      qqOutputSel.innerHTML = "";
      for (const dev of (d.outputs || [])) {
        const opt = document.createElement("option");
        opt.value = dev.name;
        opt.textContent = dev.name;
        qqOutputSel.appendChild(opt);
      }
      qqLoopbackSel.value = prevLb || d.defaultLoopback || "";
      qqOutputSel.value = prevOut || d.defaultOutput || "";
      if (d.vbCableInstalled) {
        qqVbBadge.textContent = "VB-Cable 已就绪";
        qqVbBadge.style.color = "#4ade80";
      } else {
        qqVbBadge.textContent = "未检测到 VB-Cable（QQ 麦克风需先装 VB-Cable）";
        qqVbBadge.style.color = "#fbbf24";
      }
    } catch {}
  }

  async function pollQqStatus() {
    try {
      const r = await fetch("http://127.0.0.1:7790/api/qq-call/status", { cache: "no-store" });
      if (!r.ok) return;
      const s = await r.json();
      qqRunning = Boolean(s.running);
      qqBridgeBtn.textContent = qqRunning ? "停止 QQ 桥接" : "开始接管 QQ 通话";
      qqBridgeBtn.className = qqRunning ? "danger" : "primary";
      if (s.config && typeof s.config.autoBridge === "boolean") {
        qqAutoChk.checked = s.config.autoBridge;
      }
      if (s.error) {
        qqStatusText.textContent = "错误：" + s.error;
      } else if (qqRunning) {
        qqStatusText.textContent = "桥接中 · " + Math.round(s.durationSec || 0) + "s";
      } else if (s.ntqqState && s.ntqqState !== "idle") {
        qqStatusText.textContent = "检测到 NTQQ：" + (s.ntqqState === "ringing" ? "来电响铃" : "通话中");
      } else {
        qqStatusText.textContent = "待机";
      }
      qqInBar.style.width = Math.min(100, Math.round((s.inboundRms || 0) * 350)) + "%";
      qqOutBar.style.width = Math.min(100, Math.round((s.outboundRms || 0) * 350)) + "%";
    } catch {}
  }

  async function saveQqConfig() {
    try {
      await fetch("http://127.0.0.1:7790/api/qq-call/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loopbackDevice: qqLoopbackSel.value,
          outputDevice: qqOutputSel.value,
          autoBridge: qqAutoChk.checked,
        }),
      });
    } catch {}
  }

  qqRefreshBtn.addEventListener("click", () => { void loadQqDevices(); });
  qqLoopbackSel.addEventListener("change", () => { void saveQqConfig(); });
  qqOutputSel.addEventListener("change", () => { void saveQqConfig(); });
  qqAutoChk.addEventListener("change", () => { void saveQqConfig(); });
  qqBridgeBtn.addEventListener("click", async () => {
    qqBridgeBtn.disabled = true;
    try {
      if (qqRunning) {
        await fetch("http://127.0.0.1:7790/api/qq-call/stop", { method: "POST" });
      } else {
        await fetch("http://127.0.0.1:7790/api/qq-call/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            loopbackDevice: qqLoopbackSel.value,
            outputDevice: qqOutputSel.value,
          }),
        });
      }
      await pollQqStatus();
    } finally {
      qqBridgeBtn.disabled = false;
    }
  });

  // Mirror /ws/events into the page when QQ bridge is active (so live transcript & state show up here)
  let evWs = null;
  function connectEvents() {
    try {
      evWs = new WebSocket("ws://127.0.0.1:7790/ws/events");
      evWs.onmessage = (ev) => {
        if (ws && ws.readyState === WebSocket.OPEN) return;
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "state") setState(msg.state);
          else if (msg.type === "rms") {
            const pct = Math.min(100, Math.round((msg.value || 0) * 320));
            rmsBar.style.width = pct + "%";
            orb.style.transform = "scale(" + (1 + Math.min(0.22, (msg.value || 0) * 0.9)) + ")";
          } else if (msg.type === "transcript") {
            const meta = msg.role === "user"
              ? (msg.asrMs ? "QQ ASR " + msg.asrMs + " ms" : "QQ")
              : (msg.brainMs ? "主会话 " + msg.brainMs + " ms" : "");
            addBubble(msg.role, msg.text, meta);
          } else if (msg.type === "metrics") {
            metricsText.textContent = "QQ 通话 · ASR " + msg.asrMs + " ms · 主会话 " + msg.brainMs + " ms · 首包 " + msg.ttsFirstChunkMs + " ms";
          } else if (msg.type === "hangup") {
            metricsText.textContent = "她主动挂断了 QQ 通话";
          }
        } catch {}
      };
      evWs.onclose = () => setTimeout(connectEvents, 3000);
    } catch {}
  }

  void loadQqDevices();
  void pollQqStatus();
  setInterval(pollQqStatus, 800);
  connectEvents();

  // --- Voice Service On/Off Toggle (VRAM control) ---
  const svcToggleBtn = document.getElementById("svcToggleBtn");
  let svcRunning = false;
  async function pollVoiceSvc() {
    if (!svcToggleBtn) return;
    try {
      const r = await fetch("/api/voice/service", { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      const wasRunning = svcRunning;
      svcRunning = Boolean(d.running);
      if (svcRunning) {
        svcToggleBtn.textContent = "关闭语音服务（释放显存）";
        svcToggleBtn.className = "danger";
        svcToggleBtn.disabled = false;
        if (!wasRunning) {
          void probeHealth();
          void loadQqDevices();
        }
      } else if (d.starting) {
        svcToggleBtn.textContent = "正在启动语音模型…";
        svcToggleBtn.className = "";
        svcToggleBtn.disabled = true;
        stateText.textContent = "语音服务启动中（约 10 秒）…";
      } else {
        svcToggleBtn.textContent = "启用语音服务";
        svcToggleBtn.className = "primary";
        svcToggleBtn.disabled = false;
        if (!ws) {
          stateText.textContent = "语音服务已关闭（0 显存）";
          metricsText.textContent = "点击「启用语音服务」按需加载 Breeze TTS 2";
        }
      }
    } catch {}
  }
  if (svcToggleBtn) {
    svcToggleBtn.addEventListener("click", async () => {
      svcToggleBtn.disabled = true;
      const action = svcRunning ? "stop" : "start";
      if (action === "stop" && mediaStream) stopCall();
      svcToggleBtn.textContent = action === "stop" ? "正在关闭释放显存…" : "正在启动语音模型…";
      try {
        await fetch("/api/voice/service", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
      } catch {}
      setTimeout(pollVoiceSvc, 800);
    });
    void pollVoiceSvc();
    setInterval(pollVoiceSvc, 3000);
  }
})();
</script>
</body>
</html>`;
