# Generative design: proposals, gallery and plan

Developer documentation for the program "Generatives Design" in BreakPoint. It does not have physics of its own:
every proposal is one run of the topology optimisation (`src/core/topo/`, method in
`docs/topology-optimization.md`), checked afterwards by the normal analysis. This layer only decides which runs
are made and how they are compared.

- Core: `src/core/gen/variants.ts` (parameter lists, sampling, Essential values, Pareto front, time model, quantised
  densities), `src/core/gen/cluster.ts` (IoU, shape groups), `src/core/topo/start.ts` (start fields, overlap),
  `src/core/gen/connectors.ts` (design from nothing: connector meshes).
- UI: `src/app/GenSetup.tsx` (Advanced lists), `src/app/GenGallery.tsx` (scatter, cards),
  `src/app/ConnectorEditor.tsx` (connectors), the gen panel in `src/app/App.tsx`.

## 1. The three programs

| Program | Colours (Essential / Advanced) | Steps |
|---|---|---|
| Festigkeit prüfen | teal `#0d9488` / blue `#2563eb` | Model · Material · Supports · Loads · Compute |
| Topologieoptimierung | gold `#a16207` (text/buttons; `#ca8a04` on cards) / rust `#c2410c` | Model · … · Zones · Goal & compute → one shape |
| Generatives Design | pink `#db2777` / lilac `#9333ea` | Connections (or model) · … · Design space & zones · Goal & limits · Variation & compute → gallery |

**Which program adds material.** The topology optimisation only removes material: its design space is the
imported part, nothing else (the space choice is not shown there, and `topoJob` forces `space: part` even if a
set-up from the generative design is still loaded). The generative design creates material: from nothing (§2a) or in
a design space around a part (a box with a margin or own bounds, or an imported body). A project whose set-up has a
larger design space, or that holds connectors, opens in "Generatives Design".

- The part, supports, loads and the design set-up are shared; switching programs keeps them.
- The address selects a program: `?app=check`, `?app=topo`, `?app=gen`. The older `?app=gd` opens the topology
  optimisation.
- Bridges:
  - check → topology optimisation or generative design (edit screen and result);
  - topology optimisation → generative design;
  - "Form nachrechnen" (both design programs) → check; from there "Zurück zur Topologieoptimierung" or
    "Zurück zum Generativen Design" goes back to the program the shape came from, with its result.
- The topology run and the open proposal are kept apart (`design` and `genRun` in `App.tsx`), so opening a
  proposal does not replace the last single optimisation.
- A project file that contains a study opens in "Generatives Design".

## 2. Proposals

**Essential.** Goal (stiff / light) and the number of proposals, 3–6. The goal value is spread evenly
(`essentialValues`):

| Goal | Range | Example, 5 proposals |
|---|---|---|
| A, stiff: share of material | 15–50 % | 15 · 24 · 32 · 41 · 50 % |
| B, light: safety target | 1.5–3 | 1.5 · 1.88 · 2.25 · 2.63 · 3 |

Essential switches "Erst grob, dann fein" off by default; it can be ticked like in Advanced.

**Advanced.** The full lists: values, a second minimum member thickness, several materials, and the diversity block
(§3). At most `GEN_MAX = 24` proposals per study.

**Limits shown in the UI.** Coarse resolution, isotropic material, no manufacturing rules other than the optional
overhang filter (and that one only on the voxel grid). Every proposal is checked, and the gallery shows the checked
numbers.

## 2a. Design from nothing (connectors)

The generative design does not need a starting part. Step 1 offers "Neu von Null beginnen": the user places only the
**connections** – where the new part meets its surroundings – and then sets supports, loads and keep-out zones as
usual. The shape between them is created by the optimisation.

**Connectors** (`gen/connectors.ts`, `ConnectorEditor.tsx`):

| Kind | Parameters | Mesh |
|---|---|---|
| Bolt eye (`eye`) | centre, axis (X / Y / Z), outer Ø, bore Ø (0 = solid boss), length | tube or cylinder, 48 segments |
| Mounting pad (`pad`) | centre, size X / Y / Z | box |
| Imported (`mesh`) | file (STL, STEP, OBJ, 3MF), offset | as imported |

The model is the union of the connector meshes (they must not overlap: the voxeliser counts surface crossings; the
editor warns about overlapping bounding boxes). Every change rebuilds the model; supports and loads belong to the old
faces and are removed after a question. The connectors are stored in the project (`gen.connectors`) and come back as
editable connectors.

