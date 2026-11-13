import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 她的实时状态页。
 *
 * 只读、只监听 127.0.0.1。数据全部从家里的文件读；
 * 运行时那部分（QQ、群缓冲、待 feel）由插件传进来。
 */

export interface DashboardRuntime {
  qqConnected: boolean;
  pendingQq: number;
  pendingFeel: boolean;
  lastWake: number;
  groups: Array<{ id: string; lines: number; images: number }>;
}

export interface DashboardOptions {
  homeDir: string;
  port: number;
  runtime: () => DashboardRuntime;
}

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

const readText = (path: string): string => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
};

const tailEvents = (homeDir: string, limit: number): Array<Record<string, unknown>> => {
  const path = join(homeDir, "log", "host.ndjson");
  if (!existsSync(path)) return [];
  try {
    const raw = readFileSync(path, "utf8");
    const lines = raw.split("\n").filter(Boolean).slice(-limit);
    return lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

const snapshot = (options: DashboardOptions): Record<string, unknown> => {
  const home = options.homeDir;
  const emotion = (readJson(join(home, "emotion.json")) ?? {}) as Record<string, number>;
  const state = (readJson(join(home, "state.json")) ?? {}) as {
    body?: { stamina?: number; fullness?: number; fatigue?: number };
    mood?: { labels?: string[] };
    doing?: { current?: string };
    needs?: Array<{ what?: string }>;
  };
  const collapse = (readJson(join(home, "memory", "collapse.json")) ?? {}) as {
    value?: number;
    sleepUntil?: number;
    frozenUntil?: number;
  };
  const personality = (readJson(join(home, "personality.json")) ?? {}) as {
    openness?: number;
    conscientiousness?: number;
    extraversion?: number;
    agreeableness?: number;
    neuroticism?: number;
    _derived?: Record<string, number>;
  };
  const runtime = options.runtime();
  const now = Date.now();

  return {
    now,
    emotion: {
      valence: emotion["valence"] ?? 0,
      energy: emotion["energy"] ?? 0,
      anxiety: emotion["anxiety"] ?? 0,
      irritation: emotion["irritation"] ?? 0,
      loneliness: emotion["loneliness"] ?? 0,
      security: emotion["security"] ?? 0,
      baseline: emotion["baseline"] ?? null,
    },
    body: {
      stamina: state.body?.stamina ?? 0,
      fullness: state.body?.fullness ?? 0,
      fatigue: state.body?.fatigue ?? 0,
    },
    collapse: {
      value: collapse.value ?? 0,
      sleeping: (collapse.sleepUntil ?? 0) > now,
      frozenForMin: collapse.frozenUntil !== undefined && collapse.frozenUntil > now
        ? Math.round((collapse.frozenUntil - now) / 60_000)
        : 0,
    },
    mood: state.mood?.labels ?? [],
    doing: state.doing?.current ?? "",
    needs: (state.needs ?? []).map((need) => need.what ?? "").filter(Boolean),
    ocean: {
      openness: personality.openness ?? 0,
      conscientiousness: personality.conscientiousness ?? 0,
      extraversion: personality.extraversion ?? 0,
      agreeableness: personality.agreeableness ?? 0,
      neuroticism: personality.neuroticism ?? 0,
    },
    derived: personality._derived ?? {},
    runtime: {
      ...runtime,
      wakeAgeMin: runtime.lastWake > 0 ? Math.round((now - runtime.lastWake) / 60_000) : null,
      lastTalkMin: (() => {
        const at = Number(readText(join(home, "memory", ".last-inbound")));
        return Number.isFinite(at) && at > 0 ? Math.round((now - at) / 60_000) : null;
      })(),
      lastFeelMin: (() => {
        const at = Number(readText(join(home, "memory", ".last-self-feel")));
        return Number.isFinite(at) && at > 0 ? Math.round((now - at) / 60_000) : null;
      })(),
    },
    events: tailEvents(home, 14).reverse(),
  };
};

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>索拉里斯 · 状态</title>
<style>
  :root { color-scheme: dark; --bg:#0e1420; --card:#16203040; --line:#2a3a55; --text:#dce7f7; --dim:#7f93b3; --blue:#5b9dff; --pink:#e17aa8; --green:#5fd08a; --yellow:#e8c25f; --red:#e06c6c; }
  * { box-sizing:border-box; }
  body { margin:0; background:radial-gradient(circle at 30% 0%, #1b2a45, #0b101a 60%); color:var(--text); font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif; padding:24px; }
  h1 { font-size:20px; margin:0 0 4px; font-weight:600; letter-spacing:.5px; }
  .sub { color:var(--dim); font-size:12px; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:14px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; backdrop-filter:blur(6px); }
  .card h2 { font-size:12px; color:var(--dim); font-weight:500; margin:0 0 10px; letter-spacing:1px; text-transform:uppercase; }
  .bar { display:flex; align-items:center; gap:8px; margin:6px 0; }
  .bar label { width:44px; color:var(--dim); font-size:12px; }
  .track { flex:1; height:8px; border-radius:5px; background:#0a0f18; overflow:hidden; position:relative; }
  .fill { height:100%; border-radius:5px; transition:width .5s ease; }
  .val { width:44px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; color:var(--text); }
  .row { display:flex; justify-content:space-between; padding:4px 0; border-bottom:1px dashed #22314a; font-size:13px; }
  .row:last-child { border-bottom:0; }
  .k { color:var(--dim); }
  .pill { display:inline-block; padding:1px 8px; border-radius:99px; font-size:11px; border:1px solid var(--line); margin-right:6px; }
  .ok { color:var(--green); border-color:#2f5c43; }
  .warn { color:var(--yellow); border-color:#5c4f2f; }
  .bad { color:var(--red); border-color:#5c2f2f; }
  .events { font-size:12px; color:var(--dim); max-height:260px; overflow:auto; }
  .events div { padding:2px 0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .events b { color:var(--text); font-weight:500; }
  .meter { font-size:28px; font-weight:600; }
  .muted { color:var(--dim); font-size:12px; }
</style></head>
<body>
<h1>索拉里斯</h1>
<div class="sub">本地实时状态 · 每 2 秒刷新 · <span id="clock"></span></div>
<div class="grid" id="root"></div>
<script>
const $ = (id) => document.getElementById(id);
const pct = (v) => Math.max(0, Math.min(100, Number(v) * 100));
const fixed = (v) => Number(v).toFixed(2);
const colorFor = (v) => v > .7 ? 'var(--red)' : v > .45 ? 'var(--yellow)' : 'var(--green)';

function bar(label, value, color, display) {
  const shown = display === undefined ? value : display;
  return '<div class="bar"><label>' + label + '</label><div class="track"><div class="fill" style="width:' + pct(value) + '%;background:' + color + '"></div></div><div class="val">' + fixed(shown) + '</div></div>';
}
function row(k, v) { return '<div class="row"><span class="k">' + k + '</span><span>' + v + '</span></div>'; }

function render(s) {
  const e = s.emotion, b = s.body, c = s.collapse, r = s.runtime;
  const mood = (s.mood || []).join('、') || '—';
  const status = [];
  status.push('<span class="pill ' + (r.qqConnected ? 'ok' : 'bad') + '">QQ ' + (r.qqConnected ? '已连接' : '断开') + '</span>');
  if (c.sleeping) status.push('<span class="pill bad">晕厥中</span>');
  if (r.pendingFeel) status.push('<span class="pill warn">待 feel</span>');
  if (r.pendingQq > 0) status.push('<span class="pill warn">排队 ' + r.pendingQq + '</span>');

  $('root').innerHTML = [
    '<div class="card"><h2>情绪六维</h2>' +
      bar('愉悦', (e.valence + 1) / 2, 'var(--blue)', e.valence) +
      bar('精力', e.energy, 'var(--green)') +
      bar('焦虑', e.anxiety, 'var(--red)') +
      bar('烦躁', e.irritation, 'var(--red)') +
      bar('孤独', e.loneliness, 'var(--pink)') +
      bar('安心', e.security, 'var(--green)') +
      '<div class="muted" style="margin-top:8px">心情标签：' + mood + '</div></div>',

    '<div class="card"><h2>现在</h2>' +
      row('手头在做', s.doing || '—') +
      row('想要', (s.needs || []).join('、') || '—') +
      row('身体', '体力 ' + fixed(b.stamina) + ' / 饱腹 ' + fixed(b.fullness) + ' / 疲劳 ' + fixed(b.fatigue)) +
      row('崩溃刻度', '<span class="meter" style="color:' + colorFor(c.value) + '">' + fixed(c.value) + '</span>') +
      (c.frozenForMin ? row('冻结剩余', c.frozenForMin + ' 分钟') : '') +
      '<div style="margin-top:10px">' + status.join('') + '</div></div>',

    '<div class="card"><h2>连接与节奏</h2>' +
      row('距上次有人说话', r.lastTalkMin === null ? '—' : r.lastTalkMin + ' 分钟') +
      row('距上次被叫醒', r.wakeAgeMin === null ? '—' : r.wakeAgeMin + ' 分钟') +
      row('距上次 feel', r.lastFeelMin === null ? '—' : r.lastFeelMin + ' 分钟') +
      row('群缓冲', (r.groups || []).length === 0 ? '空' : r.groups.map(g => g.id + '：' + g.lines + ' 行 / ' + g.images + ' 图').join('；')) +
      '</div>',

    '<div class="card"><h2>人格刻度</h2>' +
      Object.entries(s.ocean).map(([k, v]) => row(k, fixed(v))).join('') +
      (s.derived && Object.keys(s.derived).length ? row('派生', Object.entries(s.derived).map(([k, v]) => k + ' ' + fixed(v)).join(' · ')) : '') +
      '</div>',

    '<div class="card" style="grid-column:span 2"><h2>最近事件</h2><div class="events">' +
      s.events.map(ev => '<div>' + new Date(ev.ts).toLocaleTimeString('zh-CN', { hour12: false }) + ' <b>' + (ev.event || '?') + '</b> ' +
        (ev.what ? ev.what + ' ' : '') + (ev.topic ? '「' + ev.topic + '」 ' : '') + (ev.query ? '「' + ev.query + '」 ' : '') + '</div>').join('') +
      '</div></div>',
  ].join('');

  $('clock').textContent = new Date(s.now).toLocaleTimeString('zh-CN', { hour12: false });
}

async function tick() {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    render(await res.json());
  } catch (error) {
    $('root').innerHTML = '<div class="card">连不上她家里的状态服务。</div>';
  }
}
tick();
setInterval(tick, 2000);
</script>
</body></html>`;

export function startDashboard(options: DashboardOptions): { stop: () => void; port: number } {
  const server: Server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/" || url.startsWith("/?")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(PAGE);
      return;
    }
    if (url === "/api/status") {
      try {
        const body = JSON.stringify(snapshot(options));
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(body);
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error).slice(0, 200) }));
      }
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });

  server.on("error", () => {
    // 端口占用就算了，不影响她
  });
  server.listen(options.port, "127.0.0.1");

  return {
    port: options.port,
    stop: () => {
      server.close();
    },
  };
}
