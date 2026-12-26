import { afterEach, expect, it, vi } from 'vitest';
import { visibleMotion } from './visibleMotion';

afterEach(() => vi.unstubAllGlobals());

it('pauses motion when the section or the tab is hidden and cleans up on unmount', () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const setProperty = vi.fn();
  const element = { ownerDocument: page, style: { setProperty } } as unknown as HTMLElement;
  const disconnect = vi.fn();
  let intersect: (visible: boolean) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = visible => callback([{ isIntersecting: visible }]);
    }
    observe = vi.fn();
    disconnect = disconnect;
  });

  const release = visibleMotion(element);
  expect(setProperty).toHaveBeenLastCalledWith('--motion-state', 'running');
  intersect!(false);
  expect(setProperty).toHaveBeenLastCalledWith('--motion-state', 'paused');
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  intersect!(true);
  expect(setProperty).toHaveBeenLastCalledWith('--motion-state', 'paused');
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  expect(setProperty).toHaveBeenLastCalledWith('--motion-state', 'running');

  release?.();
  expect(disconnect).toHaveBeenCalledOnce();
  setProperty.mockClear();
  page.dispatchEvent(new Event('visibilitychange'));
  expect(setProperty).not.toHaveBeenCalled();
});
