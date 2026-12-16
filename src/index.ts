/**
 * Official zero-dependency TypeScript/JavaScript SDK for the Dotslug domain &
 * username availability API. Works in Node 18+, Bun, Deno, browsers, and
 * edge runtimes such as Cloudflare Workers.
 *
 * @example
 * ```ts
 * import { DotslugClient, availableDomains } from '@dotslug/sdk';
 *
 * const dotslug = new DotslugClient();
 * const { data, usage } = await dotslug.check('launchgrid', { tlds: ['com', 'ai'], handles: ['github'] });
 * console.log(availableDomains(data).map((d) => d.domain), usage.remaining);
 * ```
 *
 * @module
 */
export {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DotslugClient,
  MAX_BATCH_SIZE,
  MAX_DEEP_SOCIAL_BATCH_SIZE,
  SDK_VERSION,
} from './client.ts';
export {
  APIError,
  AuthenticationError,
  DotslugError,
  type DotslugErrorOptions,
  InsufficientCreditsError,
  RateLimitError,
} from './errors.ts';
export {
  availableDomains,
  availableHandles,
  bestThreeYearQuote,
  threeYearTotalUsd,
  uncertainDomains,
  uncertainHandles,
} from './helpers.ts';
export {
  DEEP_SOCIAL_PLATFORMS,
  HANDLE_PLATFORMS,
  HANDLE_PRESETS,
  REGISTRAR_IDS,
  TLD_PRESETS,
} from './types.ts';
export type {
  AvailabilityStatus,
  BatchCheckResponse,
  CheckAllOptions,
  CheckOptions,
  DeepSocialPlatform,
  DomainAvailabilityResult,
  DotslugClientOptions,
  DotslugPlan,
  DotslugRefundStatus,
  DotslugResult,
  DotslugUsage,
  HandleAvailabilityResult,
  HandleCategory,
  HandlePlatform,
  HandlePreset,
  HandleTransportTier,
  NameCheckMeta,
  NameCheckResponse,
  NameCheckSummary,
  RecommendedPack,
  RegistrarId,
  RegistrarPriceQuote,
  TldPreset,
} from './types.ts';
