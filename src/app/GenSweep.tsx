/**
 * Volume series of the generative design ("Reihe"): the same task from much to little material, coarse. A slider
 * goes through the steps (the 3D view shows the step), a chart shows mass against the estimated safety factor with
 * the wanted safety factor as a line. Material and wanted safety factor are chosen here, after the series: for one
 * isotropic material the shape does not depend on the stiffness, so mass and safety factor are converted (density,
 * allowable stress). The chosen step is then computed fine from its shape and checked like any part.
 */
import { sweepSF, type VariantParams } from '../core/gen/variants';
import { fmt, t } from '../i18n';
import type { GenCard } from './GenGallery';
import { Icon } from './icons';
import { Info } from './Info';
import { NumField } from './NumField';

export interface SweepMaterial {
  id: string;
  name: string;
  /** g/cm³ */
  density: number;
  /** allowable stress (MPa) and compression ratio of the strength criterion */
  allow: number;
  ratio: number;
}

export interface SweepRow {
  /** index of the step's card in the study */
  i: number;
  massG: number;
  sf: number | null;
  stiff: number;
  broken: boolean;
  weak: boolean;
}

/** mass and estimated safety factor of each step for the material; `weak`: below the wanted safety factor or broken */
export function sweepRows(cards: GenCard[], ratios: number[], density0: number, mat: SweepMaterial, sfTarget: number): SweepRow[] {
  return cards.map((c, i) => ({ c, i }))
    .filter(({ c }) => c.params.sweep != null && c.state === 'done')
    .sort((a, b) => a.c.params.sweep! - b.c.params.sweep!)
    .map(({ c, i }) => {
      const broken = !!c.broken;
      const sf = broken ? null : sweepSF(c.peak, ratios, mat.allow, mat.ratio);
      return { i, massG: ((c.massG ?? 0) * mat.density) / Math.max(1e-9, density0), sf, stiff: c.stiff ?? 0, broken, weak: broken || sf == null || sf < sfTarget };
    });
}

/** the lightest step that is strong enough (−1: none) */
export function sweepBest(rows: SweepRow[]): number {
  let best = -1;
  rows.forEach((r, k) => { if (!r.weak && (best < 0 || r.massG < rows[best].massG)) best = k; });
  return best;
}

