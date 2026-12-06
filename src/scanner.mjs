/**
 * src/scanner.mjs — Core Quantitative Edge & Execution Payload Engine
 * Zero npm dependencies. Pure ES Module for Node 20+.
 */

const HL_INFO_URL = "https://api.hyperliquid.xyz/info";
const POLY_GAMMA_URL =
  "https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=40&order=volume24hr&ascending=false";

/**
 * Parse raw Hyperliquid `metaAndAssetCtxs` tuple into ranked quantitative metrics.
 * Hourly funding on Hyperliquid settles every hour -> annualized = hourly * 24 * 365 * 100 (%).
 */
export function analyzeHyperliquidMarkets(universe, assetCtxs, { minOiUsd = 500_000 } = {}) {
  if (!Array.isArray(universe) || !Array.isArray(assetCtxs)) {
    throw new TypeError("Expected universe and assetCtxs arrays");
  }
  const rows = [];
  const len = Math.min(universe.length, assetCtxs.length);

  for (let i = 0; i < len; i++) {
    const meta = universe[i];
    const ctx = assetCtxs[i];
    if (!meta || !ctx || meta.isDelisted) continue;

    const markPx = Number(ctx.markPx || 0);
    const oraclePx = Number(ctx.oraclePx || 0);
    const midPx = Number(ctx.midPx || markPx || 0);
    const prevDayPx = Number(ctx.prevDayPx || markPx || 0);
    const hourlyFunding = Number(ctx.funding || 0);
    const openInterestBase = Number(ctx.openInterest || 0);
    const dayNtlVlm = Number(ctx.dayNtlVlm || 0);

    if (markPx <= 0 || oraclePx <= 0) continue;

    const oiUsd = openInterestBase * markPx;
    if (oiUsd < minOiUsd) continue;

    const fundingAprPct = hourlyFunding * 24 * 365 * 100;
    const basisBps = ((markPx - oraclePx) / oraclePx) * 10_000;
    const change24hPct = prevDayPx > 0 ? ((markPx - prevDayPx) / prevDayPx) * 100 : 0;
    const turnoverRatio = oiUsd > 0 ? dayNtlVlm / oiUsd : 0;

    let impactSpreadBps = null;
    if (Array.isArray(ctx.impactPxs) && ctx.impactPxs.length >= 2 && midPx > 0) {
      const bidImpact = Number(ctx.impactPxs[0]);
      const askImpact = Number(ctx.impactPxs[1]);
      if (bidImpact > 0 && askImpact >= bidImpact) {
        impactSpreadBps = ((askImpact - bidImpact) / midPx) * 10_000;
      }
    }

    // Signal classification for systematic execution / alerts
    let signal = "NEUTRAL";
    if (fundingAprPct >= 35 && basisBps >= 8) signal = "SHORT_CARRY";
    else if (fundingAprPct <= -35 && basisBps <= -8) signal = "LONG_SQUEEZE";
    else if (impactSpreadBps !== null && impactSpreadBps >= 18 && turnoverRatio >= 1.5) {
      signal = "MM_SPREAD";
    } else if (Math.abs(fundingAprPct) >= 25) {
      signal = fundingAprPct > 0 ? "HIGH_POS_FUND" : "HIGH_NEG_FUND";
    }

    rows.push({
      assetIndex: i,
      symbol: meta.name,
      maxLeverage: meta.maxLeverage,
      markPx,
      oraclePx,
      change24hPct,
      hourlyFunding,
      fundingAprPct,
      basisBps,
      impactSpreadBps,
      oiUsd,
      volume24hUsd: dayNtlVlm,
      turnoverRatio,
      signal,
    });
  }

  // Sort by absolute funding APR + turnover anomaly score
  rows.sort(
    (a, b) =>
      Math.abs(b.fundingAprPct) +
      b.turnoverRatio * 3 -
      (Math.abs(a.fundingAprPct) + a.turnoverRatio * 3)
  );
  return rows;
}

/**
 * Analyze Polymarket binary markets for Maker Spread & Complement Arbitrage.
 * Post-2026 dynamic taker fee regime rewards passive limit-order makers when bid-ask spread >= 1.5c.
 */
