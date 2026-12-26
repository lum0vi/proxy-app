import { afterEach, expect, it, vi } from 'vitest';
import { animatePlanet } from './animate';
import * as globe from './globe';
import { dragGain, introDuration, launchAngle, planes, project, satelliteScale, tiltLimit } from './orbits';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the six badges apart over a whole revolution, even when tilted', () => {
  for (const tilt of [-tiltLimit, 0, tiltLimit]) {
    let gap = Infinity, clearance = Infinity;
    for (let degree = 0; degree < 360; degree++) {
      const positions = planes.flatMap(plane => {
        const { x, y, z } = project(plane, degree * Math.PI / 180, tilt);
        return [1, -1].map(side => ({ x: side * x, y: side * y, radius: 30 * satelliteScale * (1 + side * z / 1000) }));
      });
      for (const [i, a] of positions.entries()) {
        clearance = Math.min(clearance, 280 - Math.abs(a.x) - a.radius, 192 + a.y - a.radius, 205 - a.y - a.radius);
        if (tilt === 0) clearance = Math.min(clearance, Math.hypot(a.x, a.y) - a.radius - 560 * .408 / 2);
        for (const b of positions.slice(i + 1)) {
          gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius);
        }
      }
    }
    expect(gap).toBeGreaterThan(10);
    expect(clearance).toBeGreaterThan(0);
  }
});

it('starts fast and removes all launch speed after 2.6 seconds', () => {
  const speed = (t: number) => (launchAngle(t + .001) - launchAngle(t)) / .001;
  expect(speed(0)).toBeGreaterThan(2 * Math.PI);
  expect(speed(0)).toBeGreaterThan(speed(1));
  expect(speed(1)).toBeGreaterThan(speed(2));
  expect(speed(2)).toBeGreaterThan(0);
  expect(speed(introDuration)).toBe(0);
  expect(speed(60)).toBe(0);
});

it('boosts quick swipes in both directions while preserving fine control', () => {
  expect(dragGain(.5)).toBeCloseTo(1, 2);
  expect(dragGain(18)).toBeGreaterThan(1.7);
  expect(dragGain(-18)).toBe(dragGain(18));
});

function scene(reduced: boolean) {
  const render = vi.fn();
  vi.spyOn(globe, 'globeRenderer').mockReturnValue(render);
  let onSphere = false;
  const media = Object.assign(new EventTarget(), { matches: reduced });
  vi.stubGlobal('window', { matchMedia: () => media });
  let pending: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { pending = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { pending = undefined; });
  const badges = Array.from({ length: 6 }, () => ({ style: { transform: '' } }));
  const stage = Object.assign(new EventTarget(), {
    ownerDocument: new EventTarget(), clientWidth: 560, setPointerCapture: vi.fn(),
    querySelector: () => ({ contains: () => onSphere }),
    querySelectorAll: (selector: string) => selector === '.planet-satellite' ? badges : planes.map(() => ({ setAttribute: vi.fn() })),
  });
  const cleanup = animatePlanet(stage as unknown as HTMLDivElement);
  const pointer = (type: string, clientX: number, { id = 1, planet = false, shiftKey = false, y = 0 } = {}) => {
    onSphere = planet;
    stage.dispatchEvent(Object.assign(new Event(type), {
      button: 0, isPrimary: id === 1, pointerId: id, clientX, clientY: y, shiftKey,
    }));
  };
  return {
    pointer, media, cleanup, frame: () => pending,
    position: () => badges[0]!.style.transform,
    longitude: () => render.mock.lastCall![0] as number,
  };
}

it('keeps the original globe speed and takes 54 seconds per satellite orbit', () => {
  const { frame, position, longitude, cleanup } = scene(false);
  for (let t = 10; t <= 3010; t += 100) frame()!(t);
  const start = position(), angle = longitude();
  for (let t = 3110; t <= 39010; t += 100) frame()!(t);
  expect(longitude() - angle).toBeCloseTo(2 * Math.PI * .65, 6);
  expect(position()).not.toBe(start);
  for (let t = 39110; t <= 57010; t += 100) frame()!(t);
  expect(position()).toBe(start);
  cleanup?.();
});

it('keeps two touches independent across targets and preserves each fling', () => {
  const { frame, pointer, position, longitude, cleanup } = scene(false);
  const initial = position();
  pointer('pointerdown', 0, { planet: true });
  pointer('pointermove', 60, { y: 20 });
  expect(position()).toBe(initial);
  const held = longitude();
  frame()!(10);
  frame()!(60);
  expect(position()).not.toBe(initial);
  expect(longitude()).toBe(held);
  pointer('pointerdown', 90, { id: 2 });
  const atGrab = position();
  pointer('pointermove', -10, { id: 2, planet: true, y: -15 });
  expect(longitude()).toBe(held);
  expect(position()).not.toBe(atGrab);
  const moved = position();
  pointer('pointerup', 60);
  frame()!(110);
  expect(longitude()).toBeGreaterThan(held + .1);
  expect(position()).toBe(moved);
  pointer('pointerup', -10, { id: 2 });
  frame()!(160);
  expect(position()).not.toBe(moved);
  expect(longitude()).toBeGreaterThan(held + .2);
  cleanup?.();
});

it('lets one pointer turn both layers with Shift', () => {
  const { pointer, position, longitude, cleanup } = scene(false);
  const start = position(), angle = longitude();
  pointer('pointerdown', 0, { shiftKey: true });
  pointer('pointermove', 100);
  expect(position()).not.toBe(start);
  expect(longitude()).toBeGreaterThan(angle);
  cleanup?.();
});

it('supports direct manipulation without automatic motion or inertia when reduced', () => {
  const { pointer, media, position, frame, cleanup } = scene(true);
  const initial = position();
  expect(frame()).toBeUndefined();
  pointer('pointerdown', 0);
  pointer('pointermove', 100);
  pointer('pointerup', 100);
  expect(position()).not.toBe(initial);
  expect(frame()).toBeUndefined();
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  expect(frame()).toBeDefined();
  cleanup?.();
  expect(frame()).toBeUndefined();
});

it('keeps coasting well past the first second, then settles into the normal orbit', () => {
  const { pointer, position, frame, cleanup } = scene(false);
  const xy = () => position().split('(')[1]!.split(',').map(parseFloat);
  const distanceFrom = (start: number[]) => Math.hypot(...xy().slice(0, 2).map((value, i) => value - start[i]!));
  pointer('pointerdown', 0);
  pointer('pointermove', 110);
  pointer('pointerup', 110);
  const atRelease = xy();
  frame()!(10);
  frame()!(60);
  expect(xy()[0]!).toBeLessThan(atRelease[0]! - 100);
  for (let time = 110; time <= 1510; time += 50) frame()!(time);
  const coasting = xy();
  frame()!(1560);
  expect(distanceFrom(coasting)).toBeGreaterThan(10);
  for (let time = 1610; time <= 7010; time += 50) frame()!(time);
  const settled = xy();
  frame()!(7060);
  expect(distanceFrom(settled)).toBeLessThan(4);
  cleanup?.();
});
