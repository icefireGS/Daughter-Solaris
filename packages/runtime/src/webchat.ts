import { EMOTION_PAGE } from "./emotion-page.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { LlmPort } from "@daughter/llm";
import { converse } from "@daughter/home";
import type { FileSystemPort } from "@daughter/state";

/**
 * 她自己的一个说话的地方。
 *
 * QQ 那条路有风控风险（第三方客户端、新号、频繁重登）。这里不走任何第三方：
 * 浏览器打开 http://127.0.0.1:8787 ，打字，她回。
 *
 * 走的是同一套：她的家、她的 key、她的事件账本。
 * **只是把嘴从 QQ 换成浏览器。**
 *
 * 默认只听回环地址——外面连不进来。
 */

export interface WebChatOptions {
  homeDir: string;
  llm: LlmPort;
  fs: FileSystemPort;
  port?: number;
  /** 只允许这台机器访问（默认 true）。 */
  loopbackOnly?: boolean;
  /** 允许谁跟她说话。默认只有爸（thread 固定为 web:father）。 */
  timezone?: string;
  onSay?: (text: string) => void;
  /**
   * 把她的话交出去。**必须走 runtime 那条统一的通路**——
   * 否则 <动手>、<记下> 这些标记在网页窗里全都不生效。
   */
  respond?: (
    text: string,
    options?: { test?: boolean },
  ) => Promise<{ reply?: string; why?: string }>;
}

export interface WebChatHandle {
  readonly port: number;
  close(): Promise<void>;
}

const PAGE = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>索拉里斯</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font: 16px/1.7 system-ui, sans-serif; background: #0f1115; color: #e6e6e6; }
  #log { max-width: 720px; margin: 0 auto; padding: 24px 16px 120px; }
  .msg { margin: 0 0 14px; white-space: pre-wrap; }
  .me { color: #8ab4f8; text-align: right; }
  .her { color: #e6e6e6; }
  .meta { font-size: 12px; color: #777; }
  #bar { position: fixed; inset: auto 0 0 0; background: #171a21; padding: 12px; display: flex; gap: 8px; }
  #bar input { flex: 1; padding: 10px 12px; border-radius: 10px; border: 1px solid #2c313c; background: #0f1115; color: inherit; font: inherit; }
  #bar button { padding: 10px 18px; border-radius: 10px; border: 0; background: #3b5bdb; color: #fff; font: inherit; cursor: pointer; }
  #bar button:disabled { opacity: .5; cursor: default; }
</style>
</head>
<body>
<div id="log"></div>
<form id="bar">
  <input id="text" autocomplete="off" placeholder="跟她说话…" autofocus>
  <button id="send">说</button>
</form>
<script>
  const log = document.getElementById('log');
  const input = document.getElementById('text');
  const send = document.getElementById('send');

  function add(who, text) {
    const div = document.createElement('div');
    div.className = 'msg ' + who;
    div.textContent = text;
    log.appendChild(div);
    window.scrollTo(0, document.body.scrollHeight);
  }

  document.getElementById('bar').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === '') return;
    input.value = '';
    add('me', text);
    send.disabled = true;

    try {
      const response = await fetch('/say', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      if (data.reply) add('her', data.reply);
      else add('meta', data.why || '（她没说话）');
    } catch (error) {
      add('meta', '连不上她：' + error);
    } finally {
      send.disabled = false;
      input.focus();
    }
  });
</script>
</body>
</html>`;

export async function startWebChat(options: WebChatOptions): Promise<WebChatHandle> {
  const port = options.port ?? 8787;
  const host = options.loopbackOnly === false ? "0.0.0.0" : "127.0.0.1";

  const server = createServer((request, response) => {
    void handle(request, response);
  });

  const readBody = (request: IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      request.on("error", reject);
    });

  const json = (response: ServerResponse, status: number, payload: unknown): void => {
    const body = JSON.stringify(payload);
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(body);
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = request.url ?? "/";

    if (request.method === "GET" && (url === "/" || url.startsWith("/?"))) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(PAGE);
      return;
    }

    // 情绪调试页：本地看她的六维和最近事件（只读）
    if (request.method === "GET" && url === "/emotion") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(EMOTION_PAGE);
      return;
    }

    if (request.method === "GET" && url === "/emotion.json") {
      try {
        const raw = await options.fs.readFile(`${options.homeDir}/emotion.json`);
        const parsed = JSON.parse(raw) as Record<string, unknown>;

        let events: unknown[] = [];
        try {
          const logText = await options.fs.readFile(`${options.homeDir}/log/emotion.ndjson`);
          events = logText
            .split("\n")
            .filter(Boolean)
            .slice(-60)
            .flatMap((line) => {
              try {
                return [JSON.parse(line)];
              } catch {
                return [];
              }
            });
        } catch {
          // 没有事件也照常显示
        }

        json(response, 200, { state: parsed, events });
      } catch {
        json(response, 200, { state: null, events: [] });
      }
      return;
    }

    if (request.method === "POST" && url === "/say") {
      let text = "";
      let isTest = false;
      try {
        const body = await readBody(request);
        const parsed = JSON.parse(body) as { text?: unknown; test?: unknown };
        text = typeof parsed.text === "string" ? parsed.text.trim() : "";
        // 测试消息不进记忆池：只是窗口里试一句
        isTest = parsed.test === true;
      } catch {
        json(response, 400, { why: "看不懂这个请求" });
        return;
      }

      if (text === "") {
        json(response, 400, { why: "空的" });
        return;
      }

      try {
        const answer =
          options.respond === undefined
            ? await converse(options.fs, {
                homeDir: options.homeDir,
                llm: options.llm,
                input: {
                  text,
                  thread: "web:father",
                  person: { name: "爸", relation: "father" },
                  source: "father",
                },
                ...(options.timezone === undefined ? {} : { timezone: options.timezone }),
              }).then((result) => ({ reply: result.reply, silent: result.silent }))
            : await options.respond(text, { test: isTest }).then((result) => ({
                reply: result.reply ?? "",
                silent: result.reply === undefined,
                why: result.why,
              }));

        options.onSay?.(text);

        if (answer.silent) {
          json(response, 200, { why: (answer as { why?: string }).why ?? "她这次没说话" });
          return;
        }

        json(response, 200, { reply: answer.reply });
      } catch (error) {
        json(response, 500, { why: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found");
  };

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  // 传 0 的时候由系统分配，必须读回真正的端口
  const address = server.address();
  const actualPort = typeof address === "object" && address !== null ? address.port : port;

  return {
    port: actualPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
