# Provide Data Inventory Report

**Generated:** 2026-08-28  
**Scope:** North Carolina–first access map across three dashboards — food, drinking water, and healthcare (`data/` caches + live sources used by `data-sources.js`)  
**Method:** Exact counts from local JSON/GeoJSON files; live USDA ArcGIS counts for SNAP; Feeding America ArcGIS fallback probed remotely.

---

## Executive totals

### Verifiable local resource pins (bundled caches)

| Resource type | Count | Notes |
|---|---:|---|
| SNAP retailers (Mecklenburg cache) | **693** | County-only fallback cache |
| Food pantries (NC 211) | **502** | Statewide |
| Free meals / soup kitchens, all ages (NC 211) | **188** | Statewide |
| WIC clinics | **158** | Statewide |
| Drinking water access (OSM) | **674** | Statewide; community-mapped fixtures |
| Well / water testing (county health) | **100** | Verified health department contacts |
| Water bill help (curated) | **3** | Sparse statewide; 2-1-1 referral when none nearby |
| Libraries (inferred water) | **393** | Venue-type inference; `verified: false` |
| Rec centers (inferred water) | **49** | Partial city coverage; inferred |
| Health department satellites | **9** | Wake County satellites (verified testing) |
| Campus water (inferred) | **58** | NCCCS campuses; inferred |
| Public venues (inferred water) | **3,679** | Community centers, shelters, government buildings, post offices, museums, campuses, transit stations, markets, sports centers; OSM, inferred |
| Hospitals & health depts (inferred water) | **201** | Derived from the healthcare caches; inferred |
| Water utility offices | **141** | EPA SDWIS; verified |
| County DSS offices (bill help) | **90** | NC DHHS; office verified, water program not |
| **Water resources placeable subtotal** | **5,648** | 866 verified · 4,782 unverified |

Water grew from 1,286 placeable rows to 5,648 (4.4x) on 2026-08-28. Two changes
account for it: several new venue classes and resource types, and a dedupe fix.

**Dedupe fix.** `dedupeByName` keyed only on category + name. Unnamed
OpenStreetMap fountains all normalize to the fallback name "Public drinking
water", so every such fountain in a city collapsed into one pin — 124 distinct
fountains within 10 miles of uptown Charlotte were rendering as 1. Water and
healthcare now additionally key on rounded coordinates. Food still keys on name
alone, because the same pantry arriving from two feeds is geocoded slightly
differently by each and should still merge. Visible drinking water points near
uptown Charlotte went from 107 to 232 at a 10-mile radius from this fix alone.

**New water resource type: `utility`.** The Water Quality Tracker could tell
someone their water system had health-based violations and then left them with
no way to act on it. Utility offices are now a fourth filter, and the
service-area popups carry a phone number for the 1,815 systems that publish
one.
| Food Bank CENC FoodFinder sites | **549** | Regional partner network |
**Cached location subtotal** | **3,376** | Before live SNAP / summer meals / Feeding America / live Overpass; includes 1,286 placeable water rows |

### Healthcare dashboard (bundled caches)

Added 2026-08-28. Every source below is a government program file or a state
association directory — there is no OpenStreetMap tier here, because each
service type had an authoritative source available.

| Resource type | Count | Source | Verified |
|---|---:|---|---|
| Pharmacies | **2,872** | CMS NPPES NPI Registry | yes |
| Community health centers (FQHC) | **774** | HRSA Health Center Service Delivery and LookAlike Sites | yes |
| Urgent care | **354** | CMS NPPES NPI Registry | yes |
| Hospitals | **110** | CMS Hospital General Information | yes |
| Local health departments | **96** | NC DHHS Division of Public Health | yes |
| Free & charitable clinics | **58** | NC Association of Free & Charitable Clinics | yes |
| **Healthcare subtotal** | **4,264** | | |

Coverage notes, stated rather than smoothed over:

- **Health centers:** 774 of 813 NC rows in the HRSA file. 37 administrative-only
  records dropped (not places a patient is seen); 349 of those kept are
  school-based sites, which may require enrollment at that school.
- **Hospitals:** 110 of 120 CMS facilities. 10 addresses failed both the Census
  batch geocoder and the Nominatim fallback. 96 of the 110 have an emergency
  department.
- **Health departments:** 96 of 99 directory rows. NC has 100 counties but some
  are served by consolidated health districts, so 99 rows is the full directory.
