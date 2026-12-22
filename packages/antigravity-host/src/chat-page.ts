import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import type { AcpPromptBlock, AcpToolUpdate, AcpUsageSnapshot, AgyEngineStatus } from "./acp-client.js";

export interface ChatFeedItem {
  id: string;
  ts: string;
  role: "user" | "assistant" | "system";
  source: "web" | "qq" | "wechat" | "voice" | "heartbeat" | "system";
  text: string;
  metaPrefix?: string;
  thought?: string;
  tools?: Array<{ name: string; status: string; args?: Record<string, unknown>; preview?: string }>;
  imageCount?: number;
  modelId?: string;
  durationMs?: number;
}

export interface ChatHubControls {
  getEngineState: () => {
    status: AgyEngineStatus;
    sessionId: string | null;
    modelId: string;
    availableModels: readonly { modelId: string; name: string }[];
    usage: AcpUsageSnapshot | null;
    proxyUrl: string | null;
  };
  sendWebMessage: (text: string, images: Array<{ data: string; mimeType: string }>) => Promise<void>;
  setModel: (modelId: string) => Promise<void>;
  compactNow: () => Promise<{ oldSessionId: string; newSessionId: string; summary: string }>;
  cancelTurn: () => Promise<void>;
  queryUsage: () => Promise<string>;
}

const MAX_ITEMS_IN_MEM = 120;

/**
 * 网页端实时会话可视化数据中心（SSE 实时流 + `memory/chat-feed.jsonl` 持久回放）。
 */
