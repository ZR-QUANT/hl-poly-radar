import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeHyperliquidMarkets,
  analyzePolymarketMarkets,
  buildHyperliquidOrderAction,
} from "../src/scanner.mjs";

test("analyzeHyperliquidMarkets computes exact annualized APR, basis bps, and signals", () => {
  const universe = [
    { name: "BTC", maxLeverage: 40 },
    { name: "ANIME", maxLeverage: 10 },
    { name: "DEAD", maxLeverage: 5, isDelisted: true },
  ];
  const ctxs = [
    {
      markPx: "100200",
      oraclePx: "100000",
      midPx: "100100",
      prevDayPx: "99000",
      funding: "0.00005", // 0.005%/hr => +43.8% APR, basis +20 bps => SHORT_CARRY
      openInterest: "100", // $10.02M
      dayNtlVlm: "50000000",
      impactPxs: ["100050", "100150"],
    },
    {
      markPx: "0.0490",
      oraclePx: "0.0500",
      midPx: "0.0495",
      prevDayPx: "0.0510",
      funding: "-0.0001", // -87.6% APR, basis -200 bps => LONG_SQUEEZE
      openInterest: "20000000", // $980k
      dayNtlVlm: "5000000",
      impactPxs: ["0.0493", "0.0497"],
    },
    {
      markPx: "1",
      oraclePx: "1",
      funding: "0.01",
      openInterest: "9999999",
      dayNtlVlm: "9999999",
    },
  ];

  const res = analyzeHyperliquidMarkets(universe, ctxs, { minOiUsd: 500_000 });
  assert.equal(res.length, 2);

  const anime = res.find((r) => r.symbol === "ANIME");
  assert.ok(Math.abs(anime.fundingAprPct - -87.6) < 1e-6);
  assert.equal(anime.signal, "LONG_SQUEEZE");

  const btc = res.find((r) => r.symbol === "BTC");
  assert.ok(Math.abs(btc.fundingAprPct - 43.8) < 1e-6);
  assert.ok(Math.abs(btc.basisBps - 20) < 1e-6);
  assert.equal(btc.signal, "SHORT_CARRY");
});

test("analyzePolymarketMarkets identifies post-2026 passive maker spread edge", () => {
  const sample = [
    {
      id: "m1",
      question: "Fed rate cut at next FOMC?",
      volume24hr: 180000,
      liquidityNum: 95000,
      bestBid: 0.44,
      bestAsk: 0.47, // 3.0c spread => MAKER_REBATE_EDGE
      outcomePrices: '["0.455", "0.545"]',
    },
    {
      id: "m2",
      question: "Low volume dust market",
      volume24hr: 100,
      bestBid: 0.2,
      bestAsk: 0.4,
    },
  ];

  const ranked = analyzePolymarketMarkets(sample, { minVolume24h: 10_000 });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].regime, "MAKER_REBATE_EDGE");
  assert.ok(Math.abs(ranked[0].spreadCents - 3.0) < 1e-6);
});

test("buildHyperliquidOrderAction enforces Post-Only Alo & max 0.1% builder fee cap", () => {
  const action = buildHyperliquidOrderAction({
    assetIndex: 0,
    isBuy: true,
    limitPx: "98500.5",
    size: "0.25",
    tif: "Alo",
    builderAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    builderFeeTenthBps: 10, // 1 bps = 0.01%
  });

  assert.equal(action.type, "order");
  assert.equal(action.orders[0].t.limit.tif, "Alo");
  assert.equal(action.builder.b, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  assert.equal(action.builder.f, 10);

  // Reject excessive builder fee (> 100 tenth-bps = 0.1% perps protocol ceiling)
  assert.throws(() =>
    buildHyperliquidOrderAction({
      assetIndex: 0,
      isBuy: true,
      limitPx: "100",
      size: "1",
      builderAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      builderFeeTenthBps: 150,
    })
  );
});
