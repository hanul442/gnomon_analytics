// 숫자 직접 넣는 칸. 입력 중엔 글자 그대로 두고, 숫자로 읽히면 바로 반영해요(scale: 화면 값 × scale = 저장 값).
import { useEffect, useState } from 'react';

export function Num({ label, value, onChange, unit, min, max, step, scale = 1, wide, hint }: {
  label?: string; value: number; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number; scale?: number; wide?: boolean; hint?: string;
}) {
  const shown = Math.round((value / scale) * 10000) / 10000;
  const [text, setText] = useState(String(shown));
  useEffect(() => { if (Number(text) !== shown) setText(String(shown)); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (s: string) => {
    setText(s);
    const v = Number(s);
    if (s.trim() === '' || !Number.isFinite(v)) return;
    if (min !== undefined && v < min) return;
    if (max !== undefined && v > max) return;
    onChange(v * scale);
  };
  return (
    <label className={`num${wide ? ' wide' : ''}`} title={hint}>
      {label && <span className="num-l">{label}</span>}
      <span className="num-box">
        <input type="number" inputMode="decimal" value={text} min={min} max={max} step={step ?? 'any'} onChange={(e) => commit(e.target.value)} onBlur={() => setText(String(shown))} />
        {unit && <span className="num-u">{unit}</span>}
      </span>
    </label>
  );
}

/** 몇 개 중 하나 고르기 버튼 줄. */
export function Seg<T extends string | number | boolean>({ value, options, onChange, small }: { value: T; options: [T, string][]; onChange: (v: T) => void; small?: boolean }) {
  return (
    <div className={`seg${small ? ' small' : ''}`} role="group">
      {options.map(([v, l]) => <button key={String(v)} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}
