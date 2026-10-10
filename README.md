# Provide

Provide is a free public web map of food, drinking water, and healthcare resources in North Carolina. A user enters a street address or ZIP code, chooses a 2, 5, or 10 mile radius, and gets a list and a map of nearby resources with hours, phone numbers, directions, and the nearest bus stop. Three map overlays show conditions that limit access: low food access by census tract (USDA), drinking water violations by community water system (EPA), and social vulnerability by census tract (CDC) with a count of safety-net providers in each tract. A volunteering section lists shifts at food, water, and health organizations, collected daily and reviewed before publication.

- Live site: https://provide-nc.org/
- Source: https://github.com/sohumvajaria/Provide

The site is static HTML, CSS, and JavaScript with no build step and no server-side code. All data is bundled as JSON and GeoJSON files produced by the Node.js scripts in this repository. The project was built for the Congressional App Challenge by four North Carolina high school students (see Team).

## Pages

| File | Purpose |
|---|---|
| `index.html` | Landing page: statistics, how it works, section previews |
| `explorer.html` | Map explorer with the Food Access, Clean Water, and Healthcare dashboards |
| `how-to.html` | User guide |
| `about-us.html` | Team, methodology, and tools |
| `volunteers.html` | Volunteering hub |
| `volunteer-find.html` | Search for volunteer shifts near an address |
| `volunteer-host.html` | Form for organizers to submit a listing |
| `join-us.html` | Form to join the team |
| `contact-us.html` | Contact form |
| `sources.html` | Data sources and the date each bundled file was last updated |
| `privacy.html` | Short explanation of what the site stores |
| `privacy-policy.html` | Privacy policy |
| `terms-of-service.html` | Terms of service |

## Explorer

### Search

- Input is a street address or a ZIP code. Addresses are geocoded with Photon (OpenStreetMap data); five-digit ZIP codes are resolved with Zippopotam.us. Locations outside North Carolina are rejected with a message. The browser's geolocation can be used instead of typing an address.
- Radius: 2, 5, or 10 miles. Results are sorted by distance and show the walking time.
- The search location, radius, dashboard, and filters are encoded in the URL hash, so a search can be shared by copying the link.

### Dashboards

Three dashboards share the search location and radius. Each has its own filters, its own map overlay, and its own statistics bar. The bus routes layer is available in all three.

| Dashboard | Filters | Overlay |
|---|---|---|
| Food Access | SNAP retailers, food pantries, free meals (all ages), summer meals (under 18), CEP schools, WIC clinics, farmers markets that accept EBT | Food Scarcity Tracker |
| Clean Water | Drinking water, well testing, utility offices, bill help. A toggle shows or hides unverified (inferred) locations | Water Quality Tracker |
| Healthcare | Community health centers, free and charitable clinics, health departments, pharmacies, urgent care, hospitals and emergency rooms. A toggle shows or hides community-mapped locations that are not in a registry | Health Vulnerability Tracker |

### Overlays

- Food Scarcity Tracker: USDA Food Access Research Atlas (2019) values for 2,195 census tracts. The 353 tracts that USDA flags as low income and low access (1 mile urban, 10 miles rural) are outlined.
- Water Quality Tracker: EPA Safe Drinking Water Information System (SDWIS) health-based violations from the last three years, drawn on EPA community water system service area boundaries. The file has 1,921 polygons: 1,840 service areas plus 81 county polygons used where boundary coverage is missing or incomplete. 341 systems have at least one violation in the window. Clicking a polygon shows the system name, population served, counties, violation count, contaminants, and last violation date.
- Health Vulnerability Tracker: CDC/ATSDR Social Vulnerability Index 2022 for 2,660 census tracts (19 have no score because their populations are too small). Each tract also carries the number of mapped safety-net providers inside it. Of the 661 tracts in the most vulnerable quartile, 434 contain no safety-net provider.
- NC bus routes: 820 routes and 9,226 stops from GTFS feeds. With the layer on, each result shows the nearest stop to the search point and to the destination, with walking time. Walking time is computed at 20 minutes per mile. The bus time is a heuristic based on straight-line distance at 12 mph and does not use timetables.

### Result details

- Open-now status is computed from the published hours string in Eastern time. Text that cannot be parsed is shown as "Hours vary - call ahead" rather than guessed.
- Summer meal sites are marked active from June through August and CEP schools during the school year (September through May). Out-of-season sites are shown greyed, not hidden.
- Each location has a details panel with phone, directions (a Google Maps link), copy address, and a save button. Saved places are kept in the browser only.
- Print list produces a printable version of the current results.
- The SNAP estimate ("Can I get SNAP?") compares household size and gross monthly income with the NC DHHS FNS 360.02 limits (200 percent of the poverty level, effective October 1, 2026) and links to ePASS. It is an estimate; eligibility is decided by the county Department of Social Services.
- Dark mode and three text sizes are available.
- When few pantry results are found, the Explorer points to NC 211 online and by phone (2-1-1).

