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
| Generatives Design | pink `#db2777` / lilac `#9333ea` | Connectors (from nothing by default; or a whole part) · Supports · Loads · Design space & clearance · Goal & material · Proposals & compute → gallery (§2c) |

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

**Exact connectors in the result** (`designMesh` in `topo/final.ts`, used by the worker and when a project is opened).
The final mesh is (JoinIso − Holes) ∪ Connectors: the connectors are added whole (bores and faces exact). The supports
and loads are carried over with a tolerance of 0.05 h instead of h (`transferDesign`): with exact connector faces a
wide tolerance would also pick up new material next to an eye, and the pin support would no longer see a cylinder.

**Joints between design and connectors (fix, December 2026).** Users saw gaps and shredded edges where the members meet
the connectors (screenshots: a pad with a slot and spiky fins, the rim of a load eye with slivers, a ring with its arm
separated by a slot). Three causes:

1. *Kept voxel boxes subtracted.* The earlier build was (Iso − Voids − KeepVox) ∪ Connectors. A cell is kept when the
   connector fills at least half of it, so the boxes reach up to a cell beyond a round connector; subtracting them cut
   a slot of up to one cell between member and connector (the rectangular notches in the section plots).
2. *Iso skin around the kept cells.* The kept cells have ρ = 1, so the iso surface wraps a skin around every connector;
   minus the boxes, thin slivers and fins stayed outside the staircase. The Taubin smoothing also held every vertex
   near a kept cell fixed, so these stayed jagged.
3. *Free cells subtracted as boxes.* A coarse free cell (bore, less than half connector) reaches over the eye's wall;
   its box notched the joint as well.

The new build (`joinSurface`): the kept cells take the largest density of their design face neighbours
(`joinDensity`, one cell deep; deeper kept cells 0), so a member runs on into the connector and the union closes the
joint, while no skin is drawn where nothing touches. The level is the volume-preserving level of the design surface,
and the whole surface is smoothed. The free cells are no longer cut as boxes (their density is 0); instead the
connectors' holes (convex hull of each connector minus the connector) are cut exactly within the kept and free cells,
so a coarse cell holding wall and bore cannot close a bore. Part mode (design inside an imported part) is unchanged.

A second, related bug: in mode B the optimiser turns design cells without a stress limit (clamp rims) into kept
cells internally and returned these tags. The final mesh then treated them as connector cells: subtracted as boxes and
never added back. The result now returns the tags as given; the band is ordinary design material with ρ = 1.

