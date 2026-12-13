/**
 * Design set-up of the generative design: design space, keep zones (green), keep-free zones (red) – part 'zones' –
 * and smallest member thickness, symmetry and load-case weights – part 'extra'. Essential shows the basic choices,
 * Advanced all of them. The data lives in App (TopoSetup, gd/setup.ts).
 */
import type { BBox, Vec3 } from '../core/mesh';
import type { AvoidShape, TopoSetup } from '../core/topo/setup';
import { fmt, t } from '../i18n';
import { Info } from './Info';
import { Icon } from './icons';

export type Gizmo = 'translate' | 'rotate' | 'scale';

export interface TopoSetupProps {
  setup: TopoSetup;
  onChange: (s: TopoSetup) => void;
  /** bounding box of the model (new shapes start in its middle, sized to it) */
  bbox: BBox | null;
  caseNames: string[];
  keepTool: boolean;
  onKeepTool: (on: boolean) => void;
  selected: number;
  onSelect: (i: number) => void;
  gizmo: Gizmo;
  onGizmo: (g: Gizmo) => void;
  /** import a body: as the design space or as a keep-free body */
  onImport: (kind: 'space' | 'avoid') => void;
  disabled: boolean;
  /** which part of the set-up is shown: the zones (step 5) or the further settings (step 6) */
  part: 'zones' | 'extra';
  advanced: boolean;
  /** build direction of the part when it is printed (nearest axis), for the overhang filter's default */
  printDir?: { axis: 0 | 1 | 2; up: 1 | -1 } | null;
  /** the topology optimisation only removes material (no design space beyond the part); the generative design may add */
  program?: 'topo' | 'gen';
  /** generative design from nothing: the "part" is the connectors */
  scratch?: boolean;
}

const num = (v: string, def: number) => {
  const x = parseFloat(v.replace(',', '.'));
  return Number.isFinite(x) ? x : def;
};

