/**
 * Saved places, one list per dashboard. Stored only on this device.
 */
(function initProvideSaved() {
  const PREFIX = 'provide-saved-';

  function keyFor(domain) {
    return `${PREFIX}${domain || 'food'}`;
  }

  function read(domain) {
    try {
      const raw = localStorage.getItem(keyFor(domain));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function write(domain, list) {
    try {
      localStorage.setItem(keyFor(domain), JSON.stringify(list));
    } catch {
      /* storage can be blocked */
    }
  }

  function slim(resource, id) {
    return {
      id,
      name: resource.name || '',
      address: resource.address || '',
      lat: resource.lat,
      lng: resource.lng,
      hours: resource.hours || '',
      phone: resource.phone || '',
      category: resource.category || '',
      source: resource.source || '',
      storeType: resource.storeType || '',
      waterResourceType: resource.waterResourceType || '',
      healthResourceType: resource.healthResourceType || '',
      cepStatus: resource.cepStatus === true,
      incentive: resource.incentive || null,
    };
  }

  function list(domain) {
    return read(domain);
  }

  function has(domain, id) {
    return read(domain).some((item) => item.id === id);
  }

  function toggle(domain, id, resource) {
    const current = read(domain);
    const next = current.some((item) => item.id === id)
      ? current.filter((item) => item.id !== id)
      : current.concat(slim(resource, id));
    write(domain, next);
    return next.some((item) => item.id === id);
  }

  window.ProvideSaved = { list, has, toggle };
})();