**Set-up from nothing** (`scratchSetup` in `App.tsx`, all of it can be changed in step 5):

| Setting | Value | Effect |
|---|---|---|
| Design space | box around the connectors + 15 mm, or own bounds (min / max per axis), or an imported body | where material may grow |
| `keep.part` | on (shown as "Die Anschlüsse bleiben vollständig erhalten") | every element inside a connector is solid |
| `avoid.clear` | 10 mm ("Vor Halterungen und Lasten frei halten") | free space in front of support and load faces |

**Free space in front of supports and loads** (`computeTags`, `setup.ts`). From points on every support and load
triangle (spacing h/2) the grid is walked outward along the face normal, up to the depth or until the walk enters
the part again; the elements passed are keep-free. A bore is therefore cleared from all sides up to its axis (the
walks stop at the opposite wall), a mounting face gets a free slab in front of it. A support or load face that is a
bore (`cylinderFit`, normals towards the axis) is in addition kept free along its whole axis through the design
space, so the bolt can go in from both ends (found in the browser run: material had grown over the end of the load
eye). Without the free space the optimisation fills bores: it is the stiffest thing to do, but no bolt fits any more.

**Exact connectors in the result** (`exactDesign(…, { wholeOriginal, voids })`). The final mesh is
(Iso − Voids − Keep) ∪ Connectors: the connectors are added whole (bores and faces exact), and the keep-free voxels are
cut from the iso surface, which otherwise bulges half a voxel into them. The supports and loads are carried over with
a tolerance of 0.05 h instead of h (`transferDesign`): with exact connector faces a wide tolerance would also pick up
new material next to an eye, and the pin support would no longer see a cylinder.

**Result figures.** With a design space larger than the part, share and stiffness refer to the completely filled
design space ("Mit 25 % des Bauraums erreicht die Form etwa 46 % der Steifigkeit des voll gefüllten Bauraums"; mass
"Bauraum voll → Form").

**Measured** (`tests/genscratch.test.ts`, bracket of three eyes Ø16/Ø8 × 10 mm, pins in two, 10 kg bearing load in
the third, box 84 × 10 × 56 mm, 25 % material, PLA):

| Check | Result |
|---|---|
| Connector volume vs analytic (eye, boss, pad; rotated) | within 0.4 % (48-gon: 0.29 % less area) |
| Elements in the three bores keep-free and empty | 280 of 280 (h = 1.5 mm) |
| Connector material kept | 99 % of π(8² − 4²)·10·3 |
| Load path from the wall eyes to the load eye (ρ > 0.5) | connected |
| Volume | 25.0 % (target 25 %) |
| Bores with a design space longer than the eyes (y ± 15 mm, h = 2 mm) | 180 of 180 elements on the bore axes free, 120 of them beyond the eyes |
| Without free space | 252 bore elements filled, compliance 15.6 instead of 13.6 (the filled bores do not even help) |
| Exact result, carried-over bores (h = 2 mm) | area ratio 1.000 for all three, cylinder radius 4 ± 0.05 |
| Normal analysis of the result (5 kg) | SF 8.46, mass 14.1 g vs 14.5 g predicted by the optimisation |

The browser run (`e2e/genscratch.mjs`) is in §9.

## 3. Diversity (phase 2)

### Parameters (`GenDiversity`, `genVariants`)

- "Formvielfalt" 1–4 shapes per combination (value × r_min × material). The first shape of each combination is
  the plain one (uniform start); the others are a seeded Latin hypercube (`latinHypercube(k − 1, dims, seed)`) over:
  - seed of the noise start (`StartField.noise`, amplitude 0.3, length = r_min);
  - mirror planes: none / x / y / z (only planes that supports and loads share are kept: `symmetryFit`, hint
    "Spiegelung passte nicht" on the card);
  - design space: part / bounding box (not offered when the design space is an imported body);
  - load-case weights 0.25–1 per case (only with more than one load case);
  - distance from the proposals already found (similarity penalty, `GEN_SIMILAR = 1`).
- The study seed ("Startwert") makes a study repeatable.

### Start field and similarity penalty

Formulas in `docs/topology-optimization.md` §3b/§3c. The penalty is
`w · Σ_j max(0, S_j − 0.6)²`: only the overlap with an earlier proposal of the same combination above 60 % costs.

### Shape groups (`gen/cluster.ts`)

