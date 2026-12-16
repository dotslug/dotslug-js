/** Three-state availability verdict. `uncertain` means the check could not prove either way. */
export type AvailabilityStatus = 'available' | 'taken' | 'uncertain';

/** Registrars with live price quotes. */
export const REGISTRAR_IDS = [
  'cloudflare',
  'porkbun',
  'spaceship',
  'dynadot',
  'namecheap',
  'namecom',
  'godaddy',
] as const;
export type RegistrarId = (typeof REGISTRAR_IDS)[number];

/** All 30 supported username / handle platforms. */
export const HANDLE_PLATFORMS = [
  'x',
  'github',
  'npm',
  'pypi',
  'youtube',
  'bluesky',
  'telegram',
  'discord',
  'gitlab',
  'huggingface',
  'dockerhub',
  'crates',
  'rubygems',
  'homebrew',
  'devto',
  'hackernews',
  'substack',
  'medium',
  'figma',
  'dribbble',
  'gumroad',
  'linktree',
  'buymeacoffee',
  'producthunt',
  'tiktok',
  'twitch',
  'pinterest',
  'instagram',
  'reddit',
  'linkedin',
] as const;
export type HandlePlatform = (typeof HANDLE_PLATFORMS)[number];

/** Deep Social platforms (prepaid packs only, requires `deepSocial: true`). */
export const DEEP_SOCIAL_PLATFORMS = ['producthunt', 'instagram', 'reddit', 'linkedin'] as const;
export type DeepSocialPlatform = (typeof DEEP_SOCIAL_PLATFORMS)[number];

export const TLD_PRESETS = ['core', 'brand', 'tech', 'creator', 'all'] as const;
export type TldPreset = (typeof TLD_PRESETS)[number];

export const HANDLE_PRESETS = ['core', 'dev', 'creator', 'social', 'all'] as const;
export type HandlePreset = (typeof HANDLE_PRESETS)[number];

export type HandleCategory = 'core' | 'dev' | 'creator' | 'social';
export type HandleTransportTier = 'direct' | 'xfeed' | 'deep_proxy';

/** Account plan reported in the `X-Dotslug-Plan` header. */
export type DotslugPlan = 'anonymous' | 'free' | 'prepaid';

/** Unresolved settlement status reported in the `X-Dotslug-Refund-Status` header. */
export type DotslugRefundStatus = 'open' | 'refund_uncertain' | 'debit_uncertain';

/** Pack suggested by structured 401/402/429 errors. */
export type RecommendedPack = 'starter_pack' | 'builder_pack' | 'scale_pack';

export type DotslugClientOptions = {
  /** Dotslug API key (`dsl_live_...`). Defaults to the `DOTSLUG_API_KEY` env var. Optional: anonymous requests work. */
  apiKey?: string;
  /** Override base URL (defaults to `https://dotslug.com`). */
  baseUrl?: string;
  /** Request timeout in milliseconds (defaults to `30000`). `0` disables the timeout. */
  timeoutMs?: number;
  /** Additional default headers sent on every request. */
  headers?: Record<string, string>;
  /** Custom `fetch` implementation for testing or specialized runtimes. */
  fetch?: typeof globalThis.fetch;
};

/** Options shared by single and batch checks. All fields are optional. */
export type CheckOptions = {
  /** Explicit TLD list (2-24 lowercase letters, no leading dot, max 30). */
  tlds?: readonly string[];
  /** Explicit handle platforms (max 30). Pass `[]` to skip handle checks. */
  handles?: readonly HandlePlatform[];
  tldPreset?: TldPreset;
  handlePreset?: HandlePreset;
  /** Include Deep Social platforms (prepaid packs only). */
  deepSocial?: boolean;
  includeDomains?: boolean;
  includeHandles?: boolean;
  /** Bypass cached verdicts (billed as Extended). */
  forceRefresh?: boolean;
};

export type CheckAllOptions = CheckOptions & {
  /** Names per request. Defaults to 50 (10 with `deepSocial`). Use 3 for anonymous or 5 for a free key. */
  chunkSize?: number;
};

export type RegistrarPriceQuote = {
  registrar: RegistrarId;
  registrarName: string;
  tld: string;
  firstYearUsd: number;
  renewalUsd: number;
  currency: 'USD';
  atCost: boolean;
  /** Direct official registrar registration link. */
  buyUrl: string;
  note?: string;
};

export type DomainAvailabilityResult = {
  domain: string;
  tld: string;
  status: AvailabilityStatus;
  /** How the verdict was obtained (for example `rdap`, `dns`, `cache`). */
  method: string;
  cached: boolean;
  checkedAt: string;
  latencyMs: number;
  registrars: RegistrarPriceQuote[];
  cheapestFirstYear: RegistrarPriceQuote | null;
  cheapestRenewal: RegistrarPriceQuote | null;
  vaneformSlug: string | null;
  vaneformUrl: string | null;
  reason?: string;
};

export type HandleAvailabilityResult = {
  platform: HandlePlatform;
  platformLabel: string;
  category?: HandleCategory;
  tier?: HandleTransportTier;
  handle: string;
  status: AvailabilityStatus;
  profileUrl: string;
  /** How the verdict was obtained (for example `http`, `registry`, `cache`). */
  method: string;
  cached: boolean;
  checkedAt: string;
  latencyMs: number;
  reason?: string;
};

export type NameCheckSummary = {
  availableDomains: number;
  takenDomains: number;
  uncertainDomains: number;
  availableHandles: number;
  takenHandles: number;
  uncertainHandles: number;
};

export type NameCheckMeta = {
  tldPreset?: TldPreset;
  handlePreset?: HandlePreset;
  deepSocialIncluded?: boolean;
  unitsCharged?: number;
};

export type NameCheckResponse = {
  query: string;
  slug: string;
  requestedTld: string | null;
  domains: DomainAvailabilityResult[];
  handles: HandleAvailabilityResult[];
  summary: NameCheckSummary;
  checkedAt: string;
  durationMs: number;
  meta?: NameCheckMeta;
};

export type BatchCheckResponse = {
  results: NameCheckResponse[];
  count: number;
  durationMs: number;
};

/** Quota metadata read from `X-Dotslug-*` response headers. `null` when the header is absent. */
export type DotslugUsage = {
  /** Units left in the current allowance (`X-Dotslug-Remaining`). */
  remaining: number | null;
  /** `anonymous`, `free`, or `prepaid` (`X-Dotslug-Plan`). */
  plan: DotslugPlan | null;
  /** Units charged by this call (`X-Dotslug-Units-Charged`); summed across chunks for `checkAll`. */
  unitsCharged: number | null;
  /** Settlement state when a waiver refund or debit commit is unresolved (`X-Dotslug-Refund-Status`). */
  refundStatus: DotslugRefundStatus | null;
  /** Low-balance or upgrade notice (`X-Dotslug-Warning`). */
  warning: string | null;
};

/** Every client method resolves to the parsed body plus quota metadata. */
export type DotslugResult<T> = {
  data: T;
  usage: DotslugUsage;
};
