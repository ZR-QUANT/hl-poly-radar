#!/usr/bin/env node
/**
 * radar.mjs — Hyperliquid & Polymarket Real-Time Execution Edge Terminal
 *
 * Modes:
 *   node radar.mjs                Single live scan printed as ANSI quant table
 *   node radar.mjs --watch 5      Continuous live terminal TUI (refreshes every 5s)
 *   node radar.mjs --web          Launches dark-mode web terminal on http://127.0.0.1:8788
 */
import { createServer } from "node:http";
import {
  fetchHyperliquidLive,
  fetchPolymarketLive,
} from "./src/scanner.mjs";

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
    `${C.bold}${C.cyan}╔════════════════════════════════════════════════════════════════════════════════════════╗${C.reset}`
  );
  lines.push(
    `${C.bold}${C.cyan}║  HL-POLY-RADAR v1.0 // Non-Custodial Funding Carry, Basis & CLOB Maker Spread Scanner  ║${C.reset}`
  );
  lines.push(
    `${C.bold}${C.cyan}╚════════════════════════════════════════════════════════════════════════════════════════╝${C.reset}`
  );
  lines.push(
    `${C.dim}Timestamp: ${ts} | Security: Agent-Wallet Only (Zero Withdrawal Scope)${C.reset}\n`
  );

  // Hyperliquid Table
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
  // Polymarket Table
  lines.push(
    `${C.bold}[2] POLYMARKET CLOB — PASSIVE MAKER SPREAD & BOOK SKEW (${
      poly.ok
        ? `${C.green}LIVE · ${poly.markets.length} Liquid Events${C.reset}`
        : `${C.yellow}OFFLINE: ${poly.error}${C.reset}`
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

/* ================= Dark-Mode Web Terminal (for 15s X/Discord Video Clips) ================= */
const WEB_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>HL-POLY-RADAR // Live Execution Edge Terminal</title>
<style>
  :root { --bg:#08090d; --card:#10131c; --line:#1e2436; --txt:#e6eaf2; --sub:#7d879c; --grn:#16c784; --red:#ea3943; --amb:#f5a623; --cyn:#00d4ff; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:var(--bg); color:var(--txt); font-family:"JetBrains Mono",Consolas,monospace; padding:22px; font-size:13px; }
  .top { display:flex; justify-content:space-between; align-items:center; border:1px solid var(--line); background:var(--card); padding:14px 18px; border-radius:8px; margin-bottom:16px; }
  .brand { font-size:15px; font-weight:700; color:var(--cyn); letter-spacing:0.06em; }
  .pill { font-size:11px; padding:4px 9px; border-radius:4px; background:rgba(22,199,132,0.12); color:var(--grn); border:1px solid rgba(22,199,132,0.3); }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:16px; }
  .kpi { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:12px 16px; }
  .kpi .k { font-size:11px; color:var(--sub); text-transform:uppercase; }
  .kpi .v { font-size:20px; font-weight:700; margin-top:4px; }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:16px; margin-bottom:16px; }
  .panel h2 { font-size:13px; color:var(--cyn); margin-bottom:12px; display:flex; justify-content:space-between; }
  table { width:100%; border-collapse:collapse; }
  th { text-align:right; color:var(--sub); font-size:11px; padding:7px 8px; border-bottom:1px solid var(--line); }
  th:first-child, td:first-child { text-align:left; }
  td { text-align:right; padding:8px; border-bottom:1px solid rgba(30,36,54,0.55); }
  .pos { color:var(--grn); } .neg { color:var(--red); }
  .tag { padding:2px 6px; border-radius:3px; font-size:11px; font-weight:600; }
  .tag.SHORT_CARRY { background:rgba(245,166,35,0.15); color:var(--amb); }
  .tag.LONG_SQUEEZE { background:rgba(234,57,67,0.16); color:var(--red); }
  .tag.MM_SPREAD { background:rgba(0,212,255,0.14); color:var(--cyn); }
  .tag.HIGH_POS_FUND,.tag.HIGH_NEG_FUND { background:rgba(22,199,132,0.13); color:var(--grn); }
</style>
</head>
<body>
  <div class="top">
    <div>
      <div class="brand">HL-POLY-RADAR // QUANT EXECUTION & CARRY SCANNER</div>
      <div style="color:var(--sub);font-size:11px;margin-top:3px;">Zero-Custody Architecture · Hyperliquid Agent Wallet (Alo Post-Only + Builder Code Ready) & Polymarket CLOB</div>
    </div>
    <div class="pill" id="statusPill">CONNECTING LIVE RPC...</div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="k">Liquid Perps Tracked</div><div class="v" id="kCount">--</div></div>
    <div class="kpi"><div class="k">Peak Positive Carry (APR)</div><div class="v pos" id="kMaxPos">--</div></div>
    <div class="kpi"><div class="k">Deepest Negative Carry (APR)</div><div class="v neg" id="kMaxNeg">--</div></div>
    <div class="kpi"><div class="k">Max Book Impact Spread</div><div class="v" style="color:var(--cyn)" id="kSpread">--</div></div>
  </div>
  <div class="panel">
    <h2><span>HYPERLIQUID L1 — LIVE FUNDING CARRY, ORACLE BASIS & MAKER IMPACT</span><span id="tsLabel" style="color:var(--sub);font-weight:400;"></span></h2>
    <table>
      <thead><tr><th>ASSET</th><th>MARK PX</th><th>HOURLY FUND</th><th>ANNUALIZED APR</th><th>ORACLE BASIS</th><th>IMPACT SPREAD</th><th>OPEN INTEREST</th><th>24H VOL/OI</th><th>REGIME</th></tr></thead>
      <tbody id="hlBody"></tbody>
    </table>
  </div>
<script>
function fmtUsd(n){if(n>=1e9)return '$'+(n/1e9).toFixed(2)+'B';if(n>=1e6)return '$'+(n/1e6).toFixed(1)+'M';return '$'+(n/1e3).toFixed(0)+'K';}
async function tick(){
  try {
    const r = await fetch('/api/scan');
    const d = await r.json();
    const ms = d.hl.markets || [];
    document.getElementById('statusPill').textContent = 'LIVE STREAM · 5s POLL · ' + ms.length + ' MARKETS';
    document.getElementById('tsLabel').textContent = d.timestamp;
    document.getElementById('kCount').textContent = ms.length;
    if (ms.length) {
      const sortedPos = [...ms].sort((a,b)=>b.fundingAprPct - a.fundingAprPct);
      const sortedNeg = [...ms].sort((a,b)=>a.fundingAprPct - b.fundingAprPct);
      const sortedImp = [...ms].filter(x=>x.impactSpreadBps!==null).sort((a,b)=>b.impactSpreadBps - a.impactSpreadBps);
      document.getElementById('kMaxPos').textContent = sortedPos[0].symbol + ' +' + sortedPos[0].fundingAprPct.toFixed(1) + '%';
      document.getElementById('kMaxNeg').textContent = sortedNeg[0].symbol + ' ' + sortedNeg[0].fundingAprPct.toFixed(1) + '%';
      document.getElementById('kSpread').textContent = sortedImp[0] ? (sortedImp[0].symbol + ' ' + sortedImp[0].impactSpreadBps.toFixed(1) + ' bps') : '--';
    }
    const tb = document.getElementById('hlBody');
    tb.innerHTML = ms.slice(0, 18).map(m => {
      const cls = m.fundingAprPct >= 0 ? 'pos' : 'neg';
      const sign = m.fundingAprPct >= 0 ? '+' : '';
      const bSign = m.basisBps >= 0 ? '+' : '';
      return '<tr>' +
        '<td><b>' + m.symbol + '</b> <span style="color:var(--sub);font-size:11px;">' + m.maxLeverage + 'x</span></td>' +
        '<td>$' + (m.markPx < 1 ? m.markPx.toPrecision(4) : m.markPx.toFixed(2)) + '</td>' +
        '<td class="'+cls+'">' + (m.hourlyFunding*100).toFixed(4) + '%</td>' +
        '<td class="'+cls+'"><b>' + sign + m.fundingAprPct.toFixed(1) + '%</b></td>' +
        '<td>' + bSign + m.basisBps.toFixed(1) + ' bps</td>' +
        '<td>' + (m.impactSpreadBps!==null ? m.impactSpreadBps.toFixed(1)+' bps' : '-') + '</td>' +
        '<td>' + fmtUsd(m.oiUsd) + '</td>' +
        '<td>' + m.turnoverRatio.toFixed(2) + 'x</td>' +
        '<td><span class="tag '+m.signal+'">' + m.signal + '</span></td>' +
      '</tr>';
    }).join('');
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
    const srv = createServer(async (req, res) => {
      if (req.url === "/api/scan") {
        const [hl, poly] = await Promise.all([
          fetchHyperliquidLive(),
          fetchPolymarketLive(3500),
        ]);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({ timestamp: new Date().toISOString(), hl, poly })
        );
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(WEB_HTML);
    });
    srv.listen(port, "127.0.0.1", () => {
      console.log(`[hl-poly-radar] Web Terminal live at http://127.0.0.1:${port}`);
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