- Each finished proposal is reduced to the solid voxels `ρ̄ ≥ 0.5`, resampled to the coarsest grid of the study
  (`commonGrid`), and compared by IoU = |A ∩ B| / |A ∪ B|.
- Leader clustering in Pareto order (front first, then by checked SF): a proposal joins the first leader with
  `IoU ≥ IOU_SAME = 0.8`, otherwise it starts a new group.
- The gallery shows one card per group ("+n ähnliche" opens the members; "Alle zeigen" lists all).

### Honest test on the bracket (Node, 11 280 voxels, 30 % material, 150 iterations)

`Beispiel laden`, wall fixed, 5 kg on the arm, design space = part.

| Run | Stiffness c⁰/c | IoU with "uniform" |
|---|---|---|
| uniform start | 0.509 | 1 |
| noise, seed 1 | 0.508 | 0.95 |
| noise, seed 2 | 0.509 | 0.98 |
| noise, seed 3 | 0.477 | 0.48 |
| mirror plane y | 0.509 | 1.00 (the bracket is already symmetric in y) |
| old penalty `w·S` (w = 1), 1 earlier design | 0.398 | 0.41 |
| old penalty, 2 earlier designs | 0.139 | 0.43 |

**Findings.**

- A noise start alone mostly finds the same topology again (2 of 3 seeds); one seed found a different one that is
  6 % less stiff. Seeds are cheap diversity but not reliable diversity.
- A mirror plane that the problem already has changes nothing.
- The first, linear penalty did force new shapes but at a price that makes them useless (−22 % and −73 %
  stiffness). It was replaced by the thresholded quadratic penalty.

Calibration of the new penalty (`free = 0.6`; b: one earlier design, c: two earlier designs and a noise start):

| w | b: stiffness / S / IoU(a,b) | c: stiffness / S / IoU(a,c) / IoU(b,c) |
|---|---|---|
| 1 | 0.470 / 0.61 / 0.73 | 0.484 / 0.61 / 0.73 / 0.72 |
| 4 | 0.437 / 0.60 / 0.73 | 0.470 / 0.60 / 0.72 / 0.71 |
| 16 | 0.421 / 0.60 / 0.74 | 0.415 / 0.60 / 0.73 / 0.73 |

- The penalty holds the overlap at the threshold (S ≈ 0.6, IoU ≈ 0.72–0.74). The proposals land in their own
  groups (IoU < 0.8) and cost 5–8 % stiffness at w = 1.
- A larger weight costs more stiffness without more distance, so `GEN_SIMILAR = 1`.
- At 0.7 the leader clustering would merge noise seed 3 with the first penalty proposal (IoU 0.75); at 0.8 and 0.9
  the groups are the same. `IOU_SAME = 0.8` keeps visibly different shapes apart.

## 4. Explore (phase 3)

- **Filters:** least checked SF (off / 1.5 / 2 / 3) and "nur beste Kompromisse" (Pareto front).
- **Compare:** up to 3 proposals side by side (mass, checked SF, stiffness, stiffness per mass, material, time, what
  varied); the best value per row is marked; for two proposals also their IoU.
- **Von hier weiter:** a new proposal with another goal value that starts from the chosen shape (`StartField.field`,
  β starts at 4, at most `GEN_FINE_ITER = 100` iterations), tag "weiter von Nr. n".
- **Fein nachrechnen:** the same for a coarse proposal on the fine grid with its own value.
- **Erst grob, dann fein:** all proposals on a coarse grid (`GEN_COARSE` = 1/3 of the voxels), then the best
  proposal of each shape group (Pareto front first, at most `GEN_FINE_MAX = 6`) again on the fine grid from its
  coarse shape. Coarse proposals carry the tag "grob gerechnet".
- **Time estimate beforehand:** `t = rate · voxels · (iterations · (1.45 in mode B) + 12)` per proposal, summed;
  the rate is learned on the user's computer after each proposal (moving average, `localStorage`
  `printcheck.genRate`). With "Erst grob, dann fein" the estimate assumes the worst case (as many fine reruns as
  possible) and says so when the coarse round saves almost nothing (fewer than about 8 proposals).

Measured on the bracket (Node, one thread, design space = bounding box, 30 % material, 4 shapes: uniform and
noise seeds 1–3):

| | Voxels | Time | Best stiffness c⁰/c |
|---|---|---|---|
| all 4 fine (150 iterations each) | 13 182 | 173 s | 0.345 |
| all 4 coarse | 4 374 | 80 s | 0.305 |
| the 2 best coarse ones again fine (65 and 70 iterations) | 13 182 | 40 s | 0.348 |
| coarse + fine | | 120 s (−31 %) | 0.348 |

