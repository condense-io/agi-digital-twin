/**
 * Screen-space de-overlap for the sensor dots (user feedback: every channel keeps its own dot; the dense set must
 * read cleanly rather than be reduced). Dots whose anchors project closer than `minDist` css px are nudged apart
 * by a few relaxation passes; coincident anchors (one device, several channels: the IMU's three) open into a small
 * ring in a deterministic order. The push is continuous in the inputs, so dots glide apart instead of popping
 * as the camera moves. Allocation-free: it writes offsets into `out` (2 floats per dot). Pure: no three, no DOM.
 */

const GOLDEN = 2.399963229728653; // rad

/**
 * @param x / y   projected dot centres, css px
 * @param on      1 = the dot is drawn (hidden dots neither move nor push)
 * @param n       number of dots
 * @param out     offsets written here (dx, dy per dot), css px
 */
export function relaxDots(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  on: ArrayLike<number>,
  n: number,
  out: Float32Array,
  minDist = 10,
  maxOffset = 14,
  iterations = 4,
): void {
  for (let i = 0; i < n * 2; i++) out[i] = 0;
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      if (!on[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (!on[j]) continue;
        let dx = x[j]! + out[j * 2]! - (x[i]! + out[i * 2]!);
        let dy = y[j]! + out[j * 2 + 1]! - (y[i]! + out[i * 2 + 1]!);
        const d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 1e-3) {
          // coincident: a direction from the pair's indices, so the ring is the same every frame
          const a = (i * 7 + j * 13) * GOLDEN;
          dx = Math.cos(a);
          dy = Math.sin(a);
        } else {
          dx /= d;
          dy /= d;
        }
        const push = (minDist - d) / 2;
        out[i * 2] = out[i * 2]! - dx * push;
        out[i * 2 + 1] = out[i * 2 + 1]! - dy * push;
        out[j * 2] = out[j * 2]! + dx * push;
        out[j * 2 + 1] = out[j * 2 + 1]! + dy * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  // a nudge, never a relocation: a dot stays near its anchor
  for (let i = 0; i < n; i++) {
    const ox = out[i * 2]!;
    const oy = out[i * 2 + 1]!;
    const m = Math.hypot(ox, oy);
    if (m > maxOffset) {
      out[i * 2] = (ox / m) * maxOffset;
      out[i * 2 + 1] = (oy / m) * maxOffset;
    }
  }
}
