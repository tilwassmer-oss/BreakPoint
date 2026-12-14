import type { TopologyResult } from '../core/analysis';
import { fmt, t } from '../i18n';
import { Icon } from './icons';
import { Info } from './Info';

/** Result of a topology optimisation (generative design): figures, history, strength check, STL download. */
export function TopoResultPanel(props: {
  design: TopologyResult;
  /** mode A: share of material asked for */
  target: number;
  mode: 'stiff' | 'light';
  /** mode B: safety factor asked for */
  sfTarget: number;
  /** automatic strength check of the shape (null while not started) */
  check?: { state: 'running' | 'done' | 'error' | 'broken'; sf?: number };
  /** mode B: run again with a stricter target (null: not possible now) */
  onRetarget: (() => void) | null;
  showPart: boolean;
  onShowPart: (on: boolean) => void;
  onStl: () => void;
  on3mf: () => void;
  onBack: () => void;
  /** stage 2: compute the shape (null: the model changed since the optimisation) */
  onVerify: (() => void) | null;
}) {
  const d = props.design;
  const stiff = d.compliance > 0 ? d.compliance0 / d.compliance : 0;
  const kept = d.volumeSolid;
  // the share refers to the design space (larger than the part if it was extended)
  const massFull = d.domainMassG ?? d.massG;
  const massKept = massFull * kept;
  // design space larger than the part (generative design): shares and stiffness refer to the filled design space
  const spaceLarger = massFull > d.massG * 1.01;
  // stiffness per material compared to the full part: > 1 means the material is used better
  const perMat = kept > 0 ? stiff / kept : 0;
  const light = props.mode === 'light';
  const ck = props.check;
  const sfReal = ck?.state === 'done' ? ck.sf ?? 0 : null;
  // the check is the real safety factor; it falls short when the optimisation grid misses thin members or edges
  const short = light && sfReal !== null && sfReal < props.sfTarget * 0.98;
  const sfNew = sfReal ? (props.sfTarget * props.sfTarget) / sfReal : 0;
  // mode B with the robust formulation: the shape is usually safer than asked (its thinner, eroded version meets the target)
  const over = light && sfReal !== null && sfReal > props.sfTarget * 1.5 && !!d.method.robust;
  return (
    <div class="result-panel design-panel">
      <div class="result-head">
        <button class="back with-ic" onClick={props.onBack}><Icon name="back" size={16} />{t('result.back')}</button>
      </div>
      <section>
        <h2>{t('topo.resultTitle')} <span class="beta">Beta</span></h2>
        <p>{light
          ? t('topo.summaryLight', { p: fmt(kept * 100, 0), sf: fmt(props.sfTarget, 1) })
          : t(spaceLarger ? 'topo.summarySpace' : 'topo.summary', { p: fmt(kept * 100, 0), s: fmt(stiff * 100, 0) })}</p>
        <table class="values">
          <tbody>
            <tr><td>{t('topo.kept')}</td><td>{fmt(kept * 100, 0)} %{!light && <span class="muted small"> ({t('topo.target', { p: fmt(props.target * 100, 0) })})</span>}</td></tr>
            <tr class="design-check" data-check={ck?.state ?? 'none'}>
              <td>{t('topo.check')} <Info text={t('topo.checkHelp')} /></td>
              <td>{!ck || ck.state === 'running' ? <span class="muted">{t('topo.checkRunning')}</span>
                : ck.state === 'error' ? <span class="muted">{t('topo.checkFailed')}</span>
                : ck.state === 'broken' ? <b class="bad" data-check-broken>{t('topo.checkBroken')}</b>
                : <b class={short ? 'bad' : ''} data-check-sf={fmt(sfReal ?? 0, 2)}>{fmt(sfReal ?? 0, 2)}</b>}
                {light && <span class="muted small"> ({t('topo.sfGoal', { sf: fmt(props.sfTarget, 1) })})</span>}</td>
            </tr>
            {light && d.sfModel !== undefined && (
              <tr><td>{t('topo.sfModel')} <Info text={t('topo.sfModelHelp')} /></td><td>{fmt(d.sfModel, 2)}</td></tr>
            )}
            <tr><td>{t(spaceLarger ? 'topo.massSpace' : 'topo.mass')}</td><td>{fmt(massFull, massFull < 10 ? 1 : 0)} g → {fmt(massKept, massKept < 10 ? 1 : 0)} g</td></tr>
            <tr><td>{t('topo.stiffness')} <Info text={t('topo.stiffnessHelp')} /></td><td>{fmt(stiff * 100, 0)} %</td></tr>
            <tr><td>{t('topo.efficiency')} <Info text={t('topo.efficiencyHelp')} /></td><td>{fmt(perMat, 2)} ×</td></tr>
            <tr><td>{t('topo.iterations')}</td><td>{d.iterations} {d.converged ? t('topo.converged') : t('topo.notConverged')}</td></tr>
            <tr><td>{t('topo.grid')}</td><td>{d.voxels.toLocaleString()} · {fmt(d.voxelSize, 2)} mm · {fmt(d.seconds, 0)} s</td></tr>
            {d.method.overhang && (
              <tr data-overhang-result><td>{t('topo.overhangResult')}</td><td>{t('topo.overhangDir', { d: `${d.method.overhang.up > 0 ? '+' : '−'}${'XYZ'[d.method.overhang.axis]}` })}</td></tr>
            )}
          </tbody>
        </table>
        {short && (
          <div class="warn design-short" data-design-short>
            <p class="small">{t('topo.short', { sf: fmt(sfReal!, 2), t: fmt(props.sfTarget, 1) })}</p>
            <button class="small" disabled={!props.onRetarget} data-retarget onClick={() => props.onRetarget?.()}>
              {t('topo.retarget', { sf: fmt(sfNew, 2) })}
            </button>
          </div>
        )}
        {over && <p class="muted small" data-design-over>{t('topo.over', { sf: fmt(sfReal!, 1), t: fmt(props.sfTarget, 1) })}</p>}
        {(d.hints ?? []).map((h) => <p key={h} class="warn small">{t(`topo.setup.hint.${h}`)}</p>)}
        {light ? <SfHistory history={d.history} target={props.sfTarget} /> : <History history={d.history} c0={d.compliance0} />}
        <label class="check">
          <input type="checkbox" checked={props.showPart} onChange={(e) => props.onShowPart((e.target as HTMLInputElement).checked)} />
          {t('topo.showPart')}
        </label>
        <button class="primary with-ic" disabled={!props.onVerify} onClick={() => props.onVerify?.()}><Icon name="run" size={16} />{t('topo.verify')}</button>
        <p class="muted small">{t('topo.verifyHelp')}</p>
        <div class="row design-dl">
          <button class="with-ic design-stl" onClick={props.onStl}><Icon name="download" size={16} />{t('topo.stl')}</button>
          <button class="with-ic design-3mf" data-3mf onClick={props.on3mf}><Icon name="download" size={16} />{t('topo.3mf')}</button>
        </div>
        {d.geometry && d.geometry !== 'exact' && <p class="muted small" data-geometry={d.geometry}>{t(`topo.geometry.${d.geometry}`)}</p>}
      </section>
      <section>
        <h3>{t('topo.limitsTitle')}</h3>
        <ul class="small design-notes">
          <li>{t(light ? 'topo.limit1Light' : 'topo.limit1')}</li>
          <li>{t(d.method.overhang ? 'topo.limit2Overhang' : 'topo.limit2')}</li>
          <li>{t('topo.limit3')}</li>
        </ul>
      </section>
    </div>
  );
}

