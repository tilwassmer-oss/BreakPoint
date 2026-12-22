# BreakPoint – will my 3D print hold?

**Try it: https://tilwassmer-oss.github.io/BreakPoint/** (runs in your browser, nothing to install, nothing is uploaded)

![BreakPoint result view: an L-bracket coloured by stress, with the weak point marked](docs/screenshot.png)

BreakPoint is a free, browser-based toolbox for 3D-printed (and machined) parts, made for makers without FEM
experience. It contains three tools:

- **Strength check:** finite-element analysis (FEM) of a part under load. Say where it is held and where the load
  goes; BreakPoint tells you whether it holds, roughly at what load it breaks, and where.
- **Topology optimisation:** makes an existing part lighter by removing material that carries little load.
- **Generative design:** creates a new structure for a given task (connections, supports, loads, design space),
  from scratch.

100 % free, 100 % local (everything is computed in your browser, multi-threaded where the browser allows it),
developed with heavy use of AI coding tools.

**Please read the limits.** The result is an estimate, not a guarantee. Do not rely on it for anything whose failure
could hurt someone.
- The mesh is made of small cubes; thin walls and small details are resolved coarsely.
- Without a print direction the material is treated as equally strong in all directions. Real prints are weaker
  across the layers, and print quality varies a lot.
- Material values are typical data-sheet values. As a check, the non-linear analysis reproduces the bending test
  of the Bambu Lab PLA Basic data sheet (76 MPa computed vs. 76 ± 5 MPa measured). On a real bracket test it was
  about 25 % on the safe side. More real test results are very welcome.
- Topology optimisation and generative design know no manufacturing rules beyond an optional overhang filter.

**Feedback and bugs:** please open an issue at https://github.com/tilwassmer-oss/BreakPoint/issues. A test result
from a real part (geometry, print settings, how it was loaded, where and at what load it broke) helps most.

**License:** MIT (see [LICENSE](LICENSE)). Third-party parts keep their own licences: three.js and Preact (MIT),
occt-import-js for STEP import (LGPL-2.1, Open CASCADE).

