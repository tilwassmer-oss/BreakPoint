/**
 * Gallery of the generative design: a scatter of mass against the checked safety factor with the Pareto front, and
 * one card per variant. A click opens the variant like a single topology optimisation.
 */
import { useState } from 'preact/hooks';
import { paretoFront, type VariantParams } from '../core/gen/variants';
import { fmt, t } from '../i18n';
import { Icon } from './icons';
import { Info } from './Info';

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
  iterations?: number;
  seconds?: number;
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
}) {
  const [sort, setSort] = useState<SortKey>('mass');
  const done = p.cards.map((c, i) => ({ c, i })).filter((x) => x.c.state === 'done');
  const front = paretoFront(p.cards.map((c) => ({ mass: c.state === 'done' ? c.massG ?? Infinity : Infinity, sf: c.state === 'done' ? c.sf ?? null : null })));
  const order = [...p.cards.map((c, i) => ({ c, i }))].sort((a, b) => {
    const val = (x: GenCard) => (sort === 'mass' ? x.massG ?? Infinity : sort === 'sf' ? -(x.sf ?? -Infinity) : -(x.stiff ?? -Infinity));
    return val(a.c) - val(b.c);
  });
  const queued = p.cards.filter((c) => c.state === 'queued').length;
  const paramText = (c: GenCard) => [
    c.params.mode === 'stiff' ? t('gen.pVolume', { p: fmt(c.params.value * 100, 0) }) : t('gen.pSf', { sf: fmt(c.params.value, 1) }),
    c.params.rMin === null ? t('gen.pRminAuto') : t('gen.pRmin', { r: fmt(c.params.rMin, 1) }),
    c.materialName,
  ].join(' · ');
  return (
    <div class="result-panel study-panel">
      <div class="result-head">
        <button class="back with-ic" onClick={p.onBack}><Icon name="back" size={16} />{t('result.back')}</button>
      </div>
      <section>
        <h2>{t('gen.title')} <span class="beta">Beta</span> <Info text={t('gen.help')} /></h2>
        <p class="small">{t('gen.summary', { n: done.length, m: p.cards.length, f: front.filter(Boolean).length })}</p>
        {queued > 0 && p.onResume && (
          <p class="small">{t('gen.queued', { n: queued })} <button class="link" data-study-resume onClick={p.onResume}>{t('gen.resume')}</button></p>
        )}
        <Scatter cards={p.cards} front={front} selected={p.selected} onSelect={p.onSelect} />
        <div class="study-sort">
          <span class="muted small">{t('gen.sort')}</span>
          <div class="seg" role="group" aria-label={t('gen.sort')}>
            {(['mass', 'sf', 'stiff'] as SortKey[]).map((k) => (
              <button key={k} class={sort === k ? 'on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)}>{t(`gen.sort.${k}`)}</button>
            ))}
          </div>
        </div>
        <ul class="study-cards">
          {order.map(({ c, i }) => (
            <li key={i} class={`study-card ${i === p.selected ? 'sel' : ''} ${front[i] ? 'pareto' : ''} ${c.state}`} data-study-card={i}
              onMouseEnter={() => c.state === 'done' && p.onSelect(i)}>
              <button class="study-card-btn" disabled={c.state !== 'done'} onClick={() => p.onOpen(i)}>
                {c.thumb ? <img src={c.thumb} alt="" width={96} height={96} /> : <span class="study-thumb-empty">{t(`gen.state.${c.state}`)}</span>}
                <span class="study-card-body">
                  <span class="study-card-params small">{paramText(c)}</span>
                  {c.state === 'done' ? (
                    <span class="study-card-figs">
                      <span><b>{fmt(c.massG ?? 0, (c.massG ?? 0) < 10 ? 1 : 0)} g</b><small>{t('gen.mass')}</small></span>
                      <span><b class={c.sf != null && c.params.mode === 'light' && c.sf < c.params.value * 0.98 ? 'bad' : ''}>{c.sf != null ? fmt(c.sf, 2) : '–'}</b><small>{t('gen.sf')}</small></span>
                      <span><b>{fmt((c.stiff ?? 0) * 100, 0)} %</b><small>{t('gen.stiff')}</small></span>
                    </span>
                  ) : <span class="muted small">{t(`gen.state.${c.state}`)}</span>}
                  {front[i] && <span class="study-badge">{t('gen.pareto')}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p class="muted small">{t('gen.openHint')}</p>
      </section>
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
