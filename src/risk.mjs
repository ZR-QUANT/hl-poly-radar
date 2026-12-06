/**
 * src/risk.mjs — Non-Custodial Execution Risk Engine & Circuit Breaker
 * Enforces hard pre-trade guardrails before any order payload is signed or paper-filled.
 */

export const DEFAULT_RISK_CONFIG = Object.freeze({
  maxOrderNotionalUsd: 2_500,
  maxTotalExposureUsd: 7_500,
  maxDailyDrawdownPct: 3.0,
  maxSlippageBps: 35.0,
  maxLeverage: 5,
  requirePostOnlyAlo: true,
  cooldownMs: 3_000,
});

export class RiskEngine {
  constructor(config = {}) {
    this.config = { ...DEFAULT_RISK_CONFIG, ...config };
    this.halted = false;
    this.haltReason = null;
    this.lastOrderAtByCoin = new Map();
  }

  /**
   * Pre-trade risk gate. Returns `{ allowed: boolean, checks: Array, reason?: string }`.
   */
  evaluateOrder({
    coin,
    notionalUsd,
    leverage = 1,
    estimatedSlippageBps = 0,
    tif = "Alo",
    currentExposureUsd = 0,
    dailyPnlPct = 0,
    nowMs = Date.now(),
  }) {
    const checks = [];

    if (this.halted) {
      return {
        allowed: false,
        reason: `CIRCUIT_BREAKER_TRIPPED: ${this.haltReason}`,
        checks: [{ rule: "CIRCUIT_BREAKER", pass: false, detail: this.haltReason }],
      };
    }

    // 1. Daily Drawdown Circuit Breaker
    if (dailyPnlPct <= -Math.abs(this.config.maxDailyDrawdownPct)) {
      this.halted = true;
      this.haltReason = `Daily drawdown ${dailyPnlPct.toFixed(2)}% breached -${this.config.maxDailyDrawdownPct}% limit`;
      return {
        allowed: false,
        reason: this.haltReason,
        checks: [{ rule: "DAILY_DRAWDOWN", pass: false, detail: this.haltReason }],
      };
    }
    checks.push({ rule: "DAILY_DRAWDOWN", pass: true, detail: `${dailyPnlPct.toFixed(2)}% / -${this.config.maxDailyDrawdownPct}%` });

    // 2. Single-Order Notional Cap
    const notionalOk = Number.isFinite(notionalUsd) && notionalUsd > 0 && notionalUsd <= this.config.maxOrderNotionalUsd;
    checks.push({
      rule: "MAX_ORDER_NOTIONAL",
      pass: notionalOk,
      detail: `$${Number(notionalUsd || 0).toFixed(0)} <= $${this.config.maxOrderNotionalUsd}`,
    });

    // 3. Gross Portfolio Exposure Cap
    const exposureOk = currentExposureUsd + notionalUsd <= this.config.maxTotalExposureUsd;
    checks.push({
      rule: "MAX_GROSS_EXPOSURE",
      pass: exposureOk,
      detail: `$${(currentExposureUsd + notionalUsd).toFixed(0)} <= $${this.config.maxTotalExposureUsd}`,
    });

    // 4. Leverage Ceiling
    const levOk = leverage > 0 && leverage <= this.config.maxLeverage;
    checks.push({
      rule: "MAX_LEVERAGE",
      pass: levOk,
      detail: `${leverage}x <= ${this.config.maxLeverage}x`,
    });

    // 5. Slippage / Book Impact Guard
    const slipOk = (estimatedSlippageBps ?? 0) <= this.config.maxSlippageBps;
    checks.push({
      rule: "MAX_SLIPPAGE",
      pass: slipOk,
      detail: `${(estimatedSlippageBps ?? 0).toFixed(1)} bps <= ${this.config.maxSlippageBps} bps`,
    });

    // 6. Post-Only Maker Discipline (prevents taker fee bleed)
    const tifOk = !this.config.requirePostOnlyAlo || tif === "Alo";
    checks.push({
      rule: "MAKER_ONLY_ALO",
      pass: tifOk,
      detail: tifOk ? "Alo (Post-Only)" : `Blocked TIF=${tif}`,
    });

    // 7. Per-Symbol Cooldown Guard
    const prevAt = this.lastOrderAtByCoin.get(coin) || 0;
    const coolOk = nowMs - prevAt >= this.config.cooldownMs;
    checks.push({
      rule: "SYMBOL_COOLDOWN",
      pass: coolOk,
      detail: coolOk ? "Ready" : `Wait ${Math.ceil((this.config.cooldownMs - (nowMs - prevAt)) / 1000)}s`,
    });

    const failed = checks.find((c) => !c.pass);
    if (failed) {
      return {
        allowed: false,
        reason: `${failed.rule} failed (${failed.detail})`,
        checks,
      };
    }

    this.lastOrderAtByCoin.set(coin, nowMs);
    return { allowed: true, checks };
  }

  resetBreaker() {
    this.halted = false;
    this.haltReason = null;
  }
}
