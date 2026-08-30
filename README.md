# Provide

**Food, water, and healthcare access intelligence for North Carolina.** Local today. Nationwide tomorrow.

**Live Link:** https://provide-nc.org/ · **Repo:** (https://github.com/sohumvajaria/Provide)

Provide is a free, public web map that helps North Carolina residents find essential resources near any address or ZIP code. It also overlays USDA food-access data, EPA drinking water quality risk by water system, and NC transit routes so communities can see both resources and structural barriers in one place.

The Explorer is organized as **three independent dashboards** — Food Access, Clean Water, and Healthcare — selected from a dropdown at the top of the sidebar. Each has its own filters, its own map overlay, and its own remembered state, so someone who needs food tonight is not handed a map of pharmacies. **Public transit routes are shared across all three**, because a resource you cannot reach is the same problem whether it is a pantry, a water tap, or a clinic.

This project was built for North Carolina—not as a generic national product. Search is validated to NC boundaries; datasets, transit layers, and refresh scripts are tuned to state agencies and regional partners (NC DHHS, NC 211, Food Bank of Central & Eastern North Carolina, Mecklenburg SNAP cache, statewide GTFS). The architecture is designed so additional states can be added over time without rewriting the core experience.

**No login. No API keys for end users. No build step.**

---

## What it does

Enter a street address or ZIP code in North Carolina (or use **Current Location**). Choose a **2-, 5-, or 10-mile** radius. The Explorer plots matching resources on an interactive map, with category filters, directions, and optional policy layers.

| Category | What you get |
|----------|----------------|
| **SNAP retailers** | USDA FNS data; Mecklenburg County bundled cache plus live NC queries; store-type badges (supermarket vs convenience) |
| **Food pantries** | NC 211, Feeding America ArcGIS, Food Bank CENC FoodFinder (cached JSON for CORS) |
| **Free meals (all ages)** | NC 211 soup-kitchen data |
| **Free meals (under 18)** | USDA Meals for Kids API (ArcGIS fallback) |
| **WIC locations** | NC DHHS WIC Agency Directory → `data/wic-nc.json` |
| **Drinking water** | OpenStreetMap fixtures plus public venues — community centers, shelters, government buildings, post offices, museums, campuses, transit stations, markets, hospitals — where water is typically available |
| **Water utility offices** | Community water system offices (EPA SDWIS): who to call about a bill, a shutoff, or a boil-water advisory |
| **Water bill help** | Curated utility programs plus all county DSS offices |
| **Community health centers** | HRSA FQHCs and look-alikes — sliding scale, uninsured accepted |
| **Free & charitable clinics** | NC Association of Free & Charitable Clinics member directory |
| **Health departments** | All NC local health departments (NC DHHS) |
| **Pharmacies** | CMS NPPES NPI Registry |
| **Urgent care** | CMS NPPES NPI Registry |
| **Hospitals & ER** | CMS Hospital General Information, with emergency-department flag |

