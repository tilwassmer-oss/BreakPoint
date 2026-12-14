/** The free-typing number field: what a draft means and what a commit takes over (the user's report: no minus, no empty field). */
import { describe, expect, it } from 'vitest';
import { commitNum, parseNum, showNum } from '../src/app/NumField';

describe('NumField drafts', () => {
  it('reads numbers with point or comma, signs and exponents', () => {
    expect(parseNum('12')).toBe(12);
    expect(parseNum('-3.5')).toBe(-3.5);
    expect(parseNum('-3,5')).toBe(-3.5);
    expect(parseNum(' +.5 ')).toBe(0.5);
    expect(parseNum('1.')).toBe(1);
    expect(parseNum('2e3')).toBe(2000);
  });
  it('treats half-typed drafts as no number (they stay in the field)', () => {
    for (const s of ['', '-', '+', '.', '-.', '1e', '1-', 'abc', '1,2,3', '--1']) expect(parseNum(s)).toBeNull();
  });
  it('commits clamped, keeps the old value on junk, empties an optional field', () => {
    expect(commitNum('-20', { min: 0 })).toEqual({ ok: true, value: 0 });
    expect(commitNum('500', { max: 90 })).toEqual({ ok: true, value: 90 });
    expect(commitNum('-20', {})).toEqual({ ok: true, value: -20 });
    expect(commitNum('-', {}).ok).toBe(false);
    expect(commitNum('', {}).ok).toBe(false);
    expect(commitNum('  ', { optional: true })).toEqual({ ok: true, value: null });
  });
  it('shows at most the given decimals', () => {
    expect(showNum(1 / 3)).toBe('0.33');
    expect(showNum(2.5, 0)).toBe('3');
    expect(showNum(-0.1 + 0.3, 4)).toBe('0.2');
    expect(showNum(null)).toBe('');
  });
});
