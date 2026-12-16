# Dotslug TypeScript / JavaScript SDK

Official zero-dependency TypeScript/JavaScript SDK for the [Dotslug](https://dotslug.com) domain and username availability API.

- **30 curated TLDs** (+ any ICANN TLD), **30 handle platforms**, **7 registrars**, **zero affiliate links**
- **3-state verdicts** (`available`, `taken`, `uncertain`) — never guesses when a lookup is inconclusive
- **Zero runtime dependencies** — uses native `fetch` and `AbortController`
- **Multi-runtime** — works in Node.js 18+, Bun, Deno, browsers, and Cloudflare Workers

## Install

> Registry packages `dotslug-sdk` (npm) and `@dotslug/sdk` (JSR) are pending 2FA/scope publish. Build from the official GitHub repository in the meantime:

### From GitHub source (Node.js / Bun / Deno)

```bash
git clone https://github.com/dotslug/dotslug-js.git
cd dotslug-js
npm install && npm run build
```

Or import directly from a local checkout in Deno (`deno run --allow-net --allow-env`):

```ts
import { DotslugClient } from './src/index.ts';
```

### Once published to npm & JSR

```bash
# npm install dotslug-sdk
# deno add jsr:@dotslug/sdk
# npx jsr add @dotslug/sdk
```

## Quickstart

Anonymous requests work out of the box (15 Core units / 24h per IP, batch `<= 3`). Pass `apiKey` or set `DOTSLUG_API_KEY` for higher quotas and larger batches.

### Node.js / Bun / Workers (local clone; `'dotslug-sdk'` once published)

```ts
import { DotslugClient, availableDomains, availableHandles } from './dist/index.js';

const dotslug = new DotslugClient({
  apiKey: process.env.DOTSLUG_API_KEY, // optional
});

const { data, usage } = await dotslug.check('launchgrid', {
  tlds: ['com', 'ai', 'io', 'dev'],
  handles: ['github', 'npm', 'x'],
});

console.log('Available domains:', availableDomains(data).map((d) => d.domain));
console.log('Available handles:', availableHandles(data).map((h) => h.platform));
console.log('Remaining units:', usage.remaining, 'Plan:', usage.plan);
```

### Deno (local clone; `'@dotslug/sdk'` once published to JSR)

```ts
import { DotslugClient, availableDomains } from './src/index.ts';

const dotslug = new DotslugClient(); // reads DOTSLUG_API_KEY from Deno.env if allowed
const { data } = await dotslug.check('launchgrid', { tlds: ['com', 'ai'], handles: [] });
console.log(availableDomains(data).map((d) => d.domain));
```

## Batch Checks & Auto-Chunking

Use `checkBatch` for a single request (anonymous `<= 3`, free key `<= 5`, prepaid `<= 50`, or `<= 10` when resolved handles include Deep Social platforms `producthunt`, `instagram`, `reddit`, `linkedin`), or `checkAll` to automatically split longer lists into sequential batches:

```ts
const { data, usage } = await dotslug.checkAll(
  ['launchgrid', 'gridforge', 'slugcraft', 'stackmint'],
  {
    tldPreset: 'tech',
    handlePreset: 'dev',
    chunkSize: 2, // optional; defaults to 50 (10 when resolved targets include Deep Social)
  },
);

for (const item of data.results) {
  console.log(item.slug, item.summary);
}
console.log('Total units charged:', usage.unitsCharged);
```

> **Deep Social & Extended note**: Metering and the 10-name batch cap follow resolved targets. Core (`<= 10` TLDs, `<= 8` non-deep handles, cached, zero deep targets) bills `1` unit/name; Extended (`> 10` TLDs, `> 8` non-deep handles, or `forceRefresh: true`) bills `2` units/name; Deep Social (`producthunt`, `instagram`, `reddit`, `linkedin`) bills `3` units/name (`4` with Extended) and applies a `10`-name batch limit whenever resolved handles include any deep platform (via `deepSocial: true` paired with `handlePreset: 'all' | 'social' | 'creator'`, or via explicit deep `handles` even without `deepSocial`). When zero deep targets resolve (e.g. `includeHandles: false`, `handles: []`, or default/`core`/`dev` handles), the request uses the 50-name cap and meters as Core (`1u`) or Extended (`2u` if `> 10` TLDs, `> 8` non-deep handles, or `forceRefresh: true`).

## 3-State Verdicts

Every domain and handle returns `status: 'available' | 'taken' | 'uncertain'`. Treat `uncertain` as unknown (never coerce it to `available`) and re-check or inspect `reason`:

```ts
import { availableDomains, uncertainDomains } from './dist/index.js';

const { data } = await dotslug.check('launchgrid', { tlds: ['com', 'ai', 'io'] });

const free = availableDomains(data);
const needsRetry = uncertainDomains(data);

for (const d of needsRetry) {
  console.log(`${d.domain} was uncertain: ${d.reason ?? 'upstream inconclusive'}`);
}
```

## Best 3-Year Registrar Quote

Compare 3-year total cost (`firstYearUsd + 2 * renewalUsd`, rounded to cents) across all 7 supported registrars (`cloudflare`, `porkbun`, `spaceship`, `dynadot`, `namecheap`, `namecom`, `godaddy`), sorted by 3-year total, then renewal, then first year, preferring at-cost registrars on ties:

```ts
import { availableDomains, bestThreeYearQuote, threeYearTotalUsd } from './dist/index.js';

const { data } = await dotslug.check('launchgrid', { tlds: ['com', 'ai'], handles: [] });

for (const domain of availableDomains(data)) {
  const best = bestThreeYearQuote(domain);
  if (best) {
    console.log(
      `${domain.domain}: $${threeYearTotalUsd(best)} over 3 years via ${best.registrarName} (${best.buyUrl})`,
    );
  }
}
```

## Error Handling

All SDK errors extend `DotslugError`. HTTP errors throw `APIError` or a specific subclass (`AuthenticationError`, `InsufficientCreditsError`, `RateLimitError`) with structured remediation fields:

```ts
import {
  APIError,
  AuthenticationError,
  DotslugClient,
  DotslugError,
  InsufficientCreditsError,
  RateLimitError,
} from './dist/index.js';

const dotslug = new DotslugClient();

try {
  await dotslug.check('launchgrid');
} catch (err) {
  if (err instanceof AuthenticationError) {
    console.error('Auth error:', err.code, err.accountUrl);
  } else if (err instanceof InsufficientCreditsError) {
    console.error(
      'Upgrade needed:',
      err.code,
      'remaining:',
      err.remaining,
      'recommended:',
      err.recommendedPack,
      err.upgradeUrl,
      err.agentHint,
    );
  } else if (err instanceof RateLimitError) {
    console.error(`Rate limited; retry after ${err.retryAfter ?? 60}s`);
  } else if (err instanceof APIError) {
    console.error('API error:', err.statusCode, err.code, err.message);
  } else if (err instanceof DotslugError) {
    console.error('Network or timeout error:', err.message);
  }
}
```

## Vercel AI SDK Tool Example

```ts
import { tool } from 'ai';
import { z } from 'zod';
import {
  DotslugClient,
  availableDomains,
  availableHandles,
  bestThreeYearQuote,
  threeYearTotalUsd,
} from './dist/index.js';

const dotslug = new DotslugClient({ apiKey: process.env.DOTSLUG_API_KEY });

export const checkBrandNameTool = tool({
  description: 'Check domain and username availability for a candidate brand or project name.',
  parameters: z.object({
    name: z.string().min(1).max(128),
    tlds: z.array(z.string()).optional(),
  }),
  execute: async ({ name, tlds }) => {
    const { data, usage } = await dotslug.check(name, { tlds, handlePreset: 'dev' });
    return {
      slug: data.slug,
      availableDomains: availableDomains(data).map((d) => {
        const best = bestThreeYearQuote(d);
        return {
          domain: d.domain,
          bestRegistrar: best?.registrarName ?? null,
          threeYearUsd: best ? threeYearTotalUsd(best) : null,
          buyUrl: best?.buyUrl ?? null,
        };
      }),
      uncertainDomains: data.domains.filter((d) => d.status === 'uncertain').map((d) => d.domain),
      availableHandles: availableHandles(data).map((h) => ({
        platform: h.platform,
        profileUrl: h.profileUrl,
      })),
      remainingUnits: usage.remaining,
    };
  },
});
```

## Pricing & Metering

- **Anonymous**: 15 units/24h per IP, batch `<= 3`
- **Free key**: 100 non-expiring signup units, batch `<= 5`, 20 req/min
- **Paid packs** (batch `<= 50`, or `<= 10` with `deepSocial`): Launch `$5` = 2,500 units · Builder `$19` = 12,000 · Scale `$49` = 40,000
- **Metering**: Core 1 unit/name; Extended (`> 10` TLDs, `> 8` non-deep handles, or `forceRefresh`) 2 units/name; Deep Social (`producthunt`, `instagram`, `reddit`, `linkedin`) 3 units/name (4 with Extended); all-uncertain = 0 units.

## Links

- Homepage: https://dotslug.com
- Docs: https://dotslug.com/docs
- OpenAPI: https://dotslug.com/openapi.json
- Pricing: https://dotslug.com/pricing
- API keys: https://dotslug.com/account
- MCP: https://dotslug.com/mcp (setup: https://dotslug.com/mcp-server)
- CLI: `npx github:dotslug/dotslug` ([github.com/dotslug/dotslug](https://github.com/dotslug/dotslug))
