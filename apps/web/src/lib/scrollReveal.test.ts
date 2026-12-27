import { afterEach, expect, it, vi } from 'vitest';
import { scrollReveal } from './scrollReveal';

afterEach(() => vi.unstubAllGlobals());

it('skips observation when the user requests less motion', () => {
  vi.stubGlobal('IntersectionObserver', vi.fn());
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  expect(scrollReveal({} as HTMLElement)).toBeUndefined();
  expect(IntersectionObserver).not.toHaveBeenCalled();
});

function setup() {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  let deliver: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      expect(options).toEqual({ threshold: .1 });
      deliver = callback;
    }
    observe = vi.fn();
    unobserve = unobserve;
    disconnect = disconnect;
  });
  vi.stubGlobal('MutationObserver', class { observe = vi.fn(); disconnect = disconnect; });
  function item(selector = '') {
    return {
      state: null as string | null,
      matches: (value: string) => value === selector,
      getAttribute() { return this.state; },
      setAttribute(_: string, value: string) { this.state = value; },
      removeAttribute() { this.state = null; },
    };
  }
  const initial = item(), first = item(), second = item(), focused = item(':focus-within'), phrases = item('#platform-title');
  const items = [initial, first, second, focused, phrases];
  const page = { matches: () => false, querySelectorAll: (s: string) => s.startsWith('[') ? items.filter(i => i.state === 'pending') : items };
  const dispose = scrollReveal(page as unknown as HTMLElement);
  function intersect(ratio: number) {
    deliver(items.map(target => ({
      target, isIntersecting: ratio > 0 || target === initial, intersectionRatio: target === initial ? 1 : ratio,
      boundingClientRect: { top: 700, height: 100 }, rootBounds: { height: 800 },
    })) as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
  }
  return { initial, first, second, focused, phrases, intersect, unobserve, disconnect, dispose };
}

it('waits for 10% visibility and starts the headline sequence independently of the stagger', () => {
  const { initial, first, second, focused, phrases, intersect, unobserve, dispose, disconnect } = setup();
  intersect(0);
  expect(unobserve).toHaveBeenCalledWith(initial);
  intersect(.09);
  expect(first.state).toBe('pending');
  expect(phrases.state).toBe('pending');
  expect(unobserve).not.toHaveBeenCalledWith(first);
  intersect(.1);
  expect(initial.state).toBeNull();
  expect(focused.state).toBeNull();
  expect(first.state).toBe('0');
  expect(second.state).toBe('1');
  expect(phrases.state).toBe('phrases');
  expect(unobserve).toHaveBeenCalledWith(first);
  expect(unobserve).toHaveBeenCalledWith(phrases);
  dispose?.();
  expect(disconnect).toHaveBeenCalledTimes(2);
});

it('restores waiting content if the page observer is detached', () => {
  const { first, intersect, dispose } = setup();
  intersect(0);
  expect(first.state).toBe('pending');
  dispose?.();
  expect(first.state).toBeNull();
});
