---
name: eu-omnibus-pricing
description: Implement Article 6a of Directive 98/6/EC (inserted by EU Omnibus Directive (EU) 2019/2161) 30-day lowest prior price calculations, opt-in uninterrupted progressive/deepened sale reference freezing, and storefront discount display validation in TypeScript or JavaScript e-commerce apps.
---

# EU Omnibus Pricing Compliance Skill

Use this skill when building or auditing e-commerce discount badges, struck-through prices, sale campaigns, or price-history tracking for any EU storefront (including Hungary's 4/2009. NFGM-SZMM decree and GVH guidance).

## Core Legal Rules Enforced by `@appforge-solution/eu-omnibus-pricing`

1. **Integer minor units only:** All prices (`grossMinor`) must be passed as non-negative integers per single currency/market to avoid floating-point rounding bugs.
2. **30-day prior lowest price (`calculateOmnibusPriorPrice`):** Finds the lowest public price applied during `[evaluatedAt - 30d, evaluatedAt)`.
3. **No fake reductions (`evaluateDiscountCompliance`):** If `currentGrossMinor >= priorPriceMinor`, `canAnnounceReduction` is `false` — never render a struck price or `%` badge even if the list/RRP price is higher.
4. **Progressive/deepened sales (opt-in, EC Guidance 2021/C 526/02 §4.3):** Defaults to `allowProgressiveReduction: false` (strict 30-day rolling lowest across the EU). Pass `{ allowProgressiveReduction: true }` only for jurisdictions whose national transposition permits progressive freezes (e.g., Hungary). Any price increase (`100 -> 70 -> 80`), expired campaign gap, or return to regular pricing immediately breaks the freeze.
5. **Exact integer percentage math:** Uses BigInt integer division (`Math.floor` equivalent by default) so savings are never drifted by floats or overstated.
6. **Publish/UI gate (`assertCompliantDisplay`):** Verifies that rendered struck prices and percentage badges match the legal evaluation before going live.

## Quick Integration

```bash
# Works today (builds on install):
npm install github:Appforge-Solution/eu-omnibus-pricing
# Once published to the npm registry:
# npm install @appforge-solution/eu-omnibus-pricing
```

```ts
import { evaluateDiscountCompliance, assertCompliantDisplay } from "@appforge-solution/eu-omnibus-pricing";

const result = evaluateDiscountCompliance({
  currentGrossMinor: 14990,
  currency: "HUF",
  history: priceHistoryRows,
  evaluatedAt: new Date(),
});

if (result.canAnnounceReduction) {
  // Show struck price: result.priorPriceMinor, badge: `-${result.discountPercent}%`
}
```
