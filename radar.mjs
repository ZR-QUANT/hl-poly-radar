#!/usr/bin/env node
/**
 * radar.mjs — HL-POLY-RADAR v2.0 // Institutional Quant Execution & Carry Terminal
 *
 * Modes:
 *   node radar.mjs                Single live scan printed as ANSI quant table
 *   node radar.mjs --watch 5      Continuous live terminal TUI (refreshes every 5s)
 *   node radar.mjs --web          Launches dark-mode institutional Web Terminal on http://127.0.0.1:8788
 */
import { createServer } from "node:http";
import {
  fetchHyperliquidLive,
  fetchPolymarketLive,
  buildHyperliquidOrderAction,
} from "./src/scanner.mjs";
import { fetchHyperliquidL2 } from "./src/orderbook.mjs";
import { PaperDesk } from "./src/paper.mjs";
import { formatAlertMessage } from "./src/telegram.mjs";

const args = process.argv.slice(2);
const isWeb = args.includes("--web");
const watchIdx = args.indexOf("--watch");
const watchSec = watchIdx !== -1 ? Math.max(2, Number(args[watchIdx + 1] || 5)) : 0;

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  magenta: "\x1b[35m",
};

function fmtUsd(n) {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function pad(str, len, right = false) {
  const s = String(str);
  if (s.length >= len) return s.slice(0, len);
  return right ? " ".repeat(len - s.length) + s : s + " ".repeat(len - s.length);
}

function renderCli(hl, poly) {
  const lines = [];
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";
  lines.push(
    `${C.bold}${C.cyan}╔══════════════════════════════════════════════════════════════════════════════════════════╗${C.reset}`
  );
  lines.push(
    `${C.bold}${C.cyan}║  HL-POLY-RADAR v2.0 // Dual-Venue Carry, L2 Slippage, Risk Engine & Polymarket Scanner   ║${C.reset}`
  );
  lines.push(
    `${C.bold}${C.cyan}╚══════════════════════════════════════════════════════════════════════════════════════════╝${C.reset}`
  );
  lines.push(
    `${C.dim}Timestamp: ${ts} | Auth: ApproveAgent (Zero Withdrawal) | Dependencies: 0 npm packages${C.reset}\n`
  );

  lines.push(
    `${C.bold}[1] HYPERLIQUID L1 PERPS — TOP FUNDING CARRY & BASIS DISLOCATIONS (${
      hl.ok ? `${C.green}LIVE · ${hl.markets.length} Active Perps${C.reset}` : `${C.red}ERR: ${hl.error}${C.reset}`
    }${C.bold})${C.reset}`
  );
  lines.push(
    `${C.dim}SYMBOL     MARK PX      FUND APR     BASIS(bps)  IMPACT(bps)  OPEN INTEREST  24H TURNOVER  SIGNAL${C.reset}`
  );
  lines.push(`${C.dim}${"─".repeat(98)}${C.reset}`);

  for (const m of hl.markets.slice(0, 14)) {
    const aprStr = `${m.fundingAprPct >= 0 ? "+" : ""}${m.fundingAprPct.toFixed(1)}%`;
    const aprCol =
      m.fundingAprPct >= 25 ? C.green : m.fundingAprPct <= -25 ? C.red : C.reset;
    const basisStr = `${m.basisBps >= 0 ? "+" : ""}${m.basisBps.toFixed(1)}`;
    const impStr = m.impactSpreadBps !== null ? m.impactSpreadBps.toFixed(1) : "  - ";
    const sigCol =
      m.signal === "SHORT_CARRY"
        ? C.yellow
        : m.signal === "LONG_SQUEEZE"
        ? C.magenta
        : m.signal === "MM_SPREAD"
        ? C.cyan
        : C.dim;

    lines.push(
      `${C.bold}${pad(m.symbol, 9)}${C.reset}  ` +
        `${pad(m.markPx < 1 ? m.markPx.toPrecision(4) : m.markPx.toFixed(2), 11, true)}  ` +
        `${aprCol}${pad(aprStr, 11, true)}${C.reset}  ` +
        `${pad(basisStr, 10, true)}  ` +
        `${pad(impStr, 11, true)}  ` +
        `${pad(fmtUsd(m.oiUsd), 13, true)}  ` +
        `${pad(m.turnoverRatio.toFixed(2) + "x", 12, true)}  ` +
        `${sigCol}${m.signal}${C.reset}`
    );
  }

  lines.push("");
  lines.push(
    `${C.bold}[2] POLYMARKET CLOB — PASSIVE MAKER SPREAD & BOOK SKEW (${
      poly.ok
        ? `${C.green}LIVE · ${poly.markets.length} Liquid Events${C.reset}`
        : `${C.yellow}STANDBY: ${poly.error}${C.reset}`
    }${C.bold})${C.reset}`
  );
  if (poly.ok && poly.markets.length > 0) {
    lines.push(
      `${C.dim}YES BID/ASK     SPREAD(c)   24H VOL     REGIME              MARKET${C.reset}`
    );
    lines.push(`${C.dim}${"─".repeat(98)}${C.reset}`);
    for (const p of poly.markets.slice(0, 8)) {
      const ba =
        p.yesBid !== null && p.yesAsk !== null
          ? `${p.yesBid.toFixed(2)}/${p.yesAsk.toFixed(2)}`
          : `mid ${p.yesMid.toFixed(2)}`;
      const sp = p.spreadCents !== null ? `${p.spreadCents.toFixed(1)}c` : " - ";
      lines.push(
        `${pad(ba, 14)}  ${C.cyan}${pad(sp, 9, true)}${C.reset}   ${pad(
          fmtUsd(p.volume24hUsd),
          9,
          true
        )}   ${pad(p.regime, 18)}  ${p.question.slice(0, 40)}`
      );
    }
  }
  return lines.join("\n");
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 64_000) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/* ================= Institutional v2.0 Dark-Mode Web Terminal ================= */
const WEB_HTML = `<!DOCTYPE html>
<html lang="en" translate="no">
<head>
<meta charset="UTF-8">
<meta name="google" content="notranslate">
<title>HL-POLY-RADAR v2.0 // Institutional Quant Execution Terminal</title>
<style>
  :root {
    --bg:#04060b; --card:rgba(11,16,28,0.88); --card2:rgba(15,21,36,0.92);
    --line:rgba(62,84,126,0.34); --txt:#edf2fb; --sub:#7f8eae; --muted:#4b5878;
    --grn:#0fe394; --red:#ff4b63; --amb:#f7b955; --cyn:#00d4ff; --pur:#a78bfa;
  }
  * { box-sizing:border-box; margin:0; padding:0; }
  body {
    background:
      radial-gradient(960px 440px at 12% -10%, rgba(0,212,255,0.12), transparent 58%),
      radial-gradient(840px 400px at 88% -8%, rgba(15,227,148,0.09), transparent 58%),
      linear-gradient(rgba(62,84,126,0.065) 1px, transparent 1px),
      linear-gradient(90deg, rgba(62,84,126,0.065) 1px, transparent 1px),
      var(--bg);
    background-size: 100% 100%, 100% 100%, 28px 28px, 28px 28px, 100% 100%;
    color:var(--txt);
    font-family:"JetBrains Mono","Cascadia Code",Consolas,monospace;
    padding:12px 16px;
    font-size:11.5px;
  }
  .shell { max-width:1620px; margin:0 auto; }

  /* Command Bar */
  .top {
    display:flex; justify-content:space-between; align-items:center;
    background:linear-gradient(180deg, rgba(16,23,40,0.94), rgba(9,13,24,0.94));
    border:1px solid var(--line); border-top:1px solid rgba(0,212,255,0.45);
    border-radius:9px; padding:10px 15px; margin-bottom:10px;
    box-shadow:0 10px 30px rgba(0,0,0,0.5);
  }
  .brand-row { display:flex; align-items:center; gap:10px; }
  .logo {
    width:30px; height:30px; border-radius:7px;
    background:linear-gradient(135deg, rgba(0,212,255,0.24), rgba(15,227,148,0.18));
    border:1px solid rgba(0,212,255,0.5); display:flex; align-items:center; justify-content:center;
    color:var(--cyn); font-size:14px; font-weight:800; box-shadow:0 0 18px rgba(0,212,255,0.2);
  }
  .brand { font-size:14.5px; font-weight:800; letter-spacing:0.08em; color:#fff; }
  .brand span { color:var(--cyn); }
  .sub { font-size:10px; color:var(--sub); margin-top:2px; }
  .chips { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .chip { font-size:10px; padding:4px 9px; border-radius:5px; background:rgba(13,19,34,0.95); border:1px solid var(--line); color:var(--sub); }
  .chip b { color:#fff; }
  .chip.guard { border-color:rgba(15,227,148,0.35); color:var(--grn); background:rgba(15,227,148,0.08); }
  .live { display:flex; align-items:center; gap:6px; font-size:10.5px; font-weight:800; padding:4px 10px; border-radius:5px; background:rgba(15,227,148,0.12); color:var(--grn); border:1px solid rgba(15,227,148,0.4); }
  .dot { width:7px; height:7px; border-radius:50%; background:var(--grn); box-shadow:0 0 10px var(--grn); animation:pulse 1.5s infinite; }
  @keyframes pulse { 0%,100%{opacity:1;} 50%{opacity:0.35;} }

  /* KPI Strip */
  .kpis { display:grid; grid-template-columns:repeat(5,1fr); gap:9px; margin-bottom:10px; }
  .kpi { position:relative; overflow:hidden; background:var(--card); border:1px solid var(--line); border-radius:8px; padding:9px 12px; }
  .kpi::before { content:""; position:absolute; top:0; left:0; right:0; height:2px; background:var(--ac,var(--cyn)); }
  .kpi .k { font-size:9.5px; color:var(--sub); text-transform:uppercase; letter-spacing:0.07em; display:flex; justify-content:space-between; }
  .kpi .v { font-size:18px; font-weight:800; margin-top:4px; }
  .kpi .m { font-size:9.5px; color:var(--sub); margin-top:2px; }

  /* Visual Chart Strip */
  .charts { display:grid; grid-template-columns:1.45fr 1fr; gap:10px; margin-bottom:10px; }
  .chart-card { background:var(--card); border:1px solid var(--line); border-radius:9px; padding:10px 13px; }
  .ch-hd { display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; font-size:10.5px; font-weight:700; color:#dce6fa; letter-spacing:0.05em; }
  .ch-hd span.r { font-size:10px; color:var(--sub); font-weight:400; }
  canvas { width:100%; height:112px; display:block; }

  /* Main Split Grid */
  .grid { display:grid; grid-template-columns:1.45fr 1fr; gap:10px; align-items:start; }
  .col { display:flex; flex-direction:column; gap:10px; }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:9px; padding:11px 13px; box-shadow:0 10px 26px rgba(0,0,0,0.34); }
  .phd { display:flex; justify-content:space-between; align-items:center; padding-bottom:8px; margin-bottom:8px; border-bottom:1px solid var(--line); }
  .ptitle { display:flex; align-items:center; gap:7px; font-size:11.5px; font-weight:800; color:#fff; letter-spacing:0.05em; }
  .badge { font-size:9px; padding:2px 6px; border-radius:4px; background:rgba(0,212,255,0.12); color:var(--cyn); border:1px solid rgba(0,212,255,0.3); }
  .badge.grn { background:rgba(15,227,148,0.12); color:var(--grn); border-color:rgba(15,227,148,0.32); }
  .badge.pur { background:rgba(167,139,250,0.12); color:var(--pur); border-color:rgba(167,139,250,0.32); }

  .tabs { display:flex; gap:5px; }
  .tbtn { background:rgba(14,20,35,0.85); color:var(--sub); border:1px solid var(--line); border-radius:4px; padding:3px 7px; font-size:9.5px; font-family:inherit; cursor:pointer; }
  .tbtn.active, .tbtn:hover { color:#fff; border-color:var(--cyn); background:rgba(0,212,255,0.13); }

  /* Scanner Table */
  table { width:100%; border-collapse:collapse; }
  th { text-align:right; color:var(--sub); font-size:9.5px; font-weight:600; letter-spacing:0.05em; padding:5px 5px; border-bottom:1px solid var(--line); }
  th:first-child, td:first-child { text-align:left; }
  td { text-align:right; padding:6px 5px; border-bottom:1px solid rgba(62,84,126,0.17); white-space:nowrap; }
  tbody tr { cursor:pointer; transition:background 0.12s; }
  tbody tr:hover { background:rgba(0,212,255,0.06); }
  tbody tr.selected { background:rgba(0,212,255,0.11); outline:1px solid rgba(0,212,255,0.3); }
  .sym { font-weight:800; color:#fff; }
  .lev { font-size:9px; color:var(--sub); background:rgba(75,88,120,0.25); padding:1px 4px; border-radius:3px; margin-left:4px; }
  .pos { color:var(--grn); } .neg { color:var(--red); } .cyn { color:var(--cyn); } .amb { color:var(--amb); }

  .apr-cell { display:flex; align-items:center; justify-content:flex-end; gap:6px; }
  .track { width:48px; height:5px; background:rgba(75,88,120,0.26); border-radius:3px; overflow:hidden; }
  .fill { height:100%; border-radius:3px; display:block; }
  .fill.pos { background:linear-gradient(90deg, rgba(15,227,148,0.45), var(--grn)); }
  .fill.neg { background:linear-gradient(90deg, var(--red), rgba(255,75,99,0.45)); }

  .tag { display:inline-block; padding:2px 5px; border-radius:3px; font-size:9px; font-weight:700; border:1px solid transparent; }
  .tag.SHORT_CARRY { background:rgba(247,185,85,0.13); color:var(--amb); border-color:rgba(247,185,85,0.3); }
  .tag.LONG_SQUEEZE { background:rgba(255,75,99,0.13); color:var(--red); border-color:rgba(255,75,99,0.3); }
  .tag.MM_SPREAD { background:rgba(0,212,255,0.12); color:var(--cyn); border-color:rgba(0,212,255,0.3); }
  .tag.HIGH_POS_FUND,.tag.HIGH_NEG_FUND { background:rgba(15,227,148,0.12); color:var(--grn); border-color:rgba(15,227,148,0.3); }
  .tag.NORMAL { background:rgba(75,88,120,0.2); color:var(--sub); }

  /* L2 Orderbook Ladder */
  .ob-meta { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; margin-bottom:7px; }
  .ob-stat { background:rgba(8,12,22,0.85); border:1px solid rgba(62,84,126,0.25); border-radius:5px; padding:5px 8px; }
  .ob-stat .ok { font-size:9px; color:var(--sub); text-transform:uppercase; }
  .ob-stat .ov { font-size:11.5px; font-weight:700; margin-top:2px; }
  .ladder { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
  .side-hd { display:flex; justify-content:space-between; font-size:9px; color:var(--sub); padding:0 4px 4px; border-bottom:1px solid rgba(62,84,126,0.22); }
  .lv { position:relative; display:flex; justify-content:space-between; padding:3px 5px; font-size:10.5px; margin-top:2px; border-radius:3px; overflow:hidden; }
  .lv .bg { position:absolute; top:0; bottom:0; right:0; opacity:0.17; pointer-events:none; }
  .lv.bid .bg { background:var(--grn); }
  .lv.ask .bg { background:var(--red); left:0; right:auto; }
  .lv span { position:relative; z-index:1; }

  /* Quick Paper Execution Controls */
  .exec-bar { display:flex; gap:6px; align-items:center; padding-top:7px; border-top:1px solid var(--line); }
  .btn { flex:1; border:none; border-radius:5px; padding:6px 8px; font-family:inherit; font-size:10.5px; font-weight:800; cursor:pointer; letter-spacing:0.04em; }
  .btn.long { background:rgba(15,227,148,0.16); color:var(--grn); border:1px solid rgba(15,227,148,0.42); }
  .btn.long:hover { background:rgba(15,227,148,0.26); }
  .btn.short { background:rgba(255,75,99,0.16); color:var(--red); border:1px solid rgba(255,75,99,0.42); }
  .btn.short:hover { background:rgba(255,75,99,0.26); }
  .sz-input { width:84px; background:#070b14; color:#fff; border:1px solid var(--line); border-radius:5px; padding:5px 7px; font-family:inherit; font-size:10.5px; text-align:right; }

  /* Risk & Paper Desk Panel */
  .risk-pills { display:flex; gap:5px; flex-wrap:wrap; margin-bottom:7px; }
  .rpill { font-size:9px; padding:2px 6px; border-radius:4px; background:rgba(8,12,22,0.9); border:1px solid rgba(62,84,126,0.3); color:var(--sub); }
  .rpill b { color:var(--txt); }
  .pos-item { display:flex; justify-content:space-between; align-items:center; background:rgba(9,13,24,0.8); border:1px solid rgba(62,84,126,0.25); border-radius:5px; padding:6px 8px; margin-bottom:5px; font-size:10.5px; }
  .xbtn { background:rgba(255,75,99,0.15); color:var(--red); border:1px solid rgba(255,75,99,0.35); border-radius:4px; padding:2px 6px; font-size:9px; font-family:inherit; cursor:pointer; }
  .audit { max-height:110px; overflow-y:auto; margin-top:6px; border-top:1px solid rgba(62,84,126,0.22); padding-top:5px; }
  .alog { font-size:9.5px; color:var(--sub); padding:2.5px 0; display:flex; justify-content:space-between; gap:6px; }
  .alog .st-ok { color:var(--grn); font-weight:700; }
  .alog .st-blk { color:var(--red); font-weight:700; }
  pre.code { background:#050811; border:1px solid rgba(0,212,255,0.22); border-radius:6px; padding:8px 10px; font-size:10px; line-height:1.45; color:#9ec5fe; overflow-x:auto; white-space:pre-wrap; }
  .hidden { display:none; }
  @media (max-width:1180px) { .grid,.charts { grid-template-columns:1fr; } .kpis { grid-template-columns:repeat(2,1fr); } }
</style>
</head>
<body>
<div class="shell">
  <div class="top">
    <div class="brand-row">
      <div class="logo">⚡</div>
      <div>
        <div class="brand">HL-POLY-RADAR <span>v2.0 // INSTITUTIONAL QUANT TERMINAL</span></div>
        <div class="sub">Hyperliquid L1 (Live L2 Depth · ApproveAgent · Builder Code) × Polymarket CLOB · Pre-Trade Circuit Breaker &amp; Paper Desk</div>
      </div>
    </div>
    <div class="chips">
      <div class="chip">DEPS: <b class="pos">0 NPM</b></div>
      <div class="chip guard" id="guardChip">BREAKER: ARMED (-3.0% DD)</div>
      <div class="chip">RPC: <b id="latLabel">-- ms</b></div>
      <div class="chip">UTC: <b id="tsLabel">--:--:--</b></div>
      <div class="live"><span class="dot"></span><span id="statusPill">SYNCING...</span></div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi" style="--ac:var(--cyn)">
      <div class="k"><span>HL L1 Perps</span><span>LIVE</span></div>
      <div class="v" id="kCount">--</div>
      <div class="m" id="kTotalOi">Total OI: --</div>
    </div>
    <div class="kpi" style="--ac:var(--grn)">
      <div class="k"><span>Peak Positive Carry</span><span>APR</span></div>
      <div class="v pos" id="kMaxPos">--</div>
      <div class="m" id="kMaxPosSub">Hourly funding</div>
    </div>
    <div class="kpi" style="--ac:var(--red)">
      <div class="k"><span>Deepest Squeeze</span><span>APR</span></div>
      <div class="v neg" id="kMaxNeg">--</div>
      <div class="m" id="kMaxNegSub">Mark-Oracle basis</div>
    </div>
    <div class="kpi" style="--ac:var(--amb)">
      <div class="k"><span>Max Maker Impact</span><span>ALO</span></div>
      <div class="v amb" id="kSpread">--</div>
      <div class="m" id="kSpreadSub">24h Vol/OI velocity</div>
    </div>
    <div class="kpi" style="--ac:var(--pur)">
      <div class="k"><span>Paper Desk Equity</span><span id="kPosCount">0 POS</span></div>
      <div class="v" style="color:var(--pur)" id="kEquity">$10,000.00</div>
      <div class="m" id="kPnlSub">Daily PnL: $0.00 (0.00%)</div>
    </div>
  </div>

  <div class="charts">
    <div class="chart-card">
      <div class="ch-hd"><span>FUNDING CARRY APR SPECTRUM (TOP 14 EXTREME DISLOCATIONS)</span><span class="r">Click any row below to inspect L2 Book</span></div>
      <canvas id="aprCanvas"></canvas>
    </div>
    <div class="chart-card">
      <div class="ch-hd"><span id="depthTitle">L2 CUMULATIVE ORDERBOOK DEPTH · BTC-PERP</span><span class="r" id="depthSub">Live Hyperliquid l2Book</span></div>
      <canvas id="depthCanvas"></canvas>
    </div>
  </div>

  <div class="grid">
    <div class="panel">
      <div class="phd">
        <div class="ptitle">HYPERLIQUID L1 · CARRY &amp; BASIS MATRIX <span class="badge">CLICK ROW FOR L2</span></div>
        <div class="tabs">
          <button class="tbtn active" data-f="ALL">ALL</button>
          <button class="tbtn" data-f="LONG_SQUEEZE">SQUEEZE</button>
          <button class="tbtn" data-f="SHORT_CARRY">CARRY</button>
          <button class="tbtn" data-f="MM_SPREAD">MM SPREAD</button>
        </div>
      </div>
      <table>
        <thead>
          <tr><th>ASSET</th><th>MARK PX</th><th>FUNDING APR</th><th>BASIS</th><th>IMPACT</th><th>OPEN INT</th><th>VOL/OI</th><th>SIGNAL</th></tr>
        </thead>
        <tbody id="hlBody"></tbody>
      </table>
    </div>

    <div class="col">
      <!-- Live L2 Book + Paper Order Ticket -->
      <div class="panel">
        <div class="phd">
          <div class="ptitle">LIVE L2 BOOK &amp; SLIPPAGE <span class="badge grn" id="selCoinBadge">BTC-PERP</span></div>
          <span style="font-size:9.5px;color:var(--sub);" id="bookTimeLabel">l2Book live</span>
        </div>
        <div class="ob-meta">
          <div class="ob-stat"><div class="ok">Top Spread</div><div class="ov cyn" id="obSpread">-- bps</div></div>
          <div class="ob-stat"><div class="ok">Book Imbalance</div><div class="ov" id="obImb">--%</div></div>
          <div class="ob-stat"><div class="ok">$25K Sweep Slip</div><div class="ov amb" id="obSlip">-- / -- bps</div></div>
        </div>
        <div class="ladder">
          <div>
            <div class="side-hd"><span>BID PX</span><span>SIZE (USD)</span></div>
            <div id="obBids"></div>
          </div>
          <div>
            <div class="side-hd"><span>ASK PX</span><span>SIZE (USD)</span></div>
            <div id="obAsks"></div>
          </div>
        </div>
        <div class="exec-bar">
          <input class="sz-input" id="orderUsd" type="number" value="1000" min="100" max="5000" step="250" title="Order Notional USD">
          <button class="btn long" id="btnLong">BUY LONG (ALO PAPER)</button>
          <button class="btn short" id="btnShort">SELL SHORT (ALO PAPER)</button>
        </div>
      </div>

      <!-- Tabbed Pro Console: Paper Desk + Polymarket + Wire/TG -->
      <div class="panel">
        <div class="phd">
          <div class="ptitle">EXECUTION CONSOLE</div>
          <div class="tabs">
            <button class="tbtn active" data-tab="desk">PAPER &amp; RISK</button>
            <button class="tbtn" data-tab="poly">POLYMARKET</button>
            <button class="tbtn" data-tab="wire">WIRE &amp; TG</button>
          </div>
        </div>

        <div id="tab-desk">
          <div class="risk-pills">
            <span class="rpill">MAX ORDER: <b>$2,500</b></span>
            <span class="rpill">MAX EXPOSURE: <b>$7,500</b></span>
            <span class="rpill">SLIP CAP: <b>35 bps</b></span>
            <span class="rpill">MODE: <b class="pos">ALO POST-ONLY</b></span>
          </div>
          <div id="posList"><div style="color:var(--sub);font-size:10px;padding:6px 0;">No active paper positions. Click BUY/SELL above to test Risk Engine &amp; MtM PnL.</div></div>
          <div class="audit" id="auditList"></div>
        </div>

        <div id="tab-poly" class="hidden">
          <div id="polyList" style="font-size:10.5px;color:var(--sub);">Loading Polymarket CLOB scanner...</div>
        </div>

        <div id="tab-wire" class="hidden">
          <div style="font-size:9.5px;color:var(--sub);margin-bottom:5px;">LIVE APPROVE-AGENT + BUILDER CODE PAYLOAD (ZERO WITHDRAWAL SCOPE):</div>
          <pre class="code" id="wireCode">Loading payload...</pre>
          <div style="font-size:9.5px;color:var(--sub);margin:7px 0 4px;">TELEGRAM ANOMALY ALERT PREVIEW:</div>
          <pre class="code" id="tgCode" style="color:#86efac;">Loading alert preview...</pre>
        </div>
      </div>
    </div>
  </div>
</div>

<script>
let activeFilter = 'ALL';
let selectedCoin = 'BTC';
let lastMarkets = [];
let lastBook = null;

function esc(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtUsd(n){
  if (!Number.isFinite(n)) return '--';
  if (Math.abs(n) >= 1e9) return '$' + (n/1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6) return '$' + (n/1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return '$' + (n/1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(0);
}
function fmtPx(p){ if (!Number.isFinite(p)) return '--'; return p < 1 ? p.toPrecision(4) : (p < 100 ? p.toFixed(3) : p.toFixed(2)); }

document.querySelectorAll('[data-f]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-f]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeFilter = btn.dataset.f;
    renderTable(lastMarkets);
  });
});

document.querySelectorAll('[data-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    ['desk','poly','wire'].forEach(id => {
      document.getElementById('tab-' + id).classList.toggle('hidden', id !== btn.dataset.tab);
    });
  });
});

function drawAprChart(ms) {
  const canvas = document.getElementById('aprCanvas');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 640;
  const h = canvas.clientHeight || 112;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const pos = [...ms].filter(m => m.fundingAprPct > 0).sort((a,b) => b.fundingAprPct - a.fundingAprPct).slice(0, 5);
  const neg = [...ms].filter(m => m.fundingAprPct < 0).sort((a,b) => a.fundingAprPct - b.fundingAprPct).slice(0, 9);
  const items = [...pos, ...neg];
  if (!items.length) return;

  const maxAbs = Math.max(80, ...items.map(x => Math.abs(x.fundingAprPct)));
  const midY = h * 0.54;
  ctx.strokeStyle = 'rgba(127,142,174,0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(8, midY); ctx.lineTo(w - 8, midY); ctx.stroke();

  const slot = (w - 20) / items.length;
  const bw = Math.max(12, slot * 0.58);

  items.forEach((m, i) => {
    const x = 10 + i * slot + (slot - bw) / 2;
    const ratio = Math.min(1, Math.abs(m.fundingAprPct) / maxAbs);
    const barH = Math.max(5, ratio * (h * 0.37));
    const isPos = m.fundingAprPct >= 0;
    const y = isPos ? (midY - barH) : midY;

    const grad = ctx.createLinearGradient(0, y, 0, y + barH);
    if (isPos) {
      grad.addColorStop(0, '#0fe394');
      grad.addColorStop(1, 'rgba(15,227,148,0.2)');
    } else {
      grad.addColorStop(0, 'rgba(255,75,99,0.28)');
      grad.addColorStop(1, '#ff4b63');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, bw, barH);

    ctx.fillStyle = '#dce6fa';
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(m.symbol.slice(0, 5), x + bw / 2, isPos ? midY + 11 : midY - 4);

    ctx.fillStyle = isPos ? '#0fe394' : '#ff4b63';
    ctx.font = '600 8.5px monospace';
    const lbl = (isPos ? '+' : '') + Math.round(m.fundingAprPct) + '%';
    ctx.fillText(lbl, x + bw / 2, isPos ? Math.max(9, y - 3) : Math.min(h - 3, y + barH + 9));
  });
}

function drawDepthChart(book) {
  const canvas = document.getElementById('depthCanvas');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 440;
  const h = canvas.clientHeight || 112;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  if (!book || !book.bids.length || !book.asks.length) {
    ctx.fillStyle = '#7f8eae';
    ctx.font = '11px monospace';
    ctx.fillText('Loading live L2 depth...', 16, h / 2);
    return;
  }

  const bids = book.bids.slice(0, 10);
  const asks = book.asks.slice(0, 10);
  const maxCum = Math.max(1, bids[bids.length - 1].cumUsd, asks[asks.length - 1].cumUsd);
  const midX = w / 2;
  const padB = 18;
  const plotH = h - padB - 10;

  // Bids (left, green stepped area)
  ctx.beginPath();
  ctx.moveTo(midX - 4, h - padB);
  bids.forEach((lv, i) => {
    const x = midX - 4 - ((i + 1) / bids.length) * (midX - 14);
    const y = h - padB - (lv.cumUsd / maxCum) * plotH;
    ctx.lineTo(x, y);
  });
  ctx.lineTo(10, h - padB);
  ctx.closePath();
  const gB = ctx.createLinearGradient(0, 10, 0, h - padB);
  gB.addColorStop(0, 'rgba(15,227,148,0.42)');
  gB.addColorStop(1, 'rgba(15,227,148,0.03)');
  ctx.fillStyle = gB;
  ctx.fill();
  ctx.strokeStyle = '#0fe394';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Asks (right, red stepped area)
  ctx.beginPath();
  ctx.moveTo(midX + 4, h - padB);
  asks.forEach((lv, i) => {
    const x = midX + 4 + ((i + 1) / asks.length) * (midX - 14);
    const y = h - padB - (lv.cumUsd / maxCum) * plotH;
    ctx.lineTo(x, y);
  });
  ctx.lineTo(w - 10, h - padB);
  ctx.closePath();
  const gA = ctx.createLinearGradient(0, 10, 0, h - padB);
  gA.addColorStop(0, 'rgba(255,75,99,0.42)');
  gA.addColorStop(1, 'rgba(255,75,99,0.03)');
  ctx.fillStyle = gA;
  ctx.fill();
  ctx.strokeStyle = '#ff4b63';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Midline + Labels
  ctx.strokeStyle = 'rgba(0,212,255,0.45)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(midX, 8); ctx.lineTo(midX, h - padB); ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#00d4ff';
  ctx.font = '700 9.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('MID $' + fmtPx(book.midPx), midX, h - 4);
  ctx.fillStyle = '#0fe394'; ctx.textAlign = 'left';
  ctx.fillText('BIDS ' + fmtUsd(book.cumBidUsd), 10, h - 4);
  ctx.fillStyle = '#ff4b63'; ctx.textAlign = 'right';
  ctx.fillText('ASKS ' + fmtUsd(book.cumAskUsd), w - 10, h - 4);
}

function renderTable(ms) {
  const list = activeFilter === 'ALL' ? ms : ms.filter(m => m.signal === activeFilter);
  const maxAbs = Math.max(100, ...ms.slice(0, 14).map(m => Math.abs(m.fundingAprPct)));
  const tb = document.getElementById('hlBody');
  tb.innerHTML = list.slice(0, 14).map(m => {
    const pos = m.fundingAprPct >= 0;
    const cls = pos ? 'pos' : 'neg';
    const pct = Math.min(100, Math.max(7, (Math.abs(m.fundingAprPct) / maxAbs) * 100));
    const sel = m.symbol === selectedCoin ? ' class="selected"' : '';
    return '<tr data-coin="' + esc(m.symbol) + '"' + sel + '>' +
      '<td><span class="sym">' + esc(m.symbol) + '</span><span class="lev">' + m.maxLeverage + 'x</span></td>' +
      '<td>$' + fmtPx(m.markPx) + '</td>' +
      '<td><div class="apr-cell"><span class="' + cls + '" style="font-weight:700;">' + (pos ? '+' : '') + m.fundingAprPct.toFixed(1) + '%</span><span class="track"><span class="fill ' + cls + '" style="width:' + pct.toFixed(0) + '%"></span></span></div></td>' +
      '<td class="' + (m.basisBps >= 0 ? 'pos' : 'neg') + '">' + (m.basisBps >= 0 ? '+' : '') + m.basisBps.toFixed(1) + '</td>' +
      '<td class="cyn">' + (m.impactSpreadBps !== null ? m.impactSpreadBps.toFixed(1) : '-') + '</td>' +
      '<td>' + fmtUsd(m.oiUsd) + '</td>' +
      '<td>' + m.turnoverRatio.toFixed(2) + 'x</td>' +
      '<td><span class="tag ' + m.signal + '">' + m.signal + '</span></td>' +
    '</tr>';
  }).join('');

  tb.querySelectorAll('tr[data-coin]').forEach(tr => {
    tr.addEventListener('click', () => {
      selectedCoin = tr.dataset.coin;
      renderTable(lastMarkets);
      loadBook(selectedCoin);
    });
  });
}

async function loadBook(coin) {
  document.getElementById('selCoinBadge').textContent = coin + '-PERP';
  document.getElementById('depthTitle').textContent = 'L2 CUMULATIVE ORDERBOOK DEPTH · ' + coin + '-PERP';
  try {
    const r = await fetch('/api/book?coin=' + encodeURIComponent(coin));
    const d = await r.json();
    if (!d.ok || !d.book) return;
    lastBook = d.book;
    drawDepthChart(d.book);
    document.getElementById('obSpread').textContent = d.book.spreadBps !== null ? d.book.spreadBps.toFixed(2) + ' bps' : '--';
    const imb = d.book.imbalancePct;
    const imbEl = document.getElementById('obImb');
    imbEl.textContent = (imb >= 0 ? '+' : '') + imb.toFixed(1) + '% ' + (imb >= 0 ? 'BID' : 'ASK');
    imbEl.className = 'ov ' + (imb >= 0 ? 'pos' : 'neg');
    const bS = d.book.buySlippageBps !== null ? d.book.buySlippageBps.toFixed(1) : '-';
    const sS = d.book.sellSlippageBps !== null ? d.book.sellSlippageBps.toFixed(1) : '-';
    document.getElementById('obSlip').textContent = bS + ' / ' + sS + ' bps';
    document.getElementById('depthSub').textContent = 'Spread ' + (d.book.spreadBps !== null ? d.book.spreadBps.toFixed(2) : '--') + ' bps · Imb ' + (imb >= 0 ? '+' : '') + imb.toFixed(0) + '%';

    const maxBid = Math.max(1, ...d.book.bids.slice(0, 6).map(x => x.usd));
    const maxAsk = Math.max(1, ...d.book.asks.slice(0, 6).map(x => x.usd));
    document.getElementById('obBids').innerHTML = d.book.bids.slice(0, 6).map(lv =>
      '<div class="lv bid"><div class="bg" style="width:' + Math.min(100, (lv.usd/maxBid)*100).toFixed(0) + '%"></div><span class="pos">$' + fmtPx(lv.px) + '</span><span>' + fmtUsd(lv.usd) + '</span></div>'
    ).join('');
    document.getElementById('obAsks').innerHTML = d.book.asks.slice(0, 6).map(lv =>
      '<div class="lv ask"><div class="bg" style="width:' + Math.min(100, (lv.usd/maxAsk)*100).toFixed(0) + '%"></div><span class="neg">$' + fmtPx(lv.px) + '</span><span>' + fmtUsd(lv.usd) + '</span></div>'
    ).join('');
  } catch {}
}

function renderPaper(desk) {
  if (!desk) return;
  document.getElementById('kEquity').textContent = '$' + desk.equityUsd.toFixed(2);
  document.getElementById('kPosCount').textContent = desk.positions.length + ' POS';
  const pSign = desk.dailyPnlUsd >= 0 ? '+' : '';
  const pEl = document.getElementById('kPnlSub');
  pEl.textContent = 'Daily PnL: ' + pSign + '$' + desk.dailyPnlUsd.toFixed(2) + ' (' + pSign + desk.dailyPnlPct.toFixed(2) + '%)';
  pEl.className = 'm ' + (desk.dailyPnlUsd >= 0 ? 'pos' : 'neg');

  const gChip = document.getElementById('guardChip');
  gChip.textContent = desk.halted ? ('BREAKER TRIPPED: ' + desk.haltReason) : ('BREAKER: ARMED (-' + desk.riskConfig.maxDailyDrawdownPct.toFixed(1) + '% DD)');

  const pBox = document.getElementById('posList');
  if (!desk.positions.length) {
    pBox.innerHTML = '<div style="color:var(--sub);font-size:10px;padding:5px 0;">No open paper positions. Click BUY / SELL above to test pre-trade Risk Guard &amp; live MtM PnL.</div>';
  } else {
    pBox.innerHTML = desk.positions.map(p => {
      const cls = p.unrealizedPnlUsd >= 0 ? 'pos' : 'neg';
      const s = p.unrealizedPnlUsd >= 0 ? '+' : '';
      return '<div class="pos-item">' +
        '<span><b class="' + (p.side === 'LONG' ? 'pos' : 'neg') + '">' + p.side + '</b> <b>' + esc(p.coin) + '</b> $' + p.notionalUsd + ' @ $' + fmtPx(p.entryPx) + '</span>' +
        '<span><b class="' + cls + '">' + s + '$' + p.unrealizedPnlUsd.toFixed(2) + '</b> <button class="xbtn" onclick="closePos(\\'' + esc(p.id) + '\\')">CLOSE</button></span>' +
      '</div>';
    }).join('');
  }

  document.getElementById('auditList').innerHTML = (desk.auditLog || []).map(a =>
    '<div class="alog"><span><span class="' + (a.status === 'BLOCKED' ? 'st-blk' : 'st-ok') + '">[' + a.status + ']</span> ' + esc(a.coin) + ' ' + esc(a.side) + ' $' + a.notionalUsd + ' · ' + esc(a.detail) + '</span><span>' + esc(a.ts) + '</span></div>'
  ).join('');
}

async function submitPaper(side) {
  const m = lastMarkets.find(x => x.symbol === selectedCoin);
  if (!m) return;
  const notionalUsd = Number(document.getElementById('orderUsd').value || 1000);
  const slip = lastBook ? (side === 'LONG' ? lastBook.buySlippageBps : lastBook.sellSlippageBps) : (m.impactSpreadBps || 5);
  const r = await fetch('/api/paper/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      coin: selectedCoin,
      side,
      entryPx: m.markPx,
      notionalUsd,
      estimatedSlippageBps: slip || 5,
      fundingAprPct: m.fundingAprPct,
      strategy: m.signal,
    }),
  });
  const d = await r.json();
  renderPaper(d.desk);
}

window.closePos = async function(id) {
  const r = await fetch('/api/paper/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  const d = await r.json();
  renderPaper(d.desk);
};

document.getElementById('btnLong').addEventListener('click', () => submitPaper('LONG'));
document.getElementById('btnShort').addEventListener('click', () => submitPaper('SHORT'));

function renderPoly(poly) {
  const el = document.getElementById('polyList');
  if (poly && poly.ok && poly.markets.length) {
    el.innerHTML = poly.markets.slice(0, 5).map(p =>
      '<div class="pos-item" style="flex-direction:column;align-items:stretch;gap:3px;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;"><b style="color:#fff;">' + esc(p.question.slice(0, 62)) + '</b><span class="cyn">' + (p.spreadCents !== null ? p.spreadCents.toFixed(1) + '¢' : '-') + '</span></div>' +
        '<div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--sub);"><span>YES Mid ' + (p.yesMid*100).toFixed(1) + '¢</span><span>24h Vol ' + fmtUsd(p.volume24hUsd) + ' · ' + esc(p.regime) + '</span></div>' +
      '</div>'
    ).join('');
  } else {
    el.innerHTML = '<div style="color:var(--amb);font-size:10.5px;line-height:1.5;">Polymarket Gamma/CLOB API requires a non-US IP node (SG / JP / EU).<br>Switch proxy exit to Singapore/Japan to populate live binary maker spreads automatically.</div>';
  }
}

async function tick() {
  const t0 = performance.now();
  try {
    const r = await fetch('/api/scan');
    const d = await r.json();
    const dt = Math.round(performance.now() - t0);
    const ms = d.hl.markets || [];
    lastMarkets = ms;

    document.getElementById('statusPill').textContent = 'LIVE · 5s POLL';
    document.getElementById('latLabel').textContent = dt + ' ms';
    document.getElementById('tsLabel').textContent = d.timestamp.slice(11, 19) + 'Z';
    document.getElementById('kCount').textContent = ms.length;

    if (ms.length) {
      if (!ms.some(x => x.symbol === selectedCoin)) selectedCoin = ms[0].symbol;
      const totalOi = ms.reduce((a, x) => a + (x.oiUsd || 0), 0);
      document.getElementById('kTotalOi').textContent = 'Total OI: ' + fmtUsd(totalOi);
      const sPos = [...ms].sort((a,b) => b.fundingAprPct - a.fundingAprPct);
      const sNeg = [...ms].sort((a,b) => a.fundingAprPct - b.fundingAprPct);
      const sImp = [...ms].filter(x => x.impactSpreadBps !== null).sort((a,b) => b.impactSpreadBps - a.impactSpreadBps);

      document.getElementById('kMaxPos').textContent = sPos[0].symbol + ' +' + sPos[0].fundingAprPct.toFixed(1) + '%';
      document.getElementById('kMaxPosSub').textContent = 'Hourly: +' + (sPos[0].hourlyFunding*100).toFixed(4) + '%';
      document.getElementById('kMaxNeg').textContent = sNeg[0].symbol + ' ' + sNeg[0].fundingAprPct.toFixed(1) + '%';
      document.getElementById('kMaxNegSub').textContent = 'Oracle Basis: ' + sNeg[0].basisBps.toFixed(1) + ' bps';
      document.getElementById('kSpread').textContent = sImp[0] ? (sImp[0].symbol + ' ' + sImp[0].impactSpreadBps.toFixed(1) + ' bps') : '--';
      document.getElementById('kSpreadSub').textContent = sImp[0] ? ('24h Vol/OI: ' + sImp[0].turnoverRatio.toFixed(2) + 'x') : '--';
    }

    drawAprChart(ms);
    renderTable(ms);
    renderPaper(d.desk);
    renderPoly(d.poly);
    if (d.wireSample) document.getElementById('wireCode').textContent = JSON.stringify(d.wireSample, null, 2);
    if (d.tgPreview) document.getElementById('tgCode').textContent = d.tgPreview;
    loadBook(selectedCoin);
  } catch (e) {
    document.getElementById('statusPill').textContent = 'RECONNECTING...';
  }
}

tick();
setInterval(tick, 5000);
</script>
</body>
</html>`;

async function main() {
  if (isWeb) {
    const port = Number(process.env.PORT || 8788);
    const desk = new PaperDesk({ startingEquityUsd: 10_000 });
    let lastHlMarkets = [];

    const srv = createServer(async (req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);

      if (url.pathname === "/api/scan") {
        const [hl, poly] = await Promise.all([
          fetchHyperliquidLive(),
          fetchPolymarketLive(2000),
        ]);
        if (hl.ok) lastHlMarkets = hl.markets;
        const top = lastHlMarkets[0];
        const wireSample = top
          ? buildHyperliquidOrderAction({
              assetIndex: 0,
              isBuy: top.fundingAprPct < 0,
              limitPx: top.markPx < 1 ? top.markPx.toPrecision(4) : top.markPx.toFixed(2),
              size: (1000 / top.markPx).toFixed(2),
              tif: "Alo",
              builderAddress: process.env.HL_BUILDER_ADDRESS || "0x2ba79059bd519400351ff213119756deb0836f12",
              builderFeeTenthBps: Number(process.env.HL_BUILDER_FEE_TENTH_BPS || 10),
            })
          : null;
        const tgPreview = top ? formatAlertMessage(top, "HYPERLIQUID") : "";

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            hl,
            poly,
            desk: desk.markToMarket(lastHlMarkets),
            wireSample,
            tgPreview,
          })
        );
      }

      if (url.pathname === "/api/book") {
        const coin = (url.searchParams.get("coin") || "BTC").replace(/[^A-Za-z0-9]/g, "");
        const result = await fetchHyperliquidL2(coin || "BTC");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(JSON.stringify(result));
      }

      if (url.pathname === "/api/paper/order" && req.method === "POST") {
        try {
          const body = await readJsonBody(req);
          const out = desk.submitOrder(body);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ ...out, desk: desk.markToMarket(lastHlMarkets) }));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      }

      if (url.pathname === "/api/paper/close" && req.method === "POST") {
        try {
          const body = await readJsonBody(req);
          const out = desk.closePosition(body.id);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ ...out, desk: desk.markToMarket(lastHlMarkets) }));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(WEB_HTML);
    });

    srv.listen(port, "127.0.0.1", () => {
      console.log(`[hl-poly-radar v2.0] Institutional Web Terminal live at http://127.0.0.1:${port}`);
    });
    return;
  }

  do {
    const [hl, poly] = await Promise.all([
      fetchHyperliquidLive(),
      fetchPolymarketLive(4000),
    ]);
    if (watchSec > 0) process.stdout.write("\x1Bc");
    console.log(renderCli(hl, poly));
    if (watchSec > 0) {
      await new Promise((r) => setTimeout(r, watchSec * 1000));
    }
  } while (watchSec > 0);
}

main();