/** relative stiffness (C0 / C) over the iterations */
function History({ history, c0 }: { history: TopologyResult['history']; c0: number }) {
  if (history.length < 2) return null;
  const W = 300, H = 90, P = 6;
  const vals = history.map((h) => (h.c > 0 ? c0 / h.c : 0));
  const hi = Math.max(...vals, 1e-9);
  const x = (i: number) => P + (i / (vals.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / hi) * (H - 2 * P);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <figure class="design-hist">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('topo.history')}>
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} class="axis" />
        <path d={d} class="line" />
      </svg>
      <figcaption class="muted small">{t('topo.history')}</figcaption>
    </figure>
  );
}

/** mode B: safety factor of the optimisation model over the iterations, with the target */
function SfHistory({ history, target }: { history: TopologyResult['history']; target: number }) {
  if (history.length < 2) return null;
  const W = 300, H = 90, P = 6;
  const vals = history.map((h) => Math.min(h.sf ?? 0, 3 * target));
  const hi = Math.max(...vals, 1.5 * target);
  const x = (i: number) => P + (i / (vals.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / hi) * (H - 2 * P);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const vol = history.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${(H - P - h.v * (H - 2 * P)).toFixed(1)}`).join('');
  return (
    <figure class="design-hist">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('topo.historyLight')}>
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} class="axis" />
        <line x1={P} x2={W - P} y1={y(target)} y2={y(target)} class="target" />
        <path d={vol} class="line vol" />
        <path d={d} class="line" />
      </svg>
      <figcaption class="muted small">{t('topo.historyLight')}</figcaption>
    </figure>
  );
}
