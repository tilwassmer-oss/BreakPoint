import * as THREE from 'three';
import { parseSTL } from '../core/stl';
import { triangleNormal, type TriMesh, type Vec3 } from '../core/mesh';
import type { SupportType } from '../core/supports';
import type { Connector } from '../core/gen/connectors';
import type { AvoidShape } from '../core/topo/setup';

/** Wall bracket: L-profile (vertical plate against the wall + horizontal arm), extruded 20 mm. */
export function exampleBracket(): Float32Array {
  // profile in the x-z plane, CCW
  const P: [number, number][] = [[0, 0], [6, 0], [6, 34], [60, 34], [60, 40], [0, 40]];
  const depth = 20;
  const tris = THREE.ShapeUtils.triangulateShape(P.map(([x, z]) => new THREE.Vector2(x, z)), []);
  const out: number[] = [];
  const v = (x: number, y: number, z: number) => out.push(x, y, z);
  // caps: y = 0 (normal -y) and y = depth (normal +y). Profile is CCW in (x,z); with y the
  // normal of (x,z)-CCW polygon is -y, so y=0 cap keeps the order.
  for (const [a, b, c] of tris) {
    v(P[a][0], 0, P[a][1]); v(P[b][0], 0, P[b][1]); v(P[c][0], 0, P[c][1]);
    v(P[a][0], depth, P[a][1]); v(P[c][0], depth, P[c][1]); v(P[b][0], depth, P[b][1]);
  }
  for (let i = 0; i < P.length; i++) {
    const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length];
    v(x0, 0, z0); v(x1, depth, z1); v(x1, 0, z1);
    v(x0, 0, z0); v(x0, depth, z0); v(x1, depth, z1);
  }
  return new Float32Array(out);
}

/* ---------------------------------------------------------------------------------------------------------------
 * Clevis bracket (public/examples/clevis.stl, built by scripts/make-clevis.mjs): base plate 100 × 24 × 6 mm with two
 * Ø5.5 screw holes at x = ±40, two lugs 6 mm thick (x 6..12 on each side) with a Ø8 pin bore at z = 30. Z is up.
 * The same task is offered in all three tools: screwed down at the two lobes, a pin pulling the lugs upwards.
 * ------------------------------------------------------------------------------------------------------------- */

export const CLEVIS = { screwX: 40, screwR: 2.75, plate: 6, lugX: [6, 12] as const, pinZ: 30, pinR: 4, kgPerLug: 10 };

export async function loadClevis(): Promise<Float32Array> {
  const res = await fetch(`${import.meta.env.BASE_URL}examples/clevis.stl`);
  if (!res.ok) throw new Error(`example: ${res.status}`);
  return parseSTL(await res.arrayBuffer());
}

/** triangles whose centroid and normal pass `pred` */
function pick(m: TriMesh, pred: (c: Vec3, n: Vec3) => boolean): number[] {
  const out: number[] = [], n: Vec3 = [0, 0, 0], p = m.positions, ix = m.indices;
  for (let t = 0; t < ix.length / 3; t++) {
    triangleNormal(m, t, n);
    const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3;
    const cen: Vec3 = [(p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3];
    if (pred(cen, n)) out.push(t);
  }
  return out;
}

/** wall of a bore around an axis along `ax` through (u0, v0) in the other two coordinates, radius r, axial range lo..hi */
function boreWall(m: TriMesh, ax: 0 | 2, u0: number, v0: number, r: number, lo: number, hi: number): number[] {
  const [iu, iv] = ax === 0 ? [1, 2] : [0, 1];
  return pick(m, (c, n) => {
    const du = c[iu] - u0, dv = c[iv] - v0, d = Math.hypot(du, dv);
    // on the radius, inside the axial range, the normal pointing into the hole (towards the axis)
    return Math.abs(d - r) < 0.15 * r && c[ax] > lo && c[ax] < hi && (n[iu] * du + n[iv] * dv) / Math.max(d, 1e-9) < -0.7;
  });
}

export interface ExampleBc {
  supports: { type: SupportType; triangles: number[] }[];
  loads: { triangles: number[]; kg: number }[];
}

/**
 * Supports and loads of the clevis task on a mesh of it (the analysed part, or the connectors of the generative
 * design): fixed on the underside of both lobes (where the screw heads clamp the plate), and in each pin bore a force
 * pulling upwards on the upper half of the wall (a plain force, so the example stays in Essential). `lobe` = outer radius of the clamped area around each screw axis.
 */
export function clevisBc(m: TriMesh, lobe = 10): ExampleBc {
  const C = CLEVIS;
  const supports = [-1, 1].map((s) => ({
    type: 'fixed' as SupportType,
    triangles: pick(m, (c, n) => n[2] < -0.9 && c[2] < 0.05 && Math.hypot(c[0] - s * C.screwX, c[1]) < lobe + 0.01),
  }));
  const nrm: Vec3 = [0, 0, 0];
  const loads = [-1, 1].map((s) => {
    const [a, b] = s < 0 ? [-C.lugX[1], -C.lugX[0]] : [C.lugX[0], C.lugX[1]];
    // the upper half of the bore (its wall faces down into the hole): where a pin pulling upwards presses
    return { triangles: boreWall(m, 0, 0, C.pinZ, C.pinR, a - 0.01, b + 0.01).filter((t) => { triangleNormal(m, t, nrm); return nrm[2] < -0.05; }), kg: C.kgPerLug };
  });
  return { supports, loads };
}

/**
 * The connectors of the clevis task for the generative design: two screw bosses (Ø20, Ø5.5 bore, 6 mm high) and the
 * two pin eyes (Ø18, Ø8 bore, 6 mm wide); the keep-free space: room above each screw for the head and the driver,
 * and the fork gap between the eyes where the rod end swings.
 */
export function clevisConnectors(): Connector[] {
  const C = CLEVIS, up: Vec3 = [Math.PI / 2, 0, 0], alongX: Vec3 = [0, 0, -Math.PI / 2];
  const midX = (C.lugX[0] + C.lugX[1]) / 2, w = C.lugX[1] - C.lugX[0];
  return [
    { kind: 'eye', center: [-C.screwX, 0, C.plate / 2], rot: up, radius: 10, bore: C.screwR, length: C.plate },
    { kind: 'eye', center: [C.screwX, 0, C.plate / 2], rot: up, radius: 10, bore: C.screwR, length: C.plate },
    { kind: 'eye', center: [-midX, 0, C.pinZ], rot: alongX, radius: 9, bore: C.pinR, length: w },
    { kind: 'eye', center: [midX, 0, C.pinZ], rot: alongX, radius: 9, bore: C.pinR, length: w },
  ];
}

export function clevisAvoid(): AvoidShape[] {
  const C = CLEVIS, gap = 2 * C.lugX[0];
  return [
    // screw head (M5 socket head Ø8.5) and driver: Ø14 from the top of the boss up to the top of the design space
    ...[-1, 1].map((s): AvoidShape => ({ kind: 'cyl', center: [s * C.screwX, 0, C.plate + 25.2], radius: 7, height: 50, rot: [Math.PI / 2, 0, 0] })),
    // the fork gap: the rod end (eye Ø18 around the pin, 1 mm play) and the rod above it
    { kind: 'box', center: [0, 0, C.pinZ + 8], size: [gap - 0.2, 30, 36] },
  ];
}

/** design space of the clevis task: nothing below the mounting face */
export const CLEVIS_SPACE = { min: [-52, -14, 0] as Vec3, max: [52, 14, 46] as Vec3 };
