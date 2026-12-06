/**
 * src/telegram.mjs — Zero-Dependency Telegram Alert Dispatcher
 * Formats extreme funding carry / squeeze / maker spread alerts with anti-spam cooldowns.
 */

export function formatAlertMessage(market, venue = "HYPERLIQUID") {
  if (venue === "POLYMARKET") {
    const sp = market.spreadCents !== null ? `${market.spreadCents.toFixed(1)}c` : "-";
    return [
      `⚡ [HL-POLY-RADAR] Polymarket Maker Edge`,
      `Market: ${market.question}`,
      `Spread: ${sp} | 24h Vol: $${Math.round(market.volume24hUsd).toLocaleString()}`,
      `Regime: ${market.regime}`,
    ].join("\n");
  }

  const sign = market.fundingAprPct >= 0 ? "+" : "";
  const px = market.markPx < 1 ? market.markPx.toPrecision(4) : market.markPx.toFixed(2);
  return [
    `⚡ [HL-POLY-RADAR] ${market.symbol}-PERP · ${market.signal}`,
    `Mark: $${px} | Funding APR: ${sign}${market.fundingAprPct.toFixed(1)}%`,
    `Oracle Basis: ${market.basisBps >= 0 ? "+" : ""}${market.basisBps.toFixed(1)} bps | Impact: ${market.impactSpreadBps !== null ? market.impactSpreadBps.toFixed(1) + " bps" : "-"}`,
    `OI: $${(market.oiUsd / 1e6).toFixed(2)}M | 24h Vol/OI: ${market.turnoverRatio.toFixed(2)}x`,
  ].join("\n");
}

export class TelegramAlertRouter {
  constructor({ botToken = "", chatId = "", cooldownMs = 300_000 } = {}) {
    this.botToken = botToken;
    this.chatId = chatId;
    this.cooldownMs = cooldownMs;
    this.lastSent = new Map();
  }

  canSend(key, nowMs = Date.now()) {
    const prev = this.lastSent.get(key) || 0;
    return nowMs - prev >= this.cooldownMs;
  }

  async dispatch(key, text, { dryRun = false, nowMs = Date.now() } = {}) {
    if (!this.canSend(key, nowMs)) {
      return { sent: false, skipped: "COOLDOWN" };
    }
    this.lastSent.set(key, nowMs);

    if (dryRun || !this.botToken || !this.chatId) {
      return { sent: false, dryRun: true, preview: text };
    }

    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: this.chatId, text }),
    });
    return { sent: res.ok, status: res.status };
  }
}
