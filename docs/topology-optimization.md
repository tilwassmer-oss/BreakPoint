# Topology optimisation (v2): method, formulas and parameters

Developer documentation for the shape optimisation in BreakPoint (Topology optimisation tool). The code is in
`src/core/topo/` (`optimize.ts` loop, pipeline, MMA, stresses, set-up, geometry, 3MF), the worker
`src/worker/analysis.worker.ts` and the UI `src/app/App.tsx`, `TopoResultPanel.tsx` and `TopoSetupPanel.tsx`.
The Generative design tool builds on this core (many runs, gallery): `docs/generative-design.md`.
Both programs use the same core; nothing of the physics is duplicated.

Out of scope in v2: manufacturing constraints other than the optional overhang filter (§3a; no wall thickness,
no milling), self weight, non-linearity and buckling in the optimisation, and B-rep output. The result of every optimisation is checked by the normal
analysis, which does include the print direction, layer adhesion and (optionally) buckling.

## 1. Design variables and domain

- One design variable `x_e ∈ [0, 1]` per voxel of the analysis grid (design grid = analysis grid, edge `h`).
- Element tags (`Uint8Array`, `topo/pipeline.ts`): `0` outside, `1` design, `2` keep (solid), `3` keep free (void).
  Only tag 1 is optimised. Tags 2 and 3 are set to 1 and 0 after the projection, and their sensitivities are
  dropped. Tag 3 wins over tag 2.
- Design space (`topo/setup.ts`): the part (default; the only choice of the Topology optimisation tool, which
  only removes material), or – in the generative design – a box (bounding box plus an offset, or explicit bounds),
  or an imported body. A generative design from nothing has only connectors as its "part"
  (`docs/generative-design.md` §2a).
- Keep zones:
  - automatic, around supports and loads, with a thickness in mm;
  - picked faces, with a thickness;
  - optionally the whole original surface;
  - optionally the whole original part (`keep.part`, design from nothing: the connectors).
- Keep-free zones: boxes and cylinders (TransformControls) or imported bodies; optionally free space in front of
  every support and load face (`avoid.clear`, mm: walks along the face normal until the depth or until it enters the
  part again – bores are cleared up to their axis).

## 2. Material model

SIMP with a fixed penalty:

```
E(ρ̄) = E₀ · (E_min + (1 − E_min) · ρ̄³),   E_min = 1e-6
```

- There is no penalty continuation; the sharpness comes from the projection (β).
- A smaller `E_min` makes the multigrid PCG converge badly.
- The optimisation is isotropic.

## 3. Density pipeline

```
x → F (Gauss filter) → x̃ → H (Heaviside) → x̂ → [O (overhang filter, optional)] → Fix (tags 2/3) → ρ̄
```

Each stage implements `forward(in)` and `backward(dOut)`, the chain rule. The stages are chained in
`topo/pipeline.ts` (`Chain`).

**Filter.** Separable Gaussian density filter:

- `σ = r_min / 2`, truncated at 3σ.
- Normalised by a filtered field of ones over the voxels with tag ≠ 0: `x̃ = G(x) / G(1)`.
- Backward: `dx = G(dx̃ / G(1))`, because G is symmetric.
- Cost is O(n·k) in three 1-D passes, with no neighbour lists. The cone filter is kept as a fallback.
- `r_min` in mm ("thinnest member"): default `max(3h, 1.5 mm)`. If `r_min < 2h`, the hint `rMinCoarse` is shown.

**Projection.** Wang, Lazarov & Sigmund (2011):

```
x̂ = [tanh(βη) + tanh(β(x̃ − η))] / [tanh(βη) + tanh(β(1 − η))],   η = 0.5
```

β continuation:

- β steps through 1 → 2 → 4 → 8 → 16.
- It steps every `min(40, (maxIter − 20)/5)` iterations, or earlier once `max|Δx| < 0.01`. The shorter interval
  in fast mode still reaches β = 16 with time to settle.
- The MMA asymptotes are reset at every step.

**Volume-preserving threshold (mode A).** A short run can end before the volume has settled after the last
β step. In that case η is moved by bisection so that the final design meets `V_f` exactly.

