# Volunteer pipeline

`run.mjs` publishes trusted listings to `data/volunteer-opportunities.json`. Untrusted listings stay in `data/volunteer-pending.json`.

## Aggregators left disabled

VolunteerMatch listings now live on Idealist. `https://www.volunteermatch.org/` redirects to `https://www.idealist.org/volunteermatch`. There is no separate keyless listing API, so there is no VolunteerMatch adapter. Idealist city pages are read by `adapters/idealist.mjs`.

JustServe's robots.txt allows `/projects`, but the public project page is a client shell whose embedded page data is empty. Scraping that shell would not return listings. Leave JustServe disabled unless a partner API key is available from JustServe.

VolunteerHub opportunity APIs are issued per organization and require an API key from VolunteerHub. Do not scrape those portals. Leave VolunteerHub disabled until a key is configured outside the client.

## Model provider

The pipeline's three model calls (source discovery, page reading, organization checks) use OpenAI when the `OPENAI_API_KEY` repository secret is set, and Anthropic (`ANTHROPIC_API_KEY`) otherwise. `openai.mjs` translates between the two APIs, so the parsing and budget code is shared. Set the repository variable `OPENAI_MODEL` to change the OpenAI model (default `gpt-4.1-mini`). The per-run budgets still cap web searches at about $0.01 each.
