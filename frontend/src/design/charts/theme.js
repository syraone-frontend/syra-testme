// DESIGN.md §9.8 chart theme — exported constants + helper props so
// recharts callers can drop in the SyraOne palette without hard-coding
// hex values. Lines are 2.5px ink; the tomato is the primary highlight;
// pine area fills sit at ~22% alpha.
//
// Usage:
//   import { chartColors, chartAxisTick, areaGradient } from
//     '../../design/charts/theme';
//   <AreaChart ...>
//     <defs>{areaGradient('pine', 0.22)}</defs>
//     <XAxis tick={chartAxisTick} … />
//     <Area stroke={chartColors.ink} fill="url(#area-pine)" strokeWidth={2.5} />
//   </AreaChart>

export const chartColors = {
  ink:     'var(--ink)',
  pine:    'var(--pine)',
  butter:  'var(--butter)',
  tomato:  'var(--tomato)',
  muted:   'var(--muted)',
  faint:   'var(--faint)',
};

// Recharts XAxis / YAxis tick label defaults — muted token + 11.5px.
export const chartAxisTick = {
  fill: 'var(--muted)',
  fontSize: 11.5,
  fontFamily: 'var(--font)',
};

// Grid lines — faint hairline, dashed, token-driven.
export const chartGridStroke = {
  stroke: 'var(--line)',
  strokeDasharray: '3 3',
};

// Tooltip wrapper styling — glass pane + rounded corners + shadow.
export const chartTooltipContentStyle = {
  background: 'var(--glass-3)',
  border: '1px solid var(--line)',
  borderRadius: 16,
  padding: '10px 14px',
  boxShadow: 'var(--shadow)',
  fontFamily: 'var(--font)',
  fontSize: 12.5,
  color: 'var(--text)',
};

export const chartTooltipLabelStyle = {
  color: 'var(--muted)',
  fontWeight: 600,
  fontSize: 11,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  marginBottom: 4,
};

// Area gradient — returns a <linearGradient> you drop into <defs>.
// `tone` is a chartColors key, `alpha` is the top-stop opacity (0..1).
export function areaGradient(tone = 'pine', alpha = 0.22) {
  const id = `area-${tone}`;
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%"   stopColor={`var(--${tone})`} stopOpacity={alpha} />
      <stop offset="100%" stopColor={`var(--${tone})`} stopOpacity={0} />
    </linearGradient>
  );
}

// Palette rotation for multi-series (Bar/Pie) — ordered for visual
// hierarchy (ink first = primary, then butter/pine/tomato).
export const seriesPalette = [
  'var(--ink)',
  'var(--butter)',
  'var(--pine)',
  'var(--tomato)',
  'var(--muted)',
];
