import {
  APIError,
  AuthenticationError,
  DotslugError,
  type DotslugErrorOptions,
  InsufficientCreditsError,
  RateLimitError,
} from './errors.ts';
import {
  DEEP_SOCIAL_PLATFORMS,
  HANDLE_PLATFORMS,
  HANDLE_PRESETS,
  REGISTRAR_IDS,
  TLD_PRESETS,
  type BatchCheckResponse,
  type CheckAllOptions,
  type CheckOptions,
  type DotslugClientOptions,
  type DotslugPlan,
  type DotslugRefundStatus,
  type DotslugResult,
  type DotslugUsage,
  type NameCheckResponse,
  type RecommendedPack,
} from './types.ts';

export const DEFAULT_BASE_URL = 'https://dotslug.com';
export const DEFAULT_TIMEOUT_MS = 30_000;
export const SDK_VERSION = '0.1.0';
/** Maximum names per batch request accepted by the API. */
export const MAX_BATCH_SIZE = 50;
/** Maximum names per batch request when `deepSocial` is enabled. */
export const MAX_DEEP_SOCIAL_BATCH_SIZE = 10;

const SDK_USER_AGENT = `dotslug-js/${SDK_VERSION}`;
const CHECK_PATH = '/api/v1/check';
const PLANS: readonly string[] = ['anonymous', 'free', 'prepaid'];
const PACKS: readonly string[] = ['starter_pack', 'builder_pack', 'scale_pack'];

type JsonRecord = Record<string, unknown>;

/** Reads `DOTSLUG_API_KEY` from Node/Bun `process.env` or Deno `Deno.env` without throwing. */
function readEnvApiKey(): string | undefined {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    const fromProcess = proc?.env?.DOTSLUG_API_KEY;
    if (fromProcess) return fromProcess;
  } catch {
    // Environment access can be denied (for example Deno without --allow-env).
  }
  try {
    const deno = (globalThis as { Deno?: { env?: { get(key: string): string | undefined } } }).Deno;
    return deno?.env?.get('DOTSLUG_API_KEY');
  } catch {
    return undefined;
  }
}

function parseIntHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === '') return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

const REFUND_STATUS_RANK: Record<string, number> = {
  open: 1,
  refund_uncertain: 2,
  debit_uncertain: 3,
};

function pickHigherRefundStatus(
  a: DotslugRefundStatus | null,
  b: DotslugRefundStatus | null,
): DotslugRefundStatus | null {
  if (!a) return b;
  if (!b) return a;
  return (REFUND_STATUS_RANK[b] ?? 0) > (REFUND_STATUS_RANK[a] ?? 0) ? b : a;
}

