# Provide Data Inventory Report

**Generated:** 2026-07-14  
**Scope:** North Carolina–first food access map (`data/` caches + live sources used by `data-sources.js`)  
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
| Food Bank CENC FoodFinder sites | **549** | Regional partner network |
| **Cached location subtotal** | **2,090** | Before live SNAP / summer meals / Feeding America |

### Overlay & support layers (bundled)

| Layer | Count |
|---|---:|
| NC census tracts (food access atlas) | **2,195** |
| USDA-designated food desert tracts (`isDesert` / `LILATracts_1And10`) | **353** |
| Non-desert tracts | **1,842** |
| Transit routes (LineString) | **820** |
| Transit stops (Point) | **9,226** |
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

### 6. Food access / food desert overlay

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

### 7. Transit overlay

| | |
|---|---|
| **What it is** | NC GTFS-derived routes and stops (access context, not food sites) |
| **Bundled file** | `data/gtfs-nc-routes.geojson` |
| **Routes** | **820** LineStrings |
| **Stops** | **9,226** Points |
| **Total features** | **10,046** |
| **Refresh** | `npm run refresh-gtfs` |

---

### 8. Volunteer opportunities (Provide feature, not USDA/211)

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

Results are filtered by radius and deduped (including SNAP store-type merge rules).

---

## Completeness & quality notes

1. **SNAP statewide depth is live, not fully mirrored locally** — 693 Mecklenburg cached vs **8,969** NC live ArcGIS.  
2. **`data/snap-nc.json` is missing** though still referenced as an optional path.  
3. **Summer meals have no local snapshot**, so the inventory cannot assert a fixed NC site count today.  
4. **NC 211 caches omit phones** (0 phones in both pantry and soup-kitchen files).  
5. **Pantry-like feeds overlap** — 211 (502) + CENC (549) + Feeding America (7 NC banks on fallback layer); runtime dedupe reduces double-counting on the map.  
6. **Home marketing numbers** (e.g. 502 pantries, 188 meal sites, 158 WIC, 549 CENC, 9,226 stops, 353 deserts) match these exact local counts.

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
| Food deserts | USDA Food Access Research Atlas 2019 | `nc-food-desert.geojson` |
| Transit | NC GTFS feeds | `gtfs-nc-routes.geojson` |

Provide aggregates and presents public data; it is not itself the system of record for eligibility or referral. For casework, defer to 2-1-1, county DSS, and official WIC enrollment channels.
