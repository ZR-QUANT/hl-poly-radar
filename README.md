# ⚡ hl-poly-radar `v2.0`

**Zero-dependency Hyperliquid L1 & Polymarket CLOB quantitative execution terminal** — live annualized funding carry spectrum, real-time Hyperliquid `l2Book` orderbook depth & sweep slippage modeling, pre-trade risk circuit breaker, interactive paper-trading desk, Telegram anomaly alerts, and non-custodial `ApproveAgent` + `Builder Code` order wire construction in pure Node.js (`0` npm packages).

> **Need a custom Hyperliquid / Polymarket execution bot, whale copy-trader, Telegram alert terminal, or leak-free Python/TS backtest?**
> - **Zero-Custody Standard:** Built strictly around Hyperliquid protocol-native **API / Agent Wallets (`ApproveAgent`)** — zero withdrawal permission at the L1 protocol level. Plaintext source code, zero telemetry, keys never leave your `.env`.
> - **Risk-First Architecture:** Pre-trade notional caps, slippage guards, post-only `Alo` enforcement, and automated daily drawdown circuit breakers.
> - **Turnaround & Settlement:** 24–48h delivery with live screen-recorded verification before settlement (`USDC` / `USDT` on Base, Arbitrum, or Solana).
> - **Direct Contact:** Telegram [@ZRCJYN](https://t.me/ZRCJYN) · X [@ZhRANCHj](https://x.com/ZhRANCHj) · or open a GitHub Issue.

---

## System Architecture

```mermaid
flowchart LR
    HL["Hyperliquid L1 API\n(metaAndAssetCtxs + l2Book)"] --> SCAN["src/scanner.mjs\nCarry · Basis · Maker Impact"]
    HL --> OB["src/orderbook.mjs\nL2 Depth · Imbalance · $25K Slippage"]
    PM["Polymarket Gamma / CLOB"] --> SCAN

    SCAN & OB --> RISK["src/risk.mjs\nPre-Trade Circuit Breaker\n(Notional · Slippage · DD Cap · Alo)"]
    RISK --> PAPER["src/paper.mjs\nPaper Desk · MtM PnL · Audit Log"]
    RISK --> WIRE["ApproveAgent + Builder Code\nNon-Custodial Wire Payload"]
    SCAN --> TG["src/telegram.mjs\nCooldown Alert Dispatcher"]

    PAPER & OB & SCAN --> UI["radar.mjs (--web / --watch)\nDark-Mode Quant Terminal\n(Canvas APR + L2 Depth + Order Ticket)"]
```

---

## Key Capabilities (`0` Third-Party Dependencies)

| Module | What It Does |
| :--- | :--- |
| **`src/scanner.mjs`** | Scans all liquid Hyperliquid L1 perps for annualized funding carry APR, mark–oracle basis (`bps`), book impact spreads, and `24h Vol/OI` velocity; filters Polymarket post-2026 passive maker opportunities (`>= 2.0¢` spread); constructs `Alo` + `Builder Code` payloads. |
| **`src/orderbook.mjs`** | Fetches real-time Hyperliquid `l2Book` depth ladders, calculates bid/ask notional imbalance (`%`), and walks the book to compute exact `$25,000` sweep slippage in basis points. |
| **`src/risk.mjs`** | Hard pre-trade guardrails: single-order notional cap, gross portfolio exposure cap, leverage ceiling, slippage threshold, mandatory `Alo` post-only enforcement, per-symbol cooldowns, and daily drawdown circuit breaker. |
| **`src/paper.mjs`** | Deterministic paper-trading desk with live mark-to-market unrealized PnL, realized closing ledger, and full execution/rejection audit trail. |
| **`src/telegram.mjs`** | Zero-dependency Telegram Bot alert formatter and router with per-market anti-spam cooldown deduplication. |
| **`radar.mjs`** | Unified CLI scanner, ANSI TUI (`--watch 5`), and interactive dark-mode institutional Web Terminal (`--web`) with HTML5 Canvas APR spectrum & stepped L2 cumulative depth charts. |

---

## Quickstart (Node.js 20+)

```bash
# 1. Copy environment template (optional for Telegram alerts / Builder Code)
cp .env.example .env

# 2. Launch Institutional Dark-Mode Web Terminal on http://127.0.0.1:8788
npm run web

# 3. Single live ANSI terminal scan
npm start

# 4. Continuous live TUI refresh (every 5s)
npm run watch

# 5. Run full deterministic unit test suite (scanner, L2 slippage, risk breaker, paper desk, TG router)
npm test
```

*(Note: If running from a network region requiring a proxy for Polymarket endpoints, pass Node 22.18+/24+ native proxy env flags: `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7891 npm run web`)*

---

## Non-Custodial `ApproveAgent` & `Builder Code` Example

```js
import { buildHyperliquidOrderAction } from "./src/scanner.mjs";

// Post-only maker order (Alo) with protocol-level Builder Code routing (10 = 1 bps = 0.01%)
const action = buildHyperliquidOrderAction({
  assetIndex: 0,
  isBuy: true,
  limitPx: "98450.0",
  size: "0.5",
  tif: "Alo",
  builderAddress: "0x2ba79059bd519400351ff213119756deb0836f12",
  builderFeeTenthBps: 10,
});
```

## License

MIT © 2026 [ZR-QUANT](https://github.com/ZR-QUANT)