### 3a. Overhang filter (`OverhangFilter` in `topo/pipeline.ts`, Langelaar 2016)

Optional AM filter, switched on in the set-up ("Printable without supports (overhangs ≤ 45°)", direction ±X/±Y/±Z; default the print
direction of the check). It goes after the projection and before the tags, so keep zones stay solid even where
they overhang.

- Layers are numbered from the build plate along the build direction; the lowest layer is on the plate.
- Each element has up to 5 supports in the layer below: the element directly under it and its 4 edge neighbours
  in that layer (45° rule on the voxel grid).
- Printed density, layer by layer from the plate:

```
Ξ_e = smax(ξ_s1 … ξ_s5),      ξ_e = smin(x̂_e, Ξ_e)            (first layer: ξ_e = x̂_e)
smin(x, Ξ) = ½(x + Ξ − √((x − Ξ)² + ε) + √ε)
smax(ξ)    = (Σ ξ_i^P)^(1/Q),  Q = P + ln 5 / ln ξ₀
P = 40, ξ₀ = 0.5, ε = 10⁻⁴
```

- Q makes `smax` exact for 5 equal supports of density ξ₀, so a fully supported element is not weakened by the
  smoothing.
- Backward: adjoint sweep from the top layer down; each element passes `∂ξ/∂Ξ · ∂Ξ/∂ξ_s` on to its supports
  (checked against finite differences for three directions and through the whole chain,
  `tests/topooverhang.test.ts`).
- The result panel shows the direction; the limit is a voxel rule (45° on the grid), not a slicer check.

### 3b. Start field (`topo/start.ts`)

- `uniform` (default): `x = V_f`, keep 1, keep-free 0.
- `noise {seed, amplitude, length}`: a seeded field (mulberry32) smoothed with the Gauss filter of
  `σ = length / 2` (length 0 means `r_min`), scaled to unit standard deviation and multiplied by the amplitude,
  then shifted by bisection so the mean equals `V_f` again (`matchVolume`, clip `[0.001, 1]`). Different seeds
  start the optimiser in different basins.
- `field {field, betaStart}`: the densities of another run, trilinearly resampled in world coordinates
  (also between different grids, outside = 0). With `betaStart` the projection starts at that β instead of 1, so
  a sharp shape is not blurred again ("Continue from here", coarse → fine).
- The start is symmetrised if the set-up has mirror planes, and echoed in the result (`start`) without the field
  itself.

### 3c. Similarity penalty (diversity)

To push a proposal away from earlier ones, the objective gets

```
f += w · Σ_j S_j,      S_j = Σ_e v_e ρ̄_e q_je / Σ_e v_e q_je
```

`q_j` are the earlier designs resampled to this grid, `v_e` the element volumes. `S_j` is the share of design j
that this design covers again (1 = covers it completely). In mode A the term is scaled by the sum of the load-case
weights so that `w` has the same meaning for any number of cases; in mode B it is added to the mass objective.
The gradient goes through the whole chain (finite-difference test in `tests/genstart.test.ts`). The result keeps
`similarity = max_j S_j` and its history.

## 4. Optimiser: MMA

MMA after Svanberg (1987), in `topo/mma.ts` with `Float64Array`. The subproblem is solved through its dual, with m = 1.

| Parameter | Value |
|---|---|
| move | 0.2 (mode A), 0.05 (mode B) |
| initial asymptotes | 0.5 |
| asyinc / asydec | 1.2 / 0.7 |
| a0, a_i, c_i, d_i | 1, 0, 1000, 1 |

- The objective and constraint are scaled to O(1) by their values at iteration 0.
- The optimality-criteria method is kept as a fallback behind an option.

## 5. Objectives

| Mode | UI | Objective | Constraint |
|---|---|---|---|
| A | "As stiff as possible" | `min Σ_k w_k · c_k / c_k⁰` | `V(ρ̄) / V_design ≤ V_f` |
| B | "As light as possible" | `min V(ρ̄) / V_design` | `c_n · PN(g) ≤ 1 / SF_target` |

`c_k = f_kᵀ u_k` per load case. Normalising by `c_k⁰` makes load cases of different size count equally. The
weights `w_k` default to 1.

