# Provide → Health: extension ideas

**Draft:** 2026-08-28 · **Status:** exploratory, nothing committed
**Context:** RHum pandemics unit, fall 2026. Notes for a conversation with Dr. McInnis.

---

## 1. The through-line

The pitch is not "add a disease tracker." It's that Provide already maps the
**upstream determinants** of disease and stops one step short of the outcome.

| Already on the map | The health claim it implies |
|---|---|
| Food deserts (353 tracts) | Diet-related chronic disease — diabetes, hypertension, obesity |
| Water system violations | Contaminant exposure — lead, nitrate, DBPs; and unregulated well households |
| Transit gaps (820 routes) | Whether you can physically reach a clinic, not just a pantry |
| SNAP / WIC / pantries | Nutrition security as the intervention |

Every one of those layers is already an argument about health. The extension
closes the loop: put the **outcome** on the same map as the **cause**, and the
food-apartheid framing stops being an assertion and becomes something a user can
see in their own census tract.

The version of this that's actually novel: *no existing tool stacks the burdens.*
USDA maps food access. EPA maps water. HRSA maps provider shortage. CDC maps
disease. Each agency maps its own domain and none of them overlap, because the
overlap is the part that indicts policy rather than describing a condition.
Provide is already the only place where three of those live together.

---

## 2. What carries over for free

Worth being concrete, because it determines what's a weekend vs. a semester.

- `data/nc-tracts.geojson` — all 2,195 NC tracts, already loaded and rendered.
  **Anything keyed to tract GEOID is a join, not a new geometry.** That covers
  CDC PLACES, SVI, EJI, and most census-derived measures.
- The **Tracker** pattern (`scripts/prepare-*.mjs` → GeoJSON → toggle in
  `explorer.html` → choropleth in `app.js`) generalizes to any tract-level
  measure with almost no new code.
- The **category pin** pattern (`scripts/fetch-*.mjs` → `data/*.json` → a
  `filter-cb` checkbox → `data-sources.js`) generalizes to any point dataset.
- Nearest-bus-stop + walk time already computes for any marker. It works on a
  clinic exactly as well as on a pantry.
- `data/health-satellites-nc.json` already exists (9 Wake County rows). The seed
  for a health-facility category is literally already in the repo.

---

## 3. Tier 1 — new resource pins (cheap, high user value)

Same architecture as `wic` / `water-well`. Each is one fetch script + one checkbox.

**Federally qualified health centers (FQHCs).** The direct structural analogue to
a food pantry: sliding-scale fees, required to serve regardless of ability to
pay. HRSA's data warehouse publishes service delivery sites with coordinates,
free and without a key. This is the single highest-value addition — it's the
"where do I actually go" answer that pairs with everything already on the map.

**Free & charitable clinics.** NC has an association with a public directory
(~70+ member clinics). Covers people ineligible for or unable to reach an FQHC.

**Local health departments.** All 85 NC county health departments plus
satellites. They do immunization, STI/TB testing, and WIC — which means they
already connect to a category on the map.

**Pharmacies.** Pharmacy deserts are a live topic and the data is obtainable from
the NPPES registry (free, taxonomy-coded). Relevant to the pandemics unit
specifically: pharmacies were the primary COVID vaccination channel, so pharmacy
geography *was* vaccine access geography.

**Behavioral health & harm reduction.** SAMHSA publishes a treatment facility
locator dataset; NC DHHS registers syringe service programs. Overdose is the NC
public health story of the last decade and it is almost entirely absent from
civic mapping tools.

**Worth considering:** dental clinics, dialysis centers, and maternity care.
Maternity care deserts are formally designated and NC has a lot of them — and it
connects directly to WIC, which is already a category.

---

## 4. Tier 2 — new trackers (choropleth overlays)

**Health Outcomes Tracker — CDC PLACES.** Model-based small-area estimates of
chronic disease prevalence at census tract level. Joins to `nc-tracts.geojson` on
GEOID. Suggest a small, defensible set rather than all 40 measures: diabetes,
obesity, high blood pressure, asthma (the diet/environment-linked ones), plus
*no health insurance* and *no routine checkup* as access measures. **This is the
cheapest possible version of the whole idea** — one fetch script, one join, one
toggle, and the existing tract geometry.

