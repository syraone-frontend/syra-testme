// IconButton — DESIGN.md §9.1 .ibtn. 40px round (32px .sm, 48px .lg).
// `aria-label` is required by the design.
import { forwardRef } from 'react';
import './IconButton.css';

export const IconButton = forwardRef(function IconButton(
  { size = 'md', variant = 'ghost', pressed, className = '', children, ...rest },
  ref,
) {
  const classes = [
    'sb-ibtn',
    `sb-ibtn--${variant}`,
    size !== 'md' ? `sb-ibtn--${size}` : '',
    pressed ? 'is-pressed' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={typeof pressed === 'boolean' ? pressed : undefined}
      className={classes}
      {...rest}
    >
      {children}
    </button>
  );
});

export default IconButton;