export function TopoSetupPanel(p: TopoSetupProps) {
  const s = p.setup;
  const set = (patch: Partial<TopoSetup>) => p.onChange({ ...s, ...patch });
  const size = p.bbox ? Math.max(...[0, 1, 2].map((d) => p.bbox!.max[d] - p.bbox!.min[d])) : 20;
  const mid = p.bbox ? ([0, 1, 2].map((d) => (p.bbox!.min[d] + p.bbox!.max[d]) / 2) as [number, number, number]) : [0, 0, 0] as [number, number, number];
  const addShape = (kind: 'box' | 'cyl') => {
    const a = Math.max(1, Math.round(size * 0.25));
    const sh: AvoidShape = kind === 'box' ? { kind, center: mid, size: [a, a, a], rot: [0, 0, 0] } : { kind, center: mid, radius: a / 2, height: a, rot: [0, 0, 0] };
    p.onChange({ ...s, avoid: { ...s.avoid, shapes: [...s.avoid.shapes, sh] } });
    p.onSelect(s.avoid.shapes.length);
  };
  const removeShape = (i: number) => {
    p.onChange({ ...s, avoid: { ...s.avoid, shapes: s.avoid.shapes.filter((_, j) => j !== i) } });
    p.onSelect(-1);
  };
  const nFaces = s.keep.faces.length;
  const axes = ['X', 'Y', 'Z'];
  return (
    p.part === 'extra' ? (
      <div class="gd-setup-part">
        <div class="gd-group">
          <span class="gd-label">{t('topo.setup.rMin')} <Info text={t('topo.setup.rMinHelp')} /></span>
          <label class="gd-inline">
            <input type="number" min={0.2} step={0.1} value={s.rMin ?? ''} placeholder={t('topo.setup.auto')} disabled={p.disabled}
              onChange={(e) => { const v = (e.target as HTMLInputElement).value; set({ rMin: v === '' ? null : Math.max(0.2, num(v, 1.5)) }); }} /> mm
          </label>
        </div>
      <div class="gd-group">
        <span class="gd-label">{t('topo.setup.symmetry')} <Info text={t('topo.setup.symmetryHelp')} /></span>
        <div class="row gd-row">
          {axes.map((a, d) => (
            <label key={a} class="check">
              <input type="checkbox" checked={s.symmetry[d]} disabled={p.disabled} onChange={(e) => {
                const sym = [...s.symmetry] as [boolean, boolean, boolean];
                sym[d] = (e.target as HTMLInputElement).checked;
                set({ symmetry: sym });
              }} />
              {t('topo.setup.plane', { a })}
            </label>
          ))}
        </div>
      </div>

      <div class="gd-group gd-overhang">
        <label class="check">
          <input type="checkbox" checked={!!s.overhang} disabled={p.disabled} data-overhang
            onChange={(e) => set({ overhang: (e.target as HTMLInputElement).checked ? (p.printDir ?? { axis: 2, up: 1 }) : null })} />
          {t('topo.setup.overhang')} <Info text={t('topo.setup.overhangHelp')} />
        </label>
        {s.overhang && (
          <>
            <div class="seg gd-overhang-dir" role="group" aria-label={t('topo.setup.overhangDir')}>
              {([[2, 1], [2, -1], [1, 1], [1, -1], [0, 1], [0, -1]] as const).map(([axis, up]) => {
                const on = s.overhang!.axis === axis && s.overhang!.up === up;
                return (
                  <button key={`${axis}${up}`} class={on ? 'on' : ''} aria-pressed={on} disabled={p.disabled} data-overhang-dir={`${up > 0 ? '+' : '-'}${axes[axis]}`}
                    onClick={() => set({ overhang: { axis, up } })}>{`${up > 0 ? '+' : '−'}${axes[axis]}`}</button>
                );
              })}
            </div>
            <small class="muted">{t('topo.setup.overhangNote')}</small>
          </>
        )}
      </div>

      {p.caseNames.length > 1 && (
        <div class="gd-group">
          <span class="gd-label">{t('topo.setup.weights')} <Info text={t('topo.setup.weightsHelp')} /></span>
          {p.caseNames.map((n, c) => (
            <label key={c} class="gd-inline">{t('topo.setup.case', { n })}
              <input type="number" min={0} step={0.5} value={s.weights[c] ?? 1} disabled={p.disabled} onChange={(e) => {
                const w = [...s.weights];
                while (w.length < p.caseNames.length) w.push(1);
                w[c] = Math.max(0, num((e.target as HTMLInputElement).value, 1));
                set({ weights: w });
              }} />
            </label>
          ))}
        </div>
      )}
      </div>
    ) : (
    <div class="gd-setup-part">
      {p.program === 'gen' && <div class="gd-group gd-space">
        <label class="gd-label" for="gd-space">{t('topo.setup.space')} <Info text={t(p.scratch ? 'topo.setup.spaceScratchHelp' : 'topo.setup.spaceHelp')} /></label>
        <select id="gd-space" disabled={p.disabled} value={s.space.kind} onChange={(e) => {
          const k = (e.target as HTMLSelectElement).value;
          if (k === 'part') set({ space: { kind: 'part' } });
          else if (k === 'box' && s.space.kind === 'box') return;
          else if (k === 'box') set({ space: { kind: 'box', offset: Math.max(1, Math.round(size * 0.1)) } });
          else p.onImport('space');
        }}>
          {!p.scratch && <option value="part">{t('topo.setup.spacePart')}</option>}
          <option value="box">{t('topo.setup.spaceBox')}</option>
          <option value="body">{s.space.kind === 'body' ? t('topo.setup.spaceBodyNamed', { name: s.space.name }) : t('topo.setup.spaceBody')}</option>
        </select>
        {s.space.kind === 'box' && <BoxBounds space={s.space} bbox={p.bbox} disabled={p.disabled} onChange={(space) => set({ space })} />}
        {s.space.kind !== 'part' && !p.scratch && <small class="muted">{t('topo.setup.spaceNote')}</small>}
      </div>}

      <div class="gd-group gd-keep">
        <span class="gd-label"><i class="gd-dot keep" />{t('topo.setup.keep')} <Info text={t('topo.setup.keepHelp')} /></span>
        {p.scratch && <small class="muted" data-gd-keep-conn>{t('topo.setup.keepConnectors')}</small>}
        <label class="check">
          <input type="checkbox" checked={s.keep.auto} disabled={p.disabled} onChange={(e) => set({ keep: { ...s.keep, auto: (e.target as HTMLInputElement).checked } })} />
          {t('topo.setup.keepAuto')}
        </label>
        {s.keep.auto && p.advanced && (
          <label class="gd-inline gd-sub">{t('topo.setup.thickness')}
            <input type="number" min={0.1} step={0.5} value={s.keep.autoThickness ?? ''} placeholder={t('topo.setup.oneVoxel')} disabled={p.disabled}
              onChange={(e) => { const v = (e.target as HTMLInputElement).value; set({ keep: { ...s.keep, autoThickness: v === '' ? null : Math.max(0.1, num(v, 1)) } }); }} /> mm
          </label>
        )}
        <div class="row gd-row">
          <button class={`small ${p.keepTool ? 'on' : ''}`} aria-pressed={p.keepTool} disabled={p.disabled} data-gd-keep-tool
            onClick={() => p.onKeepTool(!p.keepTool)}>{p.keepTool ? t('topo.setup.keepPickDone') : t('topo.setup.keepPick')}</button>
          {nFaces > 0 && <span class="muted small">{t('topo.setup.keepFaces', { n: nFaces })}</span>}
          {nFaces > 0 && <button class="link small" disabled={p.disabled} onClick={() => set({ keep: { ...s.keep, faces: [] } })}>{t('topo.setup.clear')}</button>}
        </div>
        {p.keepTool && <small class="muted">{t('topo.setup.keepPickHint')}</small>}
        {nFaces > 0 && p.advanced && (
          <label class="gd-inline gd-sub">{t('topo.setup.keepDepth')}
            <input type="number" min={0} step={0.5} value={s.keep.faces[nFaces - 1].thickness} disabled={p.disabled}
              onChange={(e) => {
                const d = Math.max(0, num((e.target as HTMLInputElement).value, 1));
                set({ keep: { ...s.keep, faces: s.keep.faces.map((f) => ({ ...f, thickness: d })) } });
              }} /> mm
          </label>
        )}
        {p.advanced && <label class="check">
          <input type="checkbox" checked={s.keep.surface} disabled={p.disabled} onChange={(e) => set({ keep: { ...s.keep, surface: (e.target as HTMLInputElement).checked } })} />
          {t('topo.setup.keepSurface')}
        </label>}
      </div>

      <div class="gd-group gd-avoid">
        <span class="gd-label"><i class="gd-dot avoid" />{t('topo.setup.avoid')} <Info text={t('topo.setup.avoidHelp')} /></span>
        <div class="row gd-row">
          <button class="small" disabled={p.disabled} data-gd-add="box" onClick={() => addShape('box')}>{t('topo.setup.addBox')}</button>
          <button class="small" disabled={p.disabled} data-gd-add="cyl" onClick={() => addShape('cyl')}>{t('topo.setup.addCyl')}</button>
          {p.advanced && <button class="small" disabled={p.disabled} onClick={() => p.onImport('avoid')}>{t('topo.setup.addBody')}</button>}
        </div>
        {(s.avoid.shapes.length > 0 || s.avoid.bodies.length > 0) && (
          <ul class="gd-list">
            {s.avoid.shapes.map((sh, i) => (
              <li key={`s${i}`} class={i === p.selected ? 'sel' : ''}>
                <button class="link" onClick={() => p.onSelect(i === p.selected ? -1 : i)}>
                  {sh.kind === 'box'
                    ? t('topo.setup.boxItem', { n: i + 1, a: fmt(sh.size[0], 1), b: fmt(sh.size[1], 1), c: fmt(sh.size[2], 1) })
                    : t('topo.setup.cylItem', { n: i + 1, d: fmt(sh.radius * 2, 1), l: fmt(sh.height, 1) })}
                </button>
                <button class="icon" title={t('topo.setup.remove')} aria-label={t('topo.setup.remove')} onClick={() => removeShape(i)}><Icon name="close" size={15} /></button>
              </li>
            ))}
            {s.avoid.bodies.map((b, i) => (
              <li key={`b${i}`}>
                <span>{b.name}</span>
                <button class="icon" title={t('topo.setup.remove')} aria-label={t('topo.setup.remove')}
                  onClick={() => set({ avoid: { ...s.avoid, bodies: s.avoid.bodies.filter((_, j) => j !== i) } })}><Icon name="close" size={15} /></button>
              </li>
            ))}
          </ul>
        )}
        {p.program === 'gen' && (
          <>
            <label class="check">
              <input type="checkbox" checked={!!s.avoid.clear} disabled={p.disabled} data-gd-clear
                onChange={(e) => set({ avoid: { ...s.avoid, clear: (e.target as HTMLInputElement).checked ? 10 : null } })} />
              {t('topo.setup.clearance')} <Info text={t('topo.setup.clearanceHelp')} />
            </label>
            {!!s.avoid.clear && (
              <label class="gd-inline gd-sub">{t('topo.setup.clearanceDepth')}
                <input type="number" min={0.5} step={1} value={s.avoid.clear} disabled={p.disabled} data-gd-clear-depth
                  onChange={(e) => set({ avoid: { ...s.avoid, clear: Math.max(0.5, num((e.target as HTMLInputElement).value, 10)) } })} /> mm
              </label>
            )}
          </>
        )}
        {p.selected >= 0 && p.selected < s.avoid.shapes.length && (
          <div class="seg gd-gizmo" role="group" aria-label={t('topo.setup.gizmo')}>
            {(['translate', 'rotate', 'scale'] as Gizmo[]).map((g) => (
              <button key={g} class={p.gizmo === g ? 'on' : ''} aria-pressed={p.gizmo === g} onClick={() => p.onGizmo(g)}>{t(`topo.setup.gizmo.${g}`)}</button>
            ))}
          </div>
        )}
      </div>

    </div>
    )
  );
}

