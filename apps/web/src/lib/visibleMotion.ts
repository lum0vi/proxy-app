// React 19 ref callback. Pause continuous CSS effects without resetting their phase.
export function visibleMotion(element: HTMLElement | null) {
  if (!element) return;
  const page = element.ownerDocument;
  let visible = true;
  const update = () => element.style.setProperty('--motion-state', visible && !page.hidden ? 'running' : 'paused');
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    visible = entries[entries.length - 1]?.isIntersecting ?? false;
    update();
  });
  observer?.observe(element);
  page.addEventListener('visibilitychange', update);
  update();
  return () => {
    observer?.disconnect();
    page.removeEventListener('visibilitychange', update);
  };
}
