// React 19 ref callback. Pause continuous CSS effects without resetting their phase.
export function visibleMotion(element: HTMLElement | null) {
  if (!element || typeof IntersectionObserver === 'undefined') return;
  const observer = new IntersectionObserver(entries => {
    const visible = entries[entries.length - 1]?.isIntersecting;
    element.style.setProperty('--motion-state', visible ? 'running' : 'paused');
  });
  observer.observe(element);
  return () => observer.disconnect();
}
