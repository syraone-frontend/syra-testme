// Motion vocabulary (DESIGN.md §10). Framer-motion variants named after the
// canonical moves so pages describe behaviour instead of inventing timings.
// All durations pass through dur() so prefers-reduced-motion yields instant,
// state-landing transitions.

function prefersReducedMotion() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function dur(seconds) {
  return prefersReducedMotion() ? 0 : seconds;
}

// DESIGN.md easing token (cubic-bezier(.2, .8, .2, 1)).
export const easeOut = [0.2, 0.8, 0.2, 1];
export const easeBackOut = [0.34, 1.56, 0.64, 1];

// landCards — primary entrance for cards, forms, hero blocks (§10 vocab).
export const landCards = {
  hidden: { opacity: 0, y: 34, scale: 0.985 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: dur(0.9), delay: dur(i * 0.07), ease: easeOut },
  }),
};

// fileIn — rows / small items after their card has landed.
export const fileIn = {
  hidden: { opacity: 0, y: 12 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: dur(0.55), delay: dur(i * 0.045), ease: easeOut },
  }),
};

// riseTitle — page title rises from a mask. Letter-level staggering is set
// on the children by Title component.
export const riseTitle = {
  hidden: { opacity: 0, y: 24 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: dur(0.85), ease: easeOut },
  },
};

// pop — small thing arrives with a tiny overshoot. Use for badges/dots.
export const pop = {
  hidden: { scale: 0.6, opacity: 0 },
  visible: {
    scale: 1,
    opacity: 1,
    transition: { duration: dur(0.6), ease: easeBackOut },
  },
};

// bump — a value that changed. Uses animate-controls, not variants.
export function bump(controls) {
  if (prefersReducedMotion()) {
    controls.set({ y: 0, scale: 1 });
    return;
  }
  controls.start({
    y: [-4, 0],
    scale: [1.06, 1],
    transition: { duration: 0.55, ease: easeBackOut },
  });
}

// squish — pressed-button inner icon.
export const squish = {
  initial: { scale: 1 },
  pressed: {
    scale: [0.72, 1],
    transition: { duration: dur(0.55), ease: easeBackOut },
  },
};