- The fine reruns match or beat the direct fine runs (0.348 vs. 0.345) and stay in their shape group (IoU 0.82 with
  the direct fine run of the same seed).
- A coarse run with 1/3 of the voxels costs about 46 % of a fine one, not 33 %: iteration count, voxelisation and the
  check do not shrink with the voxels. The estimate in the app assumes linear scaling and is optimistic for the
  coarse round.

## 5. Overhang filter (phase 4)

Langelaar's AM filter (2016) in the density pipeline of both design programs (`OverhangFilter`, formulas in
`docs/topology-optimization.md` §3a). Set-up: "Ohne Stützen druckbar (Überhänge ≤ 45°)" with the build direction
±X/±Y/±Z (default: the print direction of the check).

Cantilever test (`tests/topooverhang.test.ts`, 35 % material, built upright):

| | Overhang share (elements without support below) | Stiffness c⁰/c |
|---|---|---|
| without filter | 15.6 % | 0.267 |
| with filter | 0.0 % | 0.181 |

Printability costs about a third of the stiffness here, which is typical for a cantilever built upright. The filter
works on the voxel grid; bridges, minimum wall thickness and the placement on the bed are not checked, and the UI
says so.

## 6. Speed

The user asked to be told if run time is the real bottleneck: **it is.** In the CI browser a single topology
optimisation of the bracket (35 000 voxels) took 7–12 min and a study of 3 proposals with coarse-then-fine 44 min.

**Where the time goes** (CPU profile, bracket, 11 280 voxels, mode A): 76 % in the element kernel of K·x, i.e. in
the multigrid CG. The CG needed 36–64 iterations per design iteration (up to 81). The dense factorisation of the
coarsest level, refreshed every iteration, is below 1 %.

**Changes (mode A):**

| Change | Effect on the bracket |
|---|---|
| Galerkin coarse levels instead of averaged weights | CG iterations 7 507 → 4 314 over 150 iterations (−43 %), same design |
| Unrolled kernel for the stored coarse matrices | 1.81 → 0.39 µs per element (the plain loop made the Galerkin levels cost as much as the fine level) |
| Tolerance 1e-4 instead of 1e-6 at β = 16 (final solve still 1e-6) | mean CG per iteration at β = 16: 43 → 29 |
| Stop on a compliance plateau (0.1 % over 10 iterations at β = 16) | 150 → 118 design iterations |
| **Together** (Node, same machine, back to back) | **144 s → 75 s (1.9×)**, stiffness 0.5092 → 0.5063 (−0.6 %) |

**Browser** (headless Chromium in the CI container, `e2e/topo.mjs`, bracket, 35 496 voxels, 30 %, "Schnell"):
**436 s → 254 s (1.7×)**, stiffness 63 % in both, 150 (cap) → 140 iterations (converged). The study in
`e2e/genexplore.mjs` before / after: see the final report.

**Not changed, and why.**

- Mode B keeps the averaged coarse levels and no plateau stop: it swings around the stress limit at β = 8; with
  the Galerkin levels the L-bracket test ended at SF 1.27 instead of ≥ 1.9, and the plateau stop ended it on a mass
  plateau whose binary shape had SF 1.82. Instead mode B now returns the lightest iterate that held the limit.
- The Galerkin levels run on one thread. Levels below 6 000 elements already did (`MIN_ELEMENTS` in the pool),
  and level 1 of a typical run (25–35 000 voxels) has about 4 000 elements.
- Larger steps that are still open: Galerkin levels in parallel for large runs, Galerkin also in the normal check
  (memory: 576 numbers per coarse element), WASM SIMD for the kernels, GPU (on hold by request).

## 7. Plan

| Phase | Content | Status |
|---|---|---|
| 0 | Plan | done |
| 1 | Rename and separate: core to `src/core/topo/`, three programs, colours, bridges, v3 files still open | done |
| 2 | Diversity: start fields, sampling, similarity penalty, IoU groups, project v4, bracket test | done |
| 3 | Explore: filters, compare, "Von hier weiter", coarse-then-fine with a time estimate | done |
| 4 | Overhang filter (Langelaar 2016) | done |
| 5 | Design from nothing: connectors, box design space, free space in front of supports and loads; topology only removes | done |

Not planned for now: neural generative models and GPU computation (WebGPU).

