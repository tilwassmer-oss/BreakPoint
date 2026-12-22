/**
 * Step 1 of a generative design from nothing: the connectors (bolt eyes, mounting pads, imported pieces) are the
 * only geometry. Supports and loads go on their faces, they stay solid, and the new shape grows in the space around
 * them. Every change rebuilds the model (and drops the supports and loads, which belong to its faces).
 */
import { overlappingConnectors, type Connector } from '../core/gen/connectors';
import type { Vec3 } from '../core/mesh';
import { t } from '../i18n';
import { Info } from './Info';
import { Icon } from './icons';
import { NumField } from './NumField';

const AX = ['X', 'Y', 'Z'] as const;
/** rotation that turns the eye's local y axis into the axis d */
const AXIS_ROT: Vec3[] = [[0, 0, -Math.PI / 2], [0, 0, 0], [Math.PI / 2, 0, 0]];

/** axis of an eye (nearest to its rotated local y axis) */
export function eyeAxis(rot: Vec3): 0 | 1 | 2 {
  const [a, , c] = rot;
  // R·(0,1,0) for R = Rx(a)·Ry(b)·Rz(c): (−cb·sc, ca·cc − sa·sb·sc, sa·cc + ca·sb·sc)
  const b = rot[1];
  const v = [-Math.cos(b) * Math.sin(c), Math.cos(a) * Math.cos(c) - Math.sin(a) * Math.sin(b) * Math.sin(c), Math.sin(a) * Math.cos(c) + Math.cos(a) * Math.sin(b) * Math.sin(c)];
  const d = [0, 1, 2].reduce((best, k) => (Math.abs(v[k]) > Math.abs(v[best]) ? k : best), 0);
  return d as 0 | 1 | 2;
}

/** the bracket of the tests: two eyes on the wall side, one eye for the load (mm) */
export function exampleConnectors(): Connector[] {
  const eye = (x: number, z: number): Connector => ({ kind: 'eye', center: [x, 0, z], rot: [0, 0, 0], radius: 8, bore: 4, length: 10 });
  return [eye(0, 20), eye(0, -20), eye(70, 0)];
}

function NumIn(p: { label: string; value: number; min?: number; onSet: (v: number) => void; disabled: boolean; data?: string }) {
  return (
    <label class="conn-num">
      <span>{p.label}</span>
      <NumField value={p.value} min={p.min} disabled={p.disabled} data-conn-field={p.data} onCommit={p.onSet} />
    </label>
  );
}

