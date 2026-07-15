(function initContactForm() {
  const form = document.getElementById('contact-form');
  const success = document.getElementById('contact-success');
  const errorEl = document.getElementById('contact-form-error');
  const altSection = document.querySelector('.contact-alt');
  const submitBtn = form?.querySelector('button[type="submit"]');
  if (!form || !success) return;

  const TOPIC_LABELS = {
    general: 'General question',
    bug: 'Bug or map issue',
    data: 'Data correction',
    partnership: 'Partnership',
    press: 'Press / media',
    other: 'Other',
  };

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
   * @param {{ name: string, email: string, topic: string, message: string }} payload
   * @returns {Promise<void>}
   */
  async function sendContactEmail(payload) {
    const config = window.ProvideFormEmail;
    const accessKey =
      typeof config?.contactAccessKey === 'string' ? config.contactAccessKey.trim() : '';
    if (!accessKey) {
      throw new Error(
        'Email delivery is not configured yet. Add contactAccessKey in form-email-config.js.'
      );
    }

    const topicLabel = TOPIC_LABELS[payload.topic] || payload.topic;
    const res = await fetch(config.endpoint || 'https://api.web3forms.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: `[Provide Contact] ${topicLabel} — ${payload.name}`,
        from_name: 'Provide Contact Form',
        replyto: payload.email,
        email: payload.email,
        name: payload.name,
        topic: topicLabel,
        message: [
          'New contact form message',
          '',
          `Name: ${payload.name}`,
          `Email: ${payload.email}`,
          `Topic: ${topicLabel}`,
          '',
          payload.message,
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
    const topic = form.topic.value;
    const message = form.message.value.trim();

    if (!name || !email || !topic || !message) {
      showError('Please fill in all fields.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError('Please enter a valid email address.');
      form.email.focus();
      return;
    }

    setSubmitting(true);
    try {
      await sendContactEmail({ name, email, topic, message });
      form.hidden = true;
      if (altSection) altSection.hidden = true;
      success.hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not send your message. Please try again in a moment.'
      );
    } finally {
      setSubmitting(false);
    }
  });
})();