- **Pharmacies:** 2,872 distinct locations. 4,298 unique NPIs returned, 3,982
  with usable addresses, 319 failed geocoding, and **791 collapsed as extra NPI
  registrations at an address already mapped**. NPPES issues one NPI per billing
  entity rather than per building, so a hospital's retail, inpatient, and
  specialty pharmacies all register at the same street address; plotted as-is
  they were pins stacked exactly on top of each other, reading as coverage that
  wasn't there. Urgent care had the same artifact (44 collapsed, 398 -> 354).
- **Health centers:** 77 HRSA rows share an address with another row and are
  deliberately kept — a health center campus registering separate medical,
  dental, and mobile-unit sites is a real service distinction, not a duplicate
  registration.
- **Free clinics:** this is the state association's membership roll, not a
  registry. Free clinics that aren't association members do not appear.

### Overlay & support layers (bundled)

| Layer | Count |
|---|---:|
| NC census tracts (food access atlas) | **2,195** |
| USDA-designated food desert tracts (`isDesert` / `LILATracts_1And10`) | **353** |
| Non-desert tracts | **1,842** |
| Transit routes (LineString) | **820** |
| Transit stops (Point) | **9,226** |
| Water quality counties (`nc-water-systems.geojson`) | **100** |
| Transit GeoJSON features total | **10,046** |
| Volunteer opportunities (sample listings) | **5** |

### Live API coverage (queried separately from caches)

| Source | Query result | Notes |
|---|---:|---|
| USDA SNAP retailers in **North Carolina** | **8,969** | ArcGIS `State='NC'` as of report generation |
| USDA SNAP retailers (national) | **254,048** | ArcGIS `1=1` |
| Feeding America food banks (national, fallback layer) | **201** | Fallback FeatureServer |
| Feeding America food banks in **NC** | **7** | Fallback layer `State='NC'` |
| USDA Summer Meals | *not countable here* | Primary ArcGIS item inaccessible; Meals4Kids API redirected/404 from this environment. App still attempts live fetch at search time. |

Name overlap between NC 211 pantry names and Food Bank CENC names: **10** shared names (rough string match; Explorer also dedupes by category+name at runtime).

---

## Resource layers in detail

### 1. SNAP retailers

| | |
|---|---|
| **What they are** | Stores authorized to accept SNAP/EBT |
| **Explorer category** | `snap` |
| **Primary live source** | USDA FNS SNAP Retailer Locator ArcGIS: `snap_retailer_location_data` FeatureServer/0 |
| **Bundled cache** | `data/snap-mecklenburg.json` |
| **Cache count** | **693** |
| **Live NC count** | **8,969** |
| **Geography** | Cache = Mecklenburg only; live query = radius around search point, statewide NC possible |
| **Fields in cache** | `name`, `address`, `lat`, `lng`, `category`, `storeType` |
| **Coords complete** | 693 / 693 |
| **Phones in cache** | 0 |

**Store type breakdown (Mecklenburg cache, n=693):**

| Store type | Count |
|---|---:|
| Convenience Store | 277 |
| Other | 161 |
| Super Store | 89 |
| Supermarket | 84 |
| Grocery Store | 53 |
| Farmers and Markets | 22 |
| Specialty Store | 7 |

**Refresh:** `node scripts/refresh-snap-data.mjs`  
**Note:** `data/snap-nc.json` is referenced in code but **missing**; SNAP beyond the Mecklenburg cache depends on live ArcGIS.

---

### 2. Food pantries

Provide combines up to three pantry-related sources, then dedupes.

#### 2a. NC 211 food pantries (bundled)

| | |
|---|---|
| **What they are** | Food pantries / food-bank-style distribution sites from 2-1-1 |
| **Explorer category** | `food_bank` |
| **Source** | NC 211 search API (`api.211.org`), with local fallback |
| **Bundled cache** | `data/nc211-food-pantries.json` |
| **Count** | **502** |
| **Unique 211 IDs** | **502** |
| **Geography** | Statewide NC |
| **Fields** | `nc211LocationId`, `name`, `lat`, `lng`, `address`, `phone`, `category` |
| **Coords complete** | 502 / 502 |
| **Phones populated** | 0 in cache |

#### 2b. Food Bank of Central & Eastern North Carolina (bundled)

