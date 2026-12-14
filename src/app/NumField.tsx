/**
 * A number input that lets the user type freely: while it has the focus the text is a draft (empty, "-", "1,", "-0."
 * are all fine) and the value is only taken over on Enter or when the field is left; an unparsable draft goes back
 * to the last value. A plain <input type="number"> with a controlled value rewrites the text on every render, so a
 * minus or an emptied field could not be typed (the user's report). Comma or point as the decimal mark; ↑/↓ step.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

/** the number in a draft, or null when it is not one ("" "-" "." "1e" …); comma as decimal mark */
export function parseNum(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** the value of a committed draft: parsed and clamped; null keeps the old value (or empties an optional field) */
export function commitNum(s: string, o: { min?: number; max?: number; optional?: boolean }): { ok: boolean; value: number | null } {
  if (o.optional && s.trim() === '') return { ok: true, value: null };
  const v = parseNum(s);
  if (v === null) return { ok: false, value: null };
  return { ok: true, value: Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v)) };
}

/** shown text of a value (at most `digits` decimals, no trailing zeros) */
export function showNum(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return '';
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

export function NumField(p: {
  value: number | null;
  onCommit: (v: number) => void;
  /** an empty field means "automatic": onClear is called */
  onClear?: () => void;
  /** take every valid draft over while typing (cheap values such as a diameter: a click into the 3D view does not
   *  take the focus from the field, so it would still use the old value); the text is not rewritten meanwhile */
  live?: boolean;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  disabled?: boolean;
  placeholder?: string;
  class?: string;
  style?: string | Record<string, string>;
  'aria-label'?: string;
  title?: string;
  [data: `data-${string}`]: string | number | boolean | undefined;
}) {
  const { value, onCommit, onClear, min, max, step = 1, digits = 2, live, class: cls, ...rest } = p;
  const shown = showNum(value, digits);
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  // the value changed from outside while the field is not being edited: nothing to do (the draft is null)
  useEffect(() => { if (draft !== null && document.activeElement !== ref.current) setDraft(null); }, [value]);
  const commit = (s: string) => {
    const r = commitNum(s, { min, max, optional: !!onClear });
    setDraft(null);
    if (!r.ok) return;
    if (r.value === null) { if (value !== null) onClear?.(); return; }
    if (r.value !== value) onCommit(r.value);
  };
  return (
    <input {...rest} class={cls ? `num-field ${cls}` : 'num-field'} ref={ref} type="text" inputMode="decimal" autoComplete="off" spellcheck={false}
      value={draft ?? shown}
      onFocus={(e) => setDraft((e.target as HTMLInputElement).value)}
      onInput={(e) => {
        const txt = (e.target as HTMLInputElement).value;
        setDraft(txt);
        if (live) {
          const r = commitNum(txt, { min, max });
          if (r.ok && r.value !== null && r.value !== value) onCommit(r.value);
        }
      }}
      onBlur={(e) => commit((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => {
        const el = e.target as HTMLInputElement;
        // Enter leaves the field; the blur commits (once)
        if (e.key === 'Enter') el.blur();
        else if (e.key === 'Escape') { el.value = shown; setDraft(null); el.blur(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const v = parseNum(el.value) ?? value ?? 0;
          const nv = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v + (e.key === 'ArrowUp' ? step : -step)));
          setDraft(showNum(nv, digits));
          onCommit(nv);
        }
      }} />
  );
}
