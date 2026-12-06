/**
 * src/paper.mjs — Deterministic Paper-Trading Desk & Audit Ledger
 * Simulates non-custodial Alo maker entries, live mark-to-market PnL, and risk rejections.
 */
import { RiskEngine } from "./risk.mjs";

export class PaperDesk {
  constructor({ startingEquityUsd = 10_000, riskConfig = {} } = {}) {
    this.startingEquityUsd = startingEquityUsd;
    this.realizedPnlUsd = 0;
    this.positions = [];
    this.auditLog = [];
    this.risk = new RiskEngine(riskConfig);
    this._seq = 1;
  }

  getGrossExposureUsd() {
    return this.positions.reduce((sum, p) => sum + Math.abs(p.notionalUsd), 0);
  }

  markToMarket(markets = []) {
    const pxMap = new Map(markets.map((m) => [m.symbol, m]));
    let unrealizedPnlUsd = 0;

    for (const pos of this.positions) {
      const m = pxMap.get(pos.coin);
      if (m && Number.isFinite(m.markPx) && m.markPx > 0) {
        pos.markPx = m.markPx;
        pos.fundingAprPct = m.fundingAprPct;
      }
      const dir = pos.side === "LONG" ? 1 : -1;
      pos.unrealizedPnlUsd = dir * ((pos.markPx - pos.entryPx) / pos.entryPx) * pos.notionalUsd;
      pos.unrealizedPnlPct = dir * ((pos.markPx - pos.entryPx) / pos.entryPx) * 100;
      unrealizedPnlUsd += pos.unrealizedPnlUsd;
    }

    const equityUsd = this.startingEquityUsd + this.realizedPnlUsd + unrealizedPnlUsd;
    const dailyPnlUsd = this.realizedPnlUsd + unrealizedPnlUsd;
    const dailyPnlPct = (dailyPnlUsd / this.startingEquityUsd) * 100;

    return {
      startingEquityUsd: this.startingEquityUsd,
      equityUsd,
      realizedPnlUsd: this.realizedPnlUsd,
      unrealizedPnlUsd,
      dailyPnlUsd,
      dailyPnlPct,
      grossExposureUsd: this.getGrossExposureUsd(),
      halted: this.risk.halted,
      haltReason: this.risk.haltReason,
      riskConfig: this.risk.config,
      positions: this.positions,
      auditLog: this.auditLog.slice(0, 12),
    };
  }

  submitOrder({
    coin,
    side,
    entryPx,
    notionalUsd = 1_000,
    leverage = 2,
    estimatedSlippageBps = 5,
    tif = "Alo",
    strategy = "CARRY_SCAN",
    fundingAprPct = 0,
    nowMs = Date.now(),
  }) {
    const snap = this.markToMarket();
    const verdict = this.risk.evaluateOrder({
      coin,
      notionalUsd,
      leverage,
      estimatedSlippageBps,
      tif,
      currentExposureUsd: snap.grossExposureUsd,
      dailyPnlPct: snap.dailyPnlPct,
      nowMs,
    });

    const ts = new Date(nowMs).toISOString().slice(11, 19) + "Z";

    if (!verdict.allowed) {
      this.auditLog.unshift({
        id: this._seq++,
        ts,
        status: "BLOCKED",
        coin,
        side,
        notionalUsd,
        detail: verdict.reason,
      });
      return { ok: false, verdict };
    }

    const pos = {
      id: `SIM-${String(this._seq++).padStart(3, "0")}`,
      coin: String(coin).toUpperCase(),
      side: side === "SHORT" ? "SHORT" : "LONG",
      entryPx: Number(entryPx),
      markPx: Number(entryPx),
      notionalUsd: Number(notionalUsd),
      qty: Number(notionalUsd) / Number(entryPx),
      leverage: Number(leverage),
      tif,
      strategy,
      fundingAprPct,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
      openedAt: ts,
    };

    this.positions.unshift(pos);
    this.auditLog.unshift({
      id: this._seq,
      ts,
      status: "FILLED_PAPER",
      coin: pos.coin,
      side: pos.side,
      notionalUsd: pos.notionalUsd,
      detail: `Alo @ $${pos.entryPx < 1 ? pos.entryPx.toPrecision(4) : pos.entryPx.toFixed(2)} (${strategy})`,
    });

    return { ok: true, position: pos, verdict };
  }

  closePosition(posId, nowMs = Date.now()) {
    const idx = this.positions.findIndex((p) => p.id === posId);
    if (idx === -1) return { ok: false, error: "Position not found" };
    const [pos] = this.positions.splice(idx, 1);
    this.realizedPnlUsd += pos.unrealizedPnlUsd;
    this.auditLog.unshift({
      id: this._seq++,
      ts: new Date(nowMs).toISOString().slice(11, 19) + "Z",
      status: "CLOSED_PAPER",
      coin: pos.coin,
      side: pos.side,
      notionalUsd: pos.notionalUsd,
      detail: `Closed @ $${pos.markPx < 1 ? pos.markPx.toPrecision(4) : pos.markPx.toFixed(2)} | PnL ${pos.unrealizedPnlUsd >= 0 ? "+" : ""}$${pos.unrealizedPnlUsd.toFixed(2)}`,
    });
    return { ok: true, closed: pos };
  }
}