Contents: [Using BreakPoint](#using-breakpoint) · [How it computes](#how-it-computes) ·
[Validation](#validation) · [Known limits](#known-limits) · [Roadmap](#roadmap) · [Development](#development).
Method details of the two design tools: [docs/topology-optimization.md](docs/topology-optimization.md),
[docs/generative-design.md](docs/generative-design.md).

## Using BreakPoint

The start screen picks the tool (direct links: `?app=check`, `?app=topo`, `?app=gen`). Every tool offers the
**clevis bracket example** (a 100 mm base plate with two M5 screw holes and two lugs with a Ø8 pin, 2 × 10 kg pulling
upwards), ready to compute: in the strength check and the topology optimisation as the part with its supports and
loads, in the generative design as its four connections only (screw bosses, pin eyes), with the screw access and the
fork gap kept free. The geometry is built by `scripts/make-clevis.mjs` (`public/examples/clevis.stl`). The loaded part is kept when
you switch tools with the button at the top left. **Essential ↔ Advanced** (top centre) switches between a simple
and a full interface; Advanced shows extra rows in place, and active advanced settings stay in effect (a chip
shows them). The UI is in English and German, with a light and a dark theme. Accent colours: strength check
teal / blue, topology optimisation gold / rust, generative design pink / purple (Essential / Advanced).

### Strength check

After every import a **step-by-step guide** is offered (material · mounting · load · review · result). Every
question has an "I don't know" answer with a safe assumption, every click on the model is confirmed, loads are
explained with everyday objects, and the result is explained in plain words with next steps. You can pause it at
any time and continue in the normal panel (code: `src/app/Guide.tsx`).

The normal panel has five steps:

1. **Model:** STL, STEP, OBJ or 3MF, in mm. With several bodies each one is a *test object*, *surroundings* or
   *removed*. Test objects are joined into one part (bonded where they touch) and may each have their own material
   (e.g. a PLA body with a steel pin). Surroundings are shown but not computed; their contact faces are suggested
   as supports or loads. OBJ files can be flagged "Y is up".
2. **Material:** plastics (FDM, resin) and metals, see the table below. For plastics, "This model is 3D printed"
   sets the position on the print bed; layer adhesion is then checked too.
3. **Supports:** *Fixed*, *Sliding* or *Pin* (a bolt in a hole, also with chamfer or countersink). Supports are
   compliant by default (steel counterpart, Advanced: rigid, aluminium, wood, plastic, rubber).
4. **Loads:** on a face, a point or (Advanced) a circle. Clicked loads push normal to the face; painted ones start
   downwards. Faces are picked with a click (whole face up to an angle tolerance), a brush or a lasso; Ctrl+Z / Ctrl+Y
   undo and redo.
5. **Compute** (*Fast* ≈ 25 k cubes, *Accurate* ≈ 200 k; Advanced: slider from 20 k to 600 k, default 100 k).

**Result:** a verdict in plain words ("Holds – with enough reserve" … "Will probably break"), how many times the
load it takes, the load at which it breaks and a recommended load (half of it), and a marker at the weak point.
Views: stress (the legend names the allowable stress), utilisation, tension/compression, deflection (exaggerated;
Advanced: true scale), section planes. Spots that are not evaluated (edges of clamps, point loads) are grey.
In the background two more mesh sizes are computed; the **accuracy band** says whether the result is stable or
points to a sharp inner corner. Changing only load values rescales the result without a new run. **Save**:
project with or without result (`.breakpoint`, older `.printcheck` files still open), a standalone HTML report
(printable as PDF), a picture (PNG) and the values (CSV).

**Advanced** adds:
- load kinds *Force* (preset or free direction), *Remote load* (force at a point outside, with lever arm),
  *Bearing load (hole)* (cosine pressure on half the bore), *Torque*; several **load cases** and the *Worst case*
  envelope; units kg ↔ N; fixed supports locked per axis;
- loads applied through a **counterpart** (rigid or a material) instead of an even pressure;
- any **print direction** with a layer-adhesion check (normal and shear stress in the layer plane against the
  allowable stress × layer factor, e.g. PLA 0.6);
- **buckling** (on by default) and the **non-linear analysis** (plasticity, large deflection, cracking up to the
  load drop; also available in Essential as an option);
- views σ₁, σ₃, σx/σy/σz, strain, displacement components, layer stress, manual colour scale; **probe points**
  with CSV export; **support reactions**; **stiffness**; mesh details and the convergence table.

**Walls & infill (experimental, FDM only):** by default every part is computed solid. "Include walls & infill"
(presets Solid, Light, Standard, Strong; Advanced: wall thickness and infill %) counts the cells within the wall
thickness fully and the infill with 0.5·ρ stiffness. A compression test on 30 mm PLA cubes showed that this
overestimates the strength at 10–30 % infill up to about 3 times (buckling of the infill struts is missing), so
such results carry a warning.

### Materials

Typical values from data sheets or standards, no guarantee; editable in Advanced. For plastics `strength` is the
tensile strength of the bulk material, for metals the yield strength Rp0.2 (minimum). Allowable stress =
strength × knock-down: plastics 0.5 (print quality, scatter), metals 1.

| Category | Materials |
|---|---|
| Plastics – FDM | PLA, PLA tough (Bambu Basic, from the data sheet), PETG, ABS, ASA, PC, PA12 (nylon), PA-CF, PLA-CF, PP |
| Plastics – resin | Standard resin (SLA/DLP), tough resin |
| Metals | structural steel S235/S355, stainless 1.4301, aluminium 6061-T6/6082-T6, brass CuZn39Pb3, titanium Ti-6Al-4V |

Left out on purpose: TPU (strongly non-linear) and wood (strongly anisotropic).

### Topology optimisation and generative design

Both share one optimiser (`src/core/topo/`) and check every result with the normal analysis.

- **Topology optimisation** only removes material; the design space is the part. Steps: model, material,
  supports, loads, *Keep & keep free*, *Goal & compute* (as stiff as possible / as light as possible) → one
  optimised shape, exported as STL or 3MF. "Check this shape" opens it in the strength check.
- **Generative design** starts from nothing by default: *Connections* (bolt eyes, bosses, mounting pads, or
  objects picked from an imported file), supports and loads on them, *Design space & clearance* (a box around the
  connections or own bounds; bores stay free), then *Compute series*: the same task with 8 amounts of material
  (45 % → 3 % of the design space). A slider walks through the steps with mass, estimated safety and stiffness;
  material and target safety factor are chosen afterwards. "Compute this shape fine" recomputes the chosen step on
  the fine grid and checks it. Advanced keeps a *Targeted run* (set the strength or the mass), a gallery of
  proposals grouped by shape, filters, side-by-side comparison and "Continue from here".
- Shapes are kept in one piece (robust formulation, loose islands removed; a disconnected shape is reported as
  such), and an optional overhang filter keeps overhangs below 45° for a chosen build direction.

## How it computes

| Step | Method | Code |
|---|---|---|
| Import | several bodies (STEP/OBJ/3MF objects, separate shells); test objects refined (edges ≤ size/60) and joined; contact with surroundings by a grid hash | `mesh.ts`, `contact.ts` |
| Voxel mesh | winding number per grid column; cube size from the target count, adjusted to the thinnest dimension; per-cube fill fraction and surface offset so thin walls keep their true bending stiffness | `voxelize.ts`, `fill.ts` |
| Element | 8-node hexahedron with incompatible modes (Wilson/Taylor), statically condensed – no shear locking | `hex8.ts` |
| Supports | *Fixed*: locked degrees of freedom; *Sliding* / *Pin*: penalty springs along the normal / radially; compliant supports as Winkler bedding c = E/((1−ν²)·0.88·√A); rigid-body check before solving | `supports.ts` |
| Loads | area-weighted forces; point and circle loads on a Hertz-like patch (radius ≥ 1.5 cubes); remote load and torque RBE3-like; bearing load cosine-weighted | `loads.ts` |
| Counterpart | a rigid body with a hinge, coupled to the face by contact springs (normal c, tangential 0.05·c), condensed; pressing counterparts lift off where the face pulls (active set). In the non-linear analysis the contact is solved again in every load step | `stamp.ts`, `nonlinear.ts` |
| Solver | matrix-free CG with geometric multigrid (V-cycle, Chebyshev smoother); all load cases and self-weight in one block CG; element kernel as WebAssembly SIMD; up to 8 threads (SharedArrayBuffer; on GitHub Pages `public/coi-sw.js` adds the needed headers). `?threads=1` and `?wasm=0` switch these off for comparison | `fem.ts`, `wasmkernel.ts`, `parallel.ts` |
| Stresses | Gauss-point stresses extrapolated to the nodes, one pass of tangential smoothing at the surface | `analysis.ts` |
| Weak-point refinement | a submodel of ±5 cubes around the most utilised spot with a third of the cube size, driven by the displacements of the main run | `submodel.ts` |
| Accuracy band | two more mesh sizes (factor √2), observed order and Richardson extrapolation | `convergence.ts` |
| Rating | von Mises (plastics: pressure-dependent after Raghava, σ_compression = r·σ_tension, PLA r = 1.45); a zone of 2 Fast cubes around clamp edges and point loads is left out (singularities); the failure load solves σ_eq(σ_G + λσ_L) = σ_allow | `whatif.ts`, `tensor.ts` |
| Layer adhesion | √(max(σn,0)² + 3τ²) ≤ σ_allow · layer factor on the layer plane | `tensor.ts` |
| Buckling | linear eigenvalue buckling per load case, LOBPCG with a multigrid preconditioner (≈ +30 % run time) | `buckling.ts` |
| Non-linear | one load case: plasticity (Raghava yield surface, piecewise linear flow curve up to the elongation at break) and/or large deflection (total Lagrange). Newton with a matrix-free tangent and line search, adaptive load steps. Failure: ductile damage depending on stress triaxiality (Rice–Tracey / Bao–Wierzbicki, no fracture under compression), averaged over 1 mm; after the first crack, failed elements are removed until the crack stops or runs through (load drop); no equilibrium = collapse. The failure load is bracketed to 2 % (Accurate) or 5 % (Fast) | `nonlinear.ts` |
| Topology optimisation | SIMP with a Gaussian density filter, Heaviside projection and MMA; stiffness or stress (p-norm) goal; robust formulation; geometry by marching cubes, Taubin smoothing and manifold Booleans | `topo/`, see docs |

Units inside: mm, N, MPa, t/mm³. Parts not connected to a support are ignored (with a warning).

## Validation

`npm test` (311 tests) checks the solver against analytical solutions (Fast < 15 %, Accurate < 5 % against the
nominal CAD geometry). A selection:

| Case | Quantity | Typical deviation (Accurate) |
|---|---|---|
| Cantilever 100×10×10, end load | deflection (Timoshenko), bending stress | 1.0 % / 0.2 % |
| Bar in tension | σ = F/A, elongation FL/EA | 0.0 % / 0.4 % |
| Cantilever under self-weight | deflection, stress, mass | 0.6 % / 0.4 % / 0 % |
| Square bar in torsion | τ_max, twist vs. Saint-Venant | 0.6 % / 0.3 % |
| Plate with hole, d/W = 0.25 | notch stress vs. Heywood | 5.8 % (600 k cubes: 0.5 %) |
| Hollow beam, 1 mm wall | deflection vs. I_hollow | 1.7 % |
| Beam on two pins | deflection, bending stress | 0.5 % / 0.4 % |
| Euler column (fixed–free) | buckling load vs. π²EI/(4L²) | 0.1–1.4 % |
| Bar S235, plastic | failure load vs. Rm·A | 0.3 % |
| Elastica (PL²/EI = 1) | tip deflection vs. 0.302·L | < 6 % (fine mesh 0.1 %) |
| Pure bending 80×10×4 PLA, plastic | apparent flexural stress vs. fully plastic section | 0 % to −1 % |
| Load cases, rescaling, material change | against a full rerun | < 10⁻⁶ |
| Support reactions | sum = load + self-weight | < 0.5 % |

Plus element tests (symmetry, rigid-body modes, patch test), voxelisation, import, error cases, project file
round trip and completeness of both translations. End-to-end browser tests are listed under
[Development](#development).

**Against real tests** (non-linear analysis, solid parts):

| Test | Measured | BreakPoint |
|---|---|---|
| Bambu PLA Basic data sheet, ISO 178 bending bar 80×10×4, span 64 mm (PLA tough) | 76 ± 5 MPa (12.9 kg) | 76.0 MPa (12.9 kg), breaks at mid-span on the tension side |
| Same data sheet, ISO 527 tensile bar | 35 ± 4 MPa | 35 MPa (by construction) |
| ES101 crane bracket, load through a plastic counterpart, Fast (PLA tough) | held > 30 kg | 22.7 kg, at the arm root |

With the generic PLA (50 MPa, E 3500) the bending bar breaks at 16.9 kg (31 % too strong), so the data-sheet
values were adopted for "PLA tough (Bambu Basic)". Why the crane comes out 25 % low is still open (supports, load
introduction, print settings or print direction).

## Known limits

- **Sharp inner corners** are stress singularities: the peak keeps rising with a finer mesh. Model real radii.
- **Cubes:** sloped and round faces become steps; walls under 2 cubes trigger a warning. Notches at small holes need
  enough cubes across the radius (Fast up to 15 % low before the weak-point refinement).
- **Supports** are bonded (no lift-off); *Sliding* also prevents tipping, so a wide sliding face acts partly like
  a clamp. *Pin* holds the whole bore wall radially – for a load pulling on a hole use the bearing load instead.
  Lift-off and friction exist only for loads through a counterpart (friction as 5 % tangential stiffness).
- **Material:** isotropic stiffness; layer adhesion is a strength check with a flat factor. Infill is smeared
  (experimental, overestimates low infill). Plastics are elastic-plastic without creep or viscoelasticity;
  fatigue is not checked. Rescaling and material comparison ignore differences in Poisson's ratio.
- **Linear analysis** (default): small deflections, a warning above 3 % of the part size. The non-linear analysis
  covers one load case and the computed material.
- **Buckling:** ideal straight part; imperfections lower the real load, hence the knock-down.
- **Run time** (desktop): Fast ≈ 5 s, Accurate ≈ 30–60 s; non-linear runs take many times longer, with a
  counterpart 1.5–6 × more again (the Accurate non-linear crane run takes over 2 h).
- **Design tools:** the series' safety per step is an estimate from the peak stress (0.78–0.97 × the check) until
  a step is computed fine; no manufacturing rules beyond the overhang filter.

## Roadmap

Not included yet: anisotropic stiffness, contact with other bodies (bolts in holes, parts touching once deflected),
fatigue, TPU, STEP export of results. Noted for later: computing on the graphics card (WebGPU) and AI-based
generative models.

Wishes, not yet planned:
- **Surroundings in the analysis:** bodies in or next to the part take part with their stiffness and as contact
  partners, e.g. a metal bolt supporting a hole, or an object the part touches once it bends far enough. Basis:
  contact detection (`contact.ts`) and the counterpart contact of the non-linear analysis.
- **Non-linear: new stop rule.** Load reached without breaking: continue until it breaks (as now, up to 25 ×
  (plastic) or 10 × the linear failure load). Breaking before the given load: record the first failure (place,
  load) and show it, but continue to the given load; on collapse, stop there and say so. Today the run ends at the
  first failure, at collapse or at the upper limit (`runNonlinear`).
- **Crane bracket gap:** find the cause of the 25 % difference to the real test.

## Development

```bash
npm install
npm run dev        # development server
npm test           # unit tests incl. analytical checks (~8 min)
npm run build      # static site in dist/
npm run preview    # serve the build locally (port 4173)
```

End-to-end tests with Playwright against a running preview (`node e2e/<script>.mjs http://localhost:4173/ <dir>`,
the directory receives screenshots):

| Script | Covers |
|---|---|
| `clevis` | the clevis example in all three tools, computed as loaded (English UI) |
| `smoke` | example bracket in Essential: supports, load, result, save/open, report, language, point load, print toggle |
| `guide` | the step-by-step guide end to end |
| `advanced` | Advanced mode: load cases, support reactions, probes, views, convergence, circle load, resolution, several bodies |
| `select` | brush and lasso, undo, apply |
| `parts` | assembly with two materials, save/open |
| `nonlinear` | buckling and non-linear analysis (`E2E_VIA=plastic`: load through a counterpart) |
| `apps` | the three tools, colours, links between them |
| `topo`, `topolight`, `toposetup` | topology optimisation: stiff, light (stress goal), set-up with keep/free zones |
| `gen`, `genexplore`, `genscratch`, `genflow`, `gensweep` | generative design: gallery, exploring, from scratch, step flow, volume series |

Deployment: GitHub Actions (`.github/workflows/ci.yml`) type-checks, tests and builds every push and publishes the
default branch to GitHub Pages.