type BoxSpace = { kind: 'box'; offset: number; min?: Vec3; max?: Vec3 };

/** the design-space box: automatic (the part's or connectors' bounding box plus a margin) or explicit bounds */
function BoxBounds(p: { space: BoxSpace; bbox: BBox | null; disabled: boolean; onChange: (s: BoxSpace) => void }) {
  const { space, bbox } = p;
  const auto = !space.min || !space.max;
  const lo: Vec3 = space.min ?? (bbox ? ([0, 1, 2].map((d) => bbox.min[d] - space.offset) as Vec3) : [0, 0, 0]);
  const hi: Vec3 = space.max ?? (bbox ? ([0, 1, 2].map((d) => bbox.max[d] + space.offset) as Vec3) : [0, 0, 0]);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return (
    <div class="gd-box">
      <div class="seg" role="group" aria-label={t('topo.setup.space')}>
        <button class={auto ? 'on' : ''} aria-pressed={auto} disabled={p.disabled} data-box-auto
          onClick={() => p.onChange({ kind: 'box', offset: space.offset })}>{t('topo.setup.boxAuto')}</button>
        <button class={!auto ? 'on' : ''} aria-pressed={!auto} disabled={p.disabled || !bbox} data-box-custom
          onClick={() => p.onChange({ ...space, min: lo.map(r1) as Vec3, max: hi.map(r1) as Vec3 })}>{t('topo.setup.boxCustom')}</button>
      </div>
      {auto ? (
        <label class="gd-inline">{t('topo.setup.offset')}
          <input type="number" min={0} step={1} value={space.offset} disabled={p.disabled} data-box-offset
            onChange={(e) => p.onChange({ kind: 'box', offset: Math.max(0, num((e.target as HTMLInputElement).value, 5)) })} /> mm
        </label>
      ) : (
        <table class="gd-bounds">
          <thead><tr><th /><th>{t('topo.setup.boxMin')}</th><th>{t('topo.setup.boxMax')}</th></tr></thead>
          <tbody>
            {['X', 'Y', 'Z'].map((a, d) => (
              <tr key={a}>
                <th>{a}</th>
                {([0, 1] as const).map((side) => (
                  <td key={side}>
                    <input type="number" step={1} value={r1(side ? hi[d] : lo[d])} disabled={p.disabled} data-box-bound={`${a}${side ? 'max' : 'min'}`}
                      onChange={(e) => {
                        const v = num((e.target as HTMLInputElement).value, side ? hi[d] : lo[d]);
                        const nlo = lo.slice() as Vec3, nhi = hi.slice() as Vec3;
                        if (side) nhi[d] = Math.max(v, nlo[d] + 1); else nlo[d] = Math.min(v, nhi[d] - 1);
                        p.onChange({ ...space, min: nlo, max: nhi });
                      }} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bbox && <small class="muted" data-box-size>{t('topo.setup.boxSize', { x: fmt(hi[0] - lo[0], 0), y: fmt(hi[1] - lo[1], 0), z: fmt(hi[2] - lo[2], 0) })}</small>}
    </div>
  );
}
