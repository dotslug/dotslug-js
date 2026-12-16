import type {
  DomainAvailabilityResult,
  HandleAvailabilityResult,
  NameCheckResponse,
  RegistrarPriceQuote,
} from './types.ts';

/** First year plus two renewals, rounded to cents: `firstYearUsd + 2 * renewalUsd`. */
export function threeYearTotalUsd(quote: RegistrarPriceQuote): number {
  return Math.round((quote.firstYearUsd + 2 * quote.renewalUsd) * 100) / 100;
}

/**
 * Cheapest registrar over three years for one domain.
 * Sorted by 3-year total, then renewal, then first year; at-cost registrars win ties.
 * Returns `null` when the domain has no quotes.
 */
export function bestThreeYearQuote(domain: DomainAvailabilityResult): RegistrarPriceQuote | null {
  const sorted = [...domain.registrars].sort(
    (a, b) =>
      threeYearTotalUsd(a) - threeYearTotalUsd(b) ||
      a.renewalUsd - b.renewalUsd ||
      a.firstYearUsd - b.firstYearUsd ||
      Number(b.atCost) - Number(a.atCost),
  );
  return sorted[0] ?? null;
}

/** Domains with a confirmed `available` verdict. */
export function availableDomains(result: NameCheckResponse): DomainAvailabilityResult[] {
  return result.domains.filter((d) => d.status === 'available');
}

/** Domains whose verdict is `uncertain`. Re-check these before treating them as free. */
export function uncertainDomains(result: NameCheckResponse): DomainAvailabilityResult[] {
  return result.domains.filter((d) => d.status === 'uncertain');
}

/** Handles with a confirmed `available` verdict. */
export function availableHandles(result: NameCheckResponse): HandleAvailabilityResult[] {
  return result.handles.filter((h) => h.status === 'available');
}

/** Handles whose verdict is `uncertain`. */
export function uncertainHandles(result: NameCheckResponse): HandleAvailabilityResult[] {
  return result.handles.filter((h) => h.status === 'uncertain');
}
