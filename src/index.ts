/**
 * EU Directive (EU) 2019/2161 (Omnibus) Article 6a prior-price compliance engine.
 *
 * All monetary amounts are represented in integer minor units (e.g. cents or whole HUF)
 * to eliminate floating-point drift.
 */

export interface PriceHistoryEntry {
  /** Gross public price in integer minor units. */
  grossMinor: number;
  /** ISO 8601 timestamp or Date when this public price took effect. */
  effectiveFrom: string | Date;
  /** Optional ISO 8601 timestamp or Date when this price ended (exclusive). */
  effectiveTo?: string | Date | null;
  /** ISO 4217 currency code (e.g. "EUR", "HUF"). */
  currency: string;
  /**
   * Set true if this price was part of an uninterrupted continuous sale campaign
   * (used only when `allowProgressiveReduction: true` is opted in for jurisdictions
   * adopting EC Guidance 2021/C 526/02 §4.3).
   */
  isCampaignPrice?: boolean;
  /** Optional campaign identifier for progressive/stepped sale grouping. */
  campaignId?: string | null;
}

export interface OmnibusOptions {
  /** Lookback window in days (default: 30 per Directive 2019/2161 Art. 6a(2)). */
  lookbackDays?: number;
  /**
   * Opt-in progressive/deepened reduction rule (EC Guidance 2021/C 526/02 §4.3).
   * Because progressive reduction is a national legislative option under Art. 6a(5),
   * this defaults to `false` (strict rolling 30-day lowest price). Enable only for
   * jurisdictions whose national transposition permits progressive reduction freezes
   * (e.g. Hungary 4/2009. NFGM-SZMM decree).
   */
  allowProgressiveReduction?: boolean;
  /** Rounding mode for discount percentage display (default: "floor" — never overstate savings). */
  percentRounding?: "floor" | "round";
}

export interface PriorPriceResult {
  /** Lowest applicable public price in minor units during the lookback window, or null if no history exists. */
  priorPriceMinor: number | null;
  /** Currency verified across history entries. */
  currency: string | null;
  /** Timestamp of the lookback window start (inclusive). */
  windowStart: string;
  /** Timestamp of evaluation (exclusive upper bound of prior window). */
  evaluatedAt: string;
  /** True if progressive reduction freeze applied (prior price taken before first sale wave). */
  progressiveFreezeApplied: boolean;
  /** Number of history entries active during the lookback window. */
  entriesEvaluated: number;
}

export interface DiscountEvaluation {
  /** Whether a price reduction announcement (struck price / % badge) is legally compliant. */
  canAnnounceReduction: boolean;
  /** Current gross selling price in minor units. */
  currentGrossMinor: number;
  /** Mandatory legal prior price (30-day lowest) in minor units, or null if unavailable. */
  priorPriceMinor: number | null;
  /** Absolute saving vs. prior price in minor units (0 if no valid reduction). */
  savingMinor: number;
  /** Discount percentage calculated strictly against priorPriceMinor using exact integer math. */
  discountPercent: number;
  /** Currency code. */
  currency: string;
  /** Machine-readable compliance reasons/violations. */
  reasons: string[];
  /** True when a progressive/deepened reduction kept the pre-campaign prior price. */
  progressiveFreezeApplied: boolean;
}

const MS_PER_DAY = 86_400_000;

function toMs(value: string | Date): number {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new RangeError(`Invalid timestamp: ${String(value)}`);
  }
  return ms;
}

