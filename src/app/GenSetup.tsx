/**
 * Goals and variation of the generative design: the values of the goal (share of material or safety factor), a second
 * minimum member thickness and the materials. The variants are their combinations (gen/variants.ts).
 */
import { GEN_MAX, GEN_SFS, GEN_VOLUMES, genCount, type GenParams } from '../core/gen/variants';
import { fmt, t } from '../i18n';
import { Info } from './Info';

/** the study's parameter lists in the design section */
export function GenSetup(p: {
  params: GenParams;
  onChange: (s: GenParams) => void;
  materials: { id: string; name: string }[];
  disabled: boolean;
}) {
  const s = p.params;
  const list = s.mode === 'stiff' ? GEN_VOLUMES : GEN_SFS;
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const n = genCount(s);
  const second = s.rMins.find((r) => r !== null) ?? null;
  return (
    <div class="gd-group study-setup">
      <span class="gd-label">{s.mode === 'stiff' ? t('gen.values.stiff') : t('gen.values.light')}</span>
      <div class="study-chips">
        {list.map((v) => (
          <label key={v} class={`study-chip ${s.values.includes(v) ? 'on' : ''}`}>
            <input type="checkbox" checked={s.values.includes(v)} disabled={p.disabled} data-study-value={v}
              onChange={() => p.onChange({ ...s, values: toggle(s.values, v) })} />
            {s.mode === 'stiff' ? `${fmt(v * 100, 0)} %` : fmt(v, 1)}
          </label>
        ))}
      </div>
      <span class="gd-label">{t('gen.rMins')} <Info text={t('gen.rMinsHelp')} /></span>
      <label class="gd-inline">{t('gen.rMinSecond')}
        <input type="number" min={0.2} step={0.1} value={second ?? ''} placeholder={t('gen.none')} disabled={p.disabled}
          onChange={(e) => {
            const v = parseFloat((e.target as HTMLInputElement).value.replace(',', '.'));
            p.onChange({ ...s, rMins: Number.isFinite(v) && v > 0 ? [null, v] : [null] });
          }} /> mm
      </label>
      <span class="gd-label">{t('gen.materials')}</span>
      <div class="study-mats">
        {p.materials.map((m) => (
          <label key={m.id} class="check small">
            <input type="checkbox" checked={s.materials.includes(m.id)} disabled={p.disabled || (s.materials.length === 1 && s.materials[0] === m.id)}
              onChange={() => p.onChange({ ...s, materials: toggle(s.materials, m.id) })} />
            {m.name}
          </label>
        ))}
      </div>
      <small class={n > GEN_MAX ? 'warn' : 'muted'} data-study-count={Math.min(n, GEN_MAX)}>
        {n > GEN_MAX ? t('gen.countCapped', { n, m: GEN_MAX }) : t('gen.count', { n })}
      </small>
    </div>
  );
}
