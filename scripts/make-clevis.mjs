// Builds the example part "clevis bracket" (public/examples/clevis.stl): node scripts/make-clevis.mjs
// Base plate 100 × 24 × 6 mm with two Ø5.5 screw holes (M5) 80 mm apart, two lugs 6 mm thick with a 12 mm gap and
// a Ø8 pin bore 30 mm above the mounting face, 3–4 mm chamfers where the lugs meet the plate. Z is up.
import { writeFileSync } from 'node:fs';
import Module from 'manifold-3d';

const m = await Module();
m.setup();
const { Manifold, CrossSection } = m;
const SEG = 64;

const base = CrossSection.hull([CrossSection.square([60, 24], true), CrossSection.circle(10, SEG).translate(-40, 0), CrossSection.circle(10, SEG).translate(40, 0)])
  .extrude(6);
const screw = (x) => Manifold.cylinder(20, 2.75, 2.75, SEG).translate(x, 0, -5);

// lug: hull of the foot (y ±12, z 5..8) and the eye (r 9 around z = 30), from x0 to x1
const lug = (x0, x1) => {
  const pts = [];
  for (const x of [x0, x1]) {
    for (const y of [-12, 12]) for (const z of [5, 8]) pts.push([x, y, z]);
    for (let i = 0; i < SEG; i++) { const a = (2 * Math.PI * i) / SEG; pts.push([x, 9 * Math.cos(a), 30 + 9 * Math.sin(a)]); }
  }
  return Manifold.hull(pts);
};
// chamfer wedge along y at the foot of a lug face at x = xf, reaching `w` mm out (sign s) and up
const wedge = (xf, s, w) => Manifold.hull([
  [xf - s * 0.5, -11, 5], [xf + s * w, -11, 5], [xf - s * 0.5, -11, 6 + w],
  [xf - s * 0.5, 11, 5], [xf + s * w, 11, 5], [xf - s * 0.5, 11, 6 + w],
]);
const pin = Manifold.cylinder(40, 4, 4, SEG).rotate([0, 90, 0]).translate(-20, 0, 30);

const part = Manifold.union([base, lug(-12, -6), lug(6, 12), wedge(-12, -1, 4), wedge(12, 1, 4), wedge(-6, 1, 3), wedge(6, -1, 3)])
  .subtract(Manifold.union([screw(-40), screw(40), pin]));

const mesh = part.getMesh();
const nTri = mesh.triVerts.length / 3;
const buf = Buffer.alloc(84 + nTri * 50);
buf.write('BreakPoint example: clevis bracket', 0);
buf.writeUInt32LE(nTri, 80);
const P = (v, k) => mesh.vertProperties[v * mesh.numProp + k];
for (let t = 0; t < nTri; t++) {
  const o = 84 + t * 50;
  for (let c = 0; c < 3; c++) {
    const v = mesh.triVerts[t * 3 + c];
    for (let k = 0; k < 3; k++) buf.writeFloatLE(P(v, k), o + 12 + c * 12 + k * 4);
  }
}
writeFileSync(new URL('../public/examples/clevis.stl', import.meta.url), buf);
console.log(`triangles ${nTri}, volume ${part.volume().toFixed(1)} mm³, genus ${part.genus()}, bbox`, part.boundingBox());