function assertIntegerMinor(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be a non-negative integer in minor units, received ${value}`,
    );
  }
}

interface NormalizedEntry {
  grossMinor: number;
  startMs: number;
  endMs: number;
  explicitEnd: boolean;
  currency: string;
  isCampaignPrice: boolean;
  campaignId: string | null;
}

function normalizeHistory(
  history: readonly PriceHistoryEntry[],
  evaluatedAtMs: number,
): NormalizedEntry[] {
  if (history.length === 0) return [];

  const parsed = history.map((entry) => {
    assertIntegerMinor(entry.grossMinor, "grossMinor");
    if (!entry.currency || typeof entry.currency !== "string") {
      throw new RangeError("Every price history entry must specify a currency.");
    }
    const startMs = toMs(entry.effectiveFrom);
    const explicitEndMs =
      entry.effectiveTo !== undefined && entry.effectiveTo !== null
        ? toMs(entry.effectiveTo)
        : null;
    if (explicitEndMs !== null && explicitEndMs < startMs) {
      throw new RangeError("effectiveTo cannot be earlier than effectiveFrom.");
    }
    return {
      grossMinor: entry.grossMinor,
      startMs,
      explicitEndMs,
      currency: entry.currency.toUpperCase(),
      isCampaignPrice: Boolean(entry.isCampaignPrice),
      campaignId: entry.campaignId ?? null,
    };
  });

  const firstCurrency = parsed[0]!.currency;
  for (const item of parsed) {
    if (item.currency !== firstCurrency) {
      throw new RangeError(
        `Mixed currencies in price history (${firstCurrency} vs ${item.currency}). Filter history per currency/market first.`,
      );
    }
  }

  // Exclude future scheduled entries starting strictly after evaluatedAtMs
  // so historical evaluations never fail on open-ended future entries.
  const pastOrCurrent = parsed
    .filter((item) => item.startMs <= evaluatedAtMs)
    .sort((a, b) => a.startMs - b.startMs);

  return pastOrCurrent.map((item, idx) => {
    const nextStart = pastOrCurrent[idx + 1]?.startMs ?? evaluatedAtMs;
    const endMs = item.explicitEndMs !== null ? Math.min(item.explicitEndMs, nextStart) : nextStart;
    return {
      grossMinor: item.grossMinor,
      startMs: item.startMs,
      endMs: Math.max(item.startMs, endMs),
      explicitEnd: item.explicitEndMs !== null,
      currency: item.currency,
      isCampaignPrice: item.isCampaignPrice,
      campaignId: item.campaignId,
    };
  });
}

/**
 * Determine the origin timestamp of an uninterrupted, monotonically non-increasing
 * progressive campaign active right up to `evaluatedAtMs`, only if `proposedPriceMinor`
 * (when provided) does not exceed the immediately preceding campaign price.
 */
function findProgressiveCampaignOriginMs(
  entries: readonly NormalizedEntry[],
  evaluatedAtMs: number,
  activeCampaignId?: string | null,
  proposedPriceMinor?: number,
): number | null {
  if (entries.length === 0) return null;

  // The immediately preceding entry must still be active right up to evaluatedAtMs
  // (no gap after an expired campaign).
  const latest = entries[entries.length - 1]!;
  if (!latest.isCampaignPrice) return null;
  if (latest.endMs < evaluatedAtMs) return null;

  // When campaignId is specified, require strict match (never freeze across different campaigns).
  if (activeCampaignId !== undefined && activeCampaignId !== null) {
    if (latest.campaignId !== activeCampaignId) return null;
  }

  // Progressive reduction MUST monotonically decrease (or stay equal to the current active step):
  // e.g. 100 -> 70 -> 80 is a price INCREASE, so freeze MUST NOT apply!
  if (proposedPriceMinor !== undefined && proposedPriceMinor > latest.grossMinor) {
    return null;
  }

  const targetCampaignId = activeCampaignId ?? latest.campaignId;
  let originMs = latest.startMs;
  let nextStepPrice = latest.grossMinor;

  for (let i = entries.length - 2; i >= 0; i -= 1) {
    const e = entries[i]!;
    if (!e.isCampaignPrice) break;

    if (targetCampaignId !== null && e.campaignId !== targetCampaignId) {
      break;
    }

    // Must be contiguous with no gap between campaign steps
    if (e.endMs < originMs) {
      break;
    }

    // Earlier step must have been >= later step (monotonically non-increasing)
    if (e.grossMinor < nextStepPrice) {
      break;
    }

    originMs = e.startMs;
    nextStepPrice = e.grossMinor;
  }

  return originMs;
}

/**
 * Compute exact integer percentage without IEEE-754 float drift
 * (e.g. 29/100 -> 29, never 28 from 0.28999999999999998).
 */
function computeExactPercent(
  savingMinor: number,
  priorPriceMinor: number,
  rounding: "floor" | "round",
): number {
  const num = BigInt(savingMinor) * 100n;
  const den = BigInt(priorPriceMinor);
  if (rounding === "round") {
    return Number((num + den / 2n) / den);
  }
  return Number(num / den);
}

/**
 * Calculate the mandatory EU Omnibus prior price (lowest public price applied
 * in the preceding N days, default 30 days) for a single product/variant in one currency.
 */
export function calculateOmnibusPriorPrice(
  history: readonly PriceHistoryEntry[],
  evaluatedAt: string | Date,
  options: OmnibusOptions & {
    activeCampaignId?: string | null;
    proposedPriceMinor?: number;
  } = {},
): PriorPriceResult {
  const lookbackDays = options.lookbackDays ?? 30;
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1) {
    throw new RangeError("lookbackDays must be a positive integer.");
  }
  if (options.proposedPriceMinor !== undefined) {
    assertIntegerMinor(options.proposedPriceMinor, "proposedPriceMinor");
  }

  // Default FALSE: progressive reduction freeze is a national option (EC Guidance 2021/C 526/02 §4.3).
  const allowProgressive = options.allowProgressiveReduction ?? false;
  const evalMs = toMs(evaluatedAt);
  const normalized = normalizeHistory(history, evalMs);

  let anchorMs = evalMs;
  let progressiveFreezeApplied = false;

  if (allowProgressive) {
    const campaignOrigin = findProgressiveCampaignOriginMs(
      normalized,
      evalMs,
      options.activeCampaignId,
      options.proposedPriceMinor,
    );
    if (campaignOrigin !== null) {
      anchorMs = campaignOrigin;
      progressiveFreezeApplied = true;
    }
  }

  const windowStartMs = anchorMs - lookbackDays * MS_PER_DAY;

  const activeInWindow = normalized.filter(
    (entry) => entry.startMs < anchorMs && entry.endMs > windowStartMs,
  );

  if (activeInWindow.length === 0) {
    return {
      priorPriceMinor: null,
      currency: normalized[0]?.currency ?? null,
      windowStart: new Date(windowStartMs).toISOString(),
      evaluatedAt: new Date(evalMs).toISOString(),
      progressiveFreezeApplied,
      entriesEvaluated: 0,
    };
  }

  let lowest = activeInWindow[0]!.grossMinor;
  for (const entry of activeInWindow) {
    if (entry.grossMinor < lowest) {
      lowest = entry.grossMinor;
    }
  }

  return {
    priorPriceMinor: lowest,
    currency: activeInWindow[0]!.currency,
    windowStart: new Date(windowStartMs).toISOString(),
    evaluatedAt: new Date(evalMs).toISOString(),
    progressiveFreezeApplied,
    entriesEvaluated: activeInWindow.length,
  };
}

/**
 * Evaluate whether displaying a struck price / percentage discount badge for `currentGrossMinor`
 * complies with EU Omnibus Directive 2019/2161 Article 6a.
 */
export function evaluateDiscountCompliance(params: {
  currentGrossMinor: number;
  currency: string;
  history: readonly PriceHistoryEntry[];
  evaluatedAt: string | Date;
  activeCampaignId?: string | null;
  options?: OmnibusOptions;
}): DiscountEvaluation {
  assertIntegerMinor(params.currentGrossMinor, "currentGrossMinor");
  const currency = params.currency.toUpperCase();
  const rounding = params.options?.percentRounding ?? "floor";

  const prior = calculateOmnibusPriorPrice(params.history, params.evaluatedAt, {
    ...params.options,
    activeCampaignId: params.activeCampaignId,
    proposedPriceMinor: params.currentGrossMinor,
  });

  if (prior.currency !== null && prior.currency !== currency) {
    throw new RangeError(
      `Current price currency (${currency}) does not match history currency (${prior.currency}).`,
    );
  }

  if (prior.priorPriceMinor === null) {
    return {
      canAnnounceReduction: false,
      currentGrossMinor: params.currentGrossMinor,
      priorPriceMinor: null,
      savingMinor: 0,
      discountPercent: 0,
      currency,
      reasons: ["no_prior_price_history_in_window"],
      progressiveFreezeApplied: prior.progressiveFreezeApplied,
    };
  }

  if (params.currentGrossMinor >= prior.priorPriceMinor) {
    return {
      canAnnounceReduction: false,
      currentGrossMinor: params.currentGrossMinor,
      priorPriceMinor: prior.priorPriceMinor,
      savingMinor: 0,
      discountPercent: 0,
      currency,
      reasons: ["current_price_not_below_prior_30d_lowest"],
      progressiveFreezeApplied: prior.progressiveFreezeApplied,
    };
  }

  const savingMinor = prior.priorPriceMinor - params.currentGrossMinor;
  const discountPercent = computeExactPercent(savingMinor, prior.priorPriceMinor, rounding);

  const reasons: string[] = [];
  if (discountPercent === 0) {
    reasons.push("discount_rounds_to_zero_percent");
  }

  return {
    canAnnounceReduction: discountPercent > 0,
    currentGrossMinor: params.currentGrossMinor,
    priorPriceMinor: prior.priorPriceMinor,
    savingMinor,
    discountPercent,
    currency,
    reasons,
    progressiveFreezeApplied: prior.progressiveFreezeApplied,
  };
}

/**
 * Validate a proposed storefront display badge against the legal Omnibus evaluation.
 */
export function assertCompliantDisplay(
  evaluation: DiscountEvaluation,
  displayed: {
    showsStruckPrice: boolean;
    shownPriorPriceMinor?: number | null;
    shownDiscountPercent?: number | null;
  },
): { valid: boolean; violations: string[] } {
  const violations: string[] = [];

  if (displayed.showsStruckPrice && !evaluation.canAnnounceReduction) {
    violations.push("struck_price_shown_without_valid_omnibus_reduction");
  }

  if (
    displayed.showsStruckPrice &&
    (displayed.shownPriorPriceMinor === undefined || displayed.shownPriorPriceMinor === null)
  ) {
    violations.push("missing_shown_prior_price");
  } else if (
    displayed.showsStruckPrice &&
    displayed.shownPriorPriceMinor !== evaluation.priorPriceMinor
  ) {
    violations.push("shown_prior_price_differs_from_30d_lowest");
  }

  if (
    displayed.shownDiscountPercent !== undefined &&
    displayed.shownDiscountPercent !== null &&
    displayed.shownDiscountPercent > evaluation.discountPercent
  ) {
    violations.push("shown_discount_percent_exceeds_legal_omnibus_discount");
  }

  return { valid: violations.length === 0, violations };
}
