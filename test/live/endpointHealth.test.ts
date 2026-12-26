// Live endpoint health probe (PLAN 7.2). Skipped unless LIVE_PROBE=1 — the
// normal offline suite must never hit the network. Run by the weekly
// endpoint-health GitHub Actions cron (and on demand):
//
//   LIVE_PROBE=1 npx vitest run test/live/endpointHealth.test.ts
//
// What it checks, per endpoints.json (the shared cross-repo manifest):
//   - SRU: replays each endpoint's own `examples.title` query verbatim and
//     requires numberOfRecords > 0 (the examples were chosen to always hit).
//   - OAI: Identify must answer, and ListMetadataFormats must still offer the
//     endpoint's defaultMetadataPrefix (this catches the Crossref-style rot
//     where the host lives on but stops serving the format we parse).
//   - IxTheo: fetches the real proof-of-work challenge page, solves its
//     server-issued nonce via the plugin's own solver, and retries with the
//     single-use `pow_token` — a canary for the anti-bot wall changing again
//     (PLAN 4.2 changed it once; issue #26 once more).
import { describe, expect, it } from "vitest";
import {
  IXTHEO_ENDPOINTS,
  OAI_ENDPOINTS,
  SRU_ENDPOINTS,
} from "../../src/modules/librarySearch/endpoints";
import { parseRetryAfter } from "../../src/modules/librarySearch/httpUtils";
import {
  parseIxTheoChallenge,
  solveIxTheoChallenge,
} from "../../src/modules/librarySearch/ixtheoPow";

const LIVE = !!process.env.LIVE_PROBE;

// Endpoints that block/filter cloud IP ranges while working fine for real
// users: kb (http-only) resets connections from GitHub runners, b3kat's
// port 5661 is filtered there (verified 2026-07-04, issue #23; neither offers
// an https/443 alternative). hebis is likewise http-only (sru.hebis.de) with no
// https alternative, so it's assumed cloud-blocked for the same reason. Skip
// them ON RUNNERS ONLY — they are still probed by local
// `npm run probe:endpoints` runs — so the weekly cron alerts solely on failures
// that reproduce for actual users.
const CLOUD_BLOCKED_SRU = new Set(["kb", "b3kat", "hebis"]);
const ON_RUNNER = !!process.env.GITHUB_ACTIONS;

// Some catalogs reject bare bot UAs; identify like a browser, as Zotero does.
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:128.0) Gecko/20100101 Firefox/128.0",
};

// Statuses that mean "alive, but refusing for now": 429 rate limit, 423 the
// DNB's lock answer under load (2026-11-23), 503 a host shedding load.
const TRANSIENT = new Set([423, 429, 503]);
// Pauses before retries 1 and 2: a transient ECONNRESET/timeout/refusal must
// not page anyone, only failures that persist across three attempts.
const RETRY_PAUSES_MS = [5_000, 15_000];
const MAX_PAUSE_MS = 30_000;

async function fetchText(url: string, timeoutMs: number, cookie?: string) {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= RETRY_PAUSES_MS.length;
    try {
      const res = await fetch(url, {
        headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "follow",
      });
      const text = await res.text();
      if (TRANSIENT.has(res.status) && !last) {
        const wait = parseRetryAfter(res.headers.get("retry-after"));
        await sleep(Math.min(wait ?? RETRY_PAUSES_MS[attempt], MAX_PAUSE_MS));
        continue;
      }
      return { res, text };
    } catch (e) {
      if (last) {
        const target = new URL(url);
        const verb = target.searchParams.get("verb") ?? "search";
        const cause =
          e instanceof Error
            ? (e.cause as NodeJS.ErrnoException | undefined)
            : undefined;
        throw new Error(
          `Probe failed: ${target.host} ${verb} after ${attempt + 1} attempts (${cause?.code ?? cause?.message ?? String(e)})`,
          { cause: e },
        );
      }
      await sleep(RETRY_PAUSES_MS[attempt]);
    }
  }
}

