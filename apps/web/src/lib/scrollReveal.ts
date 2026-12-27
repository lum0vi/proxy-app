const targets = [
  '.store-section-heading', '#platform-title', '.platform-features > li', '.provider-benefit',
  '.provider-sources', '.provider-catalog', '.capability', '.journey-steps > li', '.journey-preview',
  '.balance-sliders', '.balance-receipt', '.balance-features', '.estimate-form', '.estimate-result', '.model-finder > .tariff-search', '.finder-filters', '.finder-info',
  '.tariff-group-name', '.tariff-table thead', '.tariff-table tbody > tr', '.tariff-card', '.tariff-help', '.store-faq details', '.store-support',
  '.purchase-guide-card', '.purchase-guide-content > section > *', '.setup-step > header', '.setup-step-content > *',
  '.docs-feature-grid article', '.docs-steps li', '.docs-section > h2', '.docs-code-pair', '.docs-table tr',
].join(',');

// React ref for public pages. Keep the initial viewport, deep links and focused controls readable.
export function scrollReveal(page: HTMLElement | null) {
  if (!page || typeof IntersectionObserver === 'undefined' || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;

  const threshold = .1;
  const observer = new IntersectionObserver(entries => {
    let order = 0;
    for (const { target, isIntersecting, intersectionRatio, boundingClientRect, rootBounds } of entries) {
      const phrases = target.matches('#platform-title');
      const pending = target.getAttribute('data-reveal') === 'pending';
      const tooTall = rootBounds && boundingClientRect.height * threshold > rootBounds.height;
      // IntersectionObserver also reports first contact before the threshold is met.
      // Keep observing until the threshold is crossed, without moving the measured box.
      if (boundingClientRect.top > 0 && !tooTall && (!isIntersecting || intersectionRatio < threshold)) {
        if (!pending) target.setAttribute('data-reveal', 'pending');
        continue;
      }

      observer.unobserve(target);
      if (isIntersecting && !tooTall && boundingClientRect.top >= 0 && !target.matches(':focus-within')) {
        if (phrases) target.setAttribute('data-reveal', 'phrases');
        else if (pending) target.setAttribute('data-reveal', String(Math.min(order++, 2)));
      } else if (pending) {
        target.removeAttribute('data-reveal');
      }
    }
  }, { threshold });

  // Lazy routes and catalog results can mount after the initial render.
  function watch(node: Element) {
    if (node.matches(targets)) observer.observe(node);
    node.querySelectorAll(targets).forEach(item => observer.observe(item));
  }
  watch(page);
  const changes = new MutationObserver(records => {
    for (const record of records) {
      record.addedNodes.forEach(node => { if (node instanceof Element) watch(node); });
    }
  });
  changes.observe(page, { childList: true, subtree: true });
  return () => {
    changes.disconnect();
    observer.disconnect();
    page.querySelectorAll('[data-reveal="pending"]').forEach(item => item.removeAttribute('data-reveal'));
  };
}
