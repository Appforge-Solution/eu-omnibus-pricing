# EU 30-Day Lowest Prior Price Calculator for TypeScript (`@appforge-solution/eu-omnibus-pricing`)

[![CI](https://github.com/Appforge-Solution/eu-omnibus-pricing/actions/workflows/ci.yml/badge.svg)](https://github.com/Appforge-Solution/eu-omnibus-pricing/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Zero-dependency TypeScript/ESM library implementing **Article 6a of Directive 98/6/EC** (inserted by **EU Omnibus Directive (EU) 2019/2161**) price-reduction compliance. See [llms.txt](llms.txt) for a concise AI-agent reference.

Calculates the legally required **30-day lowest prior price**, supports opt-in **uninterrupted progressive/deepened sale freezes** (EC Guidance `2021/C 526/02 §4.3` and Hungarian `4/2009. NFGM-SZMM` rules), prevents fake "hike-then-discount" badges, and validates storefront UI displays before publishing.

> Note: This library encodes the technical pricing rules of Article 6a of Directive 98/6/EC (as amended by Directive (EU) 2019/2161). Confirm country-specific exemptions (e.g. perishable goods, newly launched products) with your legal counsel.

## Install

Works today, straight from GitHub (the package builds itself on install):

```bash
npm install github:Appforge-Solution/eu-omnibus-pricing
```

Or from source:

```bash
git clone https://github.com/Appforge-Solution/eu-omnibus-pricing.git
cd eu-omnibus-pricing && npm ci && npm run build
```

> The npm registry package `@appforge-solution/eu-omnibus-pricing` is not published yet. Once it is, `npm install @appforge-solution/eu-omnibus-pricing` will work too. Either way the import path is the same: `@appforge-solution/eu-omnibus-pricing`.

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

### Opt-in progressive/deepened sale freeze (EC Guidance §4.3)

```ts
const progressive = evaluateDiscountCompliance({
  currentGrossMinor: 6000,
  currency: "EUR",
  history: [
    { grossMinor: 10000, effectiveFrom: "2026-10-01T00:00:00Z", currency: "EUR" },
    { grossMinor: 8000, effectiveFrom: "2026-11-10T00:00:00Z", currency: "EUR", isCampaignPrice: true, campaignId: "bf-2026" },
    { grossMinor: 7000, effectiveFrom: "2026-11-20T00:00:00Z", currency: "EUR", isCampaignPrice: true, campaignId: "bf-2026" },
  ],
  evaluatedAt: "2026-11-25T00:00:00Z",
  activeCampaignId: "bf-2026",
  options: { allowProgressiveReduction: true },
});
// progressive.priorPriceMinor === 10000, progressive.discountPercent === 40
```

## Key Guarantees

- **Integer minor units only:** Rejects floats and negative amounts so currency arithmetic never drifts.
- **Single-currency enforcement:** Throws if mixed currencies are passed in one history array.
- **Progressive/deepened reduction support:** If a sale deepens continuously (e.g. `-20% -> -30% -> -40%` without returning to regular price), the prior price stays frozen before the first wave—and breaks immediately if regular pricing returns in between.
- **Conservative `%` display:** Uses `Math.floor` by default so percentage badges never overstate actual savings.

## License

MIT — Maintained by [AppForge Solution Kft.](https://appforge.hu) (custom e-commerce, enterprise ERP, and EU compliance engineering in Budapest & the EU).