### Mode B: stress constraint (`topo/stress.ts`)

**Stress per voxel.** The B matrix is taken at the hex8 centre, with a relaxed stress (qp relaxation against the
singular optimum):

```
σ_e = ρ̄_e^q · C₀ B u_e,   q = 0.5
```

**Failure index.** The Raghava criterion of the analysis is used: `g_e = σ_eq,e / σ_allow`, with

```
σ_eq = [ (r − 1) I₁ + √( (r − 1)² I₁² + 12 r J₂ ) ] / (2r)
```

- `r` is the compression-to-tension ratio of the material.
- `σ_allow` is the strength times the reduction from the material table.
- With r = 1 the criterion is von Mises.

**Aggregation.** A p-norm over all design voxels of all load cases, with P = 8 and the adaptive normalisation of
Le et al. (2010):

- `c_n = max g / PN(g)` from the previous iteration, damped: `c_n ← 0.5 c_n,new + 0.5 c_n,old`.
- Elements in the analysis exclusion zones (singular stresses at clamped edges and load edges) are masked out
  (`stressMask`). Keep elements count as well.

**Sensitivity.** An adjoint solve per load case and iteration with the same multigrid PCG. Compliance is
self-adjoint.

**Start.** `x = 0.5` in the design region.

**Step control (deviation, see §10).**

- A step that raises the aggregated stress strongly (`g > max(0.05, g_acc + 0.25)`) is taken back. The move limit
  is then halved, down to 0.005, at most six times in a row.
- After an accepted step the move limit grows again by a factor of 1.2.
- β is only raised while the design is feasible (`gB ≤ 0.02`).

## 6. Solver

The multigrid-preconditioned CG of the analysis (`core/fem.ts`):

- The hierarchy is built once. The coarse operators are renewed every iteration (`reweightHierarchy`).
- **Galerkin coarse levels (mode A, `fem.useGalerkin`).** Each coarse element gets its own 24×24 matrix
  `K_E = Σ_children Pᵀ K_child P`, exact for the trilinear prolongation of the V-cycle. On level 1 this is
  `Σ_pos w_child · A_pos` with 8 precomputed matrices `A_pos = Pᵀ K1 P`; deeper levels apply P to the stored
  matrices. The product uses an unrolled kernel over the stored matrices (0.39 µs per element against 0.26 µs for
  the constant fine kernel). The averaged weights of the analysis (`w_coarse = mean of the 8 children`) describe a
  thin member at a density contrast of 10⁹ badly; on the bracket they needed 1.7× more CG iterations (7 507 vs. 4 314 over 150 iterations).
- Mode B keeps the averaged coarse levels: it swings around the stress limit at β = 8, and its end point depends
  on small solver differences (see §10).
- **WebAssembly SIMD kernels (`core/wasmkernel.ts`).** Both element kernels also exist as WebAssembly with f64x2
  SIMD, generated at run time: the fine kernel with K1 as constants (0.090 against 0.156 µs per element), the
  Galerkin kernel with each element's matrix in the module's memory (0.244 against 0.507 µs). Levels below 4 000
  elements and browsers without WebAssembly SIMD keep the JS kernels; the results agree to round-off. A whole run of
  the bracket (25 000 voxels, 30 iterations, one thread) takes 32.8 s instead of 47.4 s. This is the same solver as
  the strength check, so the check profits too.
- Warm start: each displacement and adjoint solve starts from the previous iteration's solution.
- Adaptive tolerance: 1e-3 for β ≤ 2, 1e-4 above, 1e-6 for the full part and the final design.

**Stop.** The run stops when β has reached its maximum, `max|Δx| < 0.01` and the constraint is met, each for
5 iterations in a row. Mode A also stops when, at the maximum β and with the volume met, the compliance has changed
by less than 0.1 % for 10 iterations (single grey elements can keep flipping although the shape is done). At most
300 iterations ("Accurate") or 150 ("Fast").

**Mode B result.** The result is the lightest iterate at the maximum β (from the 3rd iteration after the last
β step) that held the stress limit, unless the run converged on a design that holds it and is not heavier.

