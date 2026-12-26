// Network chunks can contain anything from one character to a whole response.
// Pace rendering separately and keep the original text for history and cancellation.
export function createChatReveal(signal: AbortSignal, render: (text: string) => void) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let target = '';
  let shown = 0;
  let frame = 0;
  let last = 0;
  let speed = 0.06;
  let deadline = Infinity;
  let drained: (() => void) | undefined;

  function show(end: number) {
    if (end <= shown) return;
    // Never split a UTF-16 surrogate pair between frames.
    if (end < target.length && /[\uDC00-\uDFFF]/.test(target[end]!)) end++;
    shown = end;
    render(target.slice(0, shown));
  }

  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    show(target.length);
    drained?.();
  }

  function tick(now: number) {
    if (document.hidden || reduced.matches || now >= deadline) return flush();
    const elapsed = now - last;
    if (elapsed >= 30) {
      const remaining = target.length - shown;
      // Catch up on large bursts, limiting expensive Markdown layout to ~30 fps.
      const step = Math.min(elapsed, 65);
      const desired = Math.max(0.06, remaining / 450, remaining / (deadline - last));
      speed += (desired - speed) * Math.min(1, step / 160);
      const advance = Math.max(speed, remaining / (deadline - last)) * step;
      show(shown + Math.min(remaining, Math.max(1, Math.round(advance))));
      last = now;
    }
    if (shown < target.length) frame = requestAnimationFrame(tick);
    else { frame = 0; drained?.(); }
  }

  signal.addEventListener('abort', flush, { once: true });
  document.addEventListener('visibilitychange', flush);
  return {
    push(text: string) {
      target = text;
      if (signal.aborted || reduced.matches || document.hidden) return flush();
      if (!frame) {
        last = performance.now() - 30;
        frame = requestAnimationFrame(tick);
      }
    },
    finish() {
      if (shown >= target.length) return Promise.resolve();
      deadline = performance.now() + 1600;
      return new Promise<void>(resolve => { drained = resolve; });
    },
    dispose() {
      signal.removeEventListener('abort', flush);
      document.removeEventListener('visibilitychange', flush);
      cancelAnimationFrame(frame);
      drained?.();
    },
  };
}