| | |
|---|---|
| **What they are** | Partner sites from CENC FoodFinder |
| **Explorer category** | `food_bank` |
| **Source** | `https://foodfinder.foodbankcenc.org/api/v1/locations` |
| **Bundled cache** | `data/foodbankcenc-locations.json` |
| **Count** | **549** |
| **Geography** | CENC network (central & eastern NC) |
| **Fields** | `name`, `lat`, `lng`, `address`, `phone`, `category` |
| **Coords complete** | 549 / 549 |
| **Phones populated** | **22** / 549 |

#### 2c. Feeding America food banks (live)

| | |
|---|---|
| **What they are** | Feeding America network food bank locations |
| **Explorer category** | `food_bank` |
| **Source** | Public ArcGIS REST (primary URL currently invalid; code falls back to alternate FeatureServer) |
| **Bundled cache** | None |
| **Live national count (fallback layer)** | **201** |
| **Live NC count (fallback layer)** | **7** |
| **How used** | Queried by map radius at search time |

**Refresh pantries/CENC/211:** `npm run refresh-food-sources`

---

### 3. Free meals (all ages)

| | |
|---|---|
| **What they are** | Soup kitchens / free meal sites open to all ages |
| **Explorer category** | `free_meals_all_ages` |
| **Source** | NC 211 (keyword/API), local fallback |
| **Bundled cache** | `data/nc211-soup-kitchens.json` |
| **Count** | **188** |
| **Unique 211 IDs** | **188** |
| **Geography** | Statewide NC |
| **Coords complete** | 188 / 188 |
| **Phones populated** | 0 in cache |

---

### 4. Free meals (under 18) / Summer meals

| | |
|---|---|
| **What they are** | USDA Summer Food Service / Meals for Kids sites |
| **Explorer category** | `free_meals_under_18` |
| **Primary source (code)** | `https://www.fns.usda.gov/meals4kids/api/sites` |
| **Fallback (code)** | USDA ArcGIS Summer Meal Site Finder 2024 |
| **Bundled cache** | **None** |
| **Exact statewide count today** | **Unavailable** — ArcGIS item inaccessible; Meals4Kids URL redirected and 404’d during this inventory |
| **How used** | Live radius fetch when a user searches |

---

### 5. WIC clinics

| | |
|---|---|
| **What they are** | NC WIC agency / clinic locations |
| **Explorer category** | `wic` |
| **Source** | NC DHHS WIC Agency Directory (parsed/geocoded into JSON) |
| **Bundled cache** | `data/wic-nc.json` |
| **Count** | **158** |
| **Geography** | Statewide NC |
| **Fields** | `name`, `address`, `phone`, `category`, `lat`, `lng` |
| **Coords complete** | 158 / 158 |
| **Phones populated** | **158** / 158 |

**Refresh:** `npm run parse-wic` (+ `npm run retry-wic-geocode` as needed)

---

### 6. Water resources (drinking water, testing, bill help)

Provide maps three `waterResourceType` filters: **Drinking Water** (`fixture`), **Water Testing** (`testing`), and **Water Bill Help** (`bill_help`). Pins also carry `venueType` and `verified` so inferred venues stay distinguishable from confirmed fixtures.

#### Verified fixtures and confirmed service contacts

These rows assert a real drinking-water fixture, a health-department testing contact, or a curated bill-help program. They render as filled `--water` markers.

| Source | File | Count | Placeable | `waterResourceType` | `venueType` | Why verified |
|---|---|---:|---:|---|---|---|
| OpenStreetMap drinking water (explicit tags) | `data/water-access-nc.json` | **674** | **674** | fixture | mostly `mapped_fixture`; some `rest_area` | OSM tags naming drinking water (or equivalent). **61** bare rest-area rows in this file are `verified: false` (see inferences). |
| County health well testing | `data/well-testing-nc.json` | **100** | **100** | testing | `health_dept` | Official county health department contacts for private-well testing |
| Health department satellites | `data/health-satellites-nc.json` | **9** | **9** | testing | `health_dept` | Named satellite clinics from county directories (currently Wake) |
| Water bill assistance (curated) | `data/water-assistance-nc.json` | **3** | **3** | bill_help | `utility_program` | Manually curated utility/county programs; sparse on purpose |

#### Venue-type inferences (not individually verified)

These directories list public buildings or campuses where drinking water is typically available during open hours. Provide does **not** claim a mapped fountain at each site. They render as hollow / lower-opacity `--water` markers and must show an `inferenceNote` in the detail panel.

