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
  { as: Tag = 'button', variant = 'ink', size = 'md', className = '', children, ...rest },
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
  const typeProp = Tag === 'button' ? { type: rest.type || 'button' } : {};
  return (
    <Tag ref={ref} {...typeProp} className={classes} {...rest}>
      {children}
    </Tag>
  );
});

export default Button;
