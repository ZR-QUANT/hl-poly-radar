import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeHyperliquidMarkets,
  analyzePolymarketMarkets,
  buildHyperliquidOrderAction,
} from "../src/scanner.mjs";
import { analyzeL2Book } from "../src/orderbook.mjs";
import { RiskEngine } from "../src/risk.mjs";
import { PaperDesk } from "../src/paper.mjs";
import { formatAlertMessage, TelegramAlertRouter } from "../src/telegram.mjs";

test("analyzeHyperliquidMarkets computes exact annualized APR, basis bps, and signals", () => {
  const universe = [
    { name: "BTC", maxLeverage: 40 },
    { name: "MEME", maxLeverage: 5 },
    { name: "TINY", maxLeverage: 3 },
  ];
  const ctxs = [
    {
      funding: "0.0001",
      markPx: "100100",
      oraclePx: "100000",
      openInterest: "100",
      dayNtlVlm: "50000000",
      impactPxs: ["100090", "100110"],
    },
    {
      funding: "-0.0002",
      markPx: "0.99",
      oraclePx: "1.00",
      openInterest: "2000000",
      dayNtlVlm: "4000000",
      impactPxs: ["0.988", "0.992"],
    },
    {
      funding: "0.005",
      markPx: "1.0",
      oraclePx: "1.0",
      openInterest: "1000",
      dayNtlVlm: "5000",
    },
  ];

  const rows = analyzeHyperliquidMarkets(universe, ctxs, { minOiUsd: 500_000 });
  assert.equal(rows.length, 2);
  const btc = rows.find((r) => r.symbol === "BTC");
  const meme = rows.find((r) => r.symbol === "MEME");

  assert.ok(Math.abs(btc.fundingAprPct - 87.6) < 0.01);
  assert.ok(Math.abs(btc.basisBps - 10) < 0.01);
  assert.equal(btc.signal, "SHORT_CARRY");

  assert.ok(Math.abs(meme.fundingAprPct - -175.2) < 0.01);
  assert.equal(meme.signal, "LONG_SQUEEZE");
});

test("analyzePolymarketMarkets identifies post-2026 passive maker spread edge", () => {
  const raw = [
    {
      id: "m1",
      question: "Will Fed cut rates in March?",
      bestBid: "0.44",
      bestAsk: "0.47",
      volume24hr: 120000,
      liquidityNum: 45000,
      outcomePrices: JSON.stringify(["0.455", "0.545"]),
    },
  ];

  const out = analyzePolymarketMarkets(raw);
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0].spreadCents - 3.0) < 0.01);
  assert.equal(out[0].regime, "MAKER_REBATE_EDGE");
});

test("buildHyperliquidOrderAction enforces Post-Only Alo & max 0.1% builder fee cap", () => {
  const act = buildHyperliquidOrderAction({
    assetIndex: 0,
    isBuy: true,
    limitPx: "98500.5",
    size: "0.25",
    tif: "Alo",
    builderAddress: "0x1111111111111111111111111111111111111111",
    builderFeeTenthBps: 10,
  });

  assert.equal(act.type, "order");
  assert.equal(act.orders[0].t.limit.tif, "Alo");
  assert.equal(act.builder.f, 10);

  assert.throws(() =>
    buildHyperliquidOrderAction({
      assetIndex: 0,
      isBuy: true,
      limitPx: "100",
      size: "1",
      builderAddress: "0x1111111111111111111111111111111111111111",
      builderFeeTenthBps: 150,
    })
  );
});

test("analyzeL2Book computes exact spread, depth imbalance, and sweep slippage", () => {
  const book = analyzeL2Book(
    {
      coin: "BTC",
      time: 1700000000000,
      levels: [
        [
          { px: "99990", sz: "0.2", n: 3 },
          { px: "99950", sz: "0.5", n: 4 },
        ],
        [
          { px: "100010", sz: "0.1", n: 2 },
          { px: "100050", sz: "0.4", n: 5 },
        ],
      ],
    },
    { simulateUsd: 25_000 }
  );

  assert.equal(book.coin, "BTC");
  assert.equal(book.midPx, 100000);
  assert.ok(Math.abs(book.spreadBps - 2.0) < 0.01);
  assert.ok(book.buySlippageBps > 1.0 && book.buySlippageBps < 6.0);
  assert.ok(book.imbalancePct > 0); // Bids heavier than asks
});

test("RiskEngine blocks oversized orders, non-Alo orders, and trips drawdown circuit breaker", () => {
  const risk = new RiskEngine({ maxOrderNotionalUsd: 2000, maxDailyDrawdownPct: 3.0 });

  const okRes = risk.evaluateOrder({ coin: "BTC", notionalUsd: 1000, tif: "Alo", nowMs: 10_000 });
  assert.equal(okRes.allowed, true);

  const overRes = risk.evaluateOrder({ coin: "ETH", notionalUsd: 3000, tif: "Alo", nowMs: 10_000 });
  assert.equal(overRes.allowed, false);
  assert.match(overRes.reason, /MAX_ORDER_NOTIONAL/);

  const takerRes = risk.evaluateOrder({ coin: "SOL", notionalUsd: 500, tif: "Ioc", nowMs: 10_000 });
  assert.equal(takerRes.allowed, false);
  assert.match(takerRes.reason, /MAKER_ONLY_ALO/);

  const ddRes = risk.evaluateOrder({ coin: "ARB", notionalUsd: 500, tif: "Alo", dailyPnlPct: -3.5, nowMs: 10_000 });
  assert.equal(ddRes.allowed, false);
  assert.equal(risk.halted, true);
});

test("PaperDesk tracks live MtM PnL, closing realization, and Telegram cooldown routing", async () => {
  const desk = new PaperDesk({ startingEquityUsd: 10_000 });
  const open = desk.submitOrder({ coin: "ETH", side: "SHORT", entryPx: 3000, notionalUsd: 1500, nowMs: 10_000 });
  assert.equal(open.ok, true);

  const snap = desk.markToMarket([{ symbol: "ETH", markPx: 2940, fundingAprPct: 45 }]);
  assert.ok(Math.abs(snap.unrealizedPnlUsd - 30) < 0.01); // 2% drop on $1500 short = +$30

  const closed = desk.closePosition(open.position.id, 20_000);
  assert.equal(closed.ok, true);
  assert.ok(Math.abs(desk.realizedPnlUsd - 30) < 0.01);

  const tg = new TelegramAlertRouter({ cooldownMs: 60_000 });
  const msg = formatAlertMessage({
    symbol: "WLFI",
    signal: "LONG_SQUEEZE",
    markPx: 0.0073,
    fundingAprPct: -850,
    basisBps: -82,
    impactSpreadBps: 15,
    oiUsd: 6_500_000,
    turnoverRatio: 1.1,
  });
  assert.match(msg, /WLFI-PERP/);
  const r1 = await tg.dispatch("WLFI", msg, { dryRun: true, nowMs: 100_000 });
  const r2 = await tg.dispatch("WLFI", msg, { dryRun: true, nowMs: 120_000 });
  assert.equal(r1.dryRun, true);
  assert.equal(r2.skipped, "COOLDOWN");
});
