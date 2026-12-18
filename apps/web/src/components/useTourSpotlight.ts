import { useLayoutEffect, useRef, useState } from 'react';
import type { TourStep } from '../lib/dashboard-tour';

// The prompt lives outside #root. Keep the actual control operable with a mouse,
// touch or keyboard, including when it sits inside the mobile drawer.
function isolate(target: HTMLElement | null) {
  const root = document.getElementById('root')!;
  const hidden: HTMLElement[] = [];
  function disable(element: Element) {
    if (element instanceof HTMLElement && !element.inert) {
      element.inert = true;
      hidden.push(element);
    }
  }
  if (!target) disable(root);
  for (let node = target; node && node !== root && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) if (sibling !== node) disable(sibling);
  }
  return () => hidden.forEach(element => { element.inert = false; });
}

function position(target: HTMLElement | null, ring: HTMLElement, card: HTMLElement) {
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + 12;
  const top = (viewport?.offsetTop ?? 0) + 12;
  const width = (viewport?.width ?? window.innerWidth) - 24;
  const height = (viewport?.height ?? window.innerHeight) - 24;
  const right = left + width, bottom = top + height;
  const gap = 20;
  const rect = target?.getBoundingClientRect();
  const spaceBeside = rect ? Math.max(right - rect.right, rect.left - left) - gap : 0;
  const preferred = spaceBeside >= 280 ? Math.min(spaceBeside, 364) : height < 480 ? 620 : 364;
  card.style.width = Math.min(preferred, width) + 'px';
  const w = card.offsetWidth;
  let x = left + (width - w) / 2, y = top + height / 2, maxHeight = height;
  let side = 'center';
  if (rect) {
    Object.assign(ring.style, {
      left: rect.left - 5 + 'px', top: rect.top - 5 + 'px',
      width: rect.width + 10 + 'px', height: rect.height + 10 + 'px',
    });
    if (spaceBeside >= 280) {
      const after = right - rect.right >= rect.left - left;
      side = after ? 'right' : 'left';
      x = after ? rect.right + gap : rect.left - gap - w;
      y = rect.top + rect.height / 2;
    } else {
      x = rect.left + (rect.width - w) / 2;
      const below = bottom - rect.bottom > rect.top - top;
      side = below ? 'bottom' : 'top';
      maxHeight = (below ? bottom - rect.bottom : rect.top - top) - gap;
      y = below ? rect.bottom + gap : rect.top - gap;
    }
  }
  card.style.maxHeight = Math.max(85, maxHeight) + 'px';
  const h = card.offsetHeight;
  y -= side === 'top' ? h : side === 'bottom' ? 0 : h / 2;
  card.style.left = Math.max(left, Math.min(x, right - w)) + 'px';
  card.style.top = Math.max(top, Math.min(y, bottom - h)) + 'px';
}

export function useTourSpotlight(step: TourStep, descriptionId: string) {
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [adjusted, setAdjusted] = useState(false);

  useLayoutEffect(() => {
    if (step === 'done') return;
    const find = () => document.querySelector<HTMLElement>(`[data-tour-target="${step}"]`);
    const element = find();
    if (element) { setTarget(element); return; }
    // The catalog arrives over HTTP and the connection guide is lazy-loaded.
    const observer = new MutationObserver(() => {
      const next = find();
      if (next) { observer.disconnect(); setTarget(next); }
    });
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [step]);

  useLayoutEffect(() => {
    const panel = card.current!;
    const restore = isolate(target);
    const control = target?.matches('a,button') ? target :
      target?.querySelector<HTMLElement>('input[type=range], a, button');
    const described = control?.getAttribute('aria-describedby');
    control?.setAttribute('aria-describedby', descriptionId);
    (control ?? panel).focus({ preventScroll: true });

    const update = () => position(target, ring.current!, panel);
    const reveal = () => {
      if (target) {
        const rect = target.getBoundingClientRect();
        if (target.closest('.sidebar')) {
          target.scrollIntoView({ behavior: 'instant', block: 'nearest' });
        } else {
          const header = document.querySelector('.app-header');
          const margin = 14 + (header && getComputedStyle(header).position === 'sticky' ? header.clientHeight : 0);
          const beside = Math.max(rect.left, window.innerWidth - rect.right);
          const vertical = Math.max(rect.top, window.innerHeight - rect.bottom);
          // On short screens align the control near the top, leaving one
          // continuous area for the prompt instead of two unusable strips.
          if (rect.top < margin || rect.bottom > window.innerHeight - 14 || (beside < 312 && vertical < 290)) {
            window.scrollBy({ top: rect.top - margin, behavior: 'instant' });
          }
        }
      }
      update();
    };
    reveal();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    if (target) observer.observe(target);
    const content = target?.closest('.app-content');
    if (content) observer.observe(content);
    const changed = () => setAdjusted(true);
    if (step === 'balance') target?.addEventListener('input', changed);
    window.addEventListener('resize', reveal);
    window.addEventListener('scroll', update, true);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      restore();
      if (described) control?.setAttribute('aria-describedby', described);
      else control?.removeAttribute('aria-describedby');
      observer.disconnect();
      target?.removeEventListener('input', changed);
      window.removeEventListener('resize', reveal);
      window.removeEventListener('scroll', update, true);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, [target, step, descriptionId]);

  return { card, ring, target, adjusted };
}