## Data

Counts are from the files in `data/` as of 2026-10-10. `sources.html` shows the date each file was last updated, read from `data/manifest.json`.

### Food

| File | Records | Source |
|---|---|---|
| `snap-nc.json` and `snap/` | 8,969 SNAP retailers statewide; 225 geohash-4 shards plus `snap/index.json` so the Explorer loads only nearby retailers | USDA FNS SNAP Retailer Locator (ArcGIS layer) |
| `nc211-food-pantries.json` | 502 | NC 211 |
| `nc211-soup-kitchens.json` | 188 | NC 211 |
| `foodbankcenc-locations.json` | 548 | Food Bank of Central and Eastern North Carolina Food Finder |
| `wic-nc.json` | 158 | NC DHHS WIC agency directory |
| `summer-meals-nc.json` | 1,118 sites | NC DPI summer meal sites, with the USDA Summer Meals Site Finder as fill |
| `cep-schools-nc.json` | 1,926 schools | NC DPI Community Eligibility Provision annual notification report |
| `farmers-markets-ebt-nc.json` | 264 | USDA SNAP retailer file, store type farmers market. Incentive programs are attached only when the program operator names the market |
| `snap-income-limits-nc.json` | income limit table | NC DHHS FNS 360.02, 200 percent of poverty, effective October 1, 2026 |

### Water

| File | Records | Source |
|---|---|---|
| `water-access-nc.json` | 674 | OpenStreetMap drinking water fixtures (Overpass API) |
| `public-venues-water-nc.json` | 3,679 | OpenStreetMap public venues where water is typically available; inferred |
| `libraries-nc.json` | 393 | North Carolina public library directory; inferred |
| `rec-centers-nc.json` | 49 | City of Charlotte and City of Raleigh recreation center pages; inferred |
| `campus-water-nc.json` | 58 | North Carolina Community College System campuses; inferred |
| `parks-water-nc.json` | 59 | NC State Parks, Recreation.gov, and OpenStreetMap federal park data; inferred |
| `rest-areas-nc.json` | 45 | NCDOT rest areas and welcome centers |
| `healthcare-water-nc.json` | 201 | Hospitals and health departments re-expressed as water venues; derived from the health files below |
| `well-testing-nc.json` | 100 | County health departments that test private well water |
| `extension-offices-nc.json` | 101 | NC Cooperative Extension county centers |
| `testing-labs-nc.json` | 46 | NC State Laboratory of Public Health and NC DEQ certified drinking water laboratory lists |
| `health-satellites-nc.json` | 9 | County health department satellite clinics |
| `water-utility-offices-nc.json` | 141 | EPA SDWIS community water systems matched to an office location |
| `water-utility-contacts-nc.json` | contact lookup by PWSID | EPA SDWIS |
| `dss-offices-nc.json` | 90 | NC DHHS county DSS directory |
| `water-assistance-nc.json` | 3 | Utility bill assistance programs confirmed by the team |

### Health

| File | Records | Source |
|---|---|---|
| `health-centers-nc.json` | 774 | HRSA Health Center service delivery and look-alike sites |
| `free-clinics-nc.json` | 58 | NC Association of Free and Charitable Clinics member directory |
| `health-departments-nc.json` | 96 | NC DHHS Division of Public Health local health department directory |
| `pharmacies-nc.json` | 2,872 | CMS NPPES NPI Registry |
| `urgent-care-nc.json` | 354 | CMS NPPES NPI Registry |
| `hospitals-nc.json` | 110 | CMS Hospital General Information |

### Overlays and reference files

| File | Contents | Source |
|---|---|---|
| `nc-food-desert.geojson` | 2,195 tracts, 353 flagged | USDA Food Access Research Atlas 2019 on 2010 census tract geometry |
| `nc-water-systems.geojson` | 1,921 polygons: 1,840 service areas and 81 county fallbacks | EPA SDWIS violations joined by PWSID to EPA community water system service area boundaries |
| `nc-health-vulnerability.geojson` | 2,660 tracts | CDC/ATSDR SVI 2022 with American Community Survey 2018-2022 variables; tract geometry from Census TIGERweb (2020) |
| `gtfs-nc-routes.geojson` | 820 routes, 9,226 stops | GTFS feeds published by North Carolina transit agencies |
| `nc-counties.geojson` | 100 counties | Census TIGERweb; used for county matching |
| `volunteer-opportunities.json` | 71 published listings | Volunteer pipeline (see below) |
| `manifest.json` | last-updated date per file | Built at deploy by `scripts/build-data-manifest.js` |

