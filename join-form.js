(function initJoinForm() {
  const form = document.getElementById('join-form');
  const success = document.getElementById('join-success');
  const errorEl = document.getElementById('join-form-error');
  const submitBtn = form?.querySelector('button[type="submit"]');
  if (!form || !success) return;

  const POSITION_LABELS = {
    developer: 'Developer',
    designer: 'Designer',
    data: 'Data / Research',
    outreach: 'Community Outreach',
    content: 'Content / Marketing',
    other: 'Other',
  };

  function countWords(value) {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  function updateWordCount(textarea) {
    const max = parseInt(textarea.dataset.wordMax || '50', 10);
    const countId = textarea.dataset.wordCount;
    const countEl = countId ? document.getElementById(countId) : null;
    const words = countWords(textarea.value);
    if (countEl) {
      countEl.textContent = `${words}/${max} words`;
      countEl.classList.toggle('is-over', words > max);
    }
    return words <= max;
  }

  form.querySelectorAll('textarea[data-word-max]').forEach((textarea) => {
    updateWordCount(textarea);
    textarea.addEventListener('input', () => {
      updateWordCount(textarea);
    });
  });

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

  /**
   * @param {Record<string, string>} payload
   * @returns {Promise<void>}
   */
  async function sendJoinEmail(payload) {
    const config = window.ProvideFormEmail;
    const accessKey =
      typeof config?.joinAccessKey === 'string' ? config.joinAccessKey.trim() : '';
    if (!accessKey) {
      throw new Error(
        'Email delivery is not configured yet. Add joinAccessKey in form-email-config.js.'
      );
    }

    const positionLabel = POSITION_LABELS[payload.position] || payload.position;
    const res = await fetch(config.endpoint || 'https://api.web3forms.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: `[Provide Join Us] ${positionLabel} — ${payload.name}`,
        from_name: 'Provide Join Form',
        replyto: payload.email,
        email: payload.email,
        name: payload.name,
        position: positionLabel,
        hours: payload.hours,
        message: [
          'New Join Us application',
          '',
          `Name: ${payload.name}`,
          `Email: ${payload.email}`,
          `Communication: ${payload.communication || 'n/a'}`,
          `Position: ${positionLabel}`,
          `Hours/week: ${payload.hours}`,
          '',
          'Relevant experience:',
          payload.experience || '(none provided)',
          '',
          'Why join:',
          payload.why,
        ].join('\n'),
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

    const name = form.fullName.value.trim();
    const email = form.email.value.trim();
    const communication = form.communication?.value?.trim() || '';
    const position = form.position.value;
    const hours = form.hours.value;
    const experience = form.experience.value.trim();
    const why = form.why.value.trim();
    const experienceOk = updateWordCount(form.experience);
    const whyOk = updateWordCount(form.why);

    if (!name || !email || !position || !hours || !why) {
      showError('Please fill in all required fields.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError('Please enter a valid email address.');
      form.email.focus();
      return;
    }

    if (!experienceOk || !whyOk) {
      showError('Please keep written answers to 50 words or fewer.');
      return;
    }

    setSubmitting(true);
    try {
      await sendJoinEmail({
        name,
        email,
        communication,
        position,
        hours,
        experience,
        why,
      });
      form.hidden = true;
      success.hidden = false;
      success.focus?.();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not send your application. Please try again in a moment.'
      );
    } finally {
      setSubmitting(false);
    }
  });
})();
