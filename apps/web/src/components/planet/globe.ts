import land from './land.json';

// Natural Earth 1:110m land, sampled at 2.25° latitude intervals.
// Each row contains latitude followed by west/east longitude pairs.
// https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/
const rad = Math.PI / 180;
function landPoints() {
  const points: number[] = [];
  for (const row of land) {
    const lat = row[0]! * rad;
    const radius = Math.cos(lat);
    const step = 360 / Math.round(160 * radius);
    for (let i = 1; i < row.length; i += 2) {
      for (let lon = Math.ceil(row[i]! / step) * step; lon < row[i + 1]!; lon += step) {
        points.push(radius * Math.sin(lon * rad), -Math.sin(lat), radius * Math.cos(lon * rad));
      }
    }
  }
  return new Float32Array(points);
}

// Store the grid on the unit sphere once, just like the land dots.
function graticule() {
  const lines: Float32Array[] = [];
  for (let line = 0; line < 17; line++) {
    const meridian = line < 12;
    const fixed = (meridian ? line : line - 14) * Math.PI / 6;
    const points = [];
    for (let i = 0; i <= 64; i++) {
      const lat = meridian ? (i / 64 - .5) * Math.PI : fixed;
      const lon = meridian ? fixed : i * Math.PI / 32;
      points.push(Math.cos(lat) * Math.sin(lon), -Math.sin(lat), Math.cos(lat) * Math.cos(lon));
    }
    lines.push(new Float32Array(points));
  }
  return lines;
}

export function globeRenderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const points = landPoints();
  const grid = graticule();
  // Blit a small antialiased dot instead of tessellating thousands of arcs.
  const dot = canvas.ownerDocument.createElement('canvas');
  dot.width = dot.height = 8;
  const brush = dot.getContext('2d')!;
  brush.fillStyle = 'rgba(217,243,255,.62)';
  brush.arc(4, 4, 3.5, 0, 2 * Math.PI);
  brush.fill();
  const radius = canvas.width / 2;
  ctx.setTransform(radius, 0, 0, radius, radius, radius);
  ctx.rotate(-.22);
  ctx.strokeStyle = 'rgba(203,238,255,.22)';
  ctx.lineWidth = .006;

  return (angle: number, tilt: number) => {
    ctx.clearRect(-1.5, -1.5, 3, 3);
    const c = Math.cos(angle), s = Math.sin(angle);
    const ct = Math.cos(.27 + tilt), st = Math.sin(.27 + tilt);

    // Clip the graticule to the visible hemisphere.
    ctx.beginPath();
    for (const line of grid) {
      let behind = true;
      for (let i = 0; i < line.length; i += 3) {
        const x = line[i]! * c + line[i + 2]! * s;
        const y = line[i + 1]!, z = line[i + 2]! * c - line[i]! * s;
        const visible = z * ct > y * st;
        if (visible) {
          if (behind) ctx.moveTo(x, y * ct + z * st);
          else ctx.lineTo(x, y * ct + z * st);
        }
        behind = !visible;
      }
    }
    ctx.stroke();
    for (let i = 0; i < points.length; i += 3) {
      const px = points[i]!, py = points[i + 1]!, pz = points[i + 2]!;
      const z = pz * c - px * s;
      const depth = z * ct - py * st;
      if (depth <= 0) continue;
      const x = px * c + pz * s;
      const y = py * ct + z * st;
      const size = .015 * Math.sqrt(depth);
      ctx.drawImage(dot, x - size, y - size, size * 2, size * 2);
    }
  };
}
