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

  function getFilteredSorted() {
    const types = new Set(selectedValues('type'));
    const times = new Set(selectedValues('timeOfDay'));
    const days = new Set(selectedValues('dayType'));
    const maxMiles = Number(radiusEl?.value || 0);

    const rows = opportunities
      .map((item) => {
        const miles =
          origin && typeof item.lat === 'number' && typeof item.lng === 'number'
            ? distanceMiles(origin.lat, origin.lng, item.lat, item.lng)
            : null;
        return { ...item, miles };
      })
      .filter((item) => {
        if (!types.has(item.type)) return false;
        if (!times.has(item.timeOfDay)) return false;

        const dayOk =
          days.has(item.dayType) ||
          (item.dayType === 'both' && (days.has('weekday') || days.has('weekend') || days.has('both'))) ||
          (days.has('both') && (item.dayType === 'weekday' || item.dayType === 'weekend'));
        if (!dayOk) return false;

        if (origin && maxMiles > 0 && (item.miles == null || item.miles > maxMiles)) return false;
        return true;
      });

    rows.sort((a, b) => {
      if (a.miles == null && b.miles == null) return a.name.localeCompare(b.name);
      if (a.miles == null) return 1;
      if (b.miles == null) return -1;
      return a.miles - b.miles;
    });

    return rows;
  }

  function render() {
    const rows = getFilteredSorted();
    listEl.innerHTML = '';

    if (!origin) {
      countEl.textContent = `${opportunities.length} verified opportunities available. Enter an address to sort by distance.`;
    } else {
      countEl.textContent =
        rows.length === 1
          ? '1 opportunity near you (nearest first)'
          : `${rows.length} opportunities near you (nearest first)`;
    }

    if (!rows.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    rows.forEach((item) => {
      const li = document.createElement('li');
      li.className = 'vol-result-card';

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
        <p class="vol-result-desc">${escapeHtml(item.description)}</p>
        <p class="vol-result-meta"><strong>When:</strong> ${escapeHtml(item.scheduleSummary)}</p>
        <p class="vol-result-meta"><strong>Where:</strong> ${escapeHtml(item.address)}</p>
        ${foundOn}
        ${verifiedVia}
        ${item.notes ? `<p class="vol-result-notes">${escapeHtml(item.notes)}</p>` : ''}
        <div class="vol-result-actions">
          <a class="vol-result-link" href="${mapsUrl}" target="_blank" rel="noopener noreferrer">Directions</a>
          ${email}
          ${phone}
          ${website}
        </div>
      `;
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
