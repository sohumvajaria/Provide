# Volunteer pipeline

`run.mjs` publishes trusted listings to `data/volunteer-opportunities.json`. Untrusted listings stay in `data/volunteer-pending.json`.

## Aggregators left disabled

VolunteerMatch listings now live on Idealist. `https://www.volunteermatch.org/` redirects to `https://www.idealist.org/volunteermatch`. There is no separate keyless listing API, so there is no VolunteerMatch adapter. Idealist city pages are read by `adapters/idealist.mjs`.

JustServe's robots.txt allows `/projects`, but the public project page is a client shell whose embedded page data is empty. Scraping that shell would not return listings. Leave JustServe disabled unless a partner API key is available from JustServe.

VolunteerHub opportunity APIs are issued per organization and require an API key from VolunteerHub. Do not scrape those portals. Leave VolunteerHub disabled until a key is configured outside the client.

## Model provider

The pipeline's three model calls (source discovery, page reading, organization checks) use OpenAI when the `OPENAI_API_KEY` repository secret is set, and Anthropic (`ANTHROPIC_API_KEY`) otherwise. `openai.mjs` translates between the two APIs, so the parsing and budget code is shared. Set the repository variable `OPENAI_MODEL` to change the OpenAI model (default `gpt-4.1-mini`). The per-run budgets still cap web searches at about $0.01 each.

## Run it for your own state or city

The pipeline is not tied to North Carolina. To run it somewhere else:

1. **Copy the folder.** `scripts/volunteers/` is self-contained (Node 20+). Run `npm ci` inside it, then `npx playwright install chromium` for pages that need JavaScript.
2. **Set your region.** `VOLUNTEER_STATE` (two-letter code, default `NC`), `VOLUNTEER_STATE_NAME` (default `North Carolina`) and `VOLUNTEER_TIMEZONE` (default `America/New_York`). Every geography check, nonprofit lookup and search query reads these.
3. **List your sources.** Replace `sources.json` with organizations near you. Each entry needs an `id`, `orgName`, listing `url`, an `adapter` (`galaxy`, `cervis`, `idealist`, `ical`, `jsonld` or `html-llm` for any other page), `trusted`, a `defaultType`, and a fallback `defaultAddress` and `defaultContactEmail`. Start with `trusted: false` until you have checked a source by hand.
4. **Add a model key.** `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` for reading free-form pages and discovering new sources. Budgets in `limits.mjs` keep a daily run to a few cents.
5. **Run it.** `node run.mjs --dry-run` prints what would change. `node run.mjs` writes `volunteer-opportunities.json` (trusted) and `volunteer-pending.json` (needs review). Approve reviewed items with `node approve.mjs <id ...>`.
6. **Schedule it.** `.github/workflows/volunteers.yml` runs the whole thing daily on GitHub Actions and commits the data.

Every listing is checked before it can publish: the address must geocode inside your state, the shift must be open and within 60 days, the organization must pass a nonprofit and website check, and duplicates and court-ordered-only roles are dropped. `node --test` runs the full test suite.