export function GenSweep(p: {
  cards: GenCard[];
  ratios: number[];
  /** density of the material the series ran with (its masses) */
  density0: number;
  /** number of steps of the series and whether it is still running */
  total: number;
  running: boolean;
  /** progress of the running series (fraction over all steps) and its cancel */
  progress?: { fraction: number } | null;
  onCancel?: () => void;
  selected: number;
  onSelect: (i: number) => void;
  material: SweepMaterial;
  materials: { id: string; name: string }[];
  onMaterial: (id: string) => void;
  sfTarget: number;
  onSfTarget: (v: number) => void;
  /** compute the chosen step fine from its shape and check it (null while something runs) */
  onFine: ((add: VariantParams[]) => void) | null;
  onOpen: (i: number) => void;
  onBack: () => void;
}) {
  const rows = sweepRows(p.cards, p.ratios, p.density0, p.material, p.sfTarget);
  const best = sweepBest(rows);
  // a fine rerun that is selected shows the step it was computed from
  const selCard = p.cards[p.selected];
  const selStep = selCard?.params.fine && selCard.params.from != null ? selCard.params.from : p.selected;
  const pos = Math.max(0, rows.findIndex((r) => r.i === selStep));
  const row = rows[pos];
  const card = row ? p.cards[row.i] : null;
  const fines = p.cards.map((c, i) => ({ c, i })).filter(({ c }) => c.params.fine && c.params.from != null && p.cards[c.params.from]?.params.sweep != null);
  const fineOf = (i: number) => fines.find(({ c }) => c.params.from === i);
  const massTxt = (g: number) => `${fmt(g, g < 10 ? 1 : 0)} g`;
  return (
    <div class="result-panel study-panel sweep-panel" data-sweep-panel data-sweep-steps={rows.length}>
      <div class="result-head">
        <button class="back with-ic" onClick={p.onBack}><Icon name="back" size={16} />{t('result.back')}</button>
      </div>
      <section>
        <h2>{t('sweep.title')} <span class="beta">Beta</span> <Info text={t('sweep.help')} /></h2>
        <p class="small">{p.running ? t('sweep.running', { i: rows.length, n: p.total }) : t('sweep.intro')}</p>
        {p.running && p.progress && (
          <div class="progress" data-sweep-progress>
            <div class="bar"><div style={{ width: `${Math.round(p.progress.fraction * 100)}%` }} /></div>
            {p.onCancel && <button onClick={p.onCancel}>{t('run.cancel')}</button>}
          </div>
        )}
        <div class="sweep-pick">
          <label class="gd-inline small">{t('sweep.material')}
            <select data-sweep-material value={p.material.id} onChange={(e) => p.onMaterial((e.target as HTMLSelectElement).value)}>
              {p.materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label class="gd-inline small">{t('sweep.sfTarget')}
            <NumField min={1} max={10} step={0.1} digits={1} value={p.sfTarget} data-sweep-sf onCommit={p.onSfTarget} live />
          </label>
        </div>
        {rows.length > 0 && <Chart rows={rows} pos={pos} best={best} sfTarget={p.sfTarget} onPick={(k) => p.onSelect(rows[k].i)} />}
        {rows.length > 1 && (
          <input type="range" class="sweep-slider" min={0} max={rows.length - 1} step={1} value={pos} data-sweep-slider
            aria-label={t('sweep.slider')}
            onInput={(e) => p.onSelect(rows[+(e.target as HTMLInputElement).value].i)} />
        )}
        {row && card && (
          <div class={`sweep-step ${row.weak ? 'weak' : ''}`} data-sweep-step={pos} data-sweep-mass={row.massG.toFixed(2)}
            data-sweep-sf={row.sf != null ? row.sf.toFixed(3) : ''} data-sweep-weak={row.weak ? 1 : 0}>
            <div class="sweep-step-head">
              <strong>{t('sweep.step', { i: pos + 1, n: rows.length })}</strong>
              {row.broken ? <span class="sweep-badge bad">{t('sweep.broken')}</span>
                : row.weak ? <span class="sweep-badge bad">{t('sweep.weak')}</span>
                : pos === best ? <span class="sweep-badge good">{t('sweep.best')}</span> : null}
            </div>
            <div class="study-card-figs">
              <span><b>{massTxt(row.massG)}</b><small>{t('gen.mass')}</small></span>
              <span><b>{row.sf != null ? `≈ ${fmt(row.sf, row.sf < 10 ? 1 : 0)}` : '–'}</b><small>{t('sweep.sfShort')}</small></span>
              <span><b>{fmt(row.stiff * 100, 0)} %</b><small>{t('gen.stiff')}</small></span>
            </div>
            {fineOf(row.i) ? (
              <FineResult c={fineOf(row.i)!.c} i={fineOf(row.i)!.i} onOpen={p.onOpen} />
            ) : (
              <div class="row sweep-act">
                <button class="primary" data-sweep-fine disabled={!p.onFine || row.broken}
                  onClick={() => p.onFine?.([{ ...card.params, sweep: undefined, coarse: undefined, fine: true, from: row.i, material: p.material.id }])}>
                  {t('sweep.fine')}
                </button>
                <button class="secondary" data-sweep-open onClick={() => p.onOpen(row.i)}>{t('sweep.open')}</button>
              </div>
            )}
          </div>
        )}
        {!p.running && rows.length > 0 && best < 0 && <p class="small bad" data-sweep-none>{t('sweep.none')}</p>}
        {rows.length > 0 && (
          <div class="sweep-thumbs">
            {rows.map((r, k) => (
              <button key={r.i} class={`sweep-thumb ${k === pos ? 'sel' : ''} ${r.weak ? 'weak' : ''}`} data-sweep-thumb={k}
                title={`${massTxt(r.massG)} · SF ${r.sf != null ? `≈ ${fmt(r.sf, 1)}` : '–'}`} onClick={() => p.onSelect(r.i)}>
                {p.cards[r.i].thumb ? <img src={p.cards[r.i].thumb} alt="" width={52} height={52} /> : <span>{k + 1}</span>}
              </button>
            ))}
          </div>
        )}
        <p class="muted small sweep-limits" data-sweep-limits>{t('sweep.limits')}</p>
      </section>
    </div>
  );
}

function FineResult(p: { c: GenCard; i: number; onOpen: (i: number) => void }) {
  const { c } = p;
  return (
    <div class="sweep-fine" data-sweep-fine-card={p.i} data-sweep-fine-state={c.state} data-sweep-fine-mass={c.massG != null ? c.massG.toFixed(2) : ''}>
      <span class="small"><b>{t('sweep.fineDone')}</b></span>
      {c.state === 'done' ? (
        <>
          <div class="study-card-figs">
            <span><b>{fmt(c.massG ?? 0, (c.massG ?? 0) < 10 ? 1 : 0)} g</b><small>{t('gen.mass')}</small></span>
            <span>{c.broken ? <b class="bad">{t('gen.broken')}</b> : <b data-sweep-fine-sf={c.sf != null ? c.sf.toFixed(3) : ''}>{c.sf != null ? fmt(c.sf, 2) : '–'}</b>}<small>{t('sweep.sfChecked')}</small></span>
            <span><b>{fmt((c.stiff ?? 0) * 100, 0)} %</b><small>{t('gen.stiff')}</small></span>
          </div>
          <button class="primary" data-sweep-fine-open onClick={() => p.onOpen(p.i)}>{t('sweep.fineOpen')}</button>
        </>
      ) : <span class="muted small">{t(`gen.state.${c.state}`)}</span>}
    </div>
  );
}

/** mass (x) against the estimated safety factor (y, log scale) with the wanted safety factor as a line */
function Chart(p: { rows: SweepRow[]; pos: number; best: number; sfTarget: number; onPick: (k: number) => void }) {
  const W = 260, H = 130, L = 30, B = 22, T = 8, R = 8;
  const ms = p.rows.map((r) => r.massG);
  const m0 = Math.min(...ms), m1 = Math.max(...ms);
  const sfs = p.rows.map((r) => r.sf).filter((v): v is number => v != null && v > 0);
  const lo = Math.min(p.sfTarget / 2, ...sfs, 1), hi = Math.max(p.sfTarget * 2, ...sfs);
  const x = (m: number) => L + ((m - m0) / Math.max(1e-9, m1 - m0)) * (W - L - R);
  const y = (s: number) => T + (1 - (Math.log(s) - Math.log(lo)) / Math.max(1e-9, Math.log(hi) - Math.log(lo))) * (H - T - B);
  const yOf = (r: SweepRow) => (r.sf != null && r.sf > 0 ? y(Math.max(lo, Math.min(hi, r.sf))) : H - B);
  const line = p.rows.map((r, k) => `${k ? 'L' : 'M'}${x(r.massG).toFixed(1)},${yOf(r).toFixed(1)}`).join(' ');
  const yt = y(p.sfTarget);
  return (
    <svg class="sweep-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('sweep.chart')}>
      <rect x={L} y={yt} width={W - L - R} height={Math.max(0, H - B - yt)} class="sweep-weak-zone" />
      <line x1={L} x2={W - R} y1={yt} y2={yt} class="sweep-target" />
      <text x={W - R} y={yt - 3} text-anchor="end" class="sweep-axis">{t('sweep.targetLine', { sf: fmt(p.sfTarget, 1) })}</text>
      <path d={line} class="sweep-line" />
      {p.rows.map((r, k) => (
        <circle key={r.i} cx={x(r.massG)} cy={yOf(r)} r={k === p.pos ? 6 : 4} class={`sweep-pt ${r.weak ? 'weak' : ''} ${k === p.best ? 'best' : ''} ${k === p.pos ? 'sel' : ''}`}
          onClick={() => p.onPick(k)}><title>{`${fmt(r.massG, 1)} g · SF ${r.sf != null ? fmt(r.sf, 1) : '–'}`}</title></circle>
      ))}
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} class="sweep-ax" />
      <line x1={L} x2={L} y1={T} y2={H - B} class="sweep-ax" />
      <text x={L} y={H - 6} class="sweep-axis">{fmt(m0, m0 < 10 ? 1 : 0)} g</text>
      <text x={W - R} y={H - 6} text-anchor="end" class="sweep-axis">{fmt(m1, m1 < 10 ? 1 : 0)} g</text>
      <text x={(L + W - R) / 2} y={H - 6} text-anchor="middle" class="sweep-axis">{t('gen.mass')}</text>
      <text x={4} y={T + 8} class="sweep-axis">SF</text>
    </svg>
  );
}
