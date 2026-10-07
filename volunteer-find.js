(function initVolunteerFind() {
  const form = document.getElementById('vol-search-form');
  const input = document.getElementById('vol-search-input');
  const locateBtn = document.getElementById('vol-locate-btn');
  const errorEl = document.getElementById('vol-search-error');
  const listEl = document.getElementById('vol-results-list');
  const countEl = document.getElementById('vol-results-count');
  const emptyEl = document.getElementById('vol-empty');
  const radiusEl = document.getElementById('vol-radius');
  if (!form || !input || !listEl || !countEl) return;

  const TYPE_LABELS = {
    'food-drive': 'Food drive',
    pantry: 'Pantry',
    'meal-service': 'Meal service',
    packing: 'Packing',
    delivery: 'Delivery',
    'water-distribution': 'Water distribution',
    'well-testing': 'Well testing',
    'clinic-support': 'Clinic support',
    'health-screening': 'Health screening',
    outreach: 'Outreach',
    other: 'Other',
  };

  let opportunities = [];
  let origin = null;
  let sortMode = 'soonest';
  const sortEl = document.getElementById('vol-sort');
  const NY = 'America/New_York';

  function showError(message) {
    if (!errorEl) return;
    errorEl.hidden = false;
    errorEl.textContent = message;
  }

  function clearError() {
    if (!errorEl) return;
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  function toRad(value) {
    return (value * Math.PI) / 180;
  }

  function distanceMiles(lat1, lng1, lat2, lng2) {
    const earth = 3958.8;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return earth * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatMiles(miles) {
    if (miles < 10) return `${miles.toFixed(1)} mi`;
    return `${Math.round(miles)} mi`;
  }

  function selectedValues(name) {
    return [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((el) => el.value);
  }

  function isUpcoming(item) {
    if (!item.scheduleEnd) return true;
    const end = Date.parse(item.scheduleEnd);
    return Number.isNaN(end) || end > Date.now();
  }

  function sourceHost(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function nyDateKey(value) {
    const date = value instanceof Date ? value : new Date(value);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  }

  function shiftDateKey(key, days) {
    const [year, month, day] = key.split('-').map(Number);
    const utc = new Date(Date.UTC(year, month - 1, day + days));
    const nextMonth = String(utc.getUTCMonth() + 1).padStart(2, '0');
    const nextDay = String(utc.getUTCDate()).padStart(2, '0');
    return `${utc.getUTCFullYear()}-${nextMonth}-${nextDay}`;
  }

  function nyClock(iso) {
    if (!iso) return '';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const get = (type) => parts.find((part) => part.type === type)?.value || '00';
    return `${get('hour')}:${get('minute')}`;
  }

  function formatClock(iso) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  function formatRange(startIso, endIso) {
    const start = formatClock(startIso);
    if (!endIso) return start;
    const end = formatClock(endIso);
    const startSuffix = start.slice(-2);
    if (startSuffix === end.slice(-2)) return `${start.slice(0, -3)}-${end}`;
    return `${start}-${end}`;
  }

  function formatDayStamp(iso) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  }

  function sameText(a, b) {
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return Boolean(norm(a)) && norm(a) === norm(b);
  }

  function weekdayIndex(iso) {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: NY, weekday: 'short' }).format(new Date(iso));
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
  }

  function inferRepeats(members) {
    const clocks = formatRange(members[0].scheduleStart, members[0].scheduleEnd);
    const byDay = new Map();
    members.forEach((item) => {
      const day = weekdayIndex(item.scheduleStart);
      const list = byDay.get(day) || [];
      list.push(Date.parse(item.scheduleStart));
      byDay.set(day, list);
    });
    const weekly = [...byDay.values()].every((hits) => {
      if (hits.length < 2) return false;
      hits.sort((a, b) => a - b);
      return hits.every((stamp, index) => {
        if (index === 0) return true;
        const gap = (stamp - hits[index - 1]) / 86400000;
        return gap >= 6 && gap <= 8;
      });
    });
    if (!weekly) return `Multiple dates · ${clocks}`;
    const days = [...byDay.keys()].sort((a, b) => a - b);
    const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    let label = days.map((day) => names[day]).join(', ');
    const set = new Set(days);
    if (set.size === 7) label = 'Every day';
    else if (set.size === 5 && [1, 2, 3, 4, 5].every((day) => set.has(day))) label = 'Every weekday';
    else if (set.size === 2 && set.has(0) && set.has(6)) label = 'Every weekend';
    else if (set.size === 1) label = `Every ${names[days[0]]}`;
    else if (days.every((day, index) => index === 0 || day === days[index - 1] + 1)) {
      label = `${names[days[0]]}-${names[days[days.length - 1]]}`;
    }
    return `${label} · ${clocks}`;
  }

  function passesFilters(item, types, times, days, maxMiles) {
    if (!types.has(item.type)) return false;
    if (!times.has(item.timeOfDay)) return false;
    const dayOk =
      days.has(item.dayType) ||
      (item.dayType === 'both' && (days.has('weekday') || days.has('weekend') || days.has('both'))) ||
      (days.has('both') && (item.dayType === 'weekday' || item.dayType === 'weekend'));
    if (!dayOk) return false;
    if (origin && maxMiles > 0 && (item.miles == null || item.miles > maxMiles)) return false;
    return true;
  }

  function withMiles(item) {
    const miles =
      origin && typeof item.lat === 'number' && typeof item.lng === 'number'
        ? distanceMiles(origin.lat, origin.lng, item.lat, item.lng)
        : null;
    return { ...item, miles };
  }

  function buildGroups() {
    const buckets = new Map();
    opportunities.map(withMiles).forEach((item) => {
      const inferred = item.scheduleStart
        ? `inf:${item.name}|${item.address}|${nyClock(item.scheduleStart)}|${nyClock(item.scheduleEnd)}`
        : '';
      const key = item.seriesId ? `id:${item.seriesId}` : inferred || `one:${item.id}`;
      const bucket = buckets.get(key) || [];
      bucket.push(item);
      buckets.set(key, bucket);
    });
    const groups = [];
    buckets.forEach((members, key) => {
      members.sort((a, b) => String(a.scheduleStart).localeCompare(String(b.scheduleStart)));
      const series = key.startsWith('id:') || (key.startsWith('inf:') && members.length > 1);
      if (!series && key.startsWith('inf:')) {
        members.forEach((item) => groups.push({ series: false, members: [item] }));
        return;
      }
      groups.push({ series, members });
    });
    return groups;
  }

  function getCards() {
    const types = new Set(selectedValues('type'));
    const times = new Set(selectedValues('timeOfDay'));
    const days = new Set(selectedValues('dayType'));
    const maxMiles = Number(radiusEl?.value || 0);
    const cards = [];
    buildGroups().forEach((group) => {
      const members = group.members.filter((item) => passesFilters(item, types, times, days, maxMiles));
      if (!members.length) return;
      cards.push({ series: group.series, members, next: members[0] });
    });
    cards.sort((a, b) => {
      if (sortMode === 'nearest' && origin) {
        const am = a.next.miles;
        const bm = b.next.miles;
        if (am == null && bm == null) return a.next.name.localeCompare(b.next.name);
        if (am == null) return 1;
        if (bm == null) return -1;
        if (am !== bm) return am - bm;
      }
      const as = a.next.scheduleStart ? Date.parse(a.next.scheduleStart) : Number.POSITIVE_INFINITY;
      const bs = b.next.scheduleStart ? Date.parse(b.next.scheduleStart) : Number.POSITIVE_INFINITY;
      if (as !== bs) return as - bs;
      return a.next.name.localeCompare(b.next.name);
    });
    return cards;
  }

  function dayHeading(iso) {
    if (!iso) return 'Ongoing';
    const key = nyDateKey(iso);
    const today = nyDateKey(new Date());
    if (key === today) return 'Today';
    if (key === shiftDateKey(today, 1)) return 'Tomorrow';
    return formatDayStamp(iso);
  }

  function render() {
    const cards = getCards();
    listEl.innerHTML = '';
    if (sortEl) sortEl.hidden = !origin;

    const orderLabel = origin && sortMode === 'nearest' ? 'nearest first' : 'soonest first';
    if (!origin) {
      const noun = cards.length === 1 ? 'opportunity' : 'opportunities';
      countEl.textContent = `${cards.length} verified ${noun}, soonest first. Enter an address to see distance.`;
    } else {
      countEl.textContent =
        cards.length === 1
          ? `1 opportunity near you (${orderLabel})`
          : `${cards.length} opportunities near you (${orderLabel})`;
    }

    if (!cards.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    let lastHeading = '';
    const showHeadings = !(origin && sortMode === 'nearest');
    cards.forEach((card) => {
      const item = card.next;
      if (showHeadings) {
        const heading = dayHeading(item.scheduleStart);
        if (heading !== lastHeading) {
          lastHeading = heading;
          const head = document.createElement('li');
          head.className = 'vol-day-heading';
          head.innerHTML = `<h3>${escapeHtml(heading)}</h3>`;
          listEl.appendChild(head);
        }
      }

      const li = document.createElement('li');
      li.className = 'vol-result-card';

      const when = card.series && item.scheduleStart
        ? `Next: ${formatDayStamp(item.scheduleStart)} · ${formatRange(item.scheduleStart, item.scheduleEnd)}`
        : `When: ${item.scheduleSummary}`;
      const repeats = card.series
        ? item.recurrenceSummary || inferRepeats(card.members)
        : '';
      const later = card.series ? card.members.slice(1, 6) : [];
      const description =
        item.description && !sameText(item.description, item.name) && !sameText(item.description, when) && !sameText(item.description, item.scheduleSummary)
          ? item.description
          : '';
      const notes =
        item.notes && !sameText(item.notes, description) && !sameText(item.notes, item.scheduleSummary) && !sameText(item.notes, repeats)
          ? item.notes
          : '';

      const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(item.address)}`;
      const website = item.website
        ? `<a class="vol-result-link" href="${escapeHtml(item.website)}" target="_blank" rel="noopener noreferrer">Website</a>`
        : '';
      const email = item.contactEmail
        ? `<a class="vol-result-link" href="mailto:${escapeHtml(item.contactEmail)}">Email</a>`
        : '';
      const phone = item.contactPhone
        ? `<a class="vol-result-link" href="tel:${escapeHtml(item.contactPhone)}">Call</a>`
        : '';
      const foundOnHost = item.source === 'auto' && item.sourceUrl ? sourceHost(item.sourceUrl) : '';
      const foundOn = foundOnHost
        ? `<p class="vol-result-meta"><strong>Found on:</strong> <a class="vol-result-link" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(foundOnHost)}</a></p>`
        : '';
      const verifiedVia =
        item.source === 'manual'
          ? '<p class="vol-result-meta">Verified by Provide team</p>'
          : item.verifiedVia
            ? `<p class="vol-result-meta"><strong>Verified via:</strong> ${escapeHtml(item.verifiedVia)}</p>`
            : '';
      const more = later.length
        ? `<button type="button" class="vol-more-btn" aria-expanded="false">See more dates</button>
           <ul class="vol-more-list" hidden>
             ${later
               .map(
                 (shift) =>
                   `<li>${escapeHtml(`${formatDayStamp(shift.scheduleStart)} · ${formatRange(shift.scheduleStart, shift.scheduleEnd)}`)}</li>`
               )
               .join('')}
           </ul>`
        : '';

      li.innerHTML = `
        <div class="vol-result-top">
          <div>
            <p class="vol-result-type">${escapeHtml(TYPE_LABELS[item.type] || item.type)}</p>
            <h3 class="vol-result-name">${escapeHtml(item.name)}</h3>
          </div>
          ${
            item.miles != null
              ? `<p class="vol-result-distance">${formatMiles(item.miles)}</p>`
              : '<p class="vol-result-distance"></p>'
          }
        </div>
        <p class="vol-result-meta"><strong>${card.series ? 'Next:' : 'When:'}</strong> ${escapeHtml(card.series ? when.replace(/^Next:\s*/, '') : item.scheduleSummary)}</p>
        ${repeats ? `<p class="vol-result-meta"><strong>Repeats:</strong> ${escapeHtml(repeats)}</p>` : ''}
        ${more}
        <p class="vol-result-meta"><strong>Where:</strong> ${escapeHtml(item.address)}</p>
        ${description ? `<p class="vol-result-desc">${escapeHtml(description)}</p>` : ''}
        ${notes ? `<p class="vol-result-notes">${escapeHtml(notes)}</p>` : ''}
        ${foundOn}
        ${verifiedVia}
        <div class="vol-result-actions">
          <a class="vol-result-link" href="${mapsUrl}" target="_blank" rel="noopener noreferrer">Directions</a>
          ${email}
          ${phone}
          ${website}
        </div>
      `;
      const moreBtn = li.querySelector('.vol-more-btn');
      const moreList = li.querySelector('.vol-more-list');
      moreBtn?.addEventListener('click', () => {
        const open = moreList.hidden;
        moreList.hidden = !open;
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        moreBtn.textContent = open ? 'Hide dates' : 'See more dates';
      });
      listEl.appendChild(li);
    });
  }

  async function searchAt(lat, lng, label) {
    origin = { lat, lng, label };
    clearError();
    render();
  }

  async function searchAddress(query) {
    clearError();
    const trimmed = query.trim();
    if (!trimmed) {
      showError('Enter an address or ZIP code.');
      return;
    }
    if (!window.ProvideDataSources?.geocodeAddress) {
      showError('Search is unavailable right now. Please refresh and try again.');
      return;
    }

    countEl.textContent = 'Searching…';
    const hit = await window.ProvideDataSources.geocodeAddress(trimmed);
    if (!hit || typeof hit.lat !== 'number' || typeof hit.lng !== 'number') {
      showError('Could not find that location in North Carolina. Try a fuller address or ZIP.');
      countEl.textContent = 'Search failed. Try another address.';
      return;
    }

    if (input) input.value = hit.displayName || trimmed;
    await searchAt(hit.lat, hit.lng, hit.displayName || trimmed);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    searchAddress(input.value);
  });

  locateBtn?.addEventListener('click', () => {
    clearError();
    if (!navigator.geolocation) {
      showError('Location is not supported in this browser.');
      return;
    }
    countEl.textContent = 'Getting your location…';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        if (input) input.value = 'Current location';
        await searchAt(latitude, longitude, 'Current location');
      },
      () => {
        showError('Could not access your location. Check permissions or enter an address.');
        countEl.textContent = 'Location unavailable.';
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });

  document.querySelectorAll('.vol-filters input, #vol-radius').forEach((el) => {
    el.addEventListener('change', () => {
      render();
    });
  });

  sortEl?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-sort]');
    if (!button || !sortEl.contains(button)) return;
    sortMode = button.dataset.sort === 'nearest' ? 'nearest' : 'soonest';
    sortEl.querySelectorAll('[data-sort]').forEach((el) => {
      el.setAttribute('aria-pressed', el === button ? 'true' : 'false');
    });
    render();
  });

  fetch(`data/volunteer-opportunities.json?t=${Date.now()}`, { cache: 'no-store' })
    .then((res) => {
      if (!res.ok) throw new Error('Failed to load opportunities');
      return res.json();
    })
    .then((data) => {
      opportunities = (Array.isArray(data.opportunities) ? data.opportunities : []).filter(isUpcoming);
      render();
    })
    .catch(() => {
      showError('Could not load volunteer listings.');
      countEl.textContent = 'Listings unavailable.';
    });
})();
