import type { DotslugUsage, RecommendedPack } from './types.ts';

export type DotslugErrorOptions = {
  statusCode?: number;
  code?: string;
  agentHint?: string;
  upgradeUrl?: string;
  accountUrl?: string;
  remaining?: number;
  requestedUnits?: number;
  recommendedPack?: RecommendedPack | null;
  /** Seconds to wait before retrying (from `Retry-After`). */
  retryAfter?: number;
  /** Quota and settlement headers (`X-Dotslug-*`) parsed from the HTTP response. */
  usage?: DotslugUsage;
  /** Aggregated quota and settlement headers from earlier chunks that succeeded before `checkAll` failed. */
  completedUsage?: DotslugUsage;
  /** Parsed JSON error body, or the raw text when the body is not JSON. */
  body?: unknown;
  cause?: unknown;
};

/** Base class for every error thrown by the SDK (network, timeout, and HTTP errors). */
export class DotslugError extends Error {
  readonly statusCode?: number;
  readonly code?: string;
  readonly agentHint?: string;
  readonly upgradeUrl?: string;
  readonly accountUrl?: string;
  readonly remaining?: number;
  readonly requestedUnits?: number;
  readonly recommendedPack?: RecommendedPack | null;
  readonly retryAfter?: number;
  readonly usage?: DotslugUsage;
  readonly completedUsage?: DotslugUsage;
  readonly body?: unknown;

  constructor(message: string, options: DotslugErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.agentHint = options.agentHint;
    this.upgradeUrl = options.upgradeUrl;
    this.accountUrl = options.accountUrl;
    this.remaining = options.remaining;
    this.requestedUnits = options.requestedUnits;
    this.recommendedPack = options.recommendedPack;
    this.retryAfter = options.retryAfter;
    this.usage = options.usage;
    this.completedUsage = options.completedUsage;
    this.body = options.body;
  }
}

/** Non-2xx HTTP response from the Dotslug API. */
export class APIError extends DotslugError {}

/** HTTP 401: `api_key_required`, `invalid_api_key`, `api_keys_unavailable`. */
export class AuthenticationError extends APIError {}

/** HTTP 402: `quota_exceeded`, `batch_upgrade_required`, `deep_social_upgrade_required`, `db_unavailable`. */
export class InsufficientCreditsError extends APIError {}

/** HTTP 429: `rate_limit_exceeded`. Check `retryAfter` (seconds). */
export class RateLimitError extends APIError {}
