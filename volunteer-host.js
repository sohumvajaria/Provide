(function initVolunteerHostForm() {
  const form = document.getElementById('vol-host-form');
  const success = document.getElementById('vol-host-success');
  const errorEl = document.getElementById('vol-host-error');
  const submitBtn = form?.querySelector('button[type="submit"]');
  if (!form || !success) return;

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

  function setSubmitting(isSubmitting) {
    if (!submitBtn) return;
    submitBtn.disabled = isSubmitting;
    submitBtn.setAttribute('aria-busy', isSubmitting ? 'true' : 'false');
  }

  function listingDraftJson(payload) {
    return {
      id: payload.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
      name: payload.name,
      description: payload.description,
      type: payload.type,
      address: payload.address,
      lat: null,
      lng: null,
      city: '',
      scheduleSummary: payload.schedule,
      scheduleStart: '',
      scheduleEnd: '',
      timeOfDay: payload.timeOfDay,
      dayType: payload.dayType,
      contactName: payload.contactName,
      contactEmail: payload.contactEmail,
      contactPhone: payload.contactPhone,
      website: payload.website,
      notes: payload.notes,
    };
  }

  function buildMessage(payload) {
    return [
      'New volunteer listing request (submitted from Provide volunteer-host form)',
      '',
      `Name: ${payload.name}`,
      `Type: ${payload.type}`,
      `Description: ${payload.description}`,
      `Address: ${payload.address}`,
      `Schedule: ${payload.schedule}`,
      `Time of day: ${payload.timeOfDay}`,
      `Day type: ${payload.dayType}`,
      `Contact name: ${payload.contactName}`,
      `Contact email: ${payload.contactEmail}`,
      `Contact phone: ${payload.contactPhone || 'n/a'}`,
      `Website: ${payload.website || 'n/a'}`,
      `Notes: ${payload.notes || 'n/a'}`,
      '',
      'JSON for data/volunteer-opportunities.json (fill lat/lng after geocoding):',
      JSON.stringify(listingDraftJson(payload), null, 2),
    ].join('\n');
  }

  /**
   * @param {Record<string, string>} payload
   * @returns {Promise<void>}
   */
  async function sendListingEmail(payload) {
    const config = window.ProvideFormEmail;
    const accessKey =
      typeof config?.volunteerAccessKey === 'string' ? config.volunteerAccessKey.trim() : '';
    if (!accessKey) {
      throw new Error(
        'Email delivery is not configured yet. Add volunteerAccessKey in form-email-config.js.'
      );
    }

    const res = await fetch(config.endpoint || 'https://api.web3forms.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: `[Provide Volunteer Listing] ${payload.name}`,
        from_name: 'Provide Volunteer Host',
        replyto: payload.contactEmail,
        email: payload.contactEmail,
        message: buildMessage(payload),
        listing_name: payload.name,
        listing_type: payload.type,
        listing_address: payload.address,
        listing_schedule: payload.schedule,
        contact_name: payload.contactName,
        contact_email: payload.contactEmail,
        contact_phone: payload.contactPhone || '',
        website: payload.website || '',
      }),
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok || !data || data.success !== true) {
      const detail =
        data && typeof data.message === 'string' && data.message
          ? data.message
          : `Request failed (${res.status})`;
      throw new Error(detail);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError();

    const payload = {
      name: form.name.value.trim(),
      type: form.type.value,
      description: form.description.value.trim(),
      address: form.address.value.trim(),
      schedule: form.schedule.value.trim(),
      timeOfDay: form.timeOfDay.value,
      dayType: form.dayType.value,
      contactName: form.contactName.value.trim(),
      contactEmail: form.contactEmail.value.trim(),
      contactPhone: form.contactPhone.value.trim(),
      website: form.website.value.trim(),
      notes: form.notes.value.trim(),
    };

    const requiredOk = [
      payload.name,
      payload.type,
      payload.description,
      payload.address,
      payload.schedule,
      payload.timeOfDay,
      payload.dayType,
      payload.contactName,
      payload.contactEmail,
    ].every(Boolean);

    if (!requiredOk) {
      showError('Please fill in all required fields.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.contactEmail)) {
      showError('Please enter a valid contact email.');
      form.contactEmail.focus();
      return;
    }

    setSubmitting(true);
    try {
      await sendListingEmail(payload);
      form.hidden = true;
      success.hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not send your listing. Please try again in a moment.';
      showError(message);
    } finally {
      setSubmitting(false);
    }
  });
})();
