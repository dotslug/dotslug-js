import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  APIError,
  AuthenticationError,
  DotslugClient,
  DotslugError,
  InsufficientCreditsError,
  RateLimitError,
  availableDomains,
  availableHandles,
  bestThreeYearQuote,
  threeYearTotalUsd,
  uncertainDomains,
  type DomainAvailabilityResult,
  type NameCheckResponse,
  type RegistrarPriceQuote,
} from './index.ts';

type Call = { url: string; init: RequestInit };

function mockFetch(
  responder: (call: Call) => Response | Promise<Response>,
): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return responder(call);
  }) as typeof globalThis.fetch;
  return { fetch: fetchFn, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function quote(overrides: Partial<RegistrarPriceQuote>): RegistrarPriceQuote {
  return {
    registrar: 'cloudflare',
    registrarName: 'Cloudflare',
    tld: 'com',
    firstYearUsd: 10,
    renewalUsd: 10,
    currency: 'USD',
    atCost: false,
    buyUrl: 'https://example.com/buy',
    ...overrides,
  };
}

function domain(name: string, status: DomainAvailabilityResult['status'], registrars: RegistrarPriceQuote[] = []): DomainAvailabilityResult {
  return {
    domain: name,
    tld: name.split('.').pop() ?? '',
    status,
    method: 'rdap',
    cached: false,
    checkedAt: '2026-01-01T00:00:00.000Z',
    latencyMs: 12,
    registrars,
    cheapestFirstYear: null,
    cheapestRenewal: null,
    vaneformSlug: null,
    vaneformUrl: null,
  };
}

function nameResponse(query: string): NameCheckResponse {
  return {
    query,
    slug: query,
    requestedTld: null,
    domains: [
      domain(`${query}.com`, 'taken'),
      domain(`${query}.ai`, 'available'),
      domain(`${query}.io`, 'uncertain'),
    ],
    handles: [
      {
        platform: 'github',
        platformLabel: 'GitHub',
        handle: query,
        status: 'available',
        profileUrl: `https://github.com/${query}`,
        method: 'http',
        cached: false,
        checkedAt: '2026-01-01T00:00:00.000Z',
        latencyMs: 30,
      },
    ],
    summary: {
      availableDomains: 1,
      takenDomains: 1,
      uncertainDomains: 1,
      availableHandles: 1,
      takenHandles: 0,
      uncertainHandles: 0,
    },
    checkedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 100,
  };
}

const USAGE_HEADERS = {
  'X-Dotslug-Remaining': '12',
  'X-Dotslug-Plan': 'anonymous',
  'X-Dotslug-Units-Charged': '1',
};

describe('DotslugClient', () => {
  it('sends anonymous POST JSON without Authorization and parses usage headers', async () => {
    const { fetch, calls } = mockFetch(() => json(nameResponse('launchgrid'), 200, USAGE_HEADERS));
    const client = new DotslugClient({ apiKey: '', fetch });
    const { data, usage } = await client.check(' launchgrid ', { tlds: ['com', 'ai'], handles: [] });

    assert.equal(calls.length, 1);
    const call = calls[0]!;
    assert.equal(call.url, 'https://dotslug.com/api/v1/check');
    assert.equal(call.init.method, 'POST');
    const headers = call.init.headers as Record<string, string>;
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['Content-Type'], 'application/json');
    assert.equal(headers['User-Agent'], 'dotslug-js/0.1.0');
    assert.deepEqual(JSON.parse(String(call.init.body)), {
      tlds: ['com', 'ai'],
      handles: [],
      name: 'launchgrid',
    });
    assert.equal(data.slug, 'launchgrid');
    assert.deepEqual(usage, { remaining: 12, plan: 'anonymous', unitsCharged: 1, refundStatus: null, warning: null });
  });

  it('sends the API key as a Bearer token and honors baseUrl', async () => {
    const { fetch, calls } = mockFetch(() => json(nameResponse('a')));
    const client = new DotslugClient({ apiKey: 'dsl_live_test', baseUrl: 'http://localhost:3000/', fetch });
    const { usage } = await client.check('a');
    const call = calls[0]!;
    assert.equal(call.url, 'http://localhost:3000/api/v1/check');
    assert.equal((call.init.headers as Record<string, string>).Authorization, 'Bearer dsl_live_test');
    assert.deepEqual(usage, { remaining: null, plan: null, unitsCharged: null, refundStatus: null, warning: null });
  });

  it('checkBatch posts names', async () => {
    const { fetch, calls } = mockFetch(() =>
      json({ results: [nameResponse('a'), nameResponse('b')], count: 2, durationMs: 50 }),
    );
    const client = new DotslugClient({ apiKey: '', fetch });
    const { data } = await client.checkBatch(['a', 'b'], { tldPreset: 'tech' });
    assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { tldPreset: 'tech', names: ['a', 'b'] });
    assert.equal(data.count, 2);
  });

  it('checkAll chunks names and sums unitsCharged', async () => {
    const { fetch, calls } = mockFetch(({ init }) => {
      const names = (JSON.parse(String(init.body)) as { names: string[] }).names;
      return json(
        { results: names.map(nameResponse), count: names.length, durationMs: 10 },
        200,
        { 'X-Dotslug-Units-Charged': String(names.length), 'X-Dotslug-Remaining': '90', 'X-Dotslug-Plan': 'prepaid' },
      );
    });
    const client = new DotslugClient({ apiKey: '', fetch });
    const names = Array.from({ length: 23 }, (_, i) => `n${i}`);
    const { data, usage } = await client.checkAll(names, { handlePreset: 'all', deepSocial: true });
    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => (JSON.parse(String(c.init.body)) as { names: string[] }).names.length),
      [10, 10, 3],
    );
    assert.equal(JSON.parse(String(calls[0]!.init.body)).chunkSize, undefined);
    assert.equal(data.count, 23);
    assert.deepEqual(data.results.map((r) => r.query), names);
    assert.equal(data.durationMs, 30);
    assert.deepEqual(usage, { remaining: 90, plan: 'prepaid', unitsCharged: 23, refundStatus: null, warning: null });

    calls.length = 0;
    await client.checkAll(names, { deepSocial: true });
    assert.deepEqual(
      calls.map((c) => (JSON.parse(String(c.init.body)) as { names: string[] }).names.length),
      [23],
    );

    calls.length = 0;
    await client.checkAll(names, { handlePreset: 'all', deepSocial: true, includeHandles: false });
    assert.deepEqual(
      calls.map((c) => (JSON.parse(String(c.init.body)) as { names: string[] }).names.length),
      [23],
    );

    calls.length = 0;
    await client.checkAll(names.slice(0, 12), { handles: ['instagram'] });
    assert.deepEqual(
      calls.map((c) => (JSON.parse(String(c.init.body)) as { names: string[] }).names.length),
      [10, 2],
    );
  });

  it('parses X-Dotslug-Refund-Status and preserves highest severity across checkAll chunks', async () => {
    const statuses = ['refund_uncertain', 'debit_uncertain', 'open'];
    let idx = 0;
    const { fetch } = mockFetch(({ init }) => {
      const names = (JSON.parse(String(init.body)) as { names: string[] }).names;
      const status = statuses[idx++];
      return json(
        { results: names.map(nameResponse), count: names.length, durationMs: 5 },
        200,
        status ? { 'X-Dotslug-Refund-Status': status } : undefined,
      );
    });
    const client = new DotslugClient({ apiKey: '', fetch });
    const names = Array.from({ length: 120 }, (_, i) => `n${i}`);
    const { usage } = await client.checkAll(names);
    assert.equal(usage.refundStatus, 'debit_uncertain');

    const singleClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json(nameResponse('a'), 200, { 'X-Dotslug-Refund-Status': 'open' })).fetch,
    });
    const single = await singleClient.check('a');
    assert.equal(single.usage.refundStatus, 'open');

    const errorClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() =>
        json(
          { error: { code: 'internal_error', message: 'Settlement timed out.' } },
          500,
          { 'X-Dotslug-Units-Charged': '3', 'X-Dotslug-Plan': 'prepaid', 'X-Dotslug-Refund-Status': 'debit_uncertain' },
        ),
      ).fetch,
    });
    await assert.rejects(errorClient.check('a'), (err: unknown) => {
      assert.ok(err instanceof APIError);
      assert.deepEqual(err.usage, {
        remaining: null,
        plan: 'prepaid',
        unitsCharged: 3,
        refundStatus: 'debit_uncertain',
        warning: null,
      });
      assert.equal(err.completedUsage, undefined);
      return true;
    });

    let chunkIdx = 0;
    const partialErrorClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(({ init }) => {
        const batch = (JSON.parse(String(init.body)) as { names: string[] }).names;
        chunkIdx += 1;
        if (chunkIdx === 1) {
          return json(
            { results: batch.map(nameResponse), count: batch.length, durationMs: 5 },
            200,
            { 'X-Dotslug-Units-Charged': '50', 'X-Dotslug-Plan': 'prepaid', 'X-Dotslug-Refund-Status': 'refund_uncertain' },
          );
        }
        return json(
          { error: { code: 'quota_exceeded', message: 'Not enough units.' } },
          402,
          { 'X-Dotslug-Remaining': '0', 'X-Dotslug-Plan': 'prepaid', 'X-Dotslug-Refund-Status': 'open' },
        );
      }).fetch,
    });
    await assert.rejects(
      partialErrorClient.checkAll(Array.from({ length: 75 }, (_, i) => `p${i}`)),
      (err: unknown) => {
        assert.ok(err instanceof InsufficientCreditsError);
        assert.equal(err.usage?.refundStatus, 'open');
        assert.deepEqual(err.completedUsage, {
          remaining: null,
          plan: 'prepaid',
          unitsCharged: 50,
          refundStatus: 'refund_uncertain',
          warning: null,
        });
        return true;
      },
    );

    let truncIdx = 0;
    const truncatedClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(({ init }) => {
        const batch = (JSON.parse(String(init.body)) as { names: string[] }).names;
        truncIdx += 1;
        if (truncIdx === 1) {
          return json(
            { results: batch.map(nameResponse), count: batch.length, durationMs: 5 },
            200,
            { 'X-Dotslug-Units-Charged': '50', 'X-Dotslug-Refund-Status': 'debit_uncertain' },
          );
        }
        return json({ results: [nameResponse(batch[0]!)], count: 1, durationMs: 5 }, 200);
      }).fetch,
    });
    await assert.rejects(
      truncatedClient.checkAll(Array.from({ length: 75 }, (_, i) => `t${i}`)),
      (err: unknown) => {
        assert.ok(err instanceof APIError);
        assert.equal(err.completedUsage?.unitsCharged, 50);
        assert.equal(err.completedUsage?.refundStatus, 'debit_uncertain');
        return true;
      },
    );

    let bodyReadIdx = 0;
    const bodyReadFailClient = new DotslugClient({
      apiKey: '',
      fetch: async () => {
        bodyReadIdx += 1;
        if (bodyReadIdx === 1) {
          const batch = Array.from({ length: 50 }, (_, i) => `b${i}`);
          return json(
            { results: batch.map(nameResponse), count: 50, durationMs: 5 },
            200,
            { 'X-Dotslug-Units-Charged': '50' },
          );
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'X-Dotslug-Refund-Status': 'open' }),
          text: async () => {
            throw new TypeError('stream interrupted');
          },
        } as unknown as Response;
      },
    });
    await assert.rejects(
      bodyReadFailClient.checkAll(Array.from({ length: 75 }, (_, i) => `b${i}`)),
      (err: unknown) => {
        assert.ok(err instanceof DotslugError);
        assert.equal(err.usage?.refundStatus, 'open');
        assert.equal(err.completedUsage?.unitsCharged, 50);
        return true;
      },
    );

    const dupClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() =>
        json({ results: [nameResponse('a'), nameResponse('a')], count: 2, durationMs: 5 }, 200),
      ).fetch,
    });
    await assert.rejects(dupClient.checkBatch(['a', 'b']), APIError);

    const badSingleClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json({ query: 'a', slug: 'a', domains: [], handles: [], durationMs: 'bad' }, 200)).fetch,
    });
    await assert.rejects(badSingleClient.check('a'), APIError);

    const badNestedClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() =>
        json({
          ...nameResponse('a'),
          domains: [{ domain: 'a.com', tld: 'com', status: 'bogus', method: 'rdap', cached: false, checkedAt: '2026-01-01T00:00:00.000Z', latencyMs: 1, registrars: [], cheapestFirstYear: null, cheapestRenewal: null, vaneformSlug: null, vaneformUrl: null }],
        }, 200),
      ).fetch,
    });
    await assert.rejects(badNestedClient.check('a'), APIError);

    const badOffsetDtClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json({ ...nameResponse('a'), checkedAt: '2026-01-01T00:00:00+02:00' }, 200)).fetch,
    });
    await assert.rejects(badOffsetDtClient.check('a'), APIError);

    const badMetaClient = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json({ ...nameResponse('a'), meta: { unitsCharged: true } }, 200)).fetch,
    });
    await assert.rejects(badMetaClient.check('a'), APIError);

    for (const badUrl of [
      'https://ex\tample.com/',
      'https://example.com/a b',
      'https://example.com/\n',
      'https://example.com:0/',
      'https://example.com:65536/',
      'https://example.com:bad/',
      'https://:443/',
      'https://bad host/',
      'https:///example.com',
      'https:example.com/path',
      'https://999.999.999.999/',
      'https://bücher.example/',
      'https://[fe80::1%eth0]/',
      'https://foo.123/',
      'https://foo.0x/',
      'https://foo.0X./',
      'https://0x/',
      `https://${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}/`,
    ]) {
      const payload = nameResponse('a');
      payload.handles[0]!.profileUrl = badUrl;
      const badUrlClient = new DotslugClient({
        apiKey: '',
        fetch: mockFetch(() => json(payload, 200)).fetch,
      });
      await assert.rejects(badUrlClient.check('a'), APIError);
    }

    const ipv6Payload = nameResponse('a');
    ipv6Payload.handles[0]!.profileUrl = 'https://[::1]:443/ok';
    const ipv6Client = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json(ipv6Payload, 200)).fetch,
    });
    const ipv6Res = await ipv6Client.check('a');
    assert.equal(ipv6Res.data.handles[0]!.profileUrl, 'https://[::1]:443/ok');
  });

  it('checkAll rejects chunkSize above the API limit', async () => {
    const client = new DotslugClient({ apiKey: '', fetch: mockFetch(() => json({})).fetch });
    await assert.rejects(client.checkAll(['a'], { chunkSize: 51 }), RangeError);
  });

  it('rejects empty names before calling fetch', async () => {
    const { fetch, calls } = mockFetch(() => json({}));
    const client = new DotslugClient({ apiKey: '', fetch });
    await assert.rejects(client.check('  '), RangeError);
    await assert.rejects(client.checkBatch([]), RangeError);
    assert.equal(calls.length, 0);
  });

  const structured = (code: string) => ({
    error: {
      code,
      message: `${code} message`,
      remaining: 0,
      requestedUnits: 3,
      upgradeUrl: 'https://dotslug.com/pricing',
      accountUrl: 'https://dotslug.com/account',
      recommendedPack: 'builder_pack',
      agentHint: 'Buy a pack.',
    },
  });

  it('maps 401 to AuthenticationError', async () => {
    const client = new DotslugClient({
      apiKey: 'dsl_live_bad',
      fetch: mockFetch(() => json(structured('invalid_api_key'), 401)).fetch,
    });
    await assert.rejects(client.check('a'), (err: unknown) => {
      assert.ok(err instanceof AuthenticationError);
      assert.ok(err instanceof APIError);
      assert.ok(err instanceof DotslugError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, 'invalid_api_key');
      assert.equal(err.message, 'invalid_api_key message');
      return true;
    });
  });

  it('maps 402 to InsufficientCreditsError with structured fields', async () => {
    const client = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json(structured('quota_exceeded'), 402)).fetch,
    });
    await assert.rejects(client.check('a'), (err: unknown) => {
      assert.ok(err instanceof InsufficientCreditsError);
      assert.equal(err.code, 'quota_exceeded');
      assert.equal(err.remaining, 0);
      assert.equal(err.requestedUnits, 3);
      assert.equal(err.upgradeUrl, 'https://dotslug.com/pricing');
      assert.equal(err.accountUrl, 'https://dotslug.com/account');
      assert.equal(err.recommendedPack, 'builder_pack');
      assert.equal(err.agentHint, 'Buy a pack.');
      assert.deepEqual(err.body, structured('quota_exceeded'));
      return true;
    });
  });

  it('maps 429 to RateLimitError with retryAfter', async () => {
    const client = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json(structured('rate_limit_exceeded'), 429, { 'Retry-After': '42' })).fetch,
    });
    await assert.rejects(client.check('a'), (err: unknown) => {
      assert.ok(err instanceof RateLimitError);
      assert.equal(err.retryAfter, 42);
      return true;
    });
  });

  it('maps 400 to APIError and non-JSON bodies to a truncated message', async () => {
    const bad = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => json({ error: { code: 'invalid_name', message: 'Bad name' } }, 400)).fetch,
    });
    await assert.rejects(bad.check('a'), (err: unknown) => {
      assert.ok(err instanceof APIError);
      assert.ok(!(err instanceof AuthenticationError));
      assert.equal(err.code, 'invalid_name');
      return true;
    });

    const html = new DotslugClient({
      apiKey: '',
      fetch: mockFetch(() => new Response('x'.repeat(500), { status: 502 })).fetch,
    });
    await assert.rejects(html.check('a'), (err: unknown) => {
      assert.ok(err instanceof APIError);
      assert.equal(err.statusCode, 502);
      assert.equal(err.message, `Dotslug API returned HTTP 502: ${'x'.repeat(200)}`);
      return true;
    });
  });

  it('wraps timeouts in DotslugError', async () => {
    const fetchFn = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof globalThis.fetch;
    const client = new DotslugClient({ apiKey: '', timeoutMs: 10, fetch: fetchFn });
    await assert.rejects(client.check('a'), (err: unknown) => {
      assert.ok(err instanceof DotslugError);
      assert.match(err.message, /timed out after 10ms/);
      return true;
    });
  });
});

