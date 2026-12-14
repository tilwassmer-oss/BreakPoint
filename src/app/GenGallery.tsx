/**
 * Gallery of the generative design: a scatter of mass against the checked safety factor with the Pareto front, and
 * one card per proposal. Nearly identical shapes (IoU of the solid regions ≥ threshold, gen/cluster.ts) are grouped:
 * the gallery shows one representative per group, the others on request. A click opens the proposal like a single
 * topology optimisation.
 */
import { useState } from 'preact/hooks';
import { continueFrom, paretoFront, type VariantParams } from '../core/gen/variants';
import { fmt, t } from '../i18n';
import { Icon } from './icons';
import { Info } from './Info';
import { NumField } from './NumField';

export interface GenCard {
  params: VariantParams;
  materialName: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  thumb?: string;
  massG?: number;
  /** stiffness relative to the full part */
  stiff?: number;
  /** safety factor of the automatic check (null: check not possible) */
  sf?: number | null;
  /** the shape is not one piece that joins supports and loads (no safety factor) */
  broken?: boolean;
  /** hints of the run (e.g. a mirror plane that did not fit) */
  hints?: string[];
  iterations?: number;
  seconds?: number;
  /** volume series: peak stress per compression ratio (MPa; the safety factor of any material follows from it) */
  peak?: number[];
}

type SortKey = 'mass' | 'sf' | 'stiff';