| Source | File | Count | Placeable | `venueType` | Why inferred |
|---|---|---:|---:|---|---|
| NC public libraries | `data/libraries-nc.json` | **393** | **393** | `library` | State Library directory; water assumed during open hours |
| Municipal / county rec centers | `data/rec-centers-nc.json` | **49** | **49** | `rec_center` | Parks & recreation directories (partial city coverage) |
| NC community college campuses | `data/campus-water-nc.json` | **58** | **58** | `campus` | Campus-level directory points; not building-level fixtures |
| Bare OSM rest areas (no drinking_water tag) | subset of `water-access-nc.json` | **61** | **61** | `rest_area` | Rest area amenity present; water not individually tagged |

**Placeable water total: 1,286** (725 verified · 561 unverified).

**Explorer behavior:** three filters matching `waterResourceType`; a single “Show unverified locations” checkbox (default on); bill-help empty searches append a 2-1-1 / nc211.org notice because only three curated programs exist statewide.

**Live path:** `fetchWaterAccessNear()` merges OSM (live Overpass or cache), well testing, bill help, libraries, rec centers, health satellites, and campus rows, filtered by search radius.

**Refresh:** `npm run fetch-water-access` plus the per-source fetch scripts for libraries, rec centers, health satellites, campus, well testing, and assistance.

**Known limitations:**

1. **Coverage is uneven.** OSM density and municipal open-data coverage vary widely; rural counties are under-represented.
2. **Inferred venues are not fixtures.** A library or campus pin means “water is typically available here when open,” not a surveyed fountain.
3. **Bill help is intentionally sparse.** Absence of a pin must not be read as “no help exists”; use 2-1-1.
4. **Addresses may be missing** on OSM nodes; Provide never fabricates addresses or phones.

---

### 7. Food access / food desert overlay

| | |
|---|---|
| **What it is** | Census-tract food access indicators (not individual sites) |
| **Source** | USDA Food Access Research Atlas (2019) joined to NC tracts |
| **Bundled file** | `data/nc-food-desert.geojson` |
| **Total tracts** | **2,195** |
| **Desert tracts** | **353** (`isDesert: true` and `LILATracts_1And10 = 1`) |
| **Non-desert tracts** | **1,842** |
| **Refresh** | `npm run prepare-food-desert` |

Example attributes: `County`, `PovertyRate`, `MedianFamilyIncome`, `LILATracts_1And10`, `lalowi1share`, `lapop1share`, `Urban`, `isDesert`.

---

### 8. Water quality overlay (Water Quality Tracker)

| | |
|---|---|
| **What it is** | County choropleth of drinking water quality risk for regulated community water systems |
| **Explorer layer** | Water Quality Tracker (mutually exclusive with Food Scarcity Tracker) |
| **Source** | EPA Envirofacts SDWIS REST (`WATER_SYSTEM` + `GEOGRAPHIC_AREA` + health-based `VIOLATION`) |
| **Bundled file** | `data/nc-water-systems.geojson` |
| **Count** | **100** NC counties |
| **Risk metric** | `riskScore` = share of community water systems serving the county with ≥1 health-based violation in the last 3 years (`null` when `systemCount` is 0) |
| **Example fields** | `county`, `countyFips`, `systemCount`, `populationServed`, `healthViolations`, `systemsInViolation`, `contaminants`, `lastViolationDate`, `riskScore` |
| **Refresh** | `npm run prepare-water-quality` |

**Known limitations:**

1. **Reported regulatory violations for community water systems (CWS) only.** SDWIS does not describe private wells, which serve a large share of rural NC households. A low county `riskScore` must not be read as “safe well water.”
2. **Health-based window is the last 3 compliance years** from pipeline run date; older resolved issues drop out of the score.
3. **Multi-county systems** (when present) count toward each served county via `county_served`; population served can be attributed to more than one county.
4. **Contaminant labels in the GeoJSON are EPA contaminant codes** as returned by Envirofacts (no invented chemical names).

---

### 9. Transit overlay

| | |
|---|---|
| **What it is** | NC GTFS-derived routes and stops (access context, not food sites) |
| **Bundled file** | `data/gtfs-nc-routes.geojson` |
| **Routes** | **820** LineStrings |
| **Stops** | **9,226** Points |
| **Total features** | **10,046** |
| **Refresh** | `npm run refresh-gtfs` |