// Worst case for one fetchText: three timeouts plus both pauses.
const budget = (timeoutMs: number, fetches = 1) =>
  fetches *
    ((RETRY_PAUSES_MS.length + 1) * timeoutMs +
      RETRY_PAUSES_MS.length * MAX_PAUSE_MS) +
  10_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A host that answers 429 (or the DNB's 423) is alive and rate-limiting — typically the shared
// GitHub-runner IP range (harvard did this 2026-10-26 and 2026-11-02, issue
// #37). That is not endpoint rot, so on runners it skips instead of paging;
// local `npm run probe:endpoints` runs still fail on it.
function skipIfRateLimited(
  ctx: { skip: (note?: string) => void },
  id: string,
  res: Response,
) {
  if (ON_RUNNER && (res.status === 429 || res.status === 423)) {
    ctx.skip(`${id}: HTTP ${res.status} after retries (refusing runner IPs)`);
  }
}

describe.runIf(LIVE)("SRU endpoint health (live)", () => {
  for (const [id, ep] of Object.entries(SRU_ENDPOINTS)) {
    it.skipIf(ON_RUNNER && CLOUD_BLOCKED_SRU.has(id))(
      `${id}: title example query returns hits`,
      async (ctx) => {
        const params = new URLSearchParams({
          operation: "searchRetrieve",
          version: ep.version ?? "1.1",
          query: String(ep.examples?.title),
          maximumRecords: "1",
        });
        for (const [k, v] of Object.entries(ep.queryParams ?? {})) {
          params.set(k, v);
        }
        const { res, text } = await fetchText(
          `${ep.url}?${params.toString()}`,
          30_000,
        );
        skipIfRateLimited(ctx, id, res);
        expect(res.ok, `${id}: HTTP ${res.status}`).toBe(true);
        const m = text.match(/numberOfRecords[^>]*>\s*(\d+)/);
        expect(
          m,
          `${id}: no numberOfRecords in response: ${text.slice(0, 400)}`,
        ).toBeTruthy();
        expect(
          Number(m![1]),
          `${id}: 0 hits for '${ep.examples?.title}'`,
        ).toBeGreaterThan(0);
      },
      budget(30_000),
    );
  }
});

describe.runIf(LIVE)("OAI-PMH endpoint health (live)", () => {
  for (const [id, ep] of Object.entries(OAI_ENDPOINTS)) {
    it(
      `${id}: Identify answers and default metadata prefix is offered`,
      async (ctx) => {
        const { res, text } = await fetchText(
          `${ep.url}?verb=Identify`,
          60_000,
        );
        skipIfRateLimited(ctx, id, res);
        expect(res.ok, `${id}: HTTP ${res.status}`).toBe(true);
        expect(
          /<(\w+:)?Identify[\s>]/.test(text),
          `${id}: no <Identify> in response: ${text.slice(0, 400)}`,
        ).toBe(true);

        const prefix = ep.defaultMetadataPrefix || "oai_dc";
        const { res: res2, text: formats } = await fetchText(
          `${ep.url}?verb=ListMetadataFormats`,
          60_000,
        );
        skipIfRateLimited(ctx, id, res2);
        expect(res2.ok, `${id}: ListMetadataFormats HTTP ${res2.status}`).toBe(
          true,
        );
        expect(
          Array.from(
            formats.matchAll(
              /<(?:[\w.-]+:)?metadataPrefix\b[^>]*>\s*([^<]+)<\/(?:[\w.-]+:)?metadataPrefix>/g,
            ),
            (match) => match[1].trim(),
          ).includes(prefix),
          `${id}: '${prefix}' no longer offered: ${formats.slice(0, 400)}`,
        ).toBe(true);
      },
      budget(60_000, 2),
    );
  }
});

describe.runIf(LIVE)("IxTheo proof-of-work canary (live)", () => {
  it(
    "solves the PoW wall and a search returns result markers",
    async () => {
      const ep = Object.values(IXTHEO_ENDPOINTS)[0];
      const url = `${ep.baseUrl}/Search/Results?${new URLSearchParams({
        lookfor: "Habermas",
        type: "AllFields",
      })}`;

      // 1. A cookie-less request must come back as the challenge page.
      const challenge = parseIxTheoChallenge(
        (await fetchText(url, 60_000)).text,
      );
      expect(
        challenge,
        "no IxTheo PoW challenge found — the wall likely changed again (PLAN 4.2 / issue #26)",
      ).toBeTruthy();

      // 2. Solve it and retry with the single-use token, exactly like the browser.
      const { token } = await solveIxTheoChallenge(
        globalThis.crypto,
        challenge!,
      );
      const { res, text } = await fetchText(url, 60_000, `pow_token=${token}`);
      expect(res.ok, `HTTP ${res.status}`).toBe(true);
      expect(
        /record-list|hiddenId/.test(text),
        `no result markers — PoW wall likely changed again (PLAN 4.2). ` +
          `Body starts: ${text.slice(0, 400)}`,
      ).toBe(true);
    },
    budget(60_000, 2),
  );
});
