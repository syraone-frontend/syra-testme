// Button primitive — DESIGN.md §9.1
//
// Variants:
//   ink    (default) — primary action, one per area
//   ghost             — secondary / cancel
//   danger            — destructive confirm
// Sizes:
//   md (default, 42px pill)
//   sm (34px)
//
// Icon-only buttons use <IconButton> (§9.1 .ibtn) instead.
import { forwardRef } from 'react';
import './Button.css';

export const Button = forwardRef(function Button(
  { variant = 'ink', size = 'md', className = '', children, ...rest },
  ref,
) {
  const classes = [
    'sb-btn',
    `sb-btn--${variant}`,
    size === 'sm' ? 'sb-btn--sm' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button ref={ref} type="button" className={classes} {...rest}>
      {children}
    </button>
  );
});

export default Button;