---

### 10. Volunteer opportunities (Provide feature, not USDA/211)

| | |
|---|---|
| **What they are** | Manually curated community volunteer listings |
| **File** | `data/volunteer-opportunities.json` |
| **Count** | **5** |
| **Updated** | 2026-07-14 |
| **Types present** | food-drive (1), pantry (1), meal-service (1), packing (1), outreach (1) |
| **Ingest path** | Organizer form → email review → manual JSON add |

---

## Geocoding & place search

| Function | Provider |
|---|---|
| Address / ZIP search | Nominatim (OpenStreetMap) |
| Validation | North Carolina boundary checks in app logic |

---

## How Explorer loads a search

For a given address/ZIP + radius, `fetchAllResources()` gathers:

1. SNAP (local Mecklenburg subset + live USDA envelope)  
2. NC 211 pantries (live or cache)  
3. Food Bank CENC (cache)  
4. Feeding America food banks (live)  
5. Free meals all ages / soup kitchens (live or cache)  
6. Summer meals under 18 (live)  
7. WIC (full NC cache filtered by radius)  
8. Drinking water and related water resources (OSM live/cache, well testing, bill help, libraries, rec centers, health satellites, campus)  

Results are filtered by radius and deduped (including SNAP store-type merge rules).

Optional choropleths (not part of `fetchAllResources`): Food Scarcity Tracker (`nc-food-desert.geojson`) and Water Quality Tracker (`nc-water-systems.geojson`); only one may be active at a time.

---

## Completeness & quality notes

1. **SNAP statewide depth is live, not fully mirrored locally** — 693 Mecklenburg cached vs **8,969** NC live ArcGIS.  
2. **`data/snap-nc.json` is missing** though still referenced as an optional path.  
3. **Summer meals have no local snapshot**, so the inventory cannot assert a fixed NC site count today.  
4. **NC 211 caches omit phones** (0 phones in both pantry and soup-kitchen files).  
5. **Pantry-like feeds overlap** — 211 (502) + CENC (549) + Feeding America (7 NC banks on fallback layer); runtime dedupe reduces double-counting on the map.  
6. **Home marketing numbers** (e.g. 502 pantries, 188 meal sites, 158 WIC, 549 CENC, **1,286** placeable water resources, 9,226 stops, 353 deserts) match these exact local counts.  
7. **OSM drinking water coverage is uneven** and skewed toward urban and park areas; many rural fixtures are unmapped. Inferred venues (libraries, campuses, rec centers) fill some gaps but are not surveyed fixtures.  
8. **SDWIS water quality reflects reported CWS violations only** and says nothing about private wells, which serve a large share of rural NC households.  
9. **Water bill help lists only 3 curated programs statewide**; Explorer shows a 2-1-1 referral when a search has zero `bill_help` hits.

---

## Source authority checklist

| Type | Authoritative origin | Provide artifact |
|---|---|---|
| SNAP | [USDA SNAP Retailer Locator](https://www.fns.usda.gov/snap/retailer-locator) / FNS ArcGIS | Live + `snap-mecklenburg.json` |
| Pantries | [NC 211](https://nc211.org) | Live + `nc211-food-pantries.json` |
| Pantries / partner sites | [Food Bank CENC FoodFinder](https://foodfinder.foodbankcenc.org/) | `foodbankcenc-locations.json` |
| Food banks | [Feeding America](https://www.feedingamerica.org/find-your-local-foodbank) ArcGIS | Live |
| Meals (all ages) | NC 211 | Live + `nc211-soup-kitchens.json` |
| Meals (under 18) | [USDA Meals for Kids](https://www.fns.usda.gov/meals4kids) | Live only |
| WIC | NC DHHS WIC Agency Directory | `wic-nc.json` |
| Drinking water / water services | OpenStreetMap / Overpass + NC directories | Live + water JSON caches (see §6) |
| Food deserts | USDA Food Access Research Atlas 2019 | `nc-food-desert.geojson` |
| Water quality | EPA Envirofacts SDWIS | `nc-water-systems.geojson` |
| Transit | NC GTFS feeds | `gtfs-nc-routes.geojson` |

Provide aggregates and presents public data; it is not itself the system of record for eligibility or referral. For casework, defer to 2-1-1, county DSS, and official WIC enrollment channels.