## 8. Deviations from the plan

**Phase 1**

| Plan | Implemented | Reason |
|---|---|---|
| Gold `#ca8a04` for topology Essential | `#a16207` as the accent (buttons, text); `#ca8a04` stays on the start card and in the icon colour | White text on `#ca8a04` has a contrast of about 2.9:1; `#a16207` reaches about 4.9:1. |
| Gen panel steps 5–7 | Step 7 "Variation & Berechnen" also holds resolution, further settings and speed | The same block is used in the topology optimisation; one place for them in both programs. |
| Essential values "evenly over the range" | Rounded to two decimals (0.325 → 0.32) | The values are shown and stored; two decimals are enough at this resolution. |
| Project format unchanged in phase 1 | Unchanged (`designSetup`, `study`, version 3) | As planned; version 4 follows with phase 2. |

**Phases 2–4**

| Plan | Implemented | Reason |
|---|---|---|
| Similarity penalty `w · Σ S_j` | `w · Σ max(0, S_j − 0.6)²` | The linear penalty cost 22–73 % stiffness on the bracket (table in §3). |
| Vary the seed for diversity | Seed, plus the similarity penalty on by default | Seeds alone found a new topology in 1 of 3 runs. |
| Cluster threshold to be calibrated | `IOU_SAME = 0.8` | Measured on the bracket: 0.7 merges distinct shapes, 0.9 gives the same groups as 0.8. |
| Coarse-then-fine as a speed-up | Offered with an honest estimate | It saves time only from about 8 proposals (§4). |
| Overhang filter "only on request" | Checkbox in the set-up of both design programs, off by default | Same core, so both programs get it. |
| Project v4 | `topoSetup`, `gen: { params, variants }`; v ≤ 3 files are migrated | As planned. |
| — | Galerkin coarse levels, looser tolerance at β = 16, plateau stop (mode A) | Speed (§6); the user asked to be told if run time is the bottleneck. |
| — | Mode B returns the lightest iterate that held the stress limit | Mode B swings around the limit at β = 8; the last iterate was a matter of luck (SF 1.17–2.0 depending on solver tolerance). |

**Phase 5 (design from nothing)**

| Plan | Implemented | Reason |
|---|---|---|
| Connectors: primitives and import | Bolt eye / boss (tube), mounting pad (box, axis-aligned), imported mesh with an offset | Rotated pads and a 3D gizmo for connectors are not built yet; numbers per axis are exact and enough for bolt patterns. |
| Design space "automatic + adjustable" | Box around the connectors + 15 mm, own bounds per axis, or an imported body | As asked. |
| Bores stay free | Generic: free space in front of every support and load face (walk along the normal) | Works for primitives and imported connectors alike, without recognising holes. |
| Topology only removes material | Space choice hidden in the topology optimisation, `space: part` forced there; extended set-ups open in the generative design | As asked. |
| Overlapping connectors | Warning only | A Boolean union would need manifold-3d before every voxelisation. |
| Project format | Version 4 with optional `gen.connectors`, box bounds, `keep.part`, `avoid.clear` | Additive; older readers ignore the fields. |

## 9. Tests

| Test | Covers |
|---|---|
| `tests/genvariants.test.ts` | Variant list and cap, Essential values (3–6, both goals), Pareto front, quantisation. |
| `tests/genstart.test.ts` | mulberry32, noise volume and seeds, `matchVolume`, resampling, field start, overlap gradient through the chain (finite differences), similarity on a beam, IoU and clustering, common grid, Latin hypercube, diversity sampling. |
| `tests/topooverhang.test.ts` | Overhang filter forward, finite differences for 3 directions and through the whole chain, cantilever. |
| `tests/project.test.ts` | Project v4 round trip with all generative parameters; migration of v3 files. |
| `tests/genscratch.test.ts` | Connector meshes (closed, analytic volume), overlap, migration; bracket from nothing: bores free, connectors kept, connected, volume; without free space the bores fill; exact result, carry-over and normal analysis (SF). |
| `e2e/apps.mjs` | Three start cards, steps and colours per program, Essential count / Advanced lists, bridges, `?app=gd`. |
| `e2e/gen.mjs` | Advanced study of two variants, gallery, open a proposal and back, project round trip opened from the check. |
| `e2e/genexplore.mjs` | Diversity 3 with coarse-then-fine and overhang filter, groups, filters, compare, "Von hier weiter", overhang row, project v4 round trip. |
