import { drawNet, mix, Shape, type Look, type Point } from './shape';

const TYRE: Look = { colour: [0.012, 0.012, 0.013] };
const ALLOY: Look = { colour: [0.5, 0.51, 0.53], shine: 0.22 };
const SHADE: Look = { colour: [0.035, 0.036, 0.038] };
const STEEL: Look = { colour: [0.2, 0.2, 0.21], shine: 0.25 };
const HALF = 0.088; // metres, half the width of a tyre

/** A tyre on an alloy rim with open spokes, and the brake disc behind them. */
export function shapeWheel(
  radius: number,
  rim: { spokes: number; twin: boolean },
  fine: boolean,
): Shape {
  const wheel = new Shape();
  const corners = fine ? 26 : 12;
  // From the back of the tyre over its tread to the front, and into the rim. x and share of the
  // radius, and what the piece up to the next point is made of.
  const full: [x: number, share: number, look: Look][] = [
    [-HALF + 0.01, 0.1, SHADE],
    [-HALF + 0.01, 0.68, TYRE],
    [-HALF, 0.84, TYRE],
    [-HALF + 0.012, 0.95, TYRE],
    [-HALF + 0.035, 0.995, TYRE],
    [HALF - 0.035, 1, TYRE],
    [HALF - 0.012, 0.95, TYRE],
    [HALF, 0.84, TYRE],
    [HALF - 0.006, 0.71, ALLOY],
    [HALF - 0.012, 0.685, ALLOY],
    [HALF - 0.035, 0.64, SHADE],
    [-0.02, 0.6, SHADE],
    [-0.02, 0.52, STEEL],
    [-0.02, 0.24, SHADE],
    [0.02, 0.17, ALLOY],
    [HALF - 0.03, 0.15, ALLOY],
    [HALF - 0.018, 0.1, ALLOY],
    [HALF - 0.015, 0.002, ALLOY],
  ];
  // The plain wheel leaves out the roundings that only show from near.
  const extra = [0, 2, 3, 6, 9, 12, 13, 14, 16];
  const profile = full.filter((_, i) => (fine ? i !== 2 && i !== 14 : !extra.includes(i)));
  // Each material on its own, so that the edge between rubber and metal stays sharp.
  for (let from = 0; from + 1 < profile.length;) {
    const look = profile[from]?.[2] ?? TYRE;
    let to = from + 1;
    while (to + 1 < profile.length && profile[to]?.[2] === look) to++;
    const net = profile.slice(from, to + 1).map(([x, share]) =>
      Array.from({ length: corners + 1 }, (_, i): Point => {
        const angle = (i / corners) * 2 * Math.PI;
        return [x, Math.cos(angle) * radius * share, Math.sin(angle) * radius * share];
      }),
    );
    drawNet(net, () => [wheel, look], { flip: true, closed: true });
    from = to;
  }

  for (let i = 0; i < rim.spokes; i++) {
    const middle = (i / rim.spokes) * 2 * Math.PI;
    const arms = rim.twin ? [-1, 1] : [0];
    for (const arm of arms) spoke(middle, arm * 0.065, arm * 0.13, rim.twin ? 0.032 : 0.07);
  }
  for (let i = 0; fine && i < 5; i++) {
    const angle = ((i + 0.5) / 5) * 2 * Math.PI;
    const place = [HALF - 0.026, Math.cos(angle) * radius * 0.12, Math.sin(angle) * radius * 0.12];
    wheel.box(place as [number, number, number], [0.014, 0.014, 0.014], STEEL);
  }
  return wheel;

  /** A bar from the hub to the rim. The offsets and the width are shares of the radius. */
  function spoke(angle: number, inner: number, outer: number, half: number): void {
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const at = (out: number, aside: number, x: number): Point => [
      x,
      (cos * out - sin * aside) * radius,
      (sin * out + cos * aside) * radius,
    ];
    // Across the bar: back, edge, slightly higher middle, edge, back.
    const section = [
      [-1.15, -0.045],
      [-1, -0.004],
      [0, 0.004],
      [1, -0.004],
      [1.15, -0.045],
    ] as const;
    const net = (fine ? [0.1, 0.4, 0.68] : [0.1, 0.68]).map((out, i) => {
      const step = fine ? i : i * 2;
      return section.map(([aside, x]) => {
        const shift = mix(inner, outer, step / 2);
        const face = HALF - 0.024 - 0.012 * Math.sin((Math.PI * step) / 2);
        return at(out, shift + aside * half * mix(1.15, 0.9, step / 2), face + x);
      });
    });
    drawNet(net, () => [wheel, ALLOY]);
  }
}
