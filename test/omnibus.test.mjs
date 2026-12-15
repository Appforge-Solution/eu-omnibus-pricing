import test from "node:test";
import assert from "node:assert/strict";
import {
  assertCompliantDisplay,
  calculateOmnibusPriorPrice,
  evaluateDiscountCompliance,
} from "../dist/index.js";

test("computes lowest price strictly inside the 30-day window (ignoring older prices)", () => {
  const history = [
    { grossMinor: 10000, effectiveFrom: "2026-09-01T00:00:00Z", effectiveTo: "2026-10-01T00:00:00Z", currency: "HUF" },
    { grossMinor: 20000, effectiveFrom: "2026-10-01T00:00:00Z", effectiveTo: "2026-11-15T00:00:00Z", currency: "HUF" },
    { grossMinor: 18000, effectiveFrom: "2026-11-15T00:00:00Z", effectiveTo: "2026-11-25T00:00:00Z", currency: "HUF" },
    { grossMinor: 22000, effectiveFrom: "2026-11-25T00:00:00Z", currency: "HUF" },
  ];

  const prior = calculateOmnibusPriorPrice(history, "2026-12-01T00:00:00Z");
  assert.equal(prior.priorPriceMinor, 18000);
  assert.equal(prior.progressiveFreezeApplied, false);
  assert.equal(prior.currency, "HUF");

  const fakeSale = evaluateDiscountCompliance({
    currentGrossMinor: 19000,
    currency: "HUF",
    history,
    evaluatedAt: "2026-12-01T00:00:00Z",
  });
  assert.equal(fakeSale.canAnnounceReduction, false);
  assert.equal(fakeSale.priorPriceMinor, 18000);

  const realSale = evaluateDiscountCompliance({
    currentGrossMinor: 14400,
    currency: "HUF",
    history,
    evaluatedAt: "2026-12-01T00:00:00Z",
  });
  assert.equal(realSale.canAnnounceReduction, true);
  assert.equal(realSale.savingMinor, 3600);
  assert.equal(realSale.discountPercent, 20);
});