Measured (`tests/_exp/conngap.test.ts`, local; three eyes Ø16/Ø8 × 10 mm as in §2b, box offset 15, free space 10 mm,
5 kg; slots = rays out of an eye that meet the design 1.5 cells out but not 0.25 cells out; inward = share of the area
within 1.5 cells of an eye's mantle facing the eye, i.e. the inner faces of slivers and slots):

| Case | Slots old → new | Inward-facing area old → new | Bore probes filled | Design in the free cells |
|---|---|---|---|---|
| Mode A, 12 %, h 2.67 mm (21 720 voxels) | 34/340 → 0/342 | 43.2 % → 7.3 % | 0 → 0 of 648 | – |
| Mode A, 12 %, h 3.33 mm (10 920 voxels) | 53/352 → 0/349 | 41.3 % → 3.4 % | 0 → 0 of 648 | 0.34 % of the free volume (23.9 of 7 111 mm³) |
| Mode B, SF 2, h 3.33 mm (2.7 % solid) | 9/90 → 13/91 | 21.4 % → 0.0 % | 0 → 0 of 648 | 0 |

In mode B the remaining "slots" are not gaps: at this very light share the optimiser's member narrows to about one
cell where it meets the eye, and the rays at y = ±3 mm pass beside that neck. The raw iso surface of the optimiser
shows the same neck, and the joint at mid-height is closed. A first version that only replaced the kept boxes filled
16 of 648 bore probes at h = 3.33 mm (a cell holding wall and bore); the exact hole cut fixed that.

Check of the result with the normal analysis (the same bracket, `tests/genscratch.test.ts` and `tests/genrobust.test.ts`):

| | Old build | New build |
|---|---|---|
| Mode A, 25 %, h 2 mm: SF / max stress / mass | 8.05 / 3.01 MPa / 14.1 g, warning "unmapped" | 7.38 / 3.34 MPa / 14.1 g, no warning |
| Mode B, SF target 2, 12 000 voxels: SF / mass | 6.57 / 13.0 g, warning "unmapped" | 7.25 / 12.9 g, no warning |
| Carried-over bores (area ratio, cylinder radius) | 1.000, 4 ± 0.05 | 1.000, 4 ± 0.05 |

"unmapped" meant triangles of the slivers that the check could not map to the voxels. In mode A the peak sits at the
load bore in both builds ((57, −3.5, −2) vs (56.6, −2.5, −2.4)): the lower SF comes from the load introduction at the
bore, not from the joints. A fuller joint (all 26 neighbours instead of the 6 faces) changed nothing (SF 7.37).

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
| Normal analysis of the result (5 kg) | SF 7.38, mass 14.1 g vs 14.5 g predicted by the optimisation (joint build of December 2026; before: 8.05 with unmapped slivers) |

The browser run (`e2e/genscratch.mjs`) is in §9.

## 2b. Shapes that hold together (robust formulation, connectivity, honest check)

**Problem (reported).** Proposals that made no sense, often not even in one piece, while the strength check showed
very high safety factors.

**Causes, measured** (bracket from nothing: three eyes, pins in two, 5 kg in the third, box + 15 mm, PLA, h = 2.5 mm,
25 000 voxels):

1. *Mode B ("as light as possible") builds hairline links.* The stress constraint sees grey elements (ρ̄ < 0.5) as
   material with stiffness ρ̄³; the shape is cut at ρ̄ = 0.5, so a link that only exists as grey density is gone. With
   150 iterations the result fell apart into two pieces (iso surface: 2 pieces, analysis: "underconstrained"); the
   optimisation itself reported SF 0.38 for its last iterate. With 300 iterations the shape hung together by
   edge-touching voxels: check SF 1.49 for the target 2.
2. *Mode B left the singular band at supports grey.* Elements next to clamp rims and small loads carry no stress
   limit (the peak there is singular). The volume objective drove them to ρ̄ ≈ 0.3–0.45, which still carries load
   as ρ̄³ but is cut away at 0.5. In the L-bracket test (`tests/topostress.test.ts`) 93 % of the solid shape was not
   attached to the clamp or the load; the test's own binary check did not notice, because it only looked at
   stresses inside the (floating) shape.
3. *The check removed loose pieces and kept going.* `filterComponents` drops voxel components that touch no support;
   a load on such a piece was skipped with a warning, so the remaining part carried less or no load, hence the very
   high SF.
4. *Slivers of the Booleans.* The exact result (`exactDesign`, design from nothing) had 3–11 extra pieces of
   0–8 mm³ where iso surface, cuts and connectors nearly coincide.

**What the large programs do** (sources at the end): Fusion 360's generative design uses a level-set method, whose
boundary is sharp by construction, plus preserve and obstacle geometry and a linear-static check of every outcome.
OptiStruct controls the member size (MINDIM, about 3 elements) and checkerboards, and thresholds the density.
In research, the standard remedy for grey links and one-node hinges is the robust formulation of Wang, Lazarov &
Sigmund (2011): the design must work also when it is eroded, which gives a minimum length scale in both phases.

**Changes.**

| Change | Where |
|---|---|
| Robust formulation, eroded variant: stiffness and stresses on the design projected at η = 0.5 + Δη, volume (objective of mode B) on the blueprint η = 0.5, which becomes the shape. Δη is ramped in with β (0 up to β = 2, ½ at 4, full from 8). Default Δη = 0.05 in mode B, off in mode A. | `optimize.ts` (`robustPair`, `ROBUST_ETA`) |
| Mode B: design elements without a stress limit (singular band) are kept solid | `optimize.ts` |
| Connectivity of the result: pieces of ρ̄ ≥ 0.5 ∪ keep (26-neighbourhood, like the smoothed surface); pieces without a support, load or keep element are removed; `connected` = one anchored piece | `optimize.ts` (`solidPieces`) |
| A load on a piece that no support holds is an error ("loadDisconnected"), not a warning | `analysis.ts` (both programs, also the strength check) |
| The automatic check of a proposal reports "nicht verbunden" instead of a safety factor when the optimisation found more than one anchored piece, or the check removed loose pieces, or it failed for lack of a connection | `App.tsx` (`checkRun`), gallery, compare table, result panel, project file (`broken`) |
| Pieces of the exact result smaller than h³ are dropped | `geometry.ts` |
| Mode B: note when the check is > 1.5× the target ("safer than asked, on purpose") | result panel |

**Measured, bracket from nothing, mode B, target SF 2** (`tests/_exp`, not committed; the committed test is
`tests/genrobust.test.ts`):

| Δη | Iterations | One piece (optimiser / exact mesh) | Material of the box | Check SF |
|---|---|---|---|---|
| 0 (before) | 150 | no / 2 large pieces | 1.9 % | — (underconstrained) |
| 0 (before) | 300 | edge contact only / 1 | 2.0 % | 1.49 |
| 0.05 (default) | 150 / 300 | yes / 1 | 2.4 % / 2.3 % | 5.15 / 4.77 |
| 0.10 | 150 / 300 | yes / 1 | 3.0 % / 2.6 % | 7.21 / 5.87 |
| 0.15 | 150 / 300 | yes / 1 | 3.5 % / 3.3 % | 9.19 / 8.32 |

The robust shape is safer than the target because the optimiser meets the target with the eroded (thinner) version.
Δη = 0.05 is the smallest shift that kept the shape in one piece; it costs 15 % more material than the run that
failed, for a check SF 3.2× higher.

**L-bracket, mode B, target SF 2** (`tests/topostress.test.ts`, 30 × 30 × 2, 150 iterations; binary check: solid
ρ̄ ≥ 0.5, stresses outside the singular band):

| | One piece | Material | Model SF | Binary check SF |
|---|---|---|---|---|
| before (band free, Δη = 0) | no: 364 of 392 solid elements loose | 33 % | 1.99 | ≥ 1.9 (measured on the loose shape) |
| band free, Δη = 0.05 | yes | 40 % | 2.11 | 0.14 |
| band solid, Δη = 0 | yes | 39 % | 1.99 | 2.18 |
| band solid, Δη = 0.05 (default) | yes | 42 % | 2.14 | 2.28 |
| band solid, Δη = 0.10 | yes | 46 % | 2.25 | 2.30 |

**Mode A (cantilever 36 × 18 × 4, 30 %, rMin = 3 h, 200 iterations):** compliance 841 without, 1 056 with Δη = 0.10
(+26 %), 5 452 with 0.15 without the β ramp (a flat slab along the bottom edge) and 5 487 with it, 2 421 with 0.20.
Cantilever 24 × 12 × 4 (rMin = 3 h, 120 iterations, `tests/genrobust.test.ts`): 1 210 without, 2 270 with Δη = 0.05 (1.88×). Mode A does not need it: a design in two pieces has an enormous compliance and is never optimal. Its results are now
checked for connectivity like those of mode B.

**Browser** (`e2e/topolight.mjs`, mode B, target 2, 35 496 voxels): check SF 1.97, 30 % material, 150 iterations,
no errors. `e2e/genscratch.mjs` (mode A from nothing, 25 % and 35 %): check SF 16.75 and 21.12, exact geometry, no
errors.

**Still open.** A minimum member size that is guaranteed (OptiStruct's MINDIM) would need the dilated design too
(three solves per iteration). A level-set method like Fusion's would be a new optimiser, not a fix; the tests above
show that the density method with the robust formulation and the connectivity check gives shapes in one piece.

## 2c. Step-by-step flow (UI round, phase 7)

The generative design now follows the steps the user asked for:

| Step | What the user does | Implementation |
|---|---|---|
| 0 | Nothing: a new design from nothing is the default | Entering the program without a model opens the connector editor at once (`applyConnectors([])`); "Stattdessen ein ganzes vorhandenes Teil als Bauraum verwenden" is the other path, and "Neu von Null beginnen" leads back. |
| 1 Anschlüsse | Create primitives (bolt eye, mounting pad) or import a file and pick its objects | A file with several objects (STEP bodies or STL shells) opens a pick list with a preview in the 3D view (green = taken over, red = deleted; a click toggles). Each picked object becomes its own connector, the others are dropped. At least one connector is needed for every later step. |
| 2 Halterung | Supports on the connector faces | Selection mode "Fläche wählen" (was "Klick"), brush, lasso. |
| 3 Last | Loads | Tools Fläche · Kreis · Punkt · Pinsel (lasso in Advanced). The circle is now in Essential too. |
| 4 Bauraum & Freiraum | Design space and keep-free space | Box (auto + offset or own bounds); an own body as design space or keep-free body only in Advanced; keep-free boxes and cylinders in both. |
| 5 Ziel & Material | "Stärke vorgeben" or "Masse vorgeben", then the material | Strength: safety factor (mode B, least material that reaches it). Mass: a budget in g (mode A, stiffest shape with that mass). |
| 6 Vorschläge & Berechnen | Number of proposals, run | Essential: 3–6 proposals with the same goal, from different random starts, pushed apart by the similarity penalty (`ESSENTIAL_DIV`). Advanced: thickness, materials, shape variety. |

Since the volume series (§2d) Essential ends with step 5 "Reihe berechnen"; steps 5 and 6 above live on in Advanced
under "Gezielt rechnen".

**Mass budget.** `TopoOptions.massG` replaces the share: after voxelising, `share = massG / (ρ · V_space)` with the
same `V_space` that the result reports as `domainMassG` (keep-free cells excluded, connectors included). Outside
5–95 % the run clamps and says so (`massLow` / `massHigh`). Before the run the goal step shows an estimate of the
full space mass from the space mesh (`designSpaceMesh`), labelled as an estimate.

Measured (beam 40 × 6 × 12 mm, box space + 3 mm, PLA, 80 iterations; full space 12.32 g):

| Budget | Share | Grey mass (Σ ρ̄·V) | Solid cut (ρ̄ ≥ 0.5) | Compliance |
|---|---|---|---|---|
| 1 g | 0.081 | 1.000 g | 0.972 g (−2.8 %) | 238.6 |
| 2 g | 0.162 | 1.998 g | 1.929 g (−3.6 %) | 41.19 |
| 3 g | 0.243 | 2.999 g | 2.991 g (−0.3 %) | 12.77 |

A budget equal to 30 % of the full mass gives bit-for-bit the same densities as the share 0.30
(`tests/toposetup.test.ts`).

In the browser (`e2e/genscratch.mjs`, bracket from nothing with three bolt eyes, 2.5 mm voxels, PLA): the full space
estimate shows ≈ 495 g (the voxelised space: 486 g), the budget 123.8 g (25 % of the estimate, 25.5 % of the space); the two proposals came out at 123.5 g and 123.8 g with the checked
SF 16.7 and 21.7 (186 s for both).

**Number fields.** All 26 number inputs are `NumField` (`src/app/NumField.tsx`): a text field (`inputmode=decimal`)
whose text is a free draft while it has the focus – empty, "-", "1," are allowed – and that takes the value over on
Enter or when it is left (clamped); a draft that is not a number goes back to the last value, Escape cancels, ↑/↓
step. A controlled `<input type=number>` rewrote its text on every render, so a minus or an emptied field could not be
typed (the user's report). Cheap values (diameters, load amounts, vectors) use `live`: every valid draft is taken over
while typing, because a click into the 3D view does not take the focus from the field (found by `e2e/advanced.mjs`:
the circle load kept the old diameter).

## 2d. Volume series ("Reihe", essential flow)

**Why.** Users found it hard to judge how much material can go before a shape becomes useless. Instead of asking for
a goal first, Essential now computes a coarse **series** of the same task from much to little material; the user
scrubs through it, sees mass, estimated safety factor and stiffness per step, and picks one to compute fine. Goal,
material and number of proposals moved out of the flow: material and wanted SF are chosen on the series; Advanced keeps
"Stärke / Masse vorgeben" under "Gezielt rechnen".

**Method** (`sweepTopology` in `core/analysis.ts`, `GenSweep.tsx`).

- Mode A (stiffest shape for a material share). Grid, levels, tags and loads are built once; the steps run on the
  same levels. 8 shares from 45 % to 3 % of the design region (geometric, `sweepFractions`; kept connector cells
  count on top: share = keep + f · (1 − keep)).
- **Continuation:** each step starts from the previous design (field start, projection from β = 4), with the previous
  displacements as the CG start and the full-part compliance shared. First step 80 design iterations, later ones 40.
- Coarse grid: a third of the voxels of the normal run (`SWEEP_COARSE`); the series stops after a step that is not
  one piece.
- **SF estimate per step:** the peak of ρ̄^0.5 · σ_eq (relaxed centre stress, Raghava with the material's ratio of
  compressive to tensile strength; von Mises for r = 1) over the stress elements and all load cases. Mode A's shape
  does not depend on E, so the peak is independent of the material: SF ≈ 0.85 · σ_allow / peak, mass = share ×
  density. The peaks are kept for every distinct ratio r of the material list, so changing the material afterwards
  only rescales the numbers. The factor 0.85 is calibrated against the normal check of the extracted shape (below).
- **Fine run:** "Diese Form fein rechnen" adds a variant `continueFrom(step, fine)`: normal grid, start from the
  step's shape, then the normal check (`checkRun`). The steps themselves are previews; the coarse-then-fine round of
  the variant study leaves them alone.

**Measurements.**

Continuation against independent runs (three-eye bracket from nothing, 5 880 voxels, absolute shares 0.5 → 0.1,
Node, one thread):

| | Series (continuation) | Independent (80 iterations each) |
|---|---|---|
| Time for all steps | 156 s | 306 s |
| Stiffness at share 0.22 | 0.132 | 0.120 |
| Stiffness at 0.17 | 0.051 | 0.030 |
| Stiffness at 0.13 | 0.0066 | 0.0006 |
| Share 0.10 | not one piece | not one piece |

The continuation is twice as fast and finds stiffer shapes at small shares (an independent run from a uniform field
at 13 % ends in thin, barely connected members). On the beam of `tests/gensweep.test.ts` the last step is at least
95 % as stiff as an independent run with 100 iterations, with fewer than 2.2× the iterations of that one run for all
four steps.

SF estimate against the check (three steps of the bracket, checked at half the voxel edge): ratio check / estimate
before the factor 0.90, 0.905, 0.78 → factor 0.85. In the browser (`e2e/gensweep.mjs`, bracket from nothing, 5 kg)
the lightest step: estimate 12.0, fine run checked **11.7** (0.97).

Coarse → fine (same step, 8 448 → 26 320 voxels): mass 24.2 g → 25.3 g (+4.7 %), SF 12.0 → 11.7. Node: share 0.052
both, solid mass 25.2 → 25.4 g.

Material afterwards (PLA → PETG in the browser): mass × 1.024 (density 1.27 / 1.24), SF × 0.906, shape (thumbnail)
unchanged. ν differs between materials (0.30–0.38); the shape is computed with the series' material.

Series in the browser (8 steps): masses 225 → 156 → 110 → 78 → 56 → 41 → 32.5 → 24.2 g, estimated SF 50.7 → 12.0,
all one piece. With the test load (5 kg) every step holds SF 2; the panel then marks the lightest step as "leichteste,
die reicht". Time: 108 s in one worker, **67 s** in two parallel chains (§6).

**Bug found by the e2e test.** The first browser run opened a 42 g design after "fein rechnen" on a 24 g step. The
fine run itself was right (share 0.051, checked by intercepting the worker message); the coarse-then-fine round of
`runStudy` then treated the series steps as coarse proposals and computed further steps fine, and the last of those
was opened. Fixed in `fineCandidates` (steps are skipped) and covered in `tests/genvariants.test.ts`.

**Honesty in the UI:** "Grobe Vorschau: Auflösung grob, Sicherheitsfaktor geschätzt, keine Fertigungsregeln, Material
isotrop gerechnet (Druckrichtung erst in der Prüfung)" under the series; SF values are shown as "≈ 12" with "SF (grob)".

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
  (memory: 576 numbers per coarse element), GPU (moved to later by request). WASM SIMD: done, see below.

### Volume series round: WASM SIMD and several cores

The user asked for more speed "whatever it may be". Baseline before this round (Node, one thread, bracket 25 000
voxels, 60 iterations): 111.6 s, 1.86 s per design iteration; 70 % in the generated element kernel, Chebyshev 8 %,
V-cycle 5 %, Galerkin assembly 4 %, coarsest factorisation 3.6 %. Fine kernel 0.163 µs, Galerkin kernel 0.507 µs
per element.

**WASM SIMD** (`core/wasmkernel.ts`). The element kernels as WebAssembly with 128-bit SIMD, two f64 per instruction.
The module is encoded byte by byte at run time (no toolchain, no dependency): the fine kernel with the entries of
the unit element matrix as constants (288 f64x2 multiply-adds per element), the Galerkin kernel generic, with each
element's 24×24 matrix in the module's memory (galerkinLevel writes it there, no copy per product). The pool threads
instantiate the kernel on a shared WebAssembly memory. Levels below 4 000 elements keep the JS kernel (compiling costs
more than it saves); without WebAssembly SIMD everything stays JS.

| Measure | JS | WASM SIMD |
|---|---|---|
| Fine kernel (24 000 elements, Node) | 0.156 µs/el | 0.090 µs/el (×1.73) |
| Galerkin kernel (6 144 elements) | 0.507 µs/el (unrolled JS, P0) | 0.244 µs/el (×2.1) |
| Bracket 25 000 voxels, 30 iterations, 1 thread | 47.4 s | **32.8 s (×1.44)**, compliance equal to 3e-12, same CG count |
| Bracket 60 000 voxels (fine kernel only) | 131.1 s | 99.6 s (×1.32) |
| Browser `e2e/topo.mjs` (35 496 voxels, 4 threads) | 251 s | **193 s (×1.30)**, same design (63 %, 140 iterations) |

**Several cores.** The pool parallelises the element loop only on levels with ≥ 6 000 elements; on the coarse grid of
the series it brought little (browser: 120 s with one thread, 108 s with four). Two changes:

| Measure | Before | After |
|---|---|---|
| Series, 8 steps, browser (`e2e/gensweep.mjs`) | 108 s (one worker) | **67 s** (two interleaved chains) |
| Series, Node, three runs side by side | 107 s (one chain) | 64 s (longer of the two chains) |
| Study of two independent proposals (`gen.mjs` without similarity) | 353 s (`?lanes=1`) | **199 s** (two lanes) |
| Study whose proposals keep away from each other (`gen.mjs`, `genexplore.mjs`) | 364 s / 381 s | 373 s / 379 s (they wait for each other) |

The chains of the series (steps 0, 2, 4, … and 1, 3, 5, …) each continue from their own previous step; per step the
stiffness is within 3.5 % of the single chain and still monotone (Node, three-eye bracket):

| Step | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|---|
| One chain | 0.661 | 0.542 | 0.429 | 0.335 | 0.242 | 0.162 | 0.099 | 0.039 |
| Two chains | 0.661 | 0.541 | 0.429 | 0.335 | 0.245 | 0.160 | 0.095 | 0.041 |

Study lanes: a proposal that starts from another one or keeps away from the earlier ones of its combination waits for
them, so the results are the same as in a row (SF 1.90 / 1.93 and 1.91 in both modes). The default diversity
(similarity on) therefore gains nothing; materials, thicknesses and the fine round run side by side.

**Together, per use case** (browser, this container, 4 cores): the series of 8 steps takes 67 s, the fine run of
the chosen step 68 s; a single topology optimisation 193 s instead of 251 s. The time estimate of the series is
pessimistic on a fresh profile (207 s estimated, 67 s measured) and learns the machine's speed after the first run.

**On hold:** WebGPU (the user moved it to later) and neural generative models.

## 7. Plan

| Phase | Content | Status |
|---|---|---|
| 0 | Plan | done |
| 1 | Rename and separate: core to `src/core/topo/`, three programs, colours, bridges, v3 files still open | done |
| 2 | Diversity: start fields, sampling, similarity penalty, IoU groups, project v4, bracket test | done |
| 3 | Explore: filters, compare, "Von hier weiter", coarse-then-fine with a time estimate | done |
| 4 | Overhang filter (Langelaar 2016) | done |
| 5 | Design from nothing: connectors, box design space, free space in front of supports and loads; topology only removes | done |
| 6 | Shapes that hold together: robust formulation (mode B), connectivity check, island removal, honest check | done |
| 7 | UI round: step-by-step flow (from nothing by default, object pick on import, goal "Stärke / Masse vorgeben"), tools, number fields | done |
| 8 | Volume series: P0 baseline, P1 core (`sweepTopology`, peak stress), P2 UI (Essential flow, `GenSweep`, project format, e2e), P3 several cores, P4 WASM SIMD, P5 WebGPU, P6 docs and final check | done, except P5 (moved to later by the user) |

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

**Phase 6 (shapes that hold together)**

| Plan | Implemented | Reason |
|---|---|---|
| Robust formulation with eroded, blueprint and dilated designs (three solves) | Eroded physics, blueprint volume (one solve, as cheap as before) | Wang et al. show that for compliance the eroded design is the worst case; the stresses are also highest in the thinnest version. |
| Robust formulation in both modes | Mode B only (Δη = 0.05), mode A off by default (`robust` option) | Mode A: +26 % to +88 % compliance (Δη = 0.05–0.1) and a slab at 0.15; disconnected designs are not optimal in mode A anyway. |
| Δη = 0.15 (literature: η_e = 0.7–0.75) | 0.05, ramped in with β | The Gaussian filter here is narrow (σ = 1.5 voxels); 0.1–0.15 made the shapes 3–4× safer than the target. Without the ramp the eroded view hid members while they formed. |
| Connectivity across faces | Across faces, edges and corners | The smoothed surface joins diagonal voxels; face connectivity called a one-piece mesh "disconnected". |
| A new optimiser (level set) | Not built | The measured problem is solved by the changes above; a level-set method would be a second optimiser to maintain. |

**Phase 7 (UI round)**

| Asked for | Implemented | Reason |
|---|---|---|
| Five steps (connectors, supports, loads, space, goal) | Six: the run with the number of proposals is step 6 "Vorschläge & Berechnen" | The goal step already holds goal, value and material; the run block (resolution, speed, estimate) is shared with the topology optimisation. |
| Material (was step 2) | Part of step 5 "Ziel & Material" | The goal's numbers (SF against the allowable stress, mass via density) depend on it. |
| "Masse vorgeben": stay within the mass budget | The budget is the volume constraint (equality at the optimum, as before with the share); the solid cut lands within −0.3 to −3.6 % | Mode A always uses all material it may; a lighter result is never stiffer. |
| "Stärke vorgeben": as close as possible to the minimum | Mode B as before (least volume with SF ≥ target) | Robust formulation keeps it on the safe side (§2b: SF a bit above the target). |
| Essential proposals | Same goal for all, different random starts + similarity penalty | Before, the share / SF was spread over a range (`essentialValues`, removed); with a user-given goal a spread would ignore it. |
| Advanced value lists (several shares / SFs) | Removed; the goal is one value, variation via thickness, materials and shape variety; "Von hier weiter" still changes the value (also in g) | One goal per study matches the new flow; the Pareto view stays meaningful through the variety. |
| Import: pick objects | STEP bodies or STL shells, each picked one its own connector | Separate connectors keep the overlap warning and per-object offsets. |
| Load tools Fläche, Kreis, Punkt, Pinsel | As asked; lasso stays as a fifth tool in Advanced; the load section no longer shows the mode bar | Brush and lasso are the face tool with a selection mode. |
| Fix the number fields | All number inputs (26), not only position and size | The same bug was in every controlled number input. |
| — | Default mass: about 30 % of the full design space (2 significant digits) | A starting value the user sees next to the full mass. |

**Phase 8 (volume series and speed)**

| Plan | Implemented | Reason |
|---|---|---|
| 10 steps, 60 % → 8 % | 8 steps, 45 % → 3 % of the design region (geometric) | From nothing, 60 % is a nearly full box and nobody picks it; the interesting range (where the shape starts to fail) lies below 10 %. 8 steps keep the series around a minute. |
| SF estimate: max von Mises of the solid design | Peak of ρ̄^0.5 · σ_eq (Raghava per material ratio) over the stress elements, × 0.85 | The same relaxed stress as mode B; the factor 0.85 comes from the check of three steps (0.78–0.905). Browser: estimate / check 0.97. |
| IoU coarse vs fine as a test | Mass and SF of coarse vs fine (+4.7 %, 0.97) | The fine grid differs from the coarse one; mass and checked SF are what the user sees. |
| Material rescaling vs. a rerun with another material | Measured in the browser (mass × 1.024, SF × 0.906, same thumbnail); not a rerun | Mode A's shape does not depend on E (test: E × 2 gives the same peak and ρ); ν (0.30–0.38) is the only difference and is noted. |
| Series in k segments, each a full start | Two interleaved chains, each continuing | Segments with a full start lost the continuation (stiffness at 13 %: 0.0066 vs 0.0006); interleaved chains keep it (within 3.5 %). |
| WASM from hand-written WAT, compiled with `wabt` (dev dependency), `.wasm` committed | Binary encoded at run time in TypeScript | No new dependency and no build step; the K1 constants go into the code like the JS kernel. |
| WebGPU solver (P5) | Not built | Moved to later by the user. |
| Goal and number of proposals in Essential | Removed from Essential; Advanced "Gezielt rechnen" keeps goal, lists and diversity | As agreed (Essential: only the series). |
| — | Fine round skips series steps; opening a series shows its fine run or the suggested step | Bugs found by `e2e/gensweep.mjs` (§2d). |

**Connector joints (fix, December 2026)**

| Plan / earlier build | Implemented | Reason |
|---|---|---|
| (Iso − Voids − KeepVox) ∪ Connectors | (JoinIso − Holes) ∪ Connectors, `designMesh` shared by worker and project loader | The kept and free voxel boxes left slots and slivers at the joints (§2a). |
| Free space cut as voxel boxes | Density 0 in the free cells, the connectors' holes cut exactly | A coarse free cell notched the eye's wall. Cost: 0.34 % of the free volume gets design material (measured); faces in front of pads are kept free by the density only, as in part mode. |
| Mode B tags returned with the solid band as "keep" | Tags returned as given | The band was treated as connector cells in the final mesh. |
| Connectors from imports: hull minus part as "holes" | Also cuts concave pockets of an imported connector within one cell | Simple and exact for eyes, bosses and pads; a member running into a concave corner of an imported connector can lose up to one cell there. |

## 9. Tests

| Test | Covers |
|---|---|
| `tests/genvariants.test.ts` | Variant list and cap, one goal for all proposals (SF or mass budget, different starts), Pareto front, quantisation. |
| `tests/toposetup.test.ts` (mass budget) | Budget = share × full mass gives the same densities as the share; grey mass within 2 %, solid within 15 %; hint below 5 %. |
| `tests/numfield.test.ts` | Drafts with comma, sign, exponent; half-typed drafts; clamping, junk, optional fields; display. |
| `e2e/genscratch.mjs` | Now also: from nothing without a click, load tool by its data attribute, goal "Masse vorgeben" with 25 % of the full mass, every proposal within 15 % of the budget. |
| `e2e/genflow.mjs` | From nothing by default, steps, number fields (empty, minus, comma, junk, ↑), two-object file with one taken over, "Fläche wählen", load tools, goal buttons and fields, material in the goal, whole-part path and back. |
| `tests/genstart.test.ts` | mulberry32, noise volume and seeds, `matchVolume`, resampling, field start, overlap gradient through the chain (finite differences), similarity on a beam, IoU and clustering, common grid, Latin hypercube, diversity sampling. |
| `tests/topooverhang.test.ts` | Overhang filter forward, finite differences for 3 directions and through the whole chain, cantilever. |
| `tests/project.test.ts` | Project v4 round trip with all generative parameters; migration of v3 files. |
| `tests/genscratch.test.ts` | Connector meshes (closed, analytic volume), overlap, migration; bracket from nothing: bores free, connectors kept, connected, volume; without free space the bores fill; exact result, carry-over and normal analysis (SF); `joinDensity` (kept cells take their design neighbours' density, one cell deep); joints: no slot between member and eye, no inward-facing slivers (< 2 %), one piece. |
| `tests/genrobust.test.ts` | Robust gradients (finite differences: eroded compliance, blueprint volume), cantilever with and without, `solidPieces` (islands, bridges, keep and keep-free cells), the analysis refusing a load on a loose piece, bracket from nothing in mode B: one piece in the optimiser and the exact mesh, check without loose pieces and SF ≥ 0.9 × target (12 000 voxels: SF 7.25, 12.9 g; before the joint fix 6.57). |
| `e2e/apps.mjs` | Three start cards, steps and colours per program, Essential count / Advanced lists, bridges, `?app=gd`. |
| `e2e/gen.mjs` | Advanced study of two variants, gallery, open a proposal and back, project round trip opened from the check. |
| `e2e/genexplore.mjs` | Diversity 3 with coarse-then-fine and overhang filter, groups, filters, compare, "Von hier weiter", overhang row, project v4 round trip. |
| `tests/gensweep.test.ts` | Series on a beam: volumes met, one piece, monotone mass / stiffness / peak, start field; last step vs an independent run (stiffness, iterations); E-independence of shape and peak; relative shares; `peakStress` against the centre stresses. |
| `tests/wasmkernel.test.ts` | Both WASM modules valid; fine kernel = JS kernel (weights, sub-ranges, empty range) and Galerkin kernel = plain product to 1e-13; matvec, analysis and topology equal with either kernel (fine and Galerkin levels above the WASM threshold); WASM not slower. |
| `tests/genvariants.test.ts` (series) | `sweepFractions`, `sweepRatios`, `sweepSF` (nearest ratio), `estimateSweep` with chains, `sweepChains` (every step once, ordered), fine round skips series steps. |
| `tests/project.test.ts` (series) | Series steps with peaks, series data and a fine run survive the round trip; bad series data is dropped. |
| `e2e/gensweep.mjs` | Essential without goal, series with live progress, slider (mass falls), material afterwards (mass × 1.024, same shape), fine run of the chosen step (mass within −20/+25 %, check done), project round trip with the fine run. |

## Sources (§2b)

- Autodesk, Fusion 360 generative design introduction (preserve / obstacle geometry, starting shape, outcomes):
  https://www.autodesk.com/autodesk-university/article/Fusion-360-Introduction-Generative-Design-2020
- Autodesk, Topology optimization and Autodesk Fusion (level-set method, linear-static analysis):
  https://www.autodesk.com/products/fusion-360/blog/topology-optimization-and-autodesk-fusion/
- Altair OptiStruct, minimum member size control (MINDIM):
  https://help.altair.com/hwsolvers/os/topics/solvers/os/structural_c_clip_with_minimum_member_size_control_design_r.htm
- Altair OptiStruct, manufacturing constraints in topology optimisation:
  https://help.altair.com/hwsolvers/os/topics/solvers/os/mfg_topology_opt_intro_c.htm
- Zhou, M., Shyy, Y. K. & Thomas, H. L. (2001). Checkerboard and minimum member size control in topology
  optimization. *Struct. Multidisc. Optim.* 21, 152–158. https://link.springer.com/article/10.1007/s001580050179
- Wang, F., Lazarov, B. S. & Sigmund, O. (2011). On projection methods, convergence and robust formulations in
  topology optimization. *Struct. Multidisc. Optim.* 43, 767–784.
- Reviews of robust and length-scale formulations: https://arxiv.org/pdf/2101.08605, https://arxiv.org/pdf/2003.00263