function parseUsage(headers: Headers): DotslugUsage {
  const plan = headers.get('x-dotslug-plan')?.trim() ?? '';
  const refundStatus = headers.get('x-dotslug-refund-status')?.trim() ?? '';
  const warning = headers.get('x-dotslug-warning')?.trim() ?? '';
  return {
    remaining: parseIntHeader(headers, 'x-dotslug-remaining'),
    plan: PLANS.includes(plan) ? (plan as DotslugPlan) : null,
    unitsCharged: parseIntHeader(headers, 'x-dotslug-units-charged'),
    refundStatus: (refundStatus || null) as DotslugRefundStatus | null,
    warning: warning || null,
  };
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function int(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function requireName(value: string, field: string): string {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string.`);
  const cleaned = value.trim();
  if (!cleaned) throw new RangeError(`${field} must not be empty.`);
  return cleaned;
}

function requireNames(names: readonly string[]): string[] {
  if (!Array.isArray(names) || names.length === 0) {
    throw new RangeError('names must be a non-empty array of strings.');
  }
  return names.map((name, idx) => requireName(name, `names[${idx}]`));
}

async function decodeResponse(response: Response): Promise<JsonRecord> {
  const usage = parseUsage(response.headers);
  let rawText = '';
  try {
    rawText = await response.text();
  } catch (cause) {
    throw new DotslugError(
      `Failed to read Dotslug API response body (HTTP ${response.status}): ${cause instanceof Error ? cause.message : String(cause)}`,
      { statusCode: response.status, usage, cause },
    );
  }
  let parsed: unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : undefined;
  } catch {
    parsed = undefined;
  }
  const body =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as JsonRecord) : undefined;

  if (!response.ok) {
    const err =
      body?.error && typeof body.error === 'object' && !Array.isArray(body.error)
        ? (body.error as JsonRecord)
        : undefined;
    const trimmed = rawText.trim();
    const message =
      str(err?.message) ??
      (trimmed
        ? `Dotslug API returned HTTP ${response.status}: ${trimmed.slice(0, 200)}`
        : `Dotslug API returned HTTP ${response.status}.`);
    const pack = err?.recommendedPack;
    const retryAfter = parseIntHeader(response.headers, 'retry-after');
    const opts: DotslugErrorOptions = {
      statusCode: response.status,
      code: str(err?.code),
      agentHint: str(err?.agentHint),
      upgradeUrl: str(err?.upgradeUrl),
      accountUrl: str(err?.accountUrl),
      remaining: int(err?.remaining),
      requestedUnits: int(err?.requestedUnits),
      recommendedPack:
        typeof pack === 'string' && PACKS.includes(pack)
          ? (pack as RecommendedPack)
          : pack === null
            ? null
            : undefined,
      retryAfter: retryAfter ?? undefined,
      usage,
      body: body ?? (trimmed || undefined),
    };
    if (response.status === 401) throw new AuthenticationError(message, opts);
    if (response.status === 402) throw new InsufficientCreditsError(message, opts);
    if (response.status === 429) throw new RateLimitError(message, opts);
    throw new APIError(message, opts);
  }

  if (!body) {
    throw new APIError(`Dotslug API returned invalid or non-object JSON (HTTP ${response.status}).`, {
      statusCode: response.status,
      usage,
      body: rawText.trim().slice(0, 200) || undefined,
    });
  }
  return body;
}

const VALID_STATUSES = new Set(['available', 'taken', 'uncertain']);
const VALID_DOMAIN_METHODS = new Set(['rdap', 'whois', 'dns', 'upstream', 'cache']);
const VALID_HANDLE_METHODS = new Set(['http', 'registry', 'api', 'xfeed', `h${'op'}`, 'proxy', 'cache', 'skipped']);
const VALID_REGISTRARS = new Set<string>(REGISTRAR_IDS);
const VALID_HANDLE_PLATFORMS = new Set<string>(HANDLE_PLATFORMS);
const VALID_TLD_PRESETS = new Set<string>(TLD_PRESETS);
const VALID_HANDLE_PRESETS = new Set<string>(HANDLE_PRESETS);
const VALID_HANDLE_CATEGORIES = new Set(['core', 'dev', 'creator', 'social']);
const VALID_HANDLE_TIERS = new Set(['direct', 'xfeed', 'deep_proxy']);
const VALID_TLD_RE = /^[a-z]{2,24}$/;
const UTC_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;
const ASCII_PRINTABLE_RE = /^[\x21-\x7e]+$/;
const RAW_HTTP_AUTH_RE = /^https?:\/\/([^/?#]+)(?:[/?#]|$)/i;
const DNS_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const NUMERIC_OR_HEX_LABEL_RE = /^(?:\d+|0[xX][0-9a-fA-F]*)$/;
const NUMERIC_DOT_RE = /^[\d.]+$/;
const STRICT_IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;
const SUMMARY_FIELDS = [
  'availableDomains',
  'takenDomains',
  'uncertainDomains',
  'availableHandles',
  'takenHandles',
  'uncertainHandles',
] as const;

function isPlainObject(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonNegativeInt(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidIpv4(host: string): boolean {
  return STRICT_IPV4_RE.test(host) && host.split('.').every((part) => Number(part) <= 255);
}

function isValidDnsHost(host: string): boolean {
  const trimmed = host.endsWith('.') ? host.slice(0, -1) : host;
  if (trimmed.length === 0 || trimmed.length > 253 || trimmed.includes('..')) return false;
  const labels = trimmed.split('.');
  if (!labels.every((label) => DNS_LABEL_RE.test(label))) return false;
  return !NUMERIC_OR_HEX_LABEL_RE.test(labels[labels.length - 1]!);
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !ASCII_PRINTABLE_RE.test(value)) return false;
  const authMatch = RAW_HTTP_AUTH_RE.exec(value);
  if (!authMatch) return false;
  const authority = authMatch[1]!;
  if (authority.includes('@')) return false;

  let rawHost = authority;
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx <= 1) return false;
    rawHost = authority.slice(0, closeIdx + 1);
    if (rawHost.includes('%')) return false;
    const rest = authority.slice(closeIdx + 1);
    if (rest) {
      if (!/^:\d+$/.test(rest)) return false;
      const p = Number(rest.slice(1));
      if (!Number.isInteger(p) || p < 1 || p > 65535) return false;
    }
  } else {
    const colonIdx = authority.indexOf(':');
    if (colonIdx !== -1) {
      if (colonIdx === 0 || authority.indexOf(':', colonIdx + 1) !== -1) return false;
      const portStr = authority.slice(colonIdx + 1);
      if (!/^\d+$/.test(portStr)) return false;
      const p = Number(portStr);
      if (!Number.isInteger(p) || p < 1 || p > 65535) return false;
      rawHost = authority.slice(0, colonIdx);
    }
  }

  try {
    const u = new URL(value);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return false;
    if (rawHost.startsWith('[')) {
      return u.hostname.startsWith('[') && u.hostname.endsWith(']') && !u.hostname.includes('%');
    }
    if (NUMERIC_DOT_RE.test(rawHost) || NUMERIC_DOT_RE.test(u.hostname)) {
      return isValidIpv4(rawHost) && isValidIpv4(u.hostname);
    }
    if (isValidIpv4(rawHost) && isValidIpv4(u.hostname)) return true;
    return isValidDnsHost(rawHost) && isValidDnsHost(u.hostname);
  } catch {
    return false;
  }
}

function isIsoDatetime(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const m = UTC_DATETIME_RE.exec(value);
  if (!m) return false;
  const d = new Date(value);
  return (
    !Number.isNaN(d.getTime()) &&
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() + 1 === Number(m[2]) &&
    d.getUTCDate() === Number(m[3]) &&
    d.getUTCHours() === Number(m[4]) &&
    d.getUTCMinutes() === Number(m[5]) &&
    d.getUTCSeconds() === Number(m[6])
  );
}

function isValidQuote(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.registrar === 'string' &&
    VALID_REGISTRARS.has(value.registrar) &&
    typeof value.registrarName === 'string' &&
    value.registrarName.length > 0 &&
    typeof value.tld === 'string' &&
    VALID_TLD_RE.test(value.tld) &&
    isNonNegativeFinite(value.firstYearUsd) &&
    isNonNegativeFinite(value.renewalUsd) &&
    value.currency === 'USD' &&
    typeof value.atCost === 'boolean' &&
    isHttpUrl(value.buyUrl) &&
    (value.note === undefined || typeof value.note === 'string')
  );
}

function isValidSummary(value: unknown): boolean {
  return isPlainObject(value) && SUMMARY_FIELDS.every((key) => isNonNegativeInt(value[key]));
}

function isValidMeta(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    (value.tldPreset === undefined || (typeof value.tldPreset === 'string' && VALID_TLD_PRESETS.has(value.tldPreset))) &&
    (value.handlePreset === undefined || (typeof value.handlePreset === 'string' && VALID_HANDLE_PRESETS.has(value.handlePreset))) &&
    (value.deepSocialIncluded === undefined || typeof value.deepSocialIncluded === 'boolean') &&
    (value.unitsCharged === undefined || isNonNegativeInt(value.unitsCharged))
  );
}

function isValidDomainResult(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.domain === 'string' &&
    value.domain.length > 0 &&
    typeof value.tld === 'string' &&
    VALID_TLD_RE.test(value.tld) &&
    typeof value.status === 'string' &&
    VALID_STATUSES.has(value.status) &&
    typeof value.method === 'string' &&
    VALID_DOMAIN_METHODS.has(value.method) &&
    typeof value.cached === 'boolean' &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.latencyMs) &&
    Array.isArray(value.registrars) &&
    value.registrars.every(isValidQuote) &&
    'cheapestFirstYear' in value &&
    (value.cheapestFirstYear === null || isValidQuote(value.cheapestFirstYear)) &&
    'cheapestRenewal' in value &&
    (value.cheapestRenewal === null || isValidQuote(value.cheapestRenewal)) &&
    'vaneformSlug' in value &&
    (value.vaneformSlug === null || typeof value.vaneformSlug === 'string') &&
    'vaneformUrl' in value &&
    (value.vaneformUrl === null || isHttpUrl(value.vaneformUrl)) &&
    (value.reason === undefined || typeof value.reason === 'string')
  );
}

function isValidHandleResult(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.platform === 'string' &&
    VALID_HANDLE_PLATFORMS.has(value.platform) &&
    typeof value.platformLabel === 'string' &&
    value.platformLabel.length > 0 &&
    typeof value.handle === 'string' &&
    value.handle.length > 0 &&
    typeof value.status === 'string' &&
    VALID_STATUSES.has(value.status) &&
    isHttpUrl(value.profileUrl) &&
    typeof value.method === 'string' &&
    VALID_HANDLE_METHODS.has(value.method) &&
    typeof value.cached === 'boolean' &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.latencyMs) &&
    (value.category === undefined || (typeof value.category === 'string' && VALID_HANDLE_CATEGORIES.has(value.category))) &&
    (value.tier === undefined || (typeof value.tier === 'string' && VALID_HANDLE_TIERS.has(value.tier))) &&
    (value.reason === undefined || typeof value.reason === 'string')
  );
}

function isNameCheckObject(value: unknown, expectedName?: string): value is NameCheckResponse {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.query === 'string' &&
    value.query.trim().length > 0 &&
    (expectedName === undefined || value.query === expectedName) &&
    typeof value.slug === 'string' &&
    value.slug.trim().length > 0 &&
    'requestedTld' in value &&
    (value.requestedTld === null || (typeof value.requestedTld === 'string' && VALID_TLD_RE.test(value.requestedTld))) &&
    isValidSummary(value.summary) &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.durationMs) &&
    Array.isArray(value.domains) &&
    value.domains.every(isValidDomainResult) &&
    Array.isArray(value.handles) &&
    value.handles.every(isValidHandleResult) &&
    (value.meta === undefined || isValidMeta(value.meta))
  );
}

function validateSingleResponse(
  data: unknown,
  expectedName: string,
  usage: DotslugUsage,
): NameCheckResponse {
  if (!isNameCheckObject(data, expectedName)) {
    throw new APIError('Unexpected name-check response shape from Dotslug API.', {
      statusCode: 200,
      usage,
      body: data,
    });
  }
  return data;
}

function validateBatchResponse(
  data: unknown,
  expectedNames: readonly string[],
  usage: DotslugUsage,
): BatchCheckResponse {
  const record = isPlainObject(data) ? data : undefined;
  const results = record?.results;
  const ok =
    Boolean(record) &&
    typeof record?.count === 'number' &&
    record.count === expectedNames.length &&
    isNonNegativeFinite(record?.durationMs) &&
    Array.isArray(results) &&
    results.length === expectedNames.length &&
    results.every((item, idx) => isNameCheckObject(item, expectedNames[idx]));
  if (!ok) {
    throw new APIError(
      `Unexpected batch response from Dotslug API: expected ${expectedNames.length} ordered result(s).`,
      { statusCode: 200, usage, body: data },
    );
  }
  return data as BatchCheckResponse;
}

/**
 * Client for the Dotslug domain & username availability API.
 *
 * Works anonymously (15 units / 24h per IP, batch <= 3). Pass `apiKey` or set
 * `DOTSLUG_API_KEY` for a free or prepaid key.
 */
export class DotslugClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  private readonly defaultHeaders: Record<string, string>;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: DotslugClientOptions = {}) {
    const apiKey = (options.apiKey ?? readEnvApiKey() ?? '').trim();
    const base = (options.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/u, '');
    if (!base) throw new RangeError('baseUrl must not be empty.');
    const fetchFn = options.fetch ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new TypeError('No global fetch implementation available; pass options.fetch.');
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new RangeError('timeoutMs must be a non-negative number.');
    }

    this.baseUrl = base;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchFn;
    this.defaultHeaders = {
      Accept: 'application/json',
      'User-Agent': SDK_USER_AGENT,
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...options.headers,
    };
  }

  private async post<T>(body: JsonRecord): Promise<DotslugResult<T>> {
    const controller = new AbortController();
    const timer =
      this.timeoutMs > 0 ? setTimeout(() => controller.abort(), this.timeoutMs) : undefined;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${CHECK_PATH}`, {
        method: 'POST',
        headers: { ...this.defaultHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (cause) {
      if (timer !== undefined) clearTimeout(timer);
      if (controller.signal.aborted) {
        throw new DotslugError(`Dotslug request timed out after ${this.timeoutMs}ms.`, { cause });
      }
      throw new DotslugError(
        `Dotslug request failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
    try {
      const data = (await decodeResponse(response)) as T;
      return { data, usage: parseUsage(response.headers) };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /** Check one name across domains and handles (`POST /api/v1/check` with `name`). */
  async check(name: string, options: CheckOptions = {}): Promise<DotslugResult<NameCheckResponse>> {
    const cleanedName = requireName(name, 'name');
    const result = await this.post<NameCheckResponse>({ ...options, name: cleanedName });
    return { data: validateSingleResponse(result.data, cleanedName, result.usage), usage: result.usage };
  }

  /**
   * Check up to 50 names in one request (`POST /api/v1/check` with `names`).
   * Limits: anonymous <= 3, free key <= 5, prepaid <= 50 (<= 10 with `deepSocial`).
   */
  async checkBatch(
    names: readonly string[],
    options: CheckOptions = {},
  ): Promise<DotslugResult<BatchCheckResponse>> {
    const cleaned = requireNames(names);
    const result = await this.post<BatchCheckResponse>({ ...options, names: cleaned });
    return {
      data: validateBatchResponse(result.data, cleaned, result.usage),
      usage: result.usage,
    };
  }

  /**
   * Check any number of names by splitting them into sequential batch requests.
   * Results keep input order; `usage.unitsCharged` is summed and the rest comes from the last chunk.
   */
  async checkAll(
    names: readonly string[],
    options: CheckAllOptions = {},
  ): Promise<DotslugResult<BatchCheckResponse>> {
    const { chunkSize, ...checkOptions } = options;
    const cleaned = requireNames(names);
    const hasDeepTargets = hasDeepSocialTargets(checkOptions);
    const limit = hasDeepTargets ? MAX_DEEP_SOCIAL_BATCH_SIZE : MAX_BATCH_SIZE;
    const size = chunkSize ?? limit;
    if (!Number.isInteger(size) || size < 1 || size > limit) {
      throw new RangeError(`chunkSize must be an integer between 1 and ${limit}.`);
    }

    const results: NameCheckResponse[] = [];
    let durationMs = 0;
    let usage: DotslugUsage = { remaining: null, plan: null, unitsCharged: null, refundStatus: null, warning: null };
    let unitsCharged: number | null = null;
    let completedChunks = 0;
    for (let start = 0; start < cleaned.length; start += size) {
      let chunk: DotslugResult<BatchCheckResponse>;
      try {
        chunk = await this.checkBatch(cleaned.slice(start, start + size), checkOptions);
      } catch (err) {
        const completedUsage = completedChunks > 0 ? { ...usage, unitsCharged } : undefined;
        if (err instanceof DotslugError) {
          if (completedUsage) {
            (err as { completedUsage?: DotslugUsage }).completedUsage = completedUsage;
          }
          throw err;
        }
        throw new DotslugError(
          `Dotslug checkAll failed: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err, completedUsage },
        );
      }
      completedChunks += 1;
      results.push(...chunk.data.results);
      durationMs += chunk.data.durationMs;
      if (chunk.usage.unitsCharged !== null) {
        unitsCharged = (unitsCharged ?? 0) + chunk.usage.unitsCharged;
      }
      usage = {
        ...chunk.usage,
        refundStatus: pickHigherRefundStatus(usage.refundStatus, chunk.usage.refundStatus),
        warning: chunk.usage.warning ?? usage.warning,
      };
    }
    return {
      data: { results, count: results.length, durationMs },
      usage: { ...usage, unitsCharged },
    };
  }
}

function hasDeepSocialTargets(opts: CheckOptions): boolean {
  if (opts.includeHandles === false) return false;
  if (opts.handles !== undefined) {
    return opts.handles.some((h) => (DEEP_SOCIAL_PLATFORMS as readonly string[]).includes(h));
  }
  if (opts.handlePreset !== undefined) {
    return (
      Boolean(opts.deepSocial) &&
      (opts.handlePreset === 'creator' || opts.handlePreset === 'social' || opts.handlePreset === 'all')
    );
  }
  return false;
}