**Resolution cap.**

| Mode | Maximum voxels |
|---|---|
| A | `TOPO_MAX_VOXELS` |
| B | 60 000 (two solves per iteration) |

**Symmetry.** One mirror map per plane through the centre of the design space. Sensitivities and densities are
averaged over mirror pairs. It is always offered; a hint appears when the supports and loads are not symmetric.

## 7. Geometry output (`topo/geometry.ts`, `topo/threemf.ts`)

1. **Iso surface** of ρ̄ (without the fix stage):
   - The field is sampled at cell centres and upsampled trilinearly by a factor of 2.
   - Marching tetrahedra: Kuhn decomposition of each cube into 6 tetrahedra.
   - The iso level is chosen by bisection so that the enclosed volume equals the volume of the voxels with ρ̄ ≥ 0.5.
2. **Taubin smoothing:** λ = 0.5, μ = −0.53, 10 passes. Vertices in keep cells (dilated by one cell) stay pinned.
3. **Boolean with manifold-3d** (WASM, Apache-2.0, loaded lazily in the worker):
   ```
   result = ((iso.simplify(h/4) − keep) ∪ (original ∩ keep)) − avoid
   ```
   - Holes and contact faces in keep zones stay as in the original.
   - Keep-free zones are cut out exactly.
   - The result is a closed 2-manifold.
   - If the original is not a closed solid, the iso surface is used alone (`geometry = 'noOriginal'`). If the
     Boolean fails, the result is `'failed'`.
4. **Export.**
   - STL as before.
   - 3MF with an own writer: `3D/3dmodel.model`, `[Content_Types].xml`, `_rels/.rels`, ZIP with CRC-32, deflated
     with `CompressionStream('deflate-raw')` where available, otherwise stored.
5. **Check.** "Check this shape" and the automatic check use this mesh, at half the voxel size of the optimisation.
   Supports and loads are carried over (`transferDesign`).

## 8. Check and honesty

**Automatic check.** After every optimisation, the normal strength analysis runs on the final mesh in the
background. It uses the current settings, including print direction and layer adhesion. Its safety factor is the
real one. The optimisation only sees centre stresses on the coarser grid.

**Mode B below target.** If the checked SF is below `SF_target`, a hint is shown with the button "Mit strengerem
Ziel neu rechnen", which uses:

```
SF_target,new = SF_target² / SF_checked
```

**Shapes in one piece** (details and measurements: `docs/generative-design.md` §2b).

- Mode B uses the robust formulation (Wang, Lazarov & Sigmund 2011), eroded variant: stiffness and stresses are
  computed with the threshold η = 0.5 + Δη (Δη = 0.05, ramped in with β), the mass with η = 0.5. A link that only
  exists as grey density carries nothing in the model.
- Mode B keeps design elements without a stress limit (the singular band at clamp rims and small loads) solid;
  left free they turned grey and the shape was not attached to its supports.
- After the run, solid pieces (ρ̄ ≥ 0.5 ∪ keep, 26-neighbourhood) without a support, load or keep element are
  removed; `connected` tells whether one anchored piece remains.
- The analysis refuses a load on a piece no support holds (`loadDisconnected`). The automatic check shows
  "nicht verbunden" instead of a safety factor when the design is not one piece.
- Mode B notes a check above 1.5 × target: the eroded version met the target, so the shape is safer than asked.

**Limits in the UI:**

- No manufacturing constraints.
- Isotropic optimisation.
- No self weight.
- Members are about 3 voxels thick.
- The smoothed surface replaces the voxels.

## 9. Variant study (`gen/variants.ts`, `GenGallery.tsx`, `GenSetup.tsx`; Generative design tool)

**Parameters.** Variants are the product of three lists, capped at 12 (loop order material → r_min → value):

- Mode A: `V_f ∈ {0.15, 0.25, 0.35, 0.5}`; mode B: `SF_target ∈ {1.5, 2, 3}`.
- `r_min`: automatic, plus optionally one more value.
- Materials from the table.

**Run.** A sequential queue on the main thread, with one worker per variant followed by its check.