export function GenGallery(p: {
  cards: GenCard[];
  selected: number;
  onSelect: (i: number) => void;
  onOpen: (i: number) => void;
  onBack: () => void;
  /** run the variants still queued (after a cancel) */
  onResume: (() => void) | null;
  /** shape groups of the finished proposals (null: fewer than two) */
  groups?: { group: number[]; leaders: number[]; iou: number[][]; threshold: number } | null;
  /** add proposals that start from proposal i ("Von hier weiter", "Fein nachrechnen") and run them */
  onContinue: ((add: VariantParams[]) => void) | null;
}) {
  const [sfMin, setSfMin] = useState(0);
  const [frontOnly, setFrontOnly] = useState(false);
  const [cmp, setCmp] = useState<number[]>([]);
  const [contValue, setContValue] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>('mass');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number[]>([]);
  const g = p.groups;
  const members = (i: number) => (g && g.group[i] >= 0 ? p.cards.map((_, j) => j).filter((j) => j !== i && g.group[j] === g.group[i]) : []);
  /** shown: all, or the group leaders (+ members of opened groups) and the proposals without a shape */
  const grouped = (i: number) => all || !g || g.group[i] < 0 || g.leaders.includes(i) || open.includes(g.group[i]);
  /** filters: checked safety factor at least sfMin, only the best compromises */
  const passes = (i: number) => {
    const c = p.cards[i];
    if (c.state !== 'done') return sfMin === 0 && !frontOnly;
    return (sfMin === 0 || (c.sf ?? 0) >= sfMin) && (!frontOnly || front[i]);
  };
  const shown = (i: number) => grouped(i) && passes(i);
  const done = p.cards.map((c, i) => ({ c, i })).filter((x) => x.c.state === 'done');
  const front = paretoFront(p.cards.map((c) => ({ mass: c.state === 'done' ? c.massG ?? Infinity : Infinity, sf: c.state === 'done' ? c.sf ?? null : null })));
  const order = [...p.cards.map((c, i) => ({ c, i }))].sort((a, b) => {
    const val = (x: GenCard) => (sort === 'mass' ? x.massG ?? Infinity : sort === 'sf' ? -(x.sf ?? -Infinity) : -(x.stiff ?? -Infinity));
    return val(a.c) - val(b.c);
  });
  const queued = p.cards.filter((c) => c.state === 'queued').length;
  const sel = p.cards[p.selected];
  const selDone = !!sel && sel.state === 'done';
  const hasFine = (i: number) => p.cards.some((c) => c.params.fine && c.params.from === i);
  const cont = (patch: Partial<VariantParams>) => {
    if (!p.onContinue || !selDone) return;
    p.onContinue([continueFrom(sel.params, p.selected, patch)]);
  };
  const paramText = (c: GenCard) => [
    c.params.mode === 'stiff'
      ? c.params.massG !== undefined ? t('gen.pMass', { g: fmt(c.params.massG, c.params.massG < 10 ? 1 : 0) }) : t('gen.pVolume', { p: fmt(c.params.value * 100, 0) })
      : t('gen.pSf', { sf: fmt(c.params.value, 1) }),
    c.params.rMin === null ? t('gen.pRminAuto') : t('gen.pRmin', { r: fmt(c.params.rMin, 1) }),
    c.materialName,
  ].join(' · ');
  /** how the proposal's shape was varied */
  const varyTags = (c: GenCard) => {
    const v = c.params, out: string[] = [];
    if (v.from != null) out.push(t('gen.tag.from', { n: v.from + 1 }));
    else if (v.seed != null) out.push(t('gen.tag.seed'));
    if (v.symmetry) out.push(v.symmetry.some(Boolean) ? t('gen.tag.sym', { p: v.symmetry.map((on, d) => (on ? 'xyz'[d] : '')).join('') }) : t('gen.tag.symNone'));
    if (c.hints?.includes('symDropped')) out.push(t('gen.tag.symDropped'));
    if (v.space) out.push(t(`gen.tag.space.${v.space}`));
    if (v.weights) out.push(t('gen.tag.w', { w: v.weights.map((w) => fmt(w, 2)).join(' / ') }));
    if (v.similar) out.push(t('gen.tag.similar'));
    if (v.fine) out.push(t('gen.tag.fine'));
    else if (v.coarse) out.push(t('gen.tag.coarse'));
    if (v.overhang) out.push(t('gen.tag.overhang'));
    return out;
  };
  return (
    <div class="result-panel study-panel">
      <div class="result-head">
        <button class="back with-ic" onClick={p.onBack}><Icon name="back" size={16} />{t('result.back')}</button>
      </div>
      <section>
        <h2>{t('gen.title')} <span class="beta">Beta</span> <Info text={t('gen.help')} /></h2>
        <p class="small">{t('gen.summary', { n: done.length, m: p.cards.length, f: front.filter(Boolean).length })}</p>
        {g && (
          <p class="small" data-gen-groups={g.leaders.length}>
            {t('gen.groups', { g: g.leaders.length, p: fmt(g.threshold * 100, 0) })}{' '}
            {g.leaders.length < done.length && (
              <button class="link" data-gen-all onClick={() => setAll(!all)}>{all ? t('gen.showGroups') : t('gen.showAll')}</button>
            )}
          </p>
        )}
        {queued > 0 && p.onResume && (
          <p class="small">{t('gen.queued', { n: queued })} <button class="link" data-study-resume onClick={p.onResume}>{t('gen.resume')}</button></p>
        )}
        <Scatter cards={p.cards} front={front} selected={p.selected} onSelect={p.onSelect} />
        {selDone && p.onContinue && (
          <div class="gen-act" data-gen-act={p.selected}>
            <span class="small"><b class="gen-no">#{p.selected + 1}</b> {t('gen.actTitle')}</span>
            <div class="row">
              <button class="small" onClick={() => p.onOpen(p.selected)}>{t('gen.actOpen')}</button>
              {sel.params.coarse && !hasFine(p.selected) && (
                <button class="small" data-gen-fine onClick={() => cont({ fine: true })}>{t('gen.actFine')}</button>
              )}
              <button class="small" data-gen-continue onClick={() => setContValue(contValue === null ? sel.params.massG ?? sel.params.value : null)}>{t('gen.actContinue')}</button>
            </div>
            {contValue !== null && (
              <div class="gen-cont">
                {sel.params.massG !== undefined ? (
                  <label class="gd-inline small">{t('gen.contMass')}
                    <NumField data-gen-cont-value min={0.1} digits={1} value={contValue} onCommit={setContValue} /> g
                  </label>
                ) : (
                  <label class="gd-inline small">{sel.params.mode === 'stiff' ? t('gen.contVolume') : t('gen.contSf')}
                    <NumField data-gen-cont-value min={sel.params.mode === 'stiff' ? 5 : 1} max={sel.params.mode === 'stiff' ? 90 : 10}
                      step={sel.params.mode === 'stiff' ? 1 : 0.1}
                      value={sel.params.mode === 'stiff' ? Math.round(contValue * 100) : contValue}
                      onCommit={(v) => setContValue(sel.params.mode === 'stiff' ? v / 100 : v)} />
                    {sel.params.mode === 'stiff' ? ' %' : ''}
                  </label>
                )}
                <button class="small primary" data-gen-cont-run
                  onClick={() => { cont(sel.params.massG !== undefined ? { massG: contValue } : { value: contValue }); setContValue(null); }}>{t('gen.contRun')}</button>
                <small class="muted">{t('gen.contHelp')}</small>
              </div>
            )}
          </div>
        )}
        <div class="gen-filter">
          <span class="muted small">{t('gen.filterSf')}</span>
          <div class="seg" role="group" aria-label={t('gen.filterSf')}>
            {[0, 1.5, 2, 3].map((v) => (
              <button key={v} class={sfMin === v ? 'on' : ''} aria-pressed={sfMin === v} data-gen-sfmin={v} onClick={() => setSfMin(v)}>
                {v === 0 ? t('gen.filterAll') : `≥ ${fmt(v, v % 1 ? 1 : 0)}`}
              </button>
            ))}
          </div>
          <label class="check small"><input type="checkbox" checked={frontOnly} data-gen-front onChange={() => setFrontOnly(!frontOnly)} />{t('gen.filterFront')}</label>
        </div>
        {cmp.length >= 2 && (
          <Compare cards={p.cards} idx={cmp} iou={g?.iou ?? null} tags={(i) => varyTags(p.cards[i])} onClear={() => setCmp([])} onOpen={p.onOpen} />
        )}
        <div class="study-sort">
          <span class="muted small">{t('gen.sort')}</span>
          <div class="seg" role="group" aria-label={t('gen.sort')}>
            {(['mass', 'sf', 'stiff'] as SortKey[]).map((k) => (
              <button key={k} class={sort === k ? 'on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)}>{t(`gen.sort.${k}`)}</button>
            ))}
          </div>
        </div>
        <ul class="study-cards">
          {order.filter(({ i }) => shown(i)).map(({ c, i }) => (
            <li key={i} class={`study-card ${i === p.selected ? 'sel' : ''} ${front[i] ? 'pareto' : ''} ${c.state} ${g && g.group[i] >= 0 && !g.leaders.includes(i) ? 'member' : ''}`} data-study-card={i}
              data-group={g ? g.group[i] : undefined} data-mass={c.massG != null ? c.massG.toFixed(2) : undefined}
              onMouseEnter={() => c.state === 'done' && p.onSelect(i)}>
              <button class="study-card-btn" disabled={c.state !== 'done'} onClick={() => p.onOpen(i)}>
                {c.thumb ? <img src={c.thumb} alt="" width={96} height={96} /> : <span class="study-thumb-empty">{t(`gen.state.${c.state}`)}</span>}
                <span class="study-card-body">
                  <span class="study-card-params small"><b class="gen-no">#{i + 1}</b> {paramText(c)}</span>
                  {c.state === 'done' ? (
                    <span class="study-card-figs">
                      <span><b>{fmt(c.massG ?? 0, (c.massG ?? 0) < 10 ? 1 : 0)} g</b><small>{t('gen.mass')}</small></span>
                      <span>{c.broken ? <b class="bad" data-card-broken title={t('gen.brokenHelp')}>{t('gen.broken')}</b>
                        : <b class={c.sf != null && c.params.mode === 'light' && c.sf < c.params.value * 0.98 ? 'bad' : ''}>{c.sf != null ? fmt(c.sf, 2) : '–'}</b>}<small>{t('gen.sf')}</small></span>
                      <span><b>{fmt((c.stiff ?? 0) * 100, 0)} %</b><small>{t('gen.stiff')}</small></span>
                    </span>
                  ) : <span class="muted small">{t(`gen.state.${c.state}`)}</span>}
                  {varyTags(c).length > 0 && <span class="gen-tags small muted">{varyTags(c).join(' · ')}</span>}
                  {front[i] && <span class="study-badge">{t('gen.pareto')}</span>}
                </span>
              </button>
              {c.state === 'done' && (
                <label class="check small gen-cmp">
                  <input type="checkbox" data-gen-cmp={i} checked={cmp.includes(i)} disabled={!cmp.includes(i) && cmp.length >= 3}
                    onChange={() => setCmp(cmp.includes(i) ? cmp.filter((x) => x !== i) : [...cmp, i])} />
                  {t('gen.compare')}
                </label>
              )}
              {!all && g && g.leaders.includes(i) && members(i).length > 0 && (
                <button class="link small gen-similar" data-gen-similar={i}
                  onClick={() => setOpen(open.includes(g.group[i]) ? open.filter((x) => x !== g.group[i]) : [...open, g.group[i]])}>
                  {open.includes(g.group[i]) ? t('gen.similarHide') : t('gen.similarN', { n: members(i).length })}
                </button>
              )}
            </li>
          ))}
        </ul>
        {order.every(({ i }) => !shown(i)) && <p class="muted small">{t('gen.filterNone')}</p>}
        <p class="muted small">{t('gen.openHint')}</p>
      </section>
    </div>
  );
}

/** two or three proposals side by side: picture, numbers, how they were varied and how much their shapes overlap */
function Compare(p: { cards: GenCard[]; idx: number[]; iou: number[][] | null; tags: (i: number) => string[]; onClear: () => void; onOpen: (i: number) => void }) {
  const cs = p.idx.map((i) => ({ i, c: p.cards[i] }));
  const best = (f: (c: GenCard) => number, hi: boolean) => {
    const v = cs.map((x) => f(x.c));
    return hi ? Math.max(...v) : Math.min(...v);
  };
  const row = (label: string, f: (c: GenCard) => number, text: (c: GenCard) => string, hi: boolean) => {
    const b = best(f, hi);
    return (
      <tr>
        <th>{label}</th>
        {cs.map(({ i, c }) => <td key={i} class={f(c) === b ? 'best' : ''}>{text(c)}</td>)}
      </tr>
    );
  };
  return (
    <div class="gen-compare" data-gen-compare={p.idx.length}>
      <div class="row gen-compare-head">
        <strong class="small">{t('gen.compareTitle')}</strong>
        <button class="link small" onClick={p.onClear}>{t('gen.compareClear')}</button>
      </div>
      <table class="small">
        <thead>
          <tr><th />{cs.map(({ i, c }) => (
            <th key={i}><button class="gen-compare-pic" onClick={() => p.onOpen(i)} title={t('gen.actOpen')}>
              {c.thumb ? <img src={c.thumb} alt="" width={84} height={84} /> : null}<span class="gen-no">#{i + 1}</span>
            </button></th>
          ))}</tr>
        </thead>
        <tbody>
          {row(t('gen.mass'), (c) => c.massG ?? Infinity, (c) => `${fmt(c.massG ?? 0, (c.massG ?? 0) < 10 ? 1 : 0)} g`, false)}
          {row(t('gen.sf'), (c) => c.sf ?? -1, (c) => (c.broken ? t('gen.broken') : c.sf != null ? fmt(c.sf, 2) : '–'), true)}
          {row(t('gen.stiff'), (c) => c.stiff ?? 0, (c) => `${fmt((c.stiff ?? 0) * 100, 0)} %`, true)}
          {row(t('gen.stiffPerMass'), (c) => (c.stiff ?? 0) / Math.max(1e-9, c.massG ?? Infinity), (c) => fmt(((c.stiff ?? 0) * 100) / Math.max(1e-9, c.massG ?? Infinity), 1), true)}
          <tr><th>{t('gen.varied')}</th>{cs.map(({ i }) => <td key={i} class="muted">{p.tags(i).join(', ') || '–'}</td>)}</tr>
          <tr><th>{t('gen.time')}</th>{cs.map(({ i, c }) => <td key={i}>{c.seconds != null ? `${Math.round(c.seconds)} s` : '–'}</td>)}</tr>
        </tbody>
      </table>
      {p.iou && (
        <p class="small muted" data-gen-iou>
          {t('gen.overlap')}{' '}
          {cs.flatMap((a, k) => cs.slice(k + 1).map((b) => `#${a.i + 1}↔#${b.i + 1}: ${fmt(p.iou![a.i][b.i] * 100, 0)} %`)).join(' · ')}
        </p>
      )}
    </div>
  );
}

/** mass (x) against checked safety factor (y); the Pareto front joined by a line */
function Scatter(p: { cards: GenCard[]; front: boolean[]; selected: number; onSelect: (i: number) => void }) {
  const pts = p.cards.map((c, i) => ({ c, i })).filter((x) => x.c.state === 'done' && x.c.sf != null && x.c.massG != null);
  if (pts.length < 1) return null;
  const W = 300, H = 170, L = 34, B = 24, T = 8, R = 8;
  const ms = pts.map((x) => x.c.massG!), ss = pts.map((x) => x.c.sf!);
  const m0 = Math.min(...ms), m1 = Math.max(...ms), s0 = Math.min(...ss, 0), s1 = Math.max(...ss) * 1.1 || 1;
  const pad = (m1 - m0) * 0.08 || m0 * 0.1 || 1;
  const x = (m: number) => L + ((m - (m0 - pad)) / (m1 - m0 + 2 * pad)) * (W - L - R);
  const y = (s: number) => H - B - ((s - s0) / (s1 - s0)) * (H - B - T);
  const fr = pts.filter((q) => p.front[q.i]).sort((a, b) => a.c.massG! - b.c.massG!);
  return (
    <figure class="study-scatter">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('gen.scatter')}>
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} class="axis" />
        <line x1={L} x2={L} y1={T} y2={H - B} class="axis" />
        <text x={(L + W - R) / 2} y={H - 6} class="lbl" text-anchor="middle">{t('gen.axisMass')}</text>
        <text x={10} y={(T + H - B) / 2} class="lbl" text-anchor="middle" transform={`rotate(-90 10 ${(T + H - B) / 2})`}>{t('gen.axisSf')}</text>
        <text x={L - 4} y={y(s1) + 4} class="tick" text-anchor="end">{fmt(s1, 1)}</text>
        <text x={L - 4} y={y(s0)} class="tick" text-anchor="end">{fmt(s0, 1)}</text>
        <text x={x(m0)} y={H - B + 12} class="tick" text-anchor="middle">{fmt(m0, m0 < 10 ? 1 : 0)}</text>
        {m1 > m0 && <text x={x(m1)} y={H - B + 12} class="tick" text-anchor="middle">{fmt(m1, m1 < 10 ? 1 : 0)} g</text>}
        {fr.length > 1 && <path class="front" d={fr.map((q, k) => `${k ? 'L' : 'M'}${x(q.c.massG!).toFixed(1)},${y(q.c.sf!).toFixed(1)}`).join('')} />}
        {pts.map((q) => (
          <circle key={q.i} cx={x(q.c.massG!)} cy={y(q.c.sf!)} r={q.i === p.selected ? 6 : 4.5}
            class={`pt ${p.front[q.i] ? 'pareto' : ''} ${q.i === p.selected ? 'sel' : ''}`} data-study-pt={q.i}
            onClick={() => p.onSelect(q.i)} />
        ))}
      </svg>
      <figcaption class="muted small">{t('gen.scatterCap')}</figcaption>
    </figure>
  );
}