test("defaults to strict 30-day rolling lowest; progressive freeze is opt-in (EC Guidance 2021/C 526/02 §4.3)", () => {
  const history = [
    { grossMinor: 10000, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
    { grossMinor: 8000, effectiveFrom: "2026-11-10T00:00:00Z", currency: "EUR", isCampaignPrice: true, campaignId: "bf-2026" },
    { grossMinor: 7000, effectiveFrom: "2026-11-20T00:00:00Z", currency: "EUR", isCampaignPrice: true, campaignId: "bf-2026" },
  ];

  // Default (strict EU baseline): prior price is 7000 -> 14% off
  const strict = evaluateDiscountCompliance({
    currentGrossMinor: 6000,
    currency: "EUR",
    history,
    evaluatedAt: "2026-11-25T00:00:00Z",
    activeCampaignId: "bf-2026",
  });
  assert.equal(strict.progressiveFreezeApplied, false);
  assert.equal(strict.priorPriceMinor, 7000);
  assert.equal(strict.discountPercent, 14);

  // Opt-in progressive reduction freeze: prior stays frozen at 10000 -> 40% off
  const deepened = evaluateDiscountCompliance({
    currentGrossMinor: 6000,
    currency: "EUR",
    history,
    evaluatedAt: "2026-11-25T00:00:00Z",
    activeCampaignId: "bf-2026",
    options: { allowProgressiveReduction: true },
  });
  assert.equal(deepened.canAnnounceReduction, true);
  assert.equal(deepened.progressiveFreezeApplied, true);
  assert.equal(deepened.priorPriceMinor, 10000);
  assert.equal(deepened.discountPercent, 40);
});

test("rejects 100 -> 70 -> 80 price increase and expired campaign gaps even with progressive opt-in", () => {
  const activeHistory = [
    { grossMinor: 100, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
    { grossMinor: 70, effectiveFrom: "2026-11-10T00:00:00Z", currency: "EUR", isCampaignPrice: true, campaignId: "bf-2026" },
  ];

  // Raising price from 70 to 80 MUST NOT be approved as a 20% discount!
  const priceHike = evaluateDiscountCompliance({
    currentGrossMinor: 80,
    currency: "EUR",
    history: activeHistory,
    evaluatedAt: "2026-11-15T00:00:00Z",
    activeCampaignId: "bf-2026",
    options: { allowProgressiveReduction: true },
  });
  assert.equal(priceHike.canAnnounceReduction, false);
  assert.equal(priceHike.progressiveFreezeApplied, false);
  assert.equal(priceHike.priorPriceMinor, 70);

  // Expired campaign gap MUST NOT trigger progressive freeze!
  const expiredHistory = [
    { grossMinor: 100, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
    {
      grossMinor: 70,
      effectiveFrom: "2026-11-10T00:00:00Z",
      effectiveTo: "2026-11-12T00:00:00Z",
      currency: "EUR",
      isCampaignPrice: true,
      campaignId: "bf-2026",
    },
  ];
  const afterExpiry = evaluateDiscountCompliance({
    currentGrossMinor: 65,
    currency: "EUR",
    history: expiredHistory,
    evaluatedAt: "2026-11-15T00:00:00Z",
    activeCampaignId: "bf-2026",
    options: { allowProgressiveReduction: true },
  });
  assert.equal(afterExpiry.progressiveFreezeApplied, false);
  assert.equal(afterExpiry.priorPriceMinor, 70);
});

test("uses exact integer percentage arithmetic (100 -> 71 equals 29%, never 28%) and ignores future scheduled entries", () => {
  const history = [
    { grossMinor: 100, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
    // Open-ended future scheduled price change must not throw during historical evaluation
    { grossMinor: 120, effectiveFrom: "2026-12-20T00:00:00Z", currency: "EUR" },
  ];

  const evalResult = evaluateDiscountCompliance({
    currentGrossMinor: 71,
    currency: "EUR",
    history,
    evaluatedAt: "2026-11-15T00:00:00Z",
  });
  assert.equal(evalResult.canAnnounceReduction, true);
  assert.equal(evalResult.priorPriceMinor, 100);
  assert.equal(evalResult.discountPercent, 29);
});

test("assertCompliantDisplay catches non-compliant struck prices and inflated percentage badges", () => {
  const evalResult = evaluateDiscountCompliance({
    currentGrossMinor: 8000,
    currency: "EUR",
    history: [{ grossMinor: 10000, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" }],
    evaluatedAt: "2026-11-15T00:00:00Z",
  });

  assert.equal(
    assertCompliantDisplay(evalResult, {
      showsStruckPrice: true,
      shownPriorPriceMinor: 10000,
      shownDiscountPercent: 20,
    }).valid,
    true,
  );

  const missingPrior = assertCompliantDisplay(evalResult, {
    showsStruckPrice: true,
  });
  assert.equal(missingPrior.valid, false);
  assert.deepEqual(missingPrior.violations, ["missing_shown_prior_price"]);

  const bad = assertCompliantDisplay(evalResult, {
    showsStruckPrice: true,
    shownPriorPriceMinor: 12000,
    shownDiscountPercent: 33,
  });
  assert.equal(bad.valid, false);
  assert.deepEqual(bad.violations, [
    "shown_prior_price_differs_from_30d_lowest",
    "shown_discount_percent_exceeds_legal_omnibus_discount",
  ]);
});

test("rejects mixed currencies and negative or non-integer amounts", () => {
  assert.throws(() =>
    calculateOmnibusPriorPrice(
      [
        { grossMinor: 1000, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
        { grossMinor: 400000, effectiveFrom: "2026-10-15T00:00:00Z", currency: "HUF" },
      ],
      "2026-11-01T00:00:00Z",
    ),
  );

  assert.throws(() =>
    evaluateDiscountCompliance({
      currentGrossMinor: 19.99,
      currency: "EUR",
      history: [{ grossMinor: 2500, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" }],
      evaluatedAt: "2026-11-01T00:00:00Z",
    }),
  );
});
