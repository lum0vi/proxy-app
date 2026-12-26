// Orthographic projection. Two opposite satellites per plane share a clock
// so they pass the apparent intersections at different times.
export const planes = [
  { radius: 203, height: 149, roll: -23, phase: 0 },
  { radius: 187, height: 149, roll: 27, phase: 0 },
  { radius: 160, height: 153, roll: 6, phase: 86 },
].map(({ radius, height, roll, phase }) => ({
  radius, roll, inclination: Math.asin(height / radius), phase: phase * Math.PI / 180,
  cos: Math.cos(roll * Math.PI / 180), sin: Math.sin(roll * Math.PI / 180),
}));

export function project(plane: typeof planes[number], angle: number, tilt: number) {
  const { radius, phase, inclination, cos, sin } = plane;
  const x = radius * Math.cos(angle + phase);
  const depth = radius * Math.sin(angle + phase);
  const y = depth * Math.sin(inclination + tilt);
  return {
    x: x * cos - y * sin, y: x * sin + y * cos,
    z: depth * Math.cos(inclination + tilt),
  };
}

export const introDuration = 2.6;
export const cruise = 2 * Math.PI / 36;
export const orbitSpeed = 1 / 1.5;
export const satelliteScale = .9;
// Keep even the nearest badge inside the stage while dragging.
export const tiltLimit = .055;

// One extra turn, scaled separately for each part of the scene.
export function launchAngle(time: number) {
  const remaining = Math.max(0, 1 - time / introDuration);
  return 2 * Math.PI * (1 - remaining ** 4);
}

// Keep precise drags close to 1:1, and give fast swipes more leverage.
export function dragGain(speed: number) {
  return 1 + speed ** 2 / (speed ** 2 + 9 ** 2);
}