**Care Access Tracker — HRSA HPSAs.** Health Professional Shortage Areas
(primary care, dental, mental health) are *federally designated areas of
scarcity* — the exact institutional parallel to a designated food desert. Outline
them the way food deserts are outlined now. The rhetorical payoff is strong: two
federal agencies independently drew a line around the same neighborhoods.

**Social Vulnerability / Environmental Justice.** CDC-ATSDR's SVI, or the EJI
which folds in environmental and health burden. Tract-level, same join. Useful as
a single composite when four separate toggles get unreadable.

**Respiratory Illness Tracker.** The literal pandemics layer. Two candidate
sources: NC DHHS's weekly respiratory virus reporting, and CDC's National
Wastewater Surveillance System. Wastewater is the more interesting one
architecturally — it reports by **sewershed**, which is a utility geography, not
a county. That's the same argument the Water Quality Tracker already makes
(the system that serves your address vs. a county average), and it would reuse
that reasoning. Caveat: this is the only time-varying layer in the whole app;
everything today is a static cache. New data model, real cost.

**Redlining, 1937 — HOLC grades.** University of Richmond's *Mapping Inequality*
publishes digitized HOLC polygons as GeoJSON for Charlotte, Durham, Greensboro,
Winston-Salem, Asheville, Raleigh, and New Bern. Free.

This one deserves its own paragraph. Every other layer describes the present.
This one describes a **cause**, and it is the layer that makes the food apartheid
framing literal rather than metaphorical — a 1937 appraisal map laid over 2020s
diabetes prevalence and 2019 food access data. It also unifies food and disease
under one story instead of treating them as two topics. If only one thing on
this list gets built, there's a case it should be this.

---

## 5. Tier 3 — the synthesis (the part nobody else has)

**Compound burden.** For each tract, count how many burden layers it falls in:
USDA food desert · water system with health-based violations · primary care HPSA
· no transit route within walking distance · high SVI · elevated PLACES
prevalence. A tract at 5-of-6 is the entire argument expressed as one number.
This is genuinely the thing that doesn't exist anywhere, precisely because it
crosses agency boundaries.

**Address-level readout.** Type an address, get back: *your tract is a designated
food desert; your water system recorded N health-based violations; you are in a
primary care shortage area; the nearest FQHC is 14 miles away with no bus route.*
Same data, delivered personally instead of as a choropleth. That's the
food-apartheid argument made about a specific block, which is a different and
more difficult thing than making it about a map.

**Then vs. now.** 1937 HOLC grade beside 2024 outcomes on the same tract, as a
toggle or a split view.

---

## 6. Specifically for the pandemics unit

Three angles that are humanities work rather than engineering work:

**"Who is missing from this map."** Provide already makes this argument once —
roughly a third of NC households use private wells, which federal drinking water
regulation doesn't cover, so they don't appear in the EPA data at all. Disease
data has the same structure and worse: reported disease is a record of *contact
with the health system*, not of illness. Uninsured people who never present,
undocumented residents, and rural counties where small case counts are suppressed
all read as **healthy** on any prevalence map. Rendering that absence explicitly —
as a layer, not a footnote — would be a real contribution and is the kind of move
the course is actually about.

