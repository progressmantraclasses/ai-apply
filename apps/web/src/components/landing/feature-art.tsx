import React, { type ReactNode } from 'react';

/**
 * One small drawing per feature. Classes: s = outline, p = paper, f = filled grey, g/gs = green fill/stroke,
 * y/ys = amber fill/stroke, i = ink fill. Motion classes (m-*) play once when shown, slowed down by --slow; see landing-motion.css.
 * `d(n)` delays a part by n tenths of a second.
 */
const d = (n: number) => ({ animationDelay: `calc(${n / 10}s * var(--slow, 1))` });

const bar = (x: number, y: number, w: number, cls = 'f', delay?: number) => (
  <rect x={x} y={y} width={w} height="6" rx="3" className={cls} style={delay === undefined ? undefined : d(delay)} />
);
const tick = (x: number, y: number, delay: number, cls = 'gs') => (
  <path d={`M${x} ${y}l4 4 8-9`} pathLength={1} className={`${cls} m-draw`} style={d(delay)} />
);
const page = (x: number, y: number, w = 48, h = 64) => <rect x={x} y={y} width={w} height={h} rx="5" className="p" />;

const ART: Record<string, ReactNode> = {
  discover: (
    <>
      <rect x="16" y="14" width="128" height="22" rx="11" className="p" />
      <path d="M30 28l8-6M29 24a5 5 0 0 1 7-3M39 26a5 5 0 0 1-7 3" className="s" />
      {bar(48, 22, 74, 'i m-grow', 1)}
      {[0, 1].map((n) => (
        <g key={n} className="m-rise" style={d(7 + n * 2)}>
          <rect x="28" y={44 + n * 22} width="104" height="17" rx="5" className="p" />
          {bar(38, 49.5 + n * 22, 46 - n * 10)}
          <circle cx="120" cy={52.5 + n * 22} r="4" className="g" />
        </g>
      ))}
    </>
  ),
  boards: (
    <>
      {['YC', 'W', 'a16z', 'SEQ', 'A', 'PXV'].map((t, n) => (
        <g key={t} className="m-pop" style={d(n * 1.5)}>
          <rect x={18 + (n % 3) * 43} y={14 + Math.floor(n / 3) * 36} width="38" height="30" rx="7" className={n === 1 || n === 5 ? 'g' : 'p'} />
          <text x={37 + (n % 3) * 43} y={33 + Math.floor(n / 3) * 36} className={n === 1 || n === 5 ? 'tw' : 't'}>
            {t}
          </text>
        </g>
      ))}
    </>
  ),
  board: (
    <>
      <rect x="20" y="12" width="120" height="72" rx="8" className="p" />
      <g className="m-drop" style={d(3)}>
        <rect x="32" y="24" width="44" height="48" rx="4" className="gx" />
        <circle cx="54" cy="24" r="4" className="g" />
        {bar(39, 36, 28, 'g')}
        {bar(39, 47, 20, 'g')}
      </g>
      <g className="m-drop" style={d(6)}>
        <rect x="86" y="24" width="42" height="34" rx="4" className="p" />
        <circle cx="107" cy="24" r="4" className="i" />
        {bar(93, 36, 26)}
        {bar(93, 46, 17)}
      </g>
    </>
  ),
  match: (
    <>
      <circle cx="52" cy="48" r="29" className="s w8" />
      <g transform="rotate(-90 52 48)">
        <circle cx="52" cy="48" r="29" pathLength={1} className="gs w8 m-ring" />
      </g>
      <text x="52" y="54" className="t big">86</text>
      {[40, 32, 26, 14].map((w, n) => (
        <g key={n}>
          {bar(98, 22 + n * 15, 46)}
          {bar(98, 22 + n * 15, w, 'g m-grow', 3 + n * 2)}
        </g>
      ))}
    </>
  ),
  reader: (
    <>
      {page(22, 14, 50, 68)}
      {bar(30, 24, 28, 'i')}
      {[38, 48, 58, 68].map((y) => (
        <React.Fragment key={y}>{bar(30, y, 34)}</React.Fragment>
      ))}
      <rect x="16" y="14" width="62" height="3" rx="1.5" className="g m-scan" />
      {['Roles', 'Skills', 'Projects'].map((t, n) => (
        <g key={t} className="m-slide" style={d(5 + n * 3)}>
          <rect x="92" y={16 + n * 23} width="54" height="17" rx="8.5" className="gx" />
          <text x="119" y={28 + n * 23} className="tg">
            {t}
          </text>
        </g>
      ))}
    </>
  ),
  tailor: (
    <>
      {page(48, 10, 64, 76)}
      {bar(58, 21, 30, 'i')}
      {bar(58, 36, 40)}
      <path d="M55 39h46" pathLength={1} className="rs m-draw" style={d(3)} />
      {bar(58, 48, 44, 'g m-grow', 8)}
      {bar(58, 58, 34, 'g m-grow', 11)}
      {bar(58, 70, 40)}
    </>
  ),
  ats: (
    <>
      <path d="M36 74a44 44 0 0 1 88 0" className="s w8" />
      <path d="M36 74a44 44 0 0 1 88 0" pathLength={1} className="gs w8 m-ring" style={{ ['--end' as string]: 0.26 }} />
      <text x="80" y="72" className="t big">
        74
      </text>
    </>
  ),
  export: (
    <>
      {[0, 1, 2].map((n) => (
        <g key={n} className="m-rise" style={d(n * 2.5)}>
          {page(16 + n * 45, 16, 38, 50)}
          {n === 0 && bar(23, 24, 24, 'i')}
          {n === 1 && <rect x="61" y="16" width="11" height="50" className="f" />}
          {n === 2 && <rect x="106" y="16" width="38" height="13" rx="5" className="g" />}
          {[36, 45, 54].map((y) => (
            <React.Fragment key={y}>{bar(n === 1 ? 77 : 23 + n * 45, y, n === 1 ? 16 : 24)}</React.Fragment>
          ))}
        </g>
      ))}
      <text x="57" y="84" className="t">PDF</text>
      <text x="103" y="84" className="t">DOCX</text>
    </>
  ),
  letter: (
    <>
      {page(46, 8, 68, 80)}
      <text x="56" y="24" className="t l">Dear Priya,</text>
      {[33, 43, 53].map((y, n) => (
        <React.Fragment key={y}>{bar(56, y, 48 - n * 7, 'g m-grow', 3 + n * 4)}</React.Fragment>
      ))}
      <path d="M58 76c5-12 8-8 7-2s6-8 8-4 5 4 14 0" pathLength={1} className="is m-draw" style={d(15)} />
    </>
  ),
  suggest: (
    <>
      <rect x="22" y="18" width="78" height="60" rx="6" className="p" />
      {bar(32, 29, 56)}
      <rect x="32" y="43" width="24" height="12" rx="4" className="ysx m-pop" style={d(4)} />
      <text x="44" y="52" className="ty m-pop" style={d(4)}>
        __%
      </text>
      {bar(61, 46, 27)}
      {bar(32, 63, 40)}
      <g className="m-pop" style={d(8)}>
        <circle cx="122" cy="40" r="14" className="g" />
        <path d="M122 33v14M115 40h14" className="ws" />
      </g>
    </>
  ),
  voice: (
    <>
      {[10, 22, 36, 18, 44, 28, 14, 34, 20, 10].map((h, n) => (
        <rect key={n} x={24 + n * 11.6} y={48 - h / 2} width="6" height={h} rx="3" className="g m-wave" style={d(n)} />
      ))}
    </>
  ),
  autofill: (
    <>
      <rect x="22" y="10" width="116" height="76" rx="7" className="p" />
      <path d="M22 24h116" className="s" />
      <circle cx="31" cy="17" r="2.5" className="f" />
      <circle cx="39" cy="17" r="2.5" className="f" />
      {[0, 1, 2].map((n) => (
        <g key={n}>
          <rect x="33" y={31 + n * 17} width="94" height="12" rx="4" className="s" />
          {bar(38, 34 + n * 17, [48, 66, 38][n], 'g m-grow', 3 + n * 5)}
        </g>
      ))}
    </>
  ),
  queue: (
    <>
      {[0, 1, 2].map((n) => (
        <g key={n}>
          <rect x={24 + n * 12} y={14 + n * 23} width="88" height="19" rx="6" className="p" />
          {bar(34 + n * 12, 20.5 + n * 23, 46)}
          <circle cx={100 + n * 12} cy={23.5 + n * 23} r="6.5" className="g m-pop" style={d(4 + n * 5)} />
        </g>
      ))}
    </>
  ),
  answers: (
    <>
      <text x="22" y="26" className="t l">Need a visa?</text>
      <rect x="22" y="34" width="50" height="20" rx="10" className="s" />
      <text x="47" y="48" className="t">Yes</text>
      <rect x="80" y="34" width="50" height="20" rx="10" className="g m-pop" style={d(5)} />
      <text x="105" y="48" className="tw m-pop" style={d(5)}>No</text>
      {bar(22, 66, 116, 'g m-grow', 10)}
      {bar(22, 77, 82, 'g m-grow', 14)}
    </>
  ),
  bank: (
    <>
      <path d="M44 50h72v28a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6z" className="gx" />
      {[0, 1].map((n) => (
        <g key={n} className="m-drop" style={d(2 + n * 6)}>
          <rect x={54 + n * 6} y={16 + n * 15} width="46" height="24" rx="5" className="p" />
          {bar(61 + n * 6, 25 + n * 15, 30)}
        </g>
      ))}
      <path d="M44 56h72v22a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6z" className="g" />
      {tick(74, 70, 14, 'ws')}
    </>
  ),
  captcha: (
    <>
      <rect x="22" y="22" width="116" height="52" rx="7" className="p" />
      <rect x="34" y="37" width="22" height="22" rx="4" className="ys" />
      <g className="m-pop" style={d(6)}>
        <rect x="68" y="36" width="58" height="24" rx="12" className="y" />
        <text x="97" y="52" className="tk">Your turn</text>
      </g>
    </>
  ),
  submit: (
    <>
      <rect x="34" y="28" width="84" height="32" rx="16" className="i m-press" style={d(9)} />
      <text x="76" y="48" className="ti">Submit</text>
      <path d="M0 0l7 20 4-8 8-4z" className="y m-cursor" style={d(2)} />
    </>
  ),
  outreach: (
    <>
      <circle cx="30" cy="66" r="10" className="i" />
      <circle cx="130" cy="28" r="10" className="g" />
      <path d="M44 60C70 50 84 66 116 34" pathLength={1} className="gs m-draw" style={d(2)} />
      <g className="m-pop" style={d(8)}>
        <rect x="58" y="14" width="46" height="24" rx="8" className="p" />
        {bar(66, 23, 30, 'g')}
      </g>
    </>
  ),
  template: (
    <>
      <rect x="20" y="16" width="120" height="64" rx="7" className="p" />
      <text x="30" y="35" className="t l">Hi</text>
      <rect x="44" y="24" width="42" height="16" rx="5" className="g m-pop" style={d(4)} />
      <text x="65" y="35" className="tw m-pop" style={d(4)}>Priya</text>
      {bar(30, 49, 34)}
      <rect x="69" y="44" width="60" height="16" rx="5" className="g m-pop" style={d(9)} />
      <text x="99" y="55" className="tw m-pop" style={d(9)}>Northwind</text>
      {bar(30, 67, 70)}
    </>
  ),
  email: (
    <>
      <rect x="20" y="24" width="82" height="50" rx="6" className="p" />
      <path d="M22 28l39 26 39-26" className="s" />
      <circle cx="112" cy="50" r="22" className="gx m-pop" style={d(4)} />
      <circle cx="112" cy="50" r="22" className="gs m-pop" style={d(4)} />
      {tick(106, 51, 9)}
    </>
  ),
  dashboard: (
    <>
      {[56, 42, 34, 20, 12].map((h, n) => (
        <rect key={n} x={26 + n * 23} y={78 - h} width="15" height={h} rx="4" className={`${n === 4 ? 'g' : 'f'} m-growy`} style={d(n * 2)} />
      ))}
      <path d="M20 82h120" className="s" />
    </>
  ),
  applications: (
    <>
      <path d="M40 18v60" className="s" />
      <path d="M40 18v60" pathLength={1} className="gs m-draw" style={d(1)} />
      {[0, 1, 2].map((n) => (
        <g key={n} className="m-slide" style={d(2 + n * 4)}>
          <circle cx="40" cy={18 + n * 30} r="6" className={n === 2 ? 'y' : 'g'} />
          {bar(56, 11 + n * 30, 66 - n * 12, 'i')}
          {bar(56, 21 + n * 30, 44)}
        </g>
      ))}
    </>
  ),
};

export function FeatureArt({ id }: { id: string }) {
  return (
    <svg className="lp-gl" viewBox="0 0 160 96" aria-hidden focusable="false">
      {ART[id]}
    </svg>
  );
}
