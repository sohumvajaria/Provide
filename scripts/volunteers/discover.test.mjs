/**
 * discover.mjs tests, fully offline. The Anthropic reply
 * (discover-api-response.json) and both pages (discover-cervis.html,
 * discover-pantry.html) are synthetic (example.org hosts, "Test" streets).
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as discover from './discover.mjs';
import { loadSources } from './run.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (name) => readFileSync(join(FIX, name), 'utf8');
const NOW = new Date('2026-10-05T10:17:00Z');

const SOURCES = [
  {
    id: 'shfbm-weekday-inspect-sort',
    orgName: 'Second Harvest Food Bank of Metrolina',
    url: 'https://www.cervistech.com/acts/webreg/eventdetail.php?event_id=16&org_id=0182&console_mode=console',
    adapter: 'cervis',
    trusted: true,
    defaultType: 'packing',
    defaultAddress: '500-B Spratt Street, Charlotte, NC 28206',
    defaultContactEmail: 'bvandyne@secondharvestmetrolina.org',
  },
  {
    id: 'iffs-food-shuttle-farm',
    orgName: 'Inter-Faith Food Shuttle',
    url: 'https://foodshuttle.galaxydigital.com/need/detail/?need_id=666535',
    adapter: 'html-llm',
    trusted: false,
    defaultType: 'other',
    defaultAddress: '2300 Dover Farm Road, Raleigh, NC 27606',
    defaultContactEmail: 'VolunteerTeam@foodshuttle.org',
  },
];

const CERVIS_URL = 'https://volunteer.example.org/acts/webreg/eventdetail.php?event_id=7&org_id=0999&console_mode=console';
const PAGES = {
  [CERVIS_URL]: read('discover-cervis.html'),
  'https://pantry.example.net/volunteer': read('discover-pantry.html'),
  'https://kitchen.example.com/serve': read('discover-pantry.html'),
};

const fakeHttp = (pages = PAGES) => ({
  crawled: [],
  async crawl(url) {
    this.crawled.push(url);
    if (!(url in pages)) throw new Error(`HTTP 404 for ${url}`);
    return pages[url];
  },
});

const apiFetch = (body = JSON.parse(read('discover-api-response.json'))) => {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  fn.calls = calls;
  return fn;
};

function tempPaths() {
  const dir = mkdtempSync(join(tmpdir(), 'discover-test-'));
  const paths = { sources: join(dir, 'sources.json'), report: join(dir, 'reports', 'discovered.json') };
  writeFileSync(paths.sources, `${JSON.stringify(SOURCES, null, 2)}\n`);
  return paths;
}

describe('discover request', () => {
  it('uses Haiku with a capped server-side web search and the no-invention rules', async () => {
    const fetchImpl = apiFetch();
    await discover.callModel(discover.buildPrompt(SOURCES, NOW), { apiKey: 'test-key', fetchImpl });
    const [{ url, init, body }] = fetchImpl.calls;
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(init.headers['x-api-key'], 'test-key');
    assert.equal(body.model, 'claude-haiku-4-5');
    assert.deepEqual(body.tools.map((t) => [t.type, t.name, t.max_uses]), [['web_search_20250305', 'web_search', discover.MAX_SEARCHES]]);
    const prompt = body.messages[0].content;
    assert.match(prompt, /DATED, sign-up-able volunteer shifts/);
    assert.match(prompt, /Charlotte, Raleigh, Durham, Greensboro, Winston-Salem, Asheville, Wilmington/);
    assert.match(prompt, /Never invent or guess a URL/);
    assert.match(prompt, /cervistech\.com, foodshuttle\.galaxydigital\.com/);
  });

  it('keeps worst-case spend under the per-run budget for searches', () => {
    assert.ok(discover.MAX_SEARCHES * 0.01 <= discover.BUDGET_USD / 2);
    assert.deepEqual(
      discover.estimateCost({ input_tokens: 21450, output_tokens: 612, server_tool_use: { web_search_requests: 3 } }),
      { inputTokens: 21450, outputTokens: 612, webSearches: 3, estimatedCostUsd: 0.0545 },
    );
  });

  it('fails without an API key', async () => {
    await assert.rejects(discover.callModel('x', { apiKey: '' }), /ANTHROPIC_API_KEY/);
  });
});

describe('discover reply parsing', () => {
  it('reads the JSON array across text blocks and drops malformed entries', async () => {
    const { text } = await discover.callModel('x', { apiKey: 'k', fetchImpl: apiFetch() });
    const { candidates, dropped, parsed } = discover.parseReply(text);
    assert.equal(parsed, true);
    assert.equal(candidates.length, 7);
    assert.deepEqual(dropped.map((d) => d.orgName), ['Fixture Social Page']);
    assert.match(dropped[0].reason, /malformed/);
  });

  it('returns nothing for prose with no array', () => {
    assert.deepEqual(discover.parseReply('I could not find anything.'), { candidates: [], dropped: [], parsed: false });
  });
});

describe('discover verification', () => {
  async function run(cap) {
    const { text } = await discover.callModel('x', { apiKey: 'k', fetchImpl: apiFetch() });
    const { candidates } = discover.parseReply(text);
    const http = fakeHttp();
    const out = await discover.verifyCandidates(candidates, { sources: SOURCES, http, now: NOW, cap });
    return { ...out, http };
  }

  it('drops known urls and domains, failed GETs, and missing quotes; adds the rest untrusted', async () => {
    const { added, dropped, http } = await run();
    assert.deepEqual(
      dropped.map((d) => [d.orgName, d.reason]),
      [
        ['Second Harvest Food Bank of Metrolina', 'url already in sources.json'],
        ['Inter-Faith Food Shuttle', 'domain foodshuttle.galaxydigital.com already in sources.json'],
        ['Fixture Pantry Again', 'domain pantry.example.net already returned earlier in this run'],
        ['Fixture Gone Clinic', 'GET failed: HTTP 404 for https://gone.example.com/shifts'],
        ['Fixture Invented Kitchen', 'evidenceQuote not found on page'],
      ],
    );
    assert.ok(!http.crawled.some((u) => /cervistech|galaxydigital/.test(u)), 'known sources are not fetched');

    const [cervisSrc, pantrySrc] = added;
    assert.equal(added.length, 2);
    assert.deepEqual(
      { ...cervisSrc, discovered: undefined },
      {
        id: 'fixture-food-bank-charlotte',
        orgName: 'Fixture Food Bank',
        url: CERVIS_URL,
        adapter: 'cervis',
        trusted: false,
        defaultType: 'packing',
        defaultAddress: '100 Test Street, Charlotte, NC 28206',
        defaultContactEmail: 'volunteer@fixture-foodbank.test',
        discovered: undefined,
      },
    );
    assert.equal(discover.emailFromPage('<a href="mailto:you@example.com">x</a>'), '', 'placeholder emails are skipped');
    assert.equal(cervisSrc.discovered.evidenceQuote, 'Sat, Oct 10, 2026 - 09:00 AM to 12:00 PM (EST)');
    assert.equal(pantrySrc.adapter, 'html-llm');
    assert.equal(pantrySrc.trusted, false);
    assert.equal(pantrySrc.defaultType, 'pantry');
    assert.equal(pantrySrc.defaultAddress, '25 Test Avenue, Durham, North Carolina 27701');
    assert.equal(pantrySrc.defaultContactEmail, '', 'no email on the page stays empty');
  });

  it('stops at the cap without fetching the rest', async () => {
    const { added, dropped, http } = await run(1);
    assert.deepEqual(added.map((s) => s.id), ['fixture-food-bank-charlotte']);
    assert.ok(dropped.some((d) => d.orgName === 'Fixture Community Pantry' && /over the cap of 1/.test(d.reason)));
    assert.deepEqual(http.crawled, [CERVIS_URL]);
  });

  it('matches quotes in visible text only, ignoring whitespace and dash style', () => {
    const html = read('discover-cervis.html');
    assert.equal(discover.quoteOnPage(html, 'Tue, Oct 13, 2026 - 01:00 PM to 03:30 PM (EST)'), true);
    assert.equal(discover.quoteOnPage('<script>var x = "Sat, Oct 10, 2026 at 9 AM shift";</script>', 'Sat, Oct 10, 2026 at 9 AM shift'), false);
    assert.equal(discover.quoteOnPage(html, 'Warehouse'), false, 'too short to count as evidence');
  });
});

describe('discover main', () => {
  const deps = (paths) => ({ paths, fetchImpl: apiFetch(), http: fakeHttp(), apiKey: 'k', log: () => {} });

  it('appends untrusted sources that run.mjs can load, and writes the report', async () => {
    const paths = tempPaths();
    assert.equal(await discover.main(['--now', NOW.toISOString()], deps(paths)), 0);

    const loaded = loadSources(paths.sources);
    assert.deepEqual(loaded.map((s) => [s.id, s.trusted]), [
      ['shfbm-weekday-inspect-sort', true],
      ['iffs-food-shuttle-farm', false],
      ['fixture-food-bank-charlotte', false],
      ['fixture-community-pantry-durham', false],
    ]);

    const report = JSON.parse(readFileSync(paths.report, 'utf8'));
    assert.equal(report.dryRun, false);
    assert.equal(report.candidates, 7);
    assert.deepEqual(report.added.map((a) => a.id), ['fixture-food-bank-charlotte', 'fixture-community-pantry-durham']);
    assert.equal(report.dropped.length, 6);
    assert.equal(report.usage.webSearches, 3);
  });

  it('writes nothing on --dry-run', async () => {
    const paths = tempPaths();
    const before = readFileSync(paths.sources, 'utf8');
    assert.equal(await discover.main(['--dry-run', '--now', NOW.toISOString()], deps(paths)), 0);
    assert.equal(readFileSync(paths.sources, 'utf8'), before);
    assert.equal(existsSync(paths.report), false);
  });
});
