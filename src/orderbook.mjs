/**
 * src/orderbook.mjs — Live Hyperliquid L2 Orderbook & Slippage Depth Analyzer
 * Zero npm dependencies. Uses Hyperliquid native `l2Book` public endpoint.
 */

const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

/**
 * Parse raw Hyperliquid `l2Book` response into structured depth levels,
 * cumulative notional liquidity, bid/ask imbalance, and simulated sweep slippage.
 */
export function analyzeL2Book(rawBook, { simulateUsd = 25_000, maxLevels = 12 } = {}) {
  if (!rawBook || !Array.isArray(rawBook.levels) || rawBook.levels.length < 2) {
    throw new TypeError("Expected l2Book payload with levels [bids, asks]");
  }

  const rawBids = (rawBook.levels[0] || []).slice(0, maxLevels);
  const rawAsks = (rawBook.levels[1] || []).slice(0, maxLevels);

  let cumBidUsd = 0;
  const bids = rawBids.map((lv) => {
    const px = Number(lv.px);
    const sz = Number(lv.sz);
    const usd = px * sz;
    cumBidUsd += usd;
    return { px, sz, n: Number(lv.n ?? 1), usd, cumUsd: cumBidUsd };
  });

  let cumAskUsd = 0;
  const asks = rawAsks.map((lv) => {
    const px = Number(lv.px);
    const sz = Number(lv.sz);
    const usd = px * sz;
    cumAskUsd += usd;
    return { px, sz, n: Number(lv.n ?? 1), usd, cumUsd: cumAskUsd };
  });

  const bestBid = bids[0]?.px ?? null;
  const bestAsk = asks[0]?.px ?? null;
  const midPx = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const spreadBps =
    midPx && bestBid !== null && bestAsk !== null
      ? ((bestAsk - bestBid) / midPx) * 10_000
      : null;

  const totalTopUsd = cumBidUsd + cumAskUsd;
  const imbalancePct =
    totalTopUsd > 0 ? ((cumBidUsd - cumAskUsd) / totalTopUsd) * 100 : 0;

  const buySlippageBps = estimateSweepSlippageBps(asks, midPx, simulateUsd, "buy");
  const sellSlippageBps = estimateSweepSlippageBps(bids, midPx, simulateUsd, "sell");

  return {
    coin: String(rawBook.coin || "UNKNOWN"),
    time: Number(rawBook.time || Date.now()),
    bestBid,
    bestAsk,
    midPx,
    spreadBps,
    cumBidUsd,
    cumAskUsd,
    imbalancePct,
    simulateUsd,
    buySlippageBps,
    sellSlippageBps,
    bids,
    asks,
  };
}

/**
 * Walk book levels to compute exact volume-weighted average execution slippage (bps)
 * for a hypothetical market order of `notionalUsd`.
 */
export function estimateSweepSlippageBps(levels, midPx, notionalUsd, side) {
  if (!midPx || midPx <= 0 || !Array.isArray(levels) || levels.length === 0 || notionalUsd <= 0) {
    return null;
  }
  let remainingUsd = notionalUsd;
  let filledQty = 0;
  let spentUsd = 0;

  for (const lv of levels) {
    if (remainingUsd <= 0) break;
    const takeUsd = Math.min(remainingUsd, lv.usd);
    if (lv.px <= 0) continue;
    filledQty += takeUsd / lv.px;
    spentUsd += takeUsd;
    remainingUsd -= takeUsd;
  }

  if (filledQty <= 0) return null;
  const avgPx = spentUsd / filledQty;
  const rawSlip =
    side === "buy" ? (avgPx - midPx) / midPx : (midPx - avgPx) / midPx;
  return Math.max(0, rawSlip * 10_000);
}

/**
 * Fetch live L2 orderbook snapshot from Hyperliquid L1.
 */
export async function fetchHyperliquidL2(coin = "BTC", timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(HL_INFO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "l2Book", coin: String(coin).toUpperCase() }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { ok: true, book: analyzeL2Book(data) };
  } catch (err) {
    return { ok: false, error: err.cause?.code || err.message, book: null };
  } finally {
    clearTimeout(timer);
  }
}
