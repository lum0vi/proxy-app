import './spotlight.css';

// React ref callback. Only animate while the pointer or the surface is moving.
export function capabilityTilt(element: HTMLElement | null) {
  if (!element || !window.matchMedia) return;
  const card = element;
  const enabled = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  let frame = 0;
  let previous = 0;
  let hovering = false;
  let pointer: PointerEvent | null = null;
  let x = 0, y = 0, targetX = 0, targetY = 0;

  function draw(now: number) {
    // Coalesce mouse events into one layout read per frame.
    if (pointer) {
      const rect = card.getBoundingClientRect();
      targetX = 2 * (pointer.clientX - rect.left) / rect.width - 1;
      targetY = 2 * (pointer.clientY - rect.top) / rect.height - 1;
      pointer = null;
    }
    const elapsed = previous ? now - previous : 16;
    previous = now;
    const blend = 1 - Math.exp(-elapsed / (hovering ? 55 : 105));
    x += (targetX - x) * blend;
    y += (targetY - y) * blend;
    const angle = 5 * Math.min(1, Math.hypot(x, y));
    // Positive Y-axis rotation pushes the right edge away from the viewer.
    card.style.transform = `perspective(1050px) rotate3d(${-y}, ${x}, 0, ${angle}deg)`;
    if (hovering) {
      card.style.setProperty('--spot-x', (x + 1) * 50 + '%');
      card.style.setProperty('--spot-y', (y + 1) * 50 + '%');
    }
    if (Math.hypot(targetX - x, targetY - y) > .001) frame = requestAnimationFrame(draw);
    else {
      frame = previous = 0;
      if (!hovering) reset();
    }
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = previous = x = y = 0;
    pointer = null;
    hovering = false;
    card.removeAttribute('data-lit');
    card.style.removeProperty('transform');
    card.style.removeProperty('--spot-x');
    card.style.removeProperty('--spot-y');
  }

  function move(event: PointerEvent) {
    if (!enabled.matches || event.pointerType !== 'mouse') return;
    pointer = event;
    if (!hovering) card.setAttribute('data-lit', '');
    hovering = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function leave() {
    if (!hovering) return;
    pointer = null;
    hovering = false;
    targetX = targetY = 0;
    card.removeAttribute('data-lit');
    if (!frame) frame = requestAnimationFrame(draw);
  }

  card.addEventListener('pointermove', move);
  card.addEventListener('pointerleave', leave);
  card.addEventListener('pointercancel', leave);
  window.addEventListener('blur', leave);
  enabled.addEventListener('change', reset);
  return () => {
    reset();
    card.removeEventListener('pointermove', move);
    card.removeEventListener('pointerleave', leave);
    card.removeEventListener('pointercancel', leave);
    window.removeEventListener('blur', leave);
    enabled.removeEventListener('change', reset);
  };
}