export class ChatFeedHub {
  readonly #filePath: string;
  readonly #items: ChatFeedItem[] = [];
  readonly #clients = new Set<ServerResponse>();
  #activeDraft: {
    id: string;
    ts: string;
    source: ChatFeedItem["source"];
    text: string;
    thought: string;
    tools: NonNullable<ChatFeedItem["tools"]>;
  } | null = null;

  constructor(homeDir: string) {
    this.#filePath = join(homeDir, "memory", "chat-feed.jsonl");
    this.#loadRecent();
  }

  #loadRecent(): void {
    if (!existsSync(this.#filePath)) return;
    try {
      const lines = readFileSync(this.#filePath, "utf8").split(/\r?\n/).filter((l) => l.trim() !== "");
      for (const line of lines.slice(-MAX_ITEMS_IN_MEM)) {
        try {
          const parsed = JSON.parse(line) as ChatFeedItem;
          if (parsed && typeof parsed.text === "string" && typeof parsed.role === "string") {
            this.#items.push(parsed);
          }
        } catch {
          // skip bad line
        }
      }
    } catch {
      // ignore
    }
  }

  async appendItem(item: ChatFeedItem): Promise<void> {
    this.#items.push(item);
    if (this.#items.length > MAX_ITEMS_IN_MEM) {
      this.#items.splice(0, this.#items.length - MAX_ITEMS_IN_MEM);
    }
    this.broadcast("item", item);
    try {
      await mkdir(dirname(this.#filePath), { recursive: true });
      await appendFile(this.#filePath, JSON.stringify(item) + "\n", "utf8");
    } catch {
      // ignore disk write error
    }
  }

  beginAssistantDraft(source: ChatFeedItem["source"]): void {
    this.#activeDraft = {
      id: `asst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toISOString(),
      source,
      text: "",
      thought: "",
      tools: [],
    };
    this.broadcast("draft_start", { id: this.#activeDraft.id, ts: this.#activeDraft.ts, source });
  }

  pushThoughtDelta(delta: string): void {
    if (!this.#activeDraft) return;
    this.#activeDraft.thought += delta;
    this.broadcast("thought_delta", { id: this.#activeDraft.id, delta });
  }

  pushTextDelta(delta: string): void {
    if (!this.#activeDraft) return;
    this.#activeDraft.text += delta;
    this.broadcast("text_delta", { id: this.#activeDraft.id, delta });
  }

  pushToolUpdate(update: AcpToolUpdate): void {
    if (!this.#activeDraft) return;
    const existing = this.#activeDraft.tools.find((t) => t.name === update.name && t.status !== "completed");
    if (existing) {
      existing.status = update.status;
      if (update.args) existing.args = update.args;
    } else {
      this.#activeDraft.tools.push({
        name: update.name || update.title,
        status: update.status,
        ...(update.args ? { args: update.args } : {}),
      });
    }
    this.broadcast("tool_update", { id: this.#activeDraft.id, tool: update });
  }

  async finishAssistantDraft(extra: { modelId?: string; durationMs?: number; fallbackText?: string } = {}): Promise<void> {
    const draft = this.#activeDraft;
    this.#activeDraft = null;
    if (!draft) return;
    const finalText = draft.text.trim() || extra.fallbackText?.trim() || "";
    if (finalText === "" && draft.tools.length === 0 && draft.thought.trim() === "") {
      this.broadcast("draft_end", { id: draft.id });
      return;
    }
    await this.appendItem({
      id: draft.id,
      ts: draft.ts,
      role: "assistant",
      source: draft.source,
      text: finalText || "（本轮仅执行了工具操作）",
      ...(draft.thought.trim() ? { thought: draft.thought.trim() } : {}),
      ...(draft.tools.length > 0 ? { tools: draft.tools } : {}),
      ...(extra.modelId ? { modelId: extra.modelId } : {}),
      ...(extra.durationMs !== undefined ? { durationMs: extra.durationMs } : {}),
    });
    this.broadcast("draft_end", { id: draft.id });
  }

  broadcast(event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.#clients) {
      try {
        res.write(payload);
      } catch {
        this.#clients.delete(res);
      }
    }
  }

  recentItems(): ChatFeedItem[] {
    return [...this.#items];
  }

  /** 构建挂在 Dashboard HTTP Server 上的扩展路由处理器。 */
  createRouteHandler(controls: ChatHubControls): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
    const readJsonBody = (req: IncomingMessage, limitBytes = 15 * 1024 * 1024): Promise<Record<string, unknown>> =>
      new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (c: Buffer) => {
          size += c.length;
          if (size > limitBytes) {
            reject(new Error("请求体过大"));
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        req.on("end", () => {
          try {
            const raw = Buffer.concat(chunks).toString("utf8").trim();
            resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
          } catch {
            reject(new Error("JSON 格式无效"));
          }
        });
        req.on("error", reject);
      });

    const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };

    return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
      if (url.pathname === "/chat") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(CHAT_PAGE);
        return true;
      }

      if (url.pathname === "/api/chat/state" && req.method === "GET") {
        sendJson(res, 200, {
          ok: true,
          engine: controls.getEngineState(),
          items: this.recentItems(),
          draft: this.#activeDraft,
        });
        return true;
      }

      if (url.pathname === "/api/chat/stream" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        this.#clients.add(res);
        res.write(
          `event: snapshot\ndata: ${JSON.stringify({
            engine: controls.getEngineState(),
            items: this.recentItems(),
            draft: this.#activeDraft,
          })}\n\n`,
        );
        const keepalive = setInterval(() => {
          try {
            res.write(`event: ping\ndata: ${Date.now()}\n\n`);
          } catch {
            clearInterval(keepalive);
            this.#clients.delete(res);
          }
        }, 15_000);
        req.on("close", () => {
          clearInterval(keepalive);
          this.#clients.delete(res);
        });
        return true;
      }

      if (url.pathname === "/api/chat/send" && (req.method === "POST" || req.method === "GET")) {
        try {
          let text = "";
          let images: Array<{ data: string; mimeType: string }> = [];
          if (req.method === "GET") {
            text = (url.searchParams.get("text") ?? "").trim();
          } else {
            const body = await readJsonBody(req);
            text = typeof body["text"] === "string" ? body["text"].trim() : "";
            const rawImages = Array.isArray(body["images"]) ? body["images"] : [];
            images = rawImages
              .filter(
                (img): img is { data: string; mimeType: string } =>
                  img !== null &&
                  typeof img === "object" &&
                  typeof (img as { data?: unknown }).data === "string" &&
                  typeof (img as { mimeType?: unknown }).mimeType === "string",
              )
              .slice(0, 4);
          }
          if (text === "" && images.length === 0) {
            sendJson(res, 400, { ok: false, error: "消息不能为空" });
            return true;
          }
          // 异步执行，结果走 SSE / 轮询实时推给页面
          void controls.sendWebMessage(text, images).catch((err) => {
            this.broadcast("error", { message: err instanceof Error ? err.message : String(err) });
          });
          sendJson(res, 200, { ok: true, via: req.method });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return true;
      }

      if (url.pathname === "/api/chat/model" && req.method === "POST") {
        try {
          const body = await readJsonBody(req);
          const modelId = typeof body["modelId"] === "string" ? body["modelId"].trim() : "";
          if (modelId === "") {
            sendJson(res, 400, { ok: false, error: "缺少 modelId" });
            return true;
          }
          await controls.setModel(modelId);
          sendJson(res, 200, { ok: true, modelId });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return true;
      }

      if (url.pathname === "/api/chat/compact" && req.method === "POST") {
        try {
          const result = await controls.compactNow();
          sendJson(res, 200, { ok: true, ...result });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return true;
      }

      if (url.pathname === "/api/chat/cancel" && req.method === "POST") {
        await controls.cancelTurn();
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (url.pathname === "/api/chat/usage" && req.method === "POST") {
        try {
          const text = await controls.queryUsage();
          sendJson(res, 200, { ok: true, text });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return true;
      }

      return false;
    };
  }
}

export function extractDisplayPrompt(blocks: readonly AcpPromptBlock[]): { text: string; imageCount: number } {
  const texts: string[] = [];
  let imageCount = 0;
  for (const b of blocks) {
    if (b.type === "text") texts.push(b.text);
    else if (b.type === "image") imageCount += 1;
  }
  return { text: texts.join("\n").trim(), imageCount };
}

export const CHAT_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Solaris · 专属会话</title>
<style>
  :root {
    --bg:#080d16; --panel:#0f1726; --panel2:#131f33; --line:#1f2e47;
    --text:#e6edf7; --dim:#8ca0bd; --accent:#5b9dff; --ok:#34d399; --warn:#fbbf24; --err:#f87171;
  }
  * { box-sizing:border-box; }
  html,body { margin:0; height:100%; background:var(--bg); color:var(--text); font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
  body { display:flex; flex-direction:column; }
  header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; padding:12px 18px; border-bottom:1px solid var(--line); background:#0b1220; }
  .tabs { display:flex; gap:6px; }
  .tabs a { color:var(--dim); text-decoration:none; padding:6px 12px; border-radius:8px; font-size:13px; }
  .tabs a:hover { background:#142034; color:var(--text); }
  .tabs a.active { background:#182945; color:#fff; font-weight:600; }
  .bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px; }
  .pill { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:999px; border:1px solid var(--line); background:var(--panel); color:var(--dim); }
  .dot { width:8px; height:8px; border-radius:50%; background:var(--dim); }
  .dot.ready { background:var(--ok); box-shadow:0 0 8px #34d39988; }
  .dot.busy { background:var(--accent); box-shadow:0 0 8px #5b9dffaa; }
  .dot.warn { background:var(--warn); }
  .dot.err { background:var(--err); }
  select, button { background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:8px; padding:5px 10px; font-size:12px; cursor:pointer; }
  button:hover { border-color:#5b9dff88; background:var(--panel2); }
  button:disabled { opacity:.5; cursor:not-allowed; }
  main { flex:1; overflow-y:auto; padding:18px; display:flex; flex-direction:column; gap:14px; max-width:980px; width:100%; margin:0 auto; }
  .msg { padding:12px 15px; border-radius:12px; border:1px solid var(--line); background:var(--panel); }
  .msg.user { background:#101d32; border-color:#263d61; align-self:flex-end; max-width:85%; }
  .msg.assistant { background:#0e1726; border-color:#1e2f4a; align-self:flex-start; max-width:92%; }
  .msg.system { background:#121621; border-style:dashed; color:var(--dim); font-size:12px; align-self:center; max-width:90%; }
  .meta { display:flex; align-items:center; gap:8px; font-size:11px; color:var(--dim); margin-bottom:6px; }
  .badge { padding:1px 7px; border-radius:999px; background:#192842; color:#9dc1ff; font-size:11px; }
  .badge.qq { background:#163147; color:#7dd3fc; }
  .badge.wechat { background:#143628; color:#6ee7b7; }
  .badge.voice { background:#352046; color:#d8b4fe; }
  .badge.heartbeat { background:#332815; color:#fcd34d; }
  .body { white-space:pre-wrap; word-break:break-word; }
  details.fold { margin:6px 0; padding:6px 10px; border-radius:8px; background:#0a101b; border:1px solid #1a2740; font-size:12px; color:var(--dim); }
  details.fold summary { cursor:pointer; user-select:none; color:#9bb3d4; }
  details.fold pre { margin:6px 0 0; white-space:pre-wrap; word-break:break-word; font-family:inherit; color:#b5c5dc; }
  .tools { display:flex; flex-wrap:wrap; gap:6px; margin:6px 0; }
  .tool-chip { font-size:11px; padding:3px 8px; border-radius:6px; background:#142238; border:1px solid #253b5e; color:#9ec5ff; }
  .tool-chip.done { border-color:#225c48; color:#6ee7b7; }
  footer { border-top:1px solid var(--line); background:#0b1220; padding:12px 18px; }
  .composer { max-width:980px; margin:0 auto; display:flex; flex-direction:column; gap:8px; }
  .row { display:flex; gap:8px; align-items:flex-end; }
  textarea { flex:1; resize:none; min-height:46px; max-height:160px; background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:10px; padding:10px 12px; font:inherit; outline:none; }
  textarea:focus { border-color:var(--accent); }
  .btn-send { background:#2563eb; border-color:#3b82f6; color:#fff; font-weight:600; padding:10px 18px; }
  .btn-send:hover { background:#1d4ed8; }
  .thumbs { display:flex; gap:8px; flex-wrap:wrap; }
  .thumb { position:relative; border:1px solid var(--line); border-radius:8px; overflow:hidden; height:56px; }
  .thumb img { height:56px; display:block; }
  .thumb button { position:absolute; top:2px; right:2px; padding:0 5px; font-size:11px; background:#000a; border:none; }
  .toast { font-size:12px; color:var(--warn); min-height:18px; }
  .modal-bg { position:fixed; inset:0; background:#0009; display:none; align-items:center; justify-content:center; z-index:99; padding:18px; }
  .modal-bg.open { display:flex; }
  .modal-card { background:var(--panel); border:1px solid var(--line); border-radius:14px; max-width:560px; width:100%; padding:18px; box-shadow:0 16px 40px #000a; }
  .modal-card h3 { margin:0 0 10px; font-size:15px; display:flex; justify-content:space-between; align-items:center; }
  .modal-card pre { margin:0; white-space:pre-wrap; word-break:break-word; font:13px/1.65 ui-monospace,Consolas,monospace; background:#09101d; border:1px solid #1a2740; border-radius:10px; padding:12px; color:#d7e5f8; }
</style>
</head>
<body>
<header>
  <div class="tabs">
    <a href="/">状态</a>
    <a href="/tools">工具</a>
    <a href="/voice">语音</a>
    <a class="active" href="/chat">对话</a>
  </div>
  <div class="bar">
    <span class="pill"><span id="stDot" class="dot"></span><span id="stText">连接中…</span></span>
    <select id="modelSel" title="切换 Gemini Neon 思考档位">
      <option value="gemini-4-neon-low">Gemini Neon (Low)</option>
      <option value="gemini-4-neon-medium" selected>Gemini Neon (Medium)</option>
      <option value="gemini-4-neon-high">Gemini Neon (High)</option>
      <option value="gemini-4-neon-xhigh">Gemini Neon (XHigh)</option>
    </select>
    <span id="usagePill" class="pill">上下文: --</span>
    <button id="usageBtn" title="查询当前 Antigravity 订阅池额度">查订阅额度</button>
    <button id="compactBtn" title="把当前会话整理成记忆交接摘要并开启干净上下文">整理压缩</button>
    <button id="cancelBtn" title="中断正在生成的回复">中断</button>
  </div>
</header>

<main id="feed"></main>

<div id="usageModal" class="modal-bg" onclick="if(event.target===this)this.classList.remove('open')">
  <div class="modal-card">
    <h3><span>Antigravity 订阅池额度</span><button onclick="document.getElementById('usageModal').classList.remove('open')">关闭</button></h3>
    <pre id="usageBody">查询中…</pre>
  </div>
</div>

<footer>
  <div class="composer">
    <div id="thumbs" class="thumbs"></div>
    <div class="row">
      <label style="cursor:pointer;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);font-size:13px;" title="附带本地图片给女儿看">
        📎 图
        <input id="fileIn" type="file" accept="image/*" multiple style="display:none" />
      </label>
      <textarea id="input" placeholder="直接跟女儿说话…（Enter 发送，Shift+Enter 换行，支持粘贴图片）"></textarea>
      <button id="sendBtn" class="btn-send">发送</button>
    </div>
    <div id="toast" class="toast"></div>
  </div>
</footer>

<script>
const feed = document.getElementById('feed');
const stDot = document.getElementById('stDot');
const stText = document.getElementById('stText');
const modelSel = document.getElementById('modelSel');
const usagePill = document.getElementById('usagePill');
const usageBtn = document.getElementById('usageBtn');
const compactBtn = document.getElementById('compactBtn');
const cancelBtn = document.getElementById('cancelBtn');
const input = document.getElementById('input');
const sendBtn = document.getElementById('sendBtn');
const fileIn = document.getElementById('fileIn');
const thumbs = document.getElementById('thumbs');
const toast = document.getElementById('toast');

const tokenParam = new URLSearchParams(location.search).get('token');
const withToken = (p) => tokenParam ? p + (p.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(tokenParam) : p;

let items = [];
let draft = null;
let pendingImages = [];

const sourceLabels = { web:'网页直聊', qq:'QQ', wechat:'微信', voice:'语音通话', heartbeat:'自主心跳', system:'系统' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmtTime = (iso) => {
  try { return new Date(iso).toLocaleTimeString('zh-CN', { hour12:false }); } catch { return ''; }
};

function renderEngine(eng) {
  if (!eng) return;
  const st = eng.status || 'idle';
  stDot.className = 'dot ' + (st === 'ready' ? 'ready' : st === 'busy' ? 'busy' : st === 'reconnecting' || st === 'starting' ? 'warn' : 'err');
  const map = { ready:'Antigravity 就绪', busy:'思考/回复中…', starting:'启动中…', reconnecting:'重连中…', error:'异常', stopped:'已停止', idle:'未启动' };
  stText.textContent = (map[st] || st) + (eng.sessionId ? ' · ' + eng.sessionId.slice(0,8) : '');
  if (eng.modelId) {
    if (![...modelSel.options].some(o => o.value === eng.modelId)) {
      const opt = document.createElement('option'); opt.value = eng.modelId; opt.textContent = eng.modelId; modelSel.appendChild(opt);
    }
    modelSel.value = eng.modelId;
  }
  if (eng.usage && eng.usage.size > 0) {
    const pct = ((eng.usage.used / eng.usage.size) * 100).toFixed(1);
    const usedLabel = eng.usage.used >= 1000 ? (eng.usage.used / 1000).toFixed(1) + 'k' : String(eng.usage.used);
    const sizeLabel = Math.round(eng.usage.size / 1000) + 'k';
    usagePill.textContent = '上下文: ' + usedLabel + ' / ' + sizeLabel + ' (' + pct + '%)';
  }
}

function renderItemHtml(it, isDraft) {
  const src = it.source || 'web';
  const badge = '<span class="badge ' + esc(src) + '">' + esc(sourceLabels[src] || src) + '</span>';
  const meta = '<div class="meta">' + badge + '<span>' + (it.role === 'user' ? '输入' : it.role === 'system' ? '系统' : 'Solaris') + '</span><span>' + esc(fmtTime(it.ts)) + '</span>' + (it.durationMs ? '<span>' + (it.durationMs/1000).toFixed(1) + 's</span>' : '') + (isDraft ? '<span style="color:var(--accent)">● 实时流式输出中</span>' : '') + '</div>';
  const preFold = it.metaPrefix ? '<details class="fold"><summary>动态状态 / 档案卡 / 闪回记忆</summary><pre>' + esc(it.metaPrefix) + '</pre></details>' : '';
  const thoughtFold = it.thought ? '<details class="fold"' + (isDraft ? ' open' : '') + '><summary>思考过程 (' + it.thought.length + ' 字)</summary><pre>' + esc(it.thought) + '</pre></details>' : '';
  const toolHtml = (it.tools && it.tools.length) ? '<div class="tools">' + it.tools.map(t => '<span class="tool-chip ' + (t.status === 'completed' ? 'done' : '') + '">🔧 ' + esc(t.name) + '</span>').join('') + '</div>' : '';
  const imgTag = it.imageCount ? '<div style="font-size:12px;color:var(--dim);margin-bottom:4px;">[附带 ' + it.imageCount + ' 张图片]</div>' : '';
  return '<div class="msg ' + esc(it.role || 'assistant') + '">' + meta + preFold + thoughtFold + toolHtml + imgTag + '<div class="body">' + esc(it.text || (isDraft ? '…' : '')) + '</div></div>';
}

function renderAll() {
  const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  let html = items.map(it => renderItemHtml(it, false)).join('');
  if (draft) html += renderItemHtml({ ...draft, role: 'assistant' }, true);
  feed.innerHTML = html || '<div class="msg system">暂无消息。你可以在下方直接跟女儿说话，这里也会实时同步 QQ、微信、语音与心跳动态。</div>';
  if (atBottom) feed.scrollTop = feed.scrollHeight;
}

function renderThumbs() {
  thumbs.innerHTML = pendingImages.map((img, i) => '<div class="thumb"><img src="data:' + img.mimeType + ';base64,' + img.data + '" /><button onclick="removeImg(' + i + ')">×</button></div>').join('');
}
window.removeImg = (i) => { pendingImages.splice(i, 1); renderThumbs(); };

function addImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const res = String(reader.result || '');
    const imgEl = new Image();
    imgEl.onload = () => {
      try {
        const maxW = 1280;
        let w = imgEl.naturalWidth || imgEl.width;
        let h = imgEl.naturalHeight || imgEl.height;
        if (w > maxW) { h = Math.round(h * (maxW / w)); w = maxW; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(imgEl, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        const m = /^data:([^;]+);base64,(.+)$/.exec(compressed);
        if (m && pendingImages.length < 4) {
          pendingImages.push({ mimeType: m[1], data: m[2] });
          renderThumbs();
          return;
        }
      } catch {}
      const m = /^data:([^;]+);base64,(.+)$/.exec(res);
      if (m && pendingImages.length < 4) {
        pendingImages.push({ mimeType: m[1], data: m[2] });
        renderThumbs();
      }
    };
    imgEl.src = res;
  };
  reader.readAsDataURL(file);
}

fileIn.addEventListener('change', () => {
  for (const f of fileIn.files) addImageFile(f);
  fileIn.value = '';
});
input.addEventListener('paste', (e) => {
  for (const it of (e.clipboardData?.items || [])) {
    if (it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) addImageFile(f);
    }
  }
});

let activeFastPoll = null;
function startFastPoll() {
  if (activeFastPoll) clearInterval(activeFastPoll);
  let ticks = 0;
  activeFastPoll = setInterval(async () => {
    ticks += 1;
    const st = await pollStateOnce();
    const busy = Boolean(draft) || st?.engine?.status === 'busy';
    if ((!busy && ticks >= 3) || ticks >= 90) {
      clearInterval(activeFastPoll);
      activeFastPoll = null;
    }
  }, 850);
}

async function sendNow() {
  const text = input.value.trim();
  if (!text && pendingImages.length === 0) return;
  const imgs = [...pendingImages];
  input.value = '';
  pendingImages = [];
  renderThumbs();
  sendBtn.disabled = true;
  toast.textContent = '正在发送…';
  // 乐观上屏，外网延迟或 SSE 被穿透缓冲时也能立刻看到自己刚发的话
  const optId = 'opt-' + Date.now();
  items.push({ id: optId, ts: new Date().toISOString(), role: 'user', source: 'web', text: text || '（发送了图片）', imageCount: imgs.length });
  if (!draft) draft = { id: 'opt-draft', ts: new Date().toISOString(), source: 'web', text: '', thought: '', tools: [] };
  renderAll();
  try {
    // 外网穿透纯文本优先走短超时 POST，超时则自动切稳定的 GET 通道，带图给足 45 秒上传时间
    const useGetFirst = !isLocalHost && imgs.length === 0 && text.length <= 600;
    let r;
    if (useGetFirst) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      r = await fetch(withToken('/api/chat/send?text=' + encodeURIComponent(text) + '&_t=' + Date.now()), {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: ctrl.signal,
      });
      clearTimeout(timer);
    } else {
      const timeoutMs = imgs.length > 0 ? 45000 : 6000;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        r = await fetch(withToken('/api/chat/send'), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text, images: imgs }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
      } catch (postErr) {
        if (imgs.length === 0 && text.length <= 1200) {
          toast.textContent = 'POST 超时，自动切换 GET 通道重发…';
          const ctrl2 = new AbortController();
          const timer2 = setTimeout(() => ctrl2.abort(), 15000);
          r = await fetch(withToken('/api/chat/send?text=' + encodeURIComponent(text) + '&_t=' + Date.now()), {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin',
            signal: ctrl2.signal,
          });
          clearTimeout(timer2);
        } else {
          throw postErr;
        }
      }
    }
    const raw = await r.text();
    let d = null;
    try { d = JSON.parse(raw); } catch {}
    if (!r.ok || !d?.ok) {
      items = items.filter(x => x.id !== optId);
      if (draft && draft.id === 'opt-draft') draft = null;
      input.value = text;
      renderAll();
      toast.textContent = '发送失败（HTTP ' + r.status + '）：' + (d?.error || raw.slice(0, 100) || '请刷新页面重新验证 token');
      return;
    }
    toast.textContent = '';
    startFastPoll();
  } catch (e) {
    items = items.filter(x => x.id !== optId);
    if (draft && draft.id === 'opt-draft') draft = null;
    input.value = text;
    renderAll();
    toast.textContent = '发送超时/异常：' + (e.name === 'AbortError' ? '网络通道超时，请重试' : e.message);
  } finally {
    sendBtn.disabled = false;
  }
}

sendBtn.addEventListener('click', sendNow);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendNow(); }
});

modelSel.addEventListener('change', async () => {
  toast.textContent = '正在切换模型…';
  const r = await fetch(withToken('/api/chat/model'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modelId: modelSel.value }),
  });
  const d = await r.json();
  toast.textContent = d.ok ? '已切换至 ' + d.modelId : ('切换失败：' + d.error);
});

compactBtn.addEventListener('click', async () => {
  if (!confirm('确认整理当前会话并开启干净上下文？（记忆会自动交接，历史保留在网页中）')) return;
  compactBtn.disabled = true;
  toast.textContent = '正在整理交接摘要…';
  try {
    const r = await fetch(withToken('/api/chat/compact'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const d = await r.json();
    toast.textContent = d.ok ? ('整理完成，新会话 ' + (d.newSessionId || '').slice(0,8)) : ('整理失败：' + d.error);
  } catch (e) { toast.textContent = '整理请求失败：' + e.message; }
  finally { compactBtn.disabled = false; }
});

cancelBtn.addEventListener('click', async () => {
  await fetch(withToken('/api/chat/cancel'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  toast.textContent = '已发送中断信号';
});

const usageModal = document.getElementById('usageModal');
const usageBody = document.getElementById('usageBody');
usageBtn.addEventListener('click', async () => {
  usageBtn.disabled = true;
  usageBody.textContent = '正在查询 Antigravity 订阅池额度…';
  usageModal.classList.add('open');
  toast.textContent = '';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(withToken('/api/chat/usage'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const d = await r.json();
    usageBody.textContent = d.ok ? (d.text || '查询完成（无返回正文）') : ('查询失败：' + (d.error || '未知错误'));
  } catch (e) {
    usageBody.textContent = '查询超时或失败：' + (e.name === 'AbortError' ? '超过 20 秒未响应（可能女儿正在回复上一轮，请稍后重试）' : e.message);
  } finally { usageBtn.disabled = false; }
});

const isLocalHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
let sseReady = false;
let lastSseAt = 0;
let pollTimer = null;
let pollInFlight = false;
async function pollStateOnce() {
  if (pollInFlight) return null;
  pollInFlight = true;
  try {
    const r = await fetch(withToken('/api/chat/state'), { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) return null;
    const d = await r.json();
    if (!d.ok) return null;
    items = d.items || [];
    draft = d.draft || null;
    renderEngine(d.engine);
    renderAll();
    if (toast.textContent === '正在同步回复…' && !draft && d.engine?.status !== 'busy') toast.textContent = '';
    return d;
  } catch { return null; }
  finally { pollInFlight = false; }
}
function ensureFallbackPoll() {
  if (pollTimer) return;
  pollStateOnce();
  pollTimer = setInterval(() => {
    if (!isLocalHost) {
      // 外网穿透模式：空闲时每 3.5 秒同步，忙时由 startFastPoll 850ms 接管
      if (!activeFastPoll) pollStateOnce();
      return;
    }
    if (!sseReady || Date.now() - lastSseAt > 25000) pollStateOnce();
  }, 3500);
}

function connectSse() {
  pollStateOnce();
  if (!isLocalHost) {
    // 外网域名（花生壳等穿透）避免 SSE 长连接占满并发槽位，直接走无阻塞智能轮询
    ensureFallbackPoll();
    return;
  }
  setTimeout(() => ensureFallbackPoll(), 3000);
  const es = new EventSource(withToken('/api/chat/stream'));
  es.addEventListener('ping', () => { sseReady = true; lastSseAt = Date.now(); });
  es.addEventListener('snapshot', (e) => {
    sseReady = true; lastSseAt = Date.now();
    const d = JSON.parse(e.data);
    items = d.items || [];
    draft = d.draft || null;
    renderEngine(d.engine);
    renderAll();
  });
  es.addEventListener('item', (e) => {
    sseReady = true; lastSseAt = Date.now();
    const it = JSON.parse(e.data);
    items = items.filter(x => !String(x.id).startsWith('opt-'));
    if (!items.some(x => x.id === it.id)) items.push(it);
    if (items.length > 150) items.shift();
    renderAll();
  });
  es.addEventListener('draft_start', (e) => {
    sseReady = true; lastSseAt = Date.now();
    const d = JSON.parse(e.data);
    draft = { id: d.id, ts: d.ts, source: d.source, text: '', thought: '', tools: [] };
    renderAll();
  });
  es.addEventListener('thought_delta', (e) => {
    lastSseAt = Date.now();
    const d = JSON.parse(e.data);
    if (draft && draft.id === d.id) { draft.thought += d.delta; renderAll(); }
  });
  es.addEventListener('text_delta', (e) => {
    lastSseAt = Date.now();
    const d = JSON.parse(e.data);
    if (draft && draft.id === d.id) { draft.text += d.delta; renderAll(); }
  });
  es.addEventListener('tool_update', (e) => {
    lastSseAt = Date.now();
    const d = JSON.parse(e.data);
    if (draft && draft.id === d.id) {
      const t = d.tool;
      const ex = draft.tools.find(x => x.name === t.name && x.status !== 'completed');
      if (ex) ex.status = t.status;
      else draft.tools.push({ name: t.name || t.title, status: t.status });
      renderAll();
    }
  });
  es.addEventListener('draft_end', () => { lastSseAt = Date.now(); draft = null; renderAll(); });
  es.addEventListener('status', (e) => { lastSseAt = Date.now(); renderEngine(JSON.parse(e.data)); });
  es.addEventListener('usage', (e) => { lastSseAt = Date.now(); renderEngine({ usage: JSON.parse(e.data) }); });
  es.addEventListener('error', () => {
    sseReady = false;
    ensureFallbackPoll();
  });
}
connectSse();
</script>
</body>
</html>`;