**Historical pandemic geography.** 1918 influenza in NC, HIV/AIDS in the rural
South (NC's rural rates are a documented and under-mapped story), COVID mortality
by race and county. This probably isn't an Explorer layer — it's an essay or a
scrollytelling page where the map is the illustration.

**Environmental justice as disease etiology.** The NC-specific case is the hog
CAFO corridor in Duplin and Sampson counties — respiratory and blood pressure
effects, the 2014 Title VI complaint against NC DEQ, and a documented history of
who lives downwind. NC DEQ publishes permitted facility locations. This is the
most direct NC-grounded link between a policy decision and a disease outcome, and
it fits the course framing better than any national dataset would.

---

## 7. Problems worth raising with her (this is the meeting agenda)

These are the questions I can't answer from the engineering side, and they're
more interesting than the feature list:

1. **Modeled data presented as observed.** PLACES is not measured prevalence —
   it's small-area estimation from survey data. Showing it in the same visual
   language as a food desert designation (which is measured) quietly equates two
   very different epistemic objects. Should the map distinguish them, and how?

2. **Ecological fallacy.** Tract-level prevalence says nothing about the person
   holding the phone. Provide's promise to a user is "here's a resource near
   you." A disease layer risks changing that to "your neighborhood is sick,"
   which is neither actionable nor kind.

3. **Stigma and reuse.** A neighborhood-level disease map can be used *against*
   that neighborhood — this is not hypothetical; it's the mechanism of redlining
   itself. Building a redlining layer and a disease-prevalence layer into the same
   tool has an irony that needs a deliberate answer, not an accidental one.

4. **Does adding disease change what the tool is?** Right now Provide helps
   someone find food and water today. Health outcome data doesn't help anyone
   find anything — it's analysis. Two honest options: keep the Explorer as a
   help tool and build the analysis as a separate atlas/findings page, or
   reframe the whole project. I lean toward the split; would like to be argued
   out of it.

5. **Whether the correlation should be asserted.** Overlaying HOLC grades on
   diabetes prevalence *looks* like a causal claim. The literature supports it,
   but a high school project asserting it visually is a different act than citing
   it. Where's the line?

---

## 8. Cost, honestly

| | Effort | Notes |
|---|---|---|
| CDC PLACES tracker | **Low** | Tract join to existing geometry. A weekend. |
| FQHC / clinic pins | **Low** | One fetch script, existing category pattern |
| Local health departments | **Low** | 85 rows; seed file already exists |
| SVI / EJI tracker | **Low** | Same tract join |
| HPSA shortage areas | **Medium** | Own polygon geometry, needs conversion |
| Redlining (HOLC) | **Medium** | Files exist; city-level only, not statewide |
| Pharmacies (NPPES) | **Medium** | Registry is large and needs filtering/geocoding |
| Compound burden index | **Medium** | No new data — it's a computation over layers we'd have |
| Wastewater / respiratory | **High** | First time-varying layer; new data model |
| Drive-time to nearest clinic | **High** | Needs a routing engine, not straight-line distance |

The cheap column is not the boring column. PLACES + FQHCs + the compound burden
index is most of the intellectual argument, and it's the smallest amount of work
on the list.

---

## 9. The version that isn't a feature

The strongest thing to bring to a humanities professor may not be "should I
build this" but "**I have an instrument — what question should it answer?**"

Across 2,195 NC tracts we could join: 1937 HOLC grade → 2019 USDA food access
status → EPA water system violations → HRSA shortage designation → CDC PLACES
prevalence. That's a real, tractable analysis with a defensible NC-specific
finding at the end of it, and the map is the research apparatus rather than the
deliverable. It would also be a RHum paper, not a side project — which might be
the more useful thing to ask about, given the timing.

---

## 10. Suggested asks for the meeting

- Which framing is more honest: extend Provide, or build a companion atlas?
- Is the redlining overlay defensible, or is it asserting more than it shows?
- Is there a pandemics-unit reading that should shape what gets mapped —
  particularly on who gets counted?
- Would this work as a RHum research project rather than only a feature?
- Anything in the NC environmental justice literature (the CAFO corridor, Wing's
  work) worth building from directly?

---

## Note on the email paragraph

The current draft is good and appropriately tentative. One small thing: "the
overlap with what I've already built seems worth exploring" is doing a lot of
quiet work — it's the actual thesis, and it's the sentence she'd be most
interested in. Naming one concrete instance would make the ask land harder
without making it longer, e.g. that the tracts already shaded as food deserts
are likely the same tracts with the highest diet-related disease prevalence and
no primary care provider — and that no existing tool shows those together.

Otherwise leave it tentative. "I'm still early in figuring out what that would
actually look like" is the right register for an ask that's really about
thinking, not about approval.
