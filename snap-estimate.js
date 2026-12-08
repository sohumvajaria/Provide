(function initSnapEstimate() {
  const money = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });

  let limits = null;
  let offices = null;
  let center = null;

  function t(_key, fallback) {
    return fallback;
  }

  function miles(aLat, aLng, bLat, bLng) {
    const R = 3958.8;
    const dLat = ((bLat - aLat) * Math.PI) / 180;
    const dLng = ((bLng - aLng) * Math.PI) / 180;
    const s1 = Math.sin(dLat / 2);
    const s2 = Math.sin(dLng / 2);
    const h =
      s1 * s1 +
      Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * s2 * s2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function limitFor(size) {
    const table = limits.monthlyGross;
    if (size <= 8) return table[String(size)];
    return table['8'] + (size - 8) * limits.eachAdditional;
  }

  function nearestOffice() {
    if (!center || !offices) return null;
    let best = null;
    let bestMiles = Infinity;
    offices.forEach((office) => {
      if (!Number.isFinite(office.lat) || !Number.isFinite(office.lng)) return;
      const d = miles(center.lat, center.lng, office.lat, office.lng);
      if (d < bestMiles) {
        best = office;
        bestMiles = d;
      }
    });
    return best;
  }

  let checked = false;

  function paintCite() {
    const cite = document.getElementById('snap-cite');
    if (!cite || !limits) return;
    const intro = t(
      'snap.cite',
      "Uses North Carolina's {pct}% of poverty gross income limit, effective {date}."
    )
      .replace('{pct}', String(limits.percentOfPoverty))
      .replace('{date}', limits.effective);
    const items = [`<li>${intro}</li>`].concat(
      (limits.sources || []).map(
        (source) => `<li><a href="${source.url}">${source.name}</a></li>`
      )
    );
    cite.innerHTML = items.join('');
  }

  function paintDss() {
    const slot = document.getElementById('snap-dss');
    if (!slot) return;
    const office = nearestOffice();
    if (!office) {
      slot.textContent = t(
        'snap.dssHint',
        'Search an address in the Explorer to see the closest county DSS office.'
      );
      return;
    }
    const phone = office.phone ? ` · <a href="tel:${office.phone}">${office.phone}</a>` : '';
    const href = office.url || 'https://www.ncdhhs.gov/divisions/social-services/local-dss-directory';
    slot.innerHTML =
      t('snap.dssLabel', 'Closest county DSS office:') +
      ` <a href="${href}">${office.name}</a>${phone}`;
  }

  function paintResult() {
    const out = document.getElementById('snap-result');
    const incomeEl = document.getElementById('snap-income');
    const sizeEl = document.getElementById('snap-size');
    if (!out || !incomeEl || !sizeEl || !limits) return;
    const raw = incomeEl.value.replace(/[$,\s]/g, '');
    if (!raw) {
      out.textContent = '';
      return;
    }
    const income = Number(raw);
    const size = Number(sizeEl.value);
    if (!Number.isFinite(income) || income < 0 || !Number.isFinite(size)) {
      out.textContent = t('snap.badNumber', 'Enter a monthly dollar amount.');
      return;
    }
    const cap = limitFor(size);
    checked = true;
    if (income <= cap) {
      out.textContent = t(
        'snap.qualify',
        'You may qualify. Apply at ePASS. The gross limit for this household is {limit} a month.'
      ).replace('{limit}', money.format(cap));
    } else {
      out.textContent = t(
        'snap.over',
        'You may be over the limit. You can still apply, and 2-1-1 can help. The gross limit for this household is {limit} a month.'
      ).replace('{limit}', money.format(cap));
    }
  }

  async function load() {
    if (!document.getElementById('snap-estimate')) return;
    try {
      const res = await fetch('data/snap-income-limits-nc.json');
      if (!res.ok) return;
      limits = await res.json();
    } catch (err) {
      return;
    }
    paintCite();
    paintResult();
    try {
      const res = await fetch('data/dss-offices-nc.json');
      if (res.ok) offices = await res.json();
    } catch (err) {
      offices = null;
    }
    paintDss();
  }

  function openSnap() {
    const modal = document.getElementById('snap-modal');
    if (!modal) return;
    modal.hidden = false;
    document.getElementById('snap-size')?.focus();
  }

  function closeSnap() {
    const modal = document.getElementById('snap-modal');
    if (!modal) return;
    modal.hidden = true;
    document.getElementById('snap-open')?.focus();
  }

  document.getElementById('snap-check')?.addEventListener('click', paintResult);
  document.getElementById('snap-income')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      paintResult();
    }
  });
  document.getElementById('snap-size')?.addEventListener('change', () => {
    if (checked) paintResult();
  });
  document.getElementById('snap-open')?.addEventListener('click', openSnap);
  document.querySelectorAll('[data-snap-close]').forEach((el) => {
    el.addEventListener('click', closeSnap);
  });
  document.addEventListener('keydown', (event) => {
    const modal = document.getElementById('snap-modal');
    if (!modal || modal.hidden) return;
    if (event.key === 'Escape') closeSnap();
  });
  window.ProvideSnap = {
    setCenter(lat, lng) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      center = { lat, lng };
      paintDss();
    },
  };

  load();
})();
