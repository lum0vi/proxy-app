import { afterEach, expect, it, vi } from 'vitest';
import { createChatReveal } from './chat-reveal';

afterEach(() => vi.unstubAllGlobals());

function setup(reduced = false) {
  let next: FrameRequestCallback | undefined;
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) });
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { next = fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { next = undefined; });
  const controller = new AbortController();
  const frames: string[] = [];
  const reveal = createChatReveal(controller.signal, text => frames.push(text));
  return { reveal, frames, controller, document, advance: (now: number) => next?.(now) };
}

it('spreads a complete burst across frames, preserves Unicode and drains the tail', async () => {
  const { reveal, frames, advance } = setup();
  const text = 'Привет 🌍 '.repeat(100);
  reveal.push(text.slice(0, 20));
  reveal.push(text);
  const done = reveal.finish();
  const start = performance.now();
  for (let ms = 0; ms <= 1700; ms += 34) advance(start + ms);
  await done;
  expect(frames.length).toBeGreaterThan(10);
  expect(frames.every(frame => text.startsWith(frame) && !/[\uD800-\uDBFF]$/.test(frame))).toBe(true);
  expect(frames.at(-1)).toBe(text);
  reveal.dispose();
});

it('flushes immediately on cancellation, backgrounding and reduced motion', async () => {
  for (const mode of ['abort', 'hidden', 'reduced']) {
    const { reveal, frames, controller, document } = setup(mode === 'reduced');
    reveal.push('Complete answer');
    const done = reveal.finish();
    if (mode === 'abort') controller.abort();
    if (mode === 'hidden') { document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); }
    await done;
    expect(frames).toEqual(['Complete answer']);
    reveal.dispose();
  }
});
