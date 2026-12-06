# ⚡ hl-poly-radar

**Zero-dependency Hyperliquid L1 & Polymarket CLOB quantitative scanner** — real-time annualized funding carry, mark-oracle basis dislocations, book impact spreads, passive maker-rebate opportunities, and non-custodial `Agent Wallet` + `Builder Code` order construction in pure Node.js (`0` npm packages).

> **Need a custom execution bot, copy-trading engine, Telegram whale terminal, or leak-free Python/TS backtest?**
> - **Zero-Custody Security Standard:** All Hyperliquid execution systems are built strictly around protocol-native **API / Agent Wallets (`ApproveAgent`)** — zero withdrawal permission at the L1 protocol level. Plaintext source code, zero telemetry, keys never leave your `.env`.
> - **Turnaround & Settlement:** 24–48h delivery with live screen-recorded proof before settlement (`USDC` / `USDT` on Base, Arbitrum, or Solana).
> - **Contact / Custom Builds:** Telegram [@ZRCJYN](https://t.me/ZRCJYN) · X [@ZhRANCHj](https://x.com/ZhRANCHj) · or open a GitHub Issue.

---

## Why This Exists

1. **Hyperliquid Funding & Basis Carry:** Tracks all active L1 perpetuals simultaneously, ranking extreme positive/negative annualized funding APR alongside Mark–Oracle basis (`bps`), orderbook impact spread (`bps`), and `24h Volume / Open Interest` velocity.
2. **Polymarket Post-2026 Maker Regime:** Following dynamic taker fee changes, naive high-latency taker bots bleed edge. `hl-poly-radar` isolates high-volume markets with wide two-sided spreads (`>= 2.0c`) suited for passive limit-order market making (`Alo` / Maker Rebates).
3. **Zero Supply-Chain Risk:** `0` third-party `node_modules` dependencies — immune to malicious npm package supply-chain attacks targeting trading environments.

---

## Quickstart (Node.js 20+)

```bash
# 1. Run instant live scan in terminal
node radar.mjs

# 2. Continuous live TUI refresh (every 5s)
node radar.mjs --watch 5

# 3. Launch sleek dark-mode Web Terminal on http://127.0.0.1:8788
node radar.mjs --web

# 4. Run deterministic unit tests
node --test test/radar.test.mjs
```

*(Note: If running from a network region where Polymarket's Gamma/CLOB endpoints require a proxy, run with Node 22.18+/24+ native proxy flag: `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 node radar.mjs`)*

---

## Non-Custodial `Agent Wallet` & `Builder Code` Wire Construction

```js
import { buildHyperliquidOrderAction } from "./src/scanner.mjs";

// Post-only maker order (Alo) with protocol-level Builder Code fee routing (10 = 1 bps = 0.01%)
const action = buildHyperliquidOrderAction({
  assetIndex: 0,
  isBuy: true,
  limitPx: "98450.0",
  size: "0.5",
  tif: "Alo",
  builderAddress: "0xYourBuilderAddress",
  builderFeeTenthBps: 10,
});
```

## License

MIT
