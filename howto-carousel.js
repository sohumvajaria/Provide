(function initHowtoCarousel() {
  const root = document.querySelector('[data-howto-carousel]');
  if (!root) return;

  const slides = [...root.querySelectorAll('[data-howto-slide]')];
  const prevBtn = root.querySelector('[data-howto-prev]');
  const nextBtn = root.querySelector('[data-howto-next]');
  const status = root.querySelector('[data-howto-status]');
  const dotsWrap = root.querySelector('[data-howto-dots]');
  const viewport = root.querySelector('.howto-carousel-viewport');
  if (!slides.length || !prevBtn || !nextBtn || !status || !dotsWrap || !viewport) return;

  const TRANSITION_MS = 400;
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) {
    root.setAttribute('data-reduced-motion', '');
  }

  let index = Math.max(
    0,
    slides.findIndex((slide) => slide.classList.contains('is-active'))
  );
  if (index < 0) index = 0;
  let isAnimating = false;
  let transitionTimer = 0;

  const dots = slides.map((_, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'howto-carousel-dot';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-label', `Go to step ${i + 1}`);
    button.addEventListener('click', () => {
      goTo(i);
    });
    dotsWrap.appendChild(button);
    return button;
  });

  function clearTransitionClasses(slide) {
    slide.classList.remove('is-leaving', 'is-entering');
    slide.removeAttribute('data-dir');
  }

  function syncControls() {
    dots.forEach((dot, i) => {
      const isActive = i === index;
      dot.classList.toggle('is-active', isActive);
      dot.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    status.textContent = `Step ${index + 1} of ${slides.length}`;
    prevBtn.disabled = index === 0 || isAnimating;
    nextBtn.disabled = index === slides.length - 1 || isAnimating;
  }

  function measureHeight(slide) {
    const wasActive = slide.classList.contains('is-active');
    const prevVisibility = slide.style.visibility;
    const prevPosition = slide.style.position;
    const prevOpacity = slide.style.opacity;
    const prevPointer = slide.style.pointerEvents;

    if (!wasActive) {
      slide.style.visibility = 'hidden';
      slide.style.position = 'absolute';
      slide.style.opacity = '0';
      slide.style.pointerEvents = 'none';
    }

    const height = slide.offsetHeight;

    if (!wasActive) {
      slide.style.visibility = prevVisibility;
      slide.style.position = prevPosition;
      slide.style.opacity = prevOpacity;
      slide.style.pointerEvents = prevPointer;
    }

    return height;
  }

  function setViewportHeight(height, animate) {
    if (!animate) {
      const previous = viewport.style.transition;
      viewport.style.transition = 'none';
      viewport.style.height = `${height}px`;
      void viewport.offsetHeight;
      viewport.style.transition = previous;
      return;
    }
    viewport.style.height = `${height}px`;
  }

  function showSlideInstant(nextIndex) {
    index = nextIndex;
    isAnimating = false;
    window.clearTimeout(transitionTimer);

    slides.forEach((slide, i) => {
      clearTransitionClasses(slide);
      const isActive = i === index;
      slide.classList.toggle('is-active', isActive);
      slide.hidden = false;
      slide.setAttribute('aria-hidden', isActive ? 'false' : 'true');
    });

    syncControls();
    setViewportHeight(measureHeight(slides[index]), false);
  }

  function goTo(nextIndex) {
    const total = slides.length;
    const target = Math.max(0, Math.min(total - 1, nextIndex));
    if (target === index || isAnimating) return;

    if (prefersReducedMotion) {
      showSlideInstant(target);
      return;
    }

    const fromIndex = index;
    const direction = target > fromIndex ? 'next' : 'prev';
    const outgoing = slides[fromIndex];
    const incoming = slides[target];
    const fromHeight = outgoing.offsetHeight;
    const toHeight = measureHeight(incoming);

    isAnimating = true;
    index = target;
    syncControls();
    window.clearTimeout(transitionTimer);

    slides.forEach((slide) => {
      slide.hidden = false;
      if (slide !== outgoing && slide !== incoming) {
        clearTransitionClasses(slide);
        slide.classList.remove('is-active');
        slide.setAttribute('aria-hidden', 'true');
      }
    });

    setViewportHeight(fromHeight, false);

    outgoing.classList.add('is-leaving');
    outgoing.setAttribute('data-dir', direction);
    outgoing.classList.remove('is-active');
    outgoing.setAttribute('aria-hidden', 'true');

    incoming.classList.add('is-entering');
    incoming.setAttribute('data-dir', direction);
    incoming.classList.remove('is-active');
    incoming.setAttribute('aria-hidden', 'false');

    void incoming.offsetWidth;

    requestAnimationFrame(() => {
      setViewportHeight(toHeight, true);
      incoming.classList.add('is-active');
    });

    transitionTimer = window.setTimeout(() => {
      clearTransitionClasses(outgoing);
      clearTransitionClasses(incoming);

      slides.forEach((slide, i) => {
        const isActive = i === index;
        slide.classList.toggle('is-active', isActive);
        slide.setAttribute('aria-hidden', isActive ? 'false' : 'true');
      });

      isAnimating = false;
      syncControls();
      setViewportHeight(measureHeight(slides[index]), false);
    }, TRANSITION_MS);
  }

  prevBtn.addEventListener('click', () => {
    goTo(index - 1);
  });
  nextBtn.addEventListener('click', () => {
    goTo(index + 1);
  });

  root.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(index - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      goTo(index + 1);
    }
  });

  let touchStartX = 0;
  root.addEventListener(
    'touchstart',
    (event) => {
      touchStartX = event.changedTouches[0]?.clientX || 0;
    },
    { passive: true }
  );
  root.addEventListener(
    'touchend',
    (event) => {
      const touchEndX = event.changedTouches[0]?.clientX || 0;
      const delta = touchEndX - touchStartX;
      if (Math.abs(delta) < 40) return;
      if (delta < 0) goTo(index + 1);
      else goTo(index - 1);
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    if (!isAnimating) {
      setViewportHeight(measureHeight(slides[index]), false);
    }
  });

  showSlideInstant(index);
})();