Pipeline files that the site does not load: `nc-sites.json` (the merged food feed used by the coverage audit), the regional food bank feed caches (`metrolina.json`, `nwnc.json`, `senc.json`, `interfaith.json`, `manna-mobile.json`, `albemarle-mobile.json`, `vivery/`), `overrides.json`, `coverage-audit.json`, and `volunteer-pending.json` (unreviewed listings, excluded from deployment).

### Live requests at search time

Bundled files are the primary source. These requests run when a user searches and fall back to the bundled data if they fail:

- Photon (photon.komoot.io) for address geocoding and Zippopotam.us for ZIP codes
- USDA FNS ArcGIS SNAP retailer layer when a local shard is missing
- NC 211 search API for pantries and free meals
- Food Bank CENC Food Finder
- Feeding America ArcGIS food bank layers
- NC DPI and USDA summer meal layers, in season, when the bundled snapshot is empty
- Overpass API (OpenStreetMap) for drinking water fixtures
- Map tiles from OpenStreetMap and from CARTO (Voyager and Positron)

## Methods

- Bulk geocoding uses the Census Bureau batch geocoder (`src/lib/census-batch.js`) with a Nominatim second pass for addresses the Census geocoder cannot match (`src/lib/geocode-fallback.js`). Records that still cannot be placed are excluded rather than approximated.
- Cross-provider deduplication (`src/lib/dedupe.js`) takes candidate pairs from geohash-6 cells and their neighbors. Distance is the primary gate; normalized name and address confirm a match. Records from the same feed merge only on their external ID.
- Known non-food records are removed at load time (`src/lib/exclusions.js`). Manual corrections that must survive a re-fetch are applied from `data/overrides.json` (`src/lib/overrides.js`).
- Feed refreshes write added, removed, and changed records to `data/history/<date>/` (`src/lib/feed-cache.js`).
- Recurring distribution schedules are parsed conservatively (`src/lib/schedule.js`); unparseable text is kept as the original string rather than turned into a date.
- Water locations carry a `verified` flag. OpenStreetMap-mapped fixtures are verified; libraries, recreation centers, campuses, parks, rest areas, and other public venues are inferred and labeled unverified in the popup.
- Water quality is aggregated by community water system service area, not by county, so a user sees the system that serves their address. County polygons are used only where service area coverage is missing or below 50 percent (`scripts/prepare-water-quality.mjs`). Polygons are simplified with `@turf/simplify` and coordinates are rounded before writing.
- The health vulnerability layer joins SVI 2022 themes with counts of mapped safety-net providers (health centers, free clinics, health departments) and other care sites inside each tract (`scripts/prepare-health-vulnerability.mjs`).
- Overpass requests are retried with growing delays and every successful response is cached under `data/.cache/` (ignored by git), so an interrupted statewide fetch resumes where it stopped.

## Volunteer listings

`scripts/volunteers/run.mjs` collects shifts from the sources in `scripts/volunteers/sources.json`, validates and normalizes them, and publishes trusted listings to `data/volunteer-opportunities.json`. Listings from untrusted sources stay in `data/volunteer-pending.json`, which is removed before deployment.

- Adapters: Galaxy Digital portals, CERVIS, iCal feeds, JSON-LD event markup, Idealist, and a fallback that reduces a page to text and asks Claude Haiku (Anthropic API) to extract only the shifts the page states. Every extracted item is schema-checked and malformed items are dropped.
- Source discovery (`discover.mjs`) runs every third UTC day: the same model searches for public pages that list dated volunteer shifts at NC food, water, and health organizations; each candidate page is verified (`verify-org.mjs`) before it is appended as an untrusted source.
- The pipeline runs daily at 10:17 UTC through GitHub Actions (`.github/workflows/volunteers.yml`), commits any data changes, and then triggers the deploy workflow.
- Organizer submissions from `volunteer-host.html` are emailed to the team and reviewed by hand.
- Aggregators that are deliberately not scraped, and why, are listed in `scripts/volunteers/README.md`.

## Running locally

Serve the repository over HTTP so the JSON and GeoJSON files load:

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080/ or http://localhost:8080/explorer.html. Node.js 20 or newer and `npm install` are needed only for the scripts below.

## Refreshing data

Each `npm run` script rewrites one or more files in `data/`. Scripts that geocode (pharmacies, hospitals, health departments, utilities, WIC) are slow because the Census batch geocoder and Nominatim are rate limited.