- Cancelling keeps the finished variants; the rest can be resumed.
- Each variant stores:
  - mass = `(domain mass) · volumeSolid`;
  - relative stiffness = `c⁰ / c`;
  - the checked SF, the iterations and the run time;
  - a 256 px thumbnail (offscreen WebGL).

**Gallery.**

- A scatter of mass (x) against checked SF (y) with the Pareto front (minimise mass, maximise SF).
- Cards sortable by mass, SF or stiffness.
- A click opens the variant like a single optimisation (export, check).

**Project file (version 4; older files are migrated: `designSetup` → `topoSetup`, `study` → `gen.variants`).**

- `topoSetup` (the design set-up incl. overhang), `gen: { params, variants }` (lists, diversity, coarse-then-fine,
  and per proposal its seed, weights, mirror planes, design space, "weiter von", coarse/fine, overhang and hints).

- ρ̄ is stored quantised to `Uint8` together with the grid, cells and tags; the whole file is gzipped.
- The surface is rebuilt when the variant is opened (iso surface, smoothing, Boolean).
- If the file would be larger than 50 MB, saving offers to keep only the Pareto variants.

## 10. Deviations from the v2 specification

| Specification | Implemented | Reason |
|---|---|---|
| Marching cubes | Marching tetrahedra (6 tets per cube) | No ambiguous cases, so the surface is always closed and oriented without the 256-case table. The 2× upsampling makes the extra triangles irrelevant after `simplify`. |
| Iso level 0.5 | Volume-matched level | At 0.5 the smoothed surface pinched thin diagonal members. On the bracket the stiffness of the check fell to 1/13 of the prediction; with the volume-matched level it was 1/2.4, about the same as the voxels. |
| `simplify` on the result | `simplify(h/4)` only on the iso part, before the Booleans | Simplifying after the Boolean turned bore holes into octagons and distorted keep-free cuts. |
| `MC ∪ (Original ∩ Keep)` | `(Iso − Keep) ∪ (Original ∩ Keep) − Avoid` | Otherwise the smoothed iso surface protrudes into holes of the keep region. The final subtraction makes the keep-free zones exact. |
| β up to 16 in both modes | Mode B stops at β = 8 | Beyond β = 8 the stress constraint becomes too non-linear for MMA: the safety factor oscillated and the run did not settle. |
| — | Mode B step control (reject and halve the move limit; β only when feasible) | Without it, single MMA steps at β ≥ 4 broke the stress constraint by factors of 2–5. |
| ρ̄ stored as Uint8 + gzip per variant | Uint8 in the project, gzip over the whole file | The project file is already gzipped as a whole; a second compression per variant brings nothing. |
| Study queue in the worker | Queue on the main thread, one worker run per variant | The check of each variant is a normal analysis in its own worker; the queue only orders them and survives a cancel. |
| Coarse levels with averaged weights | Galerkin coarse levels in mode A | 1.7× fewer CG iterations on the bracket (§6). |
| Tolerance 1e-6 at β = 16 | 1e-4 at β = 16, 1e-6 only for the final solve | The sensitivities need no more; −32 % CG at β = 16. |
| Stop only when `max|Δx| < 0.01` 5× | Also on a compliance plateau (mode A) | Grey elements kept flipping, so almost every run hit the iteration cap. |
| Mode B result = last iterate | Lightest iterate that held the stress limit | The last iterate's SF depended on solver details (1.17–2.0 on the L-bracket). |
| No manufacturing filter | Optional overhang filter (Langelaar 2016) | Phase 4 of the generative design plan. |

## 11. Run times

Measured on the bracket example (`Beispiel laden`, wall fixed, 50 N on the arm). Times are wall-clock, including
voxelisation, iso surface, Boolean and the automatic check.

**After the solver changes (Node, one thread, bracket, 11 280 voxels, 30 %, mode A):** 144 s → 75 s
(150 → 118 iterations, 0.96 → 0.64 s per iteration). Details in `docs/generative-design.md` §6.

**Before the solver changes — Node, one thread, per iteration, about 24 000 voxels:**

| Mode | Time per iteration |
|---|---|
| A | about 0.6 s |
| B | about 0.85 s (≈ 1.4× mode A: one adjoint solve and the stress evaluation) |