export function analyzePolymarketMarkets(rawMarkets, { minVolume24h = 10_000 } = {}) {
  if (!Array.isArray(rawMarkets)) throw new TypeError("Expected rawMarkets array");
  const out = [];

  for (const m of rawMarkets) {
    const vol24h = Number(m.volume24hr ?? m.volumeNum ?? 0);
    const liquidity = Number(m.liquidityNum ?? m.liquidity ?? 0);
    if (vol24h < minVolume24h) continue;

    const bestBid = Number(m.bestBid ?? NaN);
    const bestAsk = Number(m.bestAsk ?? NaN);
    let outcomePrices = [];
    try {
      outcomePrices =
        typeof m.outcomePrices === "string"
          ? JSON.parse(m.outcomePrices).map(Number)
          : Array.isArray(m.outcomePrices)
          ? m.outcomePrices.map(Number)
          : [];
    } catch {
      outcomePrices = [];
    }

    const yesMid = Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk > 0
      ? (bestBid + bestAsk) / 2
      : outcomePrices[0] ?? NaN;
    if (!Number.isFinite(yesMid) || yesMid <= 0.02 || yesMid >= 0.98) continue;

    const spreadCents =
      Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk >= bestBid
        ? (bestAsk - bestBid) * 100
        : null;

    // Complement sum check (Yes + No midpoints deviating from 1.000)
    const sumPrices =
      outcomePrices.length === 2 ? outcomePrices[0] + outcomePrices[1] : 1.0;
    const complementEdgeBps = (1 - sumPrices) * 10_000;

    let regime = "TIGHT";
    if (spreadCents !== null && spreadCents >= 2.0 && vol24h >= 25_000) {
      regime = "MAKER_REBATE_EDGE";
    } else if (Math.abs(complementEdgeBps) >= 60) {
      regime = "BOOK_SKEW";
    }

    out.push({
      id: String(m.id ?? m.conditionId ?? ""),
      question: String(m.question || m.title || "Untitled Market").slice(0, 82),
      slug: String(m.slug || ""),
      yesBid: Number.isFinite(bestBid) ? bestBid : null,
      yesAsk: Number.isFinite(bestAsk) ? bestAsk : null,
      yesMid,
      spreadCents,
      complementEdgeBps,
      volume24hUsd: vol24h,
      liquidityUsd: liquidity,
      regime,
    });
  }

  out.sort((a, b) => (b.spreadCents ?? 0) * Math.log10(b.volume24hUsd + 10) - (a.spreadCents ?? 0) * Math.log10(a.volume24hUsd + 10));
  return out;
}

/**
 * Construct a non-custodial Hyperliquid L1 order action payload with optional Builder Code routing.
 * Protocol safety note:
 * - Signed exclusively by an API / Agent Wallet (`ApproveAgent`), which has ZERO withdrawal permission on L1.
 * - Builder fee `f` is expressed in tenths of a basis point (e.g. 10 = 1 bps = 0.01%; max perps cap = 100 = 0.1%).
 */
export function buildHyperliquidOrderAction({
  assetIndex,
  isBuy,
  limitPx,
  size,
  reduceOnly = false,
  tif = "Alo", // 'Alo' = Add Liquidity Only (Post-Only Maker), 'Ioc', 'Gtc'
  cloid = null,
  builderAddress = null,
  builderFeeTenthBps = 0,
}) {
  if (!Number.isInteger(assetIndex) || assetIndex < 0) {
    throw new RangeError("assetIndex must be a non-negative integer");
  }
  if (!["Alo", "Ioc", "Gtc"].includes(tif)) {
    throw new RangeError("tif must be Alo, Ioc, or Gtc");
  }
  const pxStr = String(limitPx);
  const szStr = String(size);
  if (!(Number(pxStr) > 0) || !(Number(szStr) > 0)) {
    throw new RangeError("limitPx and size must be positive numbers");
  }

  const orderWire = {
    a: assetIndex,
    b: Boolean(isBuy),
    p: pxStr,
    s: szStr,
    r: Boolean(reduceOnly),
    t: { limit: { tif } },
  };
  if (cloid) orderWire.c = cloid;

  const action = {
    type: "order",
    orders: [orderWire],
    grouping: "na",
  };

  if (builderAddress) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(builderAddress)) {
      throw new ValueError("Invalid builderAddress format");
    }
    if (
      !Number.isInteger(builderFeeTenthBps) ||
      builderFeeTenthBps < 0 ||
      builderFeeTenthBps > 100
    ) {
      throw new RangeError(
        "builderFeeTenthBps must be an integer in [0, 100] (max 0.1% on perps)"
      );
    }
    action.builder = {
      b: builderAddress.toLowerCase(),
      f: builderFeeTenthBps,
    };
  }

  return action;
}

class ValueError extends Error {}

/** Live Fetchers with clean timeout & diagnostic status */
export async function fetchHyperliquidLive(timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(HL_INFO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs" }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      ok: true,
      markets: analyzeHyperliquidMarkets(data[0]?.universe || [], data[1] || []),
    };
  } catch (err) {
    return { ok: false, error: err.cause?.code || err.message, markets: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPolymarketLive(timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(POLY_GAMMA_URL, {
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      ok: true,
      markets: analyzePolymarketMarkets(Array.isArray(data) ? data : []),
    };
  } catch (err) {
    return {
      ok: false,
      error:
        (err.cause?.code || err.message) +
        " (Tip: set HTTPS_PROXY & NODE_USE_ENV_PROXY=1 in restricted regions)",
      markets: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
