/**
 * Design set-up of the generative design: design space, keep zones (green), keep-free zones (red) – part 'zones' –
 * and smallest member thickness, symmetry and load-case weights – part 'extra'. Essential shows the basic choices,
 * Advanced all of them. The data lives in App (TopoSetup, gd/setup.ts).
 */
import type { BBox } from '../core/mesh';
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
      {p.advanced && <div class="gd-group">
        <label class="gd-label" for="gd-space">{t('topo.setup.space')}</label>
        <select id="gd-space" disabled={p.disabled} value={s.space.kind} onChange={(e) => {
          const k = (e.target as HTMLSelectElement).value;
          if (k === 'part') set({ space: { kind: 'part' } });
          else if (k === 'box') set({ space: { kind: 'box', offset: Math.max(1, Math.round(size * 0.1)) } });
          else p.onImport('space');
        }}>
          <option value="part">{t('topo.setup.spacePart')}</option>
          <option value="box">{t('topo.setup.spaceBox')}</option>
          <option value="body">{s.space.kind === 'body' ? t('topo.setup.spaceBodyNamed', { name: s.space.name }) : t('topo.setup.spaceBody')}</option>
        </select>
        {s.space.kind === 'box' && (
          <label class="gd-inline">{t('topo.setup.offset')}
            <input type="number" min={0} step={1} value={s.space.offset} disabled={p.disabled}
              onChange={(e) => set({ space: { kind: 'box', offset: Math.max(0, num((e.target as HTMLInputElement).value, 5)) } })} /> mm
          </label>
        )}
        {s.space.kind !== 'part' && <small class="muted">{t('topo.setup.spaceNote')}</small>}
      </div>}

      <div class="gd-group gd-keep">
        <span class="gd-label"><i class="gd-dot keep" />{t('topo.setup.keep')} <Info text={t('topo.setup.keepHelp')} /></span>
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
