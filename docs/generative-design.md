# Generative design: proposals, gallery and plan

Developer documentation for the program "Generatives Design" in BreakPoint. It does not have physics of its own:
every proposal is one run of the topology optimisation (`src/core/topo/`, method in
`docs/topology-optimization.md`), checked afterwards by the normal analysis. This layer only decides which runs
are made and how they are compared.

- Core: `src/core/gen/variants.ts` (parameter lists, Essential values, Pareto front, quantised densities).
- UI: `src/app/GenSetup.tsx` (Advanced lists), `src/app/GenGallery.tsx` (scatter, cards), the gen panel in
  `src/app/App.tsx`.

## 1. The three programs

| Program | Colours (Essential / Advanced) | Steps |
|---|---|---|
| Festigkeit prüfen | teal `#0d9488` / blue `#2563eb` | Model · Material · Supports · Loads · Compute |
| Topologieoptimierung | gold `#a16207` (text/buttons; `#ca8a04` on cards) / rust `#c2410c` | … · Zones · Goal & compute → one shape |
| Generatives Design | pink `#db2777` / lilac `#9333ea` | … · Zones · Goal & limits · Variation & compute → gallery |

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

## 2. Proposals (status after phase 1)

**Essential.** Goal (stiff / light) and the number of proposals, 3–6. The goal value is spread evenly
(`essentialValues`):

| Goal | Range | Example, 5 proposals |
|---|---|---|
| A, stiff: share of material | 15–50 % | 15 · 24 · 32 · 41 · 50 % |
| B, light: safety target | 1.5–3 | 1.5 · 1.88 · 2.25 · 2.63 · 3 |

**Advanced.** The full lists: values, a second minimum member thickness and several materials (at most 12
combinations).

**Limits shown in the UI.** Coarse resolution, isotropic material, no manufacturing rules (overhangs, wall
thickness). Every proposal is checked, and the gallery shows the checked numbers.

At this stage the proposals differ only in the goal value, the member thickness and the material. They do not yet
explore different topologies; that is phase 2.

## 3. Plan

| Phase | Content | Status |
|---|---|---|
| 0 | Plan | done |
| 1 | Rename and separate: core to `src/core/topo/`, three programs, colours, bridges, v3 files still open | done |
| 2 | Diversity: start field (uniform / seeded noise / from another variant), sampling of seed, load-case weights, symmetry, design space; IoU clustering of ρ̄ ≥ 0.5, one representative per group; honest test on the bracket | open |
| 3 | Explore: filters, side-by-side compare, "Von hier weiter", coarse-then-fine with a time estimate beforehand | open |
| 4 | Overhang filter (Langelaar 2016), only on request | open |

Not planned for now: neural generative models and GPU computation (WebGPU).

## 4. Deviations from the plan (phase 1)

| Plan | Implemented | Reason |
|---|---|---|
| Gold `#ca8a04` for topology Essential | `#a16207` as the accent (buttons, text); `#ca8a04` stays on the start card and in the icon colour | White text on `#ca8a04` has a contrast of about 2.9:1; `#a16207` reaches about 4.9:1. |
| Gen panel steps 5–7 | Step 7 "Variation & Berechnen" also holds resolution, further settings and speed | The same block is used in the topology optimisation; one place for them in both programs. |
| Essential values "evenly over the range" | Rounded to two decimals (0.325 → 0.32) | The values are shown and stored; two decimals are enough at this resolution. |
| Project format unchanged in phase 1 | Unchanged (`designSetup`, `study`, version 3) | As planned; version 4 follows with phase 2. |

## 5. Tests

| Test | Covers |
|---|---|
| `tests/genvariants.test.ts` | Variant list and cap, Essential values (3–6, both goals), Pareto front, quantisation. |
| `tests/project.test.ts` | Project round trip with study; older files without study. |
| `e2e/apps.mjs` | Three start cards, steps and colours per program, Essential count / Advanced lists, bridges, `?app=gd`. |
| `e2e/gen.mjs` | Advanced study of two variants, gallery, open a proposal and back, project round trip opened from the check. |