export function ConnectorEditor(p: {
  list: Connector[];
  onChange: (list: Connector[]) => void;
  onImport: () => void;
  /** the clevis bracket example (connectors, keep-free space, supports and loads) */
  onClevis: () => void;
  /** leave the design from nothing (import a part instead) */
  onLeave: () => void;
  disabled: boolean;
}) {
  const { list } = p;
  const set = (i: number, c: Connector) => p.onChange(list.map((x, j) => (j === i ? c : x)));
  /** a new connector next to the others (so it does not overlap them) */
  const nextPos = (): Vec3 => {
    if (!list.length) return [0, 0, 0];
    let x = -Infinity;
    for (const c of list) {
      const cx = c.kind === 'mesh' ? c.offset[0] : c.center[0];
      x = Math.max(x, cx);
    }
    return [x + 40, 0, 0];
  };
  const overlaps = overlappingConnectors(list);
  return (
    <div class="conn-editor">
      <p class="muted small">{t('conn.intro')}</p>
      <div class="row gd-row">
        <button class="small" disabled={p.disabled} data-conn-add="eye"
          onClick={() => p.onChange([...list, { kind: 'eye', center: nextPos(), rot: [0, 0, 0], radius: 8, bore: 4, length: 10 }])}>
          {t('conn.addEye')}
        </button>
        <button class="small" disabled={p.disabled} data-conn-add="pad"
          onClick={() => p.onChange([...list, { kind: 'pad', center: nextPos(), rot: [0, 0, 0], size: [20, 5, 20] }])}>
          {t('conn.addPad')}
        </button>
        <button class="small" disabled={p.disabled} data-conn-add="mesh" onClick={p.onImport}>{t('conn.addMesh')}</button>
      </div>
      {list.length === 0 && (
        <>
          <button class="link" data-conn-example="clevis" disabled={p.disabled} onClick={p.onClevis}>{t('conn.exampleClevis')}</button>
          <button class="link" data-conn-example="eyes" disabled={p.disabled} onClick={() => p.onChange(exampleConnectors())}>{t('conn.example')}</button>
        </>
      )}
      <ul class="conn-list">
        {list.map((c, i) => (
          <li key={i} data-conn={i}>
            <div class="row between">
              <strong>{c.kind === 'eye' ? t(c.bore > 0 ? 'conn.eye' : 'conn.boss', { n: i + 1 }) : c.kind === 'pad' ? t('conn.pad', { n: i + 1 }) : `${i + 1}. ${c.name}`}</strong>
              <button class="icon" title={t('topo.setup.remove')} aria-label={t('topo.setup.remove')} disabled={p.disabled}
                onClick={() => p.onChange(list.filter((_, j) => j !== i))}><Icon name="close" size={15} /></button>
            </div>
            <div class="conn-grid">
              {AX.map((a, d) => {
                const pos = c.kind === 'mesh' ? c.offset : c.center;
                return (
                  <NumIn key={a} label={c.kind === 'mesh' ? t('conn.shift', { a }) : a} value={pos[d]} disabled={p.disabled} data={`pos${a}`}
                    onSet={(v) => {
                      const q = pos.slice() as Vec3;
                      q[d] = v;
                      set(i, c.kind === 'mesh' ? { ...c, offset: q } : { ...c, center: q });
                    }} />
                );
              })}
            </div>
            {c.kind === 'eye' && (
              <div class="conn-grid">
                <NumIn label={t('conn.dOuter')} value={c.radius * 2} min={1} disabled={p.disabled} data="dOuter"
                  onSet={(v) => set(i, { ...c, radius: v / 2, bore: Math.min(c.bore, v / 2 * 0.9) })} />
                <NumIn label={t('conn.dBore')} value={c.bore * 2} min={0} disabled={p.disabled} data="dBore"
                  onSet={(v) => set(i, { ...c, bore: Math.min(v / 2, c.radius * 0.9) })} />
                <NumIn label={t('conn.length')} value={c.length} min={0.5} disabled={p.disabled} data="length" onSet={(v) => set(i, { ...c, length: v })} />
                <label class="conn-num">
                  <span>{t('conn.axis')}</span>
                  <select value={eyeAxis(c.rot)} disabled={p.disabled} data-conn-field="axis"
                    onChange={(e) => set(i, { ...c, rot: AXIS_ROT[+(e.target as HTMLSelectElement).value] })}>
                    {AX.map((a, d) => <option key={a} value={d}>{a}</option>)}
                  </select>
                </label>
              </div>
            )}
            {c.kind === 'pad' && (
              <div class="conn-grid">
                {AX.map((a, d) => (
                  <NumIn key={a} label={t('conn.size', { a })} value={c.size[d]} min={0.5} disabled={p.disabled} data={`size${a}`}
                    onSet={(v) => { const s = c.size.slice() as Vec3; s[d] = v; set(i, { ...c, size: s }); }} />
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {overlaps.length > 0 && (
        <p class="warn" data-conn-overlap>{t('conn.overlap', { list: overlaps.map(([a, b]) => `${a + 1}–${b + 1}`).join(', ') })}</p>
      )}
      {list.length > 0 && <small class="muted">{t('conn.next')} <Info text={t('conn.help')} /></small>}
      <button class="link small" disabled={p.disabled} data-conn-leave onClick={p.onLeave}>{t('conn.leave')}</button>
    </div>
  );
}