When pantry results are thin, the app points users to **[NC 211](https://nc211.org)** and **2-1-1** by phone. Provide maps and links—it does not enroll clients or deliver food.

### Dashboards (Explorer)

Selected from the **Dashboard** dropdown at the top of the sidebar. Switching
dashboards swaps the filter set, the map overlay, and the stats bar; each
dashboard remembers what you had toggled. Search location and radius are shared,
so switching does not re-run the search.

| Dashboard | Filters | Overlay |
|---|---|---|
| **Food Access** | SNAP, pantries, free meals (all ages), summer meals, CEP schools, WIC | Food Scarcity Tracker |
| **Clean Water** | Drinking water, well testing, utility offices, bill help | Water Quality Tracker |
| **Healthcare** | Health centers, free clinics, health departments, pharmacies, urgent care, hospitals & ER | *(none yet — care-access layers planned)* |

**NC bus routes** sit outside the dashboards and stay available in all three.

### Map layers (Explorer)

- **Food Scarcity Tracker** — USDA Food Access Research Atlas (2019) on **2,195** NC census tracts; **353** USDA-designated food deserts highlighted
- **Water Quality Tracker** — EPA SDWIS health-based violations by NC county
- **Health Vulnerability Tracker** — CDC/ATSDR Social Vulnerability Index on **2,660** NC census tracts; each tract also carries the number of sliding-scale or no-cost providers Provide maps inside it. **434** of the most-vulnerable-quartile tracts have none.
- **NC bus routes** — GTFS-derived statewide transit (**820** routes, **9,226** stops); nearest stop and walk time on popups when the layer is on

### Caseworker-friendly actions

- **Print list** — handout-ready resource list (branded for Provide)
- **Copy link** — shareable URL preserves search state in the hash
- **Google Maps** — directions from any marker

---

## Pages

| Page | File | Role |
|------|------|------|
| Landing | `index.html` | Mission, national & NC statistics, how-it-works, live map preview |
| Explorer | `explorer.html` | Full dashboard: search, filters, map, results |

---

## Data at a glance

Bundled caches (refresh via `scripts/` and `npm run`):

| Dataset | File | Count (approx.) |
|---------|------|-----------------|
| SNAP (Mecklenburg) | `data/snap-mecklenburg.json` | 693 |
| Food pantries | `data/nc211-food-pantries.json` | 502 |
| Free meal / soup kitchens | `data/nc211-soup-kitchens.json` | 188 |
| WIC clinics | `data/wic-nc.json` | 158 |
| Food Bank CENC | `data/foodbankcenc-locations.json` | 549 |
| Drinking water (OSM fixtures) | `data/water-access-nc.json` | 674 |
| Water testing (county health) | `data/well-testing-nc.json` | 100 |
| Water bill help (curated) | `data/water-assistance-nc.json` | 3 |
| Libraries (inferred water) | `data/libraries-nc.json` | 393 |
| Rec centers (inferred water) | `data/rec-centers-nc.json` | 49 |
| Health satellites (testing) | `data/health-satellites-nc.json` | 9 |
| Public venues (inferred water) | `data/public-venues-water-nc.json` | 3,679 |
| Hospitals & health depts (inferred water) | `data/healthcare-water-nc.json` | 201 |
| Water utility offices | `data/water-utility-offices-nc.json` | 141 |
| County DSS offices (bill help) | `data/dss-offices-nc.json` | 90 |
| Community health centers | `data/health-centers-nc.json` | 774 |
| Pharmacies | `data/pharmacies-nc.json` | 2,872 |
| Urgent care | `data/urgent-care-nc.json` | 354 |
| Hospitals | `data/hospitals-nc.json` | 110 |
| Local health departments | `data/health-departments-nc.json` | 96 |
| Free & charitable clinics | `data/free-clinics-nc.json` | 58 |
| Campus water (inferred) | `data/campus-water-nc.json` | 58 |
| Food access overlay | `data/nc-food-desert.geojson` | 2,195 tracts (353 deserts) |
| Water quality overlay | `data/nc-water-systems.geojson` | 100 counties |
| Health vulnerability overlay | `data/nc-health-vulnerability.geojson` | 2,660 tracts |
| NC transit | `data/gtfs-nc-routes.geojson` | 820 routes, 9,226 stops |

At search time, live public APIs supplement caches (USDA ArcGIS, NC 211, Feeding America, summer meals, Overpass/OSM). Geocoding uses **Nominatim** (OpenStreetMap).

### Authoritative sources

| Category | Source |
|----------|--------|
| SNAP | [USDA SNAP Retailer Locator](https://www.fns.usda.gov/snap/retailer-locator) / FNS ArcGIS |
| Food pantries | [NC 211](https://nc211.org) · [Feeding America](https://www.feedingamerica.org/find-your-local-foodbank) · [Food Bank CENC FoodFinder](https://foodfinder.foodbankcenc.org/) |
| Free meals (under 18) | [USDA Meals for Kids](https://www.fns.usda.gov/meals4kids) |
| WIC | [NC DHHS WIC Agency Directory](https://www.ncdhhs.gov/) → parsed to `data/wic-nc.json` |
| Drinking water access | [OpenStreetMap](https://www.openstreetmap.org/) via Overpass API (community-mapped fixtures) plus inferred venues (libraries, rec centers, campuses) clearly marked unverified |
| Water testing | NC county health departments (`data/well-testing-nc.json`) |
| Water bill help | Curated utility programs (`data/water-assistance-nc.json`) plus [NC DHHS local DSS directory](https://www.ncdhhs.gov/divisions/social-services/local-dss-directory); call 2-1-1 for broader coverage |
| Water utility offices | [EPA Envirofacts SDWIS](https://data.epa.gov/efservice/) community water system records |
| Food access | USDA Food Access Research Atlas 2019 + NC census tracts |
| Water quality | [EPA Envirofacts SDWIS](https://www.epa.gov/enviro/envirofacts-data-service-api) (community water systems) |
| Health vulnerability | [CDC/ATSDR SVI 2022](https://www.atsdr.cdc.gov/place-health/php/svi/) + Census TIGERweb 2020 tracts |
| Transit | NC GTFS feeds |
| Community health centers | [HRSA Health Center Service Delivery and LookAlike Sites](https://data.hrsa.gov/) |
| Free & charitable clinics | [NC Association of Free & Charitable Clinics](https://ncafcc.org/our-clinics/) member directory |
| Local health departments | [NC DHHS Division of Public Health](https://www.dph.ncdhhs.gov/contact/LHD) |
| Pharmacies · urgent care | [CMS NPPES NPI Registry](https://npiregistry.cms.hhs.gov/) |
| Hospitals | [CMS Hospital General Information](https://data.cms.gov/provider-data/dataset/xubh-q36u) |

Provide **aggregates and presents** public data; it is not a proprietary warehouse. Always defer to **2-1-1**, county DSS, and WIC enrollment for referrals beyond what the map shows.

---

## Run locally

Static site—serve over HTTP so JSON/GeoJSON loads:

```bash
python3 -m http.server 8080
# Open http://localhost:8080/ (landing) or http://localhost:8080/explorer.html
```

Deploy to **GitHub Pages** (Settings → Pages → `main`, `/ (root)`).

### Refresh data (maintainers)

```bash
# SNAP — Mecklenburg cache
node scripts/refresh-snap-data.mjs

# WIC — fetch PDF, parse, geocode (slow)
npm run parse-wic
npm run retry-wic-geocode   # fill geocode gaps after rate limits

# Pantries & soup kitchens — NC 211 statewide hubs + Food Bank CENC
npm run refresh-food-sources
npm run test-charlotte-food

# Food desert GeoJSON
npm run prepare-food-desert

# Water quality county choropleth (EPA SDWIS)
npm run prepare-water-quality

# Health vulnerability tracts (CDC SVI + provider counts)
npm run prepare-health-vulnerability

# Drinking water access points (OpenStreetMap / Overpass)
npm run fetch-water-access

# NC transit GeoJSON
npm run refresh-gtfs

# Public venues with likely drinking water (OpenStreetMap)
npm run fetch-public-venues-water

# Water utility offices + pwsid->phone lookup for the tracker popups (EPA SDWIS)
npm run fetch-water-utilities

# County DSS offices, the water bill help tier (NC DHHS)
npm run fetch-dss-offices

# Hospitals and health departments re-expressed as water venues (local, no network)
npm run prepare-healthcare-water

# Healthcare
npm run fetch-health-centers      # HRSA FQHCs
npm run fetch-health-departments  # NC DHHS local health departments
npm run fetch-free-clinics        # NCAFCC member clinics
npm run fetch-hospitals           # CMS, geocoded
npm run fetch-pharmacies          # NPPES, geocoded (slow)
npm run fetch-urgent-care         # NPPES, geocoded
```

**Note on Overpass:** the OpenStreetMap fetchers issue statewide queries and
Overpass will IP-block after a burst of them, sometimes for hours. Every
successful class is cached under `data/.cache/`, so re-running the script picks
up where it left off. `PROVIDE_OVERPASS_CACHE_ONLY=1` runs against the cache
only, without touching the network.

Node dependencies are only required for these maintenance scripts, not for day-to-day browsing.

---

## Deploying CSS or JS changes

Cloudflare caches `style.css` for 7 days and the scripts for 4 hours, so a
deploy can ship new HTML while the edge still serves old assets. That failure
is confusing rather than obvious: markup for a new feature renders, but the
code behind it is the previous build, so controls appear and do nothing.

Every local CSS and JS reference is therefore linked with a hash of its
contents (`app.js?v=<sha1>`).

**After editing any CSS or JS, before committing:**

```bash
npm run stamp-assets
```

The URL then changes exactly when the bytes change, and a deploy can never be
masked by a stale cache entry. A date-based version is not enough: two changes
on the same day reuse the query string. Vendored files under `vendor/` are
skipped, since they're pinned.

## Tech stack

- Vanilla HTML, CSS, JavaScript
- [Leaflet](https://leafletjs.com/) (Explorer map)
- D3 / TopoJSON (landing hero map only)
- Nominatim, USDA FNS ArcGIS, Feeding America REST, NC 211 API
- OpenStreetMap tiles

**Privacy:** no backend database, no user accounts, no in-repo analytics; shareable state lives in the URL hash only.

---

## Roadmap: NC first, then nationwide

Today:

- Search and validation are **North Carolina only** (addresses outside NC are rejected with a clear message).
- SNAP bundled cache is **Mecklenburg County**; live USDA queries cover NC at runtime.
- Pantries, meals, WIC, drinking water, food-desert, water-quality, and transit layers are **statewide NC**.

Later:

- Replicate the data-pipeline pattern (`scripts/`, per-state JSON caches, state-scoped APIs) for other states.
- Generalize NC-specific layers (211, DHHS WIC, GTFS) behind state modules while keeping the same Explorer UX.

The landing page and product copy reflect this: *started in North Carolina, expanding nationwide.*

---

## Team

Built by North Carolina high school students:

- **Alan Cai** — NC School of Science and Mathematics, Class of 2027  
- **Matthew Gervescu** — Ballantyne Ridge High School, Class of 2028  
- **Sohum Vajaria** — NCSSM, Class of 2028  

Origin: Charlotte / Mecklenburg County. Scope today: all of North Carolina.

*Built for the People.*

Made with ❤️ — Alan Cai NCSSM '27, Matthew Gervescu Ballantyne Ridge '28, Sohum Vajaria NCSSM '28

---

## Links

- **Live site:** (https://provide-nc.org/)
- **Source:** (https://github.com/sohumvajaria/Provide)