| Area | Scripts |
|---|---|
| Food | `fetch-snap-nc`, `refresh-food-sources`, `parse-wic`, `retry-wic-geocode`, `fetch-summer-meals`, `fetch-cep-schools`, `fetch-farmers-markets-ebt`, `refresh-vivery`, `refresh-metrolina`, `refresh-nwnc`, `refresh-senc`, `refresh-interfaith`, `refresh-manna-mobile`, `refresh-albemarle-mobile`, `merge-all-sites`, `coverage-audit`, `prepare-food-desert` |
| Water | `fetch-water-access`, `fetch-public-venues-water`, `fetch-libraries`, `fetch-rec-centers`, `fetch-campus-water`, `fetch-parks-water`, `fetch-rest-areas`, `fetch-well-testing`, `fetch-extension-offices`, `fetch-testing-labs`, `fetch-health-satellites`, `fetch-water-utilities`, `fetch-dss-offices`, `fetch-water-assistance`, `prepare-healthcare-water`, `prepare-water-quality` |
| Health | `fetch-health-centers`, `fetch-free-clinics`, `fetch-health-departments`, `fetch-hospitals`, `fetch-pharmacies`, `fetch-urgent-care`, `prepare-health-vulnerability` |
| Transit | `refresh-gtfs` |
| Checks | `verify-snap-loader`, `test-charlotte-food`, `prove-summer-meals` |
| Site | `stamp-assets`, `capture-explorer-preview`, `vendor:leaflet` |

The OpenStreetMap fetchers issue statewide Overpass queries, and Overpass blocks an IP after a burst of them. Set `PROVIDE_OVERPASS_CACHE_ONLY=1` to run against `data/.cache/` without touching the network.

## Tests

Unit tests for dedupe, schedule parsing, and open-now status (Node test runner):

```bash
npm install && npm test
```

Volunteer pipeline tests:

```bash
cd scripts/volunteers && npm ci && node --test
```

## Deployment

- A push to `main` runs `.github/workflows/deploy.yml`, which builds `data/manifest.json`, removes `data/volunteer-pending.json`, and mirrors the repository to the web host over FTPS with lftp. Files deleted from the repository are deleted from the host. `.github/`, `scripts/`, and `node_modules/` are not uploaded.
- Cloudflare caches CSS, JavaScript, and images in front of the host. `npm run stamp-assets` rewrites every local CSS and JavaScript URL in the HTML with a hash of the file contents; run it after editing CSS or JavaScript so a deploy is never masked by a cached asset. Image URLs (favicons, the logo, the explorer preview) carry `?v=` stamps that are changed by hand when the file changes.

## Privacy and analytics

- There are no accounts and no server-side database. Search state lives in the URL. Saved places, display preferences, and the mobile tour flag are stored in the browser's localStorage.
- Google Analytics (gtag.js) is loaded on every page for traffic measurement. See `privacy-policy.html`.
- The contact, join, and volunteer listing forms post to Web3Forms, which emails the team. The Web3Forms access keys and the NC 211 API key are present in the client-side code.

## Repository layout

```
*.html                      pages (see Pages)
app.js                      Explorer: map, filters, overlays, results, transit estimates
data-sources.js             loading and fallback logic for every dataset and live source
explorer-mobile.js          Explorer layout on small screens
hours-status.js             open-now status from an hours string
snap-estimate.js            SNAP eligibility estimate
volunteer-find.js           volunteer search page
other *.js                  one script per page feature (navigation, forms, preferences, tooltips)
style.css                   all styles
assets/                     images, partner logos, technology icons
data/                       bundled datasets, SNAP shards, manifest
scripts/                    data fetch and prepare scripts (Node.js)
scripts/volunteers/         volunteer listing pipeline, adapters, fixtures, tests
src/lib/                    shared pipeline library: dedupe, schedule, geocoding, Overpass client, feed caches
src/providers/states/nc/    per-source providers for NC food feeds
vendor/leaflet/             Leaflet 1.9.4
.github/workflows/          deploy.yml, volunteers.yml
```

## Attribution

Map data is from OpenStreetMap contributors under the Open Database License. Tiles are served by OpenStreetMap and CARTO. Leaflet is used under the BSD 2-Clause license. Federal and state datasets (USDA, EPA, CDC/ATSDR, HRSA, CMS, Census Bureau, NC DHHS, NC DPI, NCDOT) are public data. NC 211, Feeding America, Food Bank of Central and Eastern North Carolina, and NCAFCC data are used as published by those organizations. Icons in the Explorer are from Lucide (ISC license). Fonts are DM Sans, Syne, and Allura from Google Fonts.

## Team

- Alan Cai, North Carolina School of Science and Mathematics, class of 2027
- Grace Cai, MCHS, class of 2030
- Matthew Gervescu, Ballantyne Ridge High School, class of 2028
- Sohum Vajaria, North Carolina School of Science and Mathematics, class of 2028

Contact: https://provide-nc.org/contact-us.html

## License

This repository does not yet include a license file. `package.json` declares ISC.
