# @appforge-solution/eu-omnibus-pricing

Zero-dependency TypeScript/ESM library for **EU Directive (EU) 2019/2161 (Omnibus) Article 6a** price-reduction compliance.

Calculates the legally required **30-day lowest prior price**, supports opt-in **uninterrupted progressive/deepened sale freezes** (EC Guidance `2021/C 526/02 §4.3` and Hungarian `4/2009. NFGM-SZMM` rules), prevents fake "hike-then-discount" badges, and validates storefront UI displays before publishing.

> Note: This library encodes the technical pricing rules of Directive (EU) 2019/2161 Article 6a. Confirm country-specific exemptions (e.g. perishable goods, newly launched products) with your legal counsel.

## Install

```bash
npm install @appforge-solution/eu-omnibus-pricing
```

Install the companion AI Agent Skill (`skills.sh`, Codex, Claude Code):

```bash
npx skills add Appforge-Solution/eu-omnibus-pricing
```

## Quick Start

```ts
import {
  evaluateDiscountCompliance,
  assertCompliantDisplay,
} from "@appforge-solution/eu-omnibus-pricing";

const history = [
  { grossMinor: 20000, effectiveFrom: "2026-10-01T00:00:00Z", currency: "HUF" },
  { grossMinor: 18000, effectiveFrom: "2026-11-10T00:00:00Z", currency: "HUF" },
  { grossMinor: 22000, effectiveFrom: "2026-11-20T00:00:00Z", currency: "HUF" },
];

const evaluation = evaluateDiscountCompliance({
  currentGrossMinor: 14400,
  currency: "HUF",
  history,
  evaluatedAt: "2026-12-01T00:00:00Z",
});

// evaluation =>
// {
//   canAnnounceReduction: true,
//   currentGrossMinor: 14400,
//   priorPriceMinor: 18000,      // 30-day lowest, NOT 22000!
//   savingMinor: 3600,
//   discountPercent: 20,         // floored against 18000
//   currency: "HUF",
//   reasons: [],
//   progressiveFreezeApplied: false
// }

const check = assertCompliantDisplay(evaluation, {
  showsStruckPrice: true,
  shownPriorPriceMinor: 18000,
  shownDiscountPercent: 20,
});
// check.valid === true
```

## Key Guarantees

- **Integer minor units only:** Rejects floats and negative amounts so currency arithmetic never drifts.
- **Single-currency enforcement:** Throws if mixed currencies are passed in one history array.
- **Progressive/deepened reduction support:** If a sale deepens continuously (e.g. `-20% -> -30% -> -40%` without returning to regular price), the prior price stays frozen before the first wave—and breaks immediately if regular pricing returns in between.
- **Conservative `%` display:** Uses `Math.floor` by default so percentage badges never overstate actual savings.

## License

MIT — Maintained by [AppForge Solution Kft.](https://appforge.hu)
