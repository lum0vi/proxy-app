import { globeRenderer } from './globe';
import { cruise, dragGain, introDuration, launchAngle, orbitSpeed, planes, project, satelliteScale, tiltLimit } from './orbits';

// Keep the spin going for several seconds without slowing the tilt recovery.
const spinDamping = 1; // 95% of the extra velocity dissipates in 3 seconds.
const tiltDamping = 3.2;
const maxFlingSpeed = 22; // radians per second

type Drag = { id: number; x: number; y: number; time: number; width: number };

function rotation(angle: number, speed: number, turns: number, rate: number) {
  return { angle, speed, turns, rate, elapsed: 0, tilt: 0, velocity: 0, drag: null as Drag | null };
}

type Rotation = ReturnType<typeof rotation>;

function advance(part: Rotation, dt: number) {
  const decay = Math.exp(-spinDamping * dt);
  const drift = part.velocity * (1 - decay) / spinDamping;
  part.velocity *= decay;
  const launch = launchAngle(part.elapsed + dt) - launchAngle(part.elapsed);
  part.angle += part.rate * (drift + part.turns * launch + part.speed * dt);
  part.elapsed += dt;
  part.tilt *= Math.exp(-tiltDamping * dt);
  if (Math.abs(part.tilt) < .0001) part.tilt = 0;
}

export function satelliteTransform({ x, y, z }: ReturnType<typeof project>, side: number) {
  // Percent translations are relative to the badge, 60 units in the 560-unit scene.
  const offset = (value: number) => (side * value * 100 / 60 - 50).toFixed(3);
  const scale = satelliteScale * (1 + side * z / 1000);
  return `translate3d(${offset(x)}%,${offset(y)}%,0) scale(${scale.toFixed(4)})`;
}

export function animatePlanet(stage: HTMLDivElement | null) {
  if (!stage) return;
  const page = stage.ownerDocument;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const globe = globeRenderer(stage.querySelector('canvas')!);
  const sphere = stage.querySelector('.planet-sphere')!;
  const tracks = stage.querySelectorAll<SVGGElement>('.planet-track');
  const badges = stage.querySelectorAll<HTMLElement>('.planet-satellite');
  const planet = rotation(-.55, cruise * .65, 3, 1);
  const satellites = rotation(0, cruise, 2, -orbitSpeed);
  const parts = [planet, satellites];
  let visible = true;
  let frame = 0, last = 0, trackTilt = 0;

  function draw(part: Rotation) {
    const { angle, tilt } = part;
    if (part === planet) return globe(angle, tilt);
    planes.forEach((plane, i) => {
      if (trackTilt !== tilt) {
        tracks[i]!.setAttribute('transform', `scale(1 ${Math.sin(plane.inclination + tilt)})`);
      }
      const position = project(plane, angle, tilt);
      badges[i * 2]!.style.transform = satelliteTransform(position, 1);
      badges[i * 2 + 1]!.style.transform = satelliteTransform(position, -1);
    });
    trackTilt = tilt;
  }

  function tick(now: number) {
    const dt = last ? Math.min((now - last) / 1000, .1) : 0;
    last = now;
    for (const part of parts) {
      if (part.drag) continue;
      advance(part, dt);
      draw(part);
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (reduced.matches) {
      for (const part of parts) {
        part.elapsed = introDuration;
        part.velocity = 0;
      }
    }
    if (visible && !page.hidden && !reduced.matches) frame = requestAnimationFrame(tick);
  }

  function start(event: PointerEvent) {
    if (event.button !== 0) return;
    const target = event.currentTarget as HTMLDivElement;
    // Lock each pointer to its original target even when it crosses the other layer.
    const selected = sphere.contains(event.target as Node) ? planet : satellites;
    if (selected.drag) return;
    target.setPointerCapture(event.pointerId);
    for (const part of parts) {
      if (part.drag || (part !== selected && !event.shiftKey)) continue;
      part.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, width: target.clientWidth };
      part.velocity = 0;
      part.elapsed = introDuration;
    }
  }

  function move(event: PointerEvent) {
    for (const part of parts) {
      const drag = part.drag;
      if (drag?.id !== event.pointerId) continue;
      const distance = (event.clientX - drag.x) * 4 / drag.width;
      const dt = Math.max(4, event.timeStamp - drag.time) / 1000;
      const delta = reduced.matches ? distance : distance * dragGain(distance / dt);
      part.velocity += (delta / dt - part.velocity) * (1 - Math.exp(-dt * 25));
      part.angle += part.rate * delta;
      const dy = (event.clientY - drag.y) / drag.width;
      part.tilt = Math.max(-tiltLimit, Math.min(tiltLimit, part.tilt + dy));
      drag.x = event.clientX;
      drag.y = event.clientY;
      drag.time = event.timeStamp;
      draw(part);
    }
  }

  function release(event: PointerEvent) {
    for (const part of parts) {
      if (part.drag?.id !== event.pointerId) continue;
      const stopped = event.timeStamp - part.drag.time > 90 || event.type === 'pointercancel';
      part.velocity = stopped || reduced.matches ? 0 : Math.max(-maxFlingSpeed, Math.min(maxFlingSpeed, part.velocity));
      part.drag = null;
    }
  }

  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    visible = entries[entries.length - 1]!.isIntersecting;
    sync();
  });
  observer?.observe(stage);
  const controller = new AbortController();
  const { signal } = controller;
  stage.addEventListener('pointerdown', start, { signal });
  stage.addEventListener('pointermove', move, { signal });
  stage.addEventListener('pointerup', release, { signal });
  stage.addEventListener('pointercancel', release, { signal });
  stage.addEventListener('lostpointercapture', release, { signal });
  reduced.addEventListener('change', sync, { signal });
  page.addEventListener('visibilitychange', sync, { signal });
  parts.forEach(draw);
  sync();
  return () => {
    controller.abort();
    observer?.disconnect();
    cancelAnimationFrame(frame);
  };
}