**Browser (headless Chromium in the CI container, software rendering, few cores; a desktop browser is typically
2–4× faster):**

| Case | Voxels | Time |
|---|---|---|
| Mode A, "Fast" (150 iterations) | about 25 000 | about 6.5 min, check included (before the solver changes) |
| Mode A, "Fast", after the solver changes (`e2e/topo.mjs`) | 35 496 | 254 s for the shape (was 436 s), 140 iterations, converged |
| Mode B, "Fast" | about 35 000 | about 11 min, check included |
| Study, 2 variants (25 / 35 %), mode A, "Fast", resolution slider at 0.1 | – | about 9.5 min for both, checks included |

**Rough rule.** The time grows about linearly with the number of voxels (multigrid). "Accurate" doubles the
iterations. A study takes the sum of its variants.

## 12. Tests

| Test | Covers |
|---|---|
| `tests/topopt.test.ts` | Mode A on cantilever/MBB beams; volume and stiffness of the iso surface against the full part. |
| `tests/topopipeline.test.ts` | Pipeline and MMA gradients (finite differences), comparison with top3d (cantilever), tags. |
| `tests/toposetup.test.ts` | Design space, keep/avoid zones, symmetry, migration of older set-ups. |
| `tests/topostress.test.ts` | Raghava/p-norm sensitivities (finite differences); L-bracket in mode B, where the re-entrant corner is rounded and the SF is close to target. |
| `tests/topogeometry.test.ts` | Iso surface closed and oriented; volume; Taubin pinning; exact keep holes and avoid cuts; 3MF ZIP/CRC. |
| `tests/genvariants.test.ts`, `tests/project.test.ts` | Variant list and cap, Pareto front, quantisation, project v4 round trip, migration of v3 files. |
| `tests/genstart.test.ts` | Start fields, overlap gradient (finite differences through the chain), similarity penalty and "Continue from here" on a beam, IoU groups, sampling. |
| `tests/topooverhang.test.ts` | Overhang filter: forward, finite differences for 3 directions and through the chain, cantilever (overhang share 15.6 % → 0 %). |

End-to-end scripts (`e2e/*.mjs`, run against `vite preview`):

- `topo.mjs` (mode A, 3MF, check and bridge back)
- `topolight.mjs` (mode B, check, stricter target)
- `toposetup.mjs` (set-up, project)
- `gen.mjs` (generative design: variant study, gallery, project round trip; a study file opens in "Generative design")
- `apps.mjs` (three programs: start screen, steps, colours, bridges, `?app=gd` alias)
- `genexplore.mjs` (diversity, coarse-then-fine, groups, filters, compare, "Continue from here", overhang, project v4)

## Sources

- Bendsøe, M. P. & Sigmund, O. (2003). *Topology Optimization: Theory, Methods and Applications.* Springer.
- Svanberg, K. (1987). The method of moving asymptotes. *Int. J. Numer. Meth. Eng.* 24, 359–373.
- Wang, F., Lazarov, B. S. & Sigmund, O. (2011). On projection methods, convergence and robust formulations in
  topology optimization. *Struct. Multidisc. Optim.* 43, 767–784.
- Le, C., Norato, J., Bruns, T., Ha, C. & Tortorelli, D. (2010). Stress-based topology optimization for continua.
  *Struct. Multidisc. Optim.* 41, 605–620.
- Bruggi, M. (2008). On an alternative approach to stress constraints relaxation in topology optimization.
  *Struct. Multidisc. Optim.* 36, 125–141 (qp relaxation).
- Raghava, R., Caddell, R. M. & Yeh, G. S. Y. (1973). The macroscopic yield behaviour of polymers.
  *J. Mater. Sci.* 8, 225–232.
- Taubin, G. (1995). A signal processing approach to fair surface design. *SIGGRAPH '95*, 351–358.
- Treece, G. M., Prager, R. W. & Gee, A. H. (1999). Regularised marching tetrahedra. *Computers & Graphics* 23,
  583–598.
- Andrews, O. et al. manifold-3d (Apache-2.0), https://github.com/elalish/manifold.