describe('helpers', () => {
  it('computes the 3-year total rounded to cents', () => {
    assert.equal(threeYearTotalUsd(quote({ firstYearUsd: 10.11, renewalUsd: 10.22 })), 30.55);
  });

  it('picks the best 3-year quote with tie-breakers', () => {
    const d = domain('a.com', 'available', [
      quote({ registrar: 'godaddy', firstYearUsd: 1, renewalUsd: 25 }),
      quote({ registrar: 'porkbun', firstYearUsd: 11, renewalUsd: 10 }),
      quote({ registrar: 'cloudflare', firstYearUsd: 11, renewalUsd: 10, atCost: true }),
      quote({ registrar: 'namecheap', firstYearUsd: 7, renewalUsd: 12 }),
    ]);
    assert.equal(bestThreeYearQuote(d)?.registrar, 'cloudflare');
    assert.equal(bestThreeYearQuote(domain('b.com', 'available')), null);
  });

  it('filters by 3-state status', () => {
    const r = nameResponse('x');
    assert.deepEqual(availableDomains(r).map((d) => d.domain), ['x.ai']);
    assert.deepEqual(uncertainDomains(r).map((d) => d.domain), ['x.io']);
    assert.deepEqual(availableHandles(r).map((h) => h.platform), ['github']);
  });
});
