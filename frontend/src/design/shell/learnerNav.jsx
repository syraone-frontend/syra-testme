// Shared dock-items + top-bar tabs for the learner shell. Keeps the
// navigation definition in one place so every learner page picks the
// same icons / match rules.
import React from 'react';

export const LEARNER_DOCK_ITEMS = [
  {
    key: 'home',
    label: 'Home',
    to: '/',
    icon: <span aria-hidden="true">◇</span>,
    match: (p) => p === '/',
  },
  {
    key: 'tests',
    label: 'Tests',
    to: '/tests',
    icon: <span aria-hidden="true">▤</span>,
    match: (p) => p.startsWith('/tests'),
  },
  {
    key: 'attempts',
    label: 'Attempts',
    to: '/attempts',
    icon: <span aria-hidden="true">✓</span>,
    match: (p) => p.startsWith('/attempts') || p.startsWith('/attempt-result'),
  },
  {
    key: 'schedule',
    label: 'Schedule',
    to: '/schedule',
    icon: <span aria-hidden="true">◴</span>,
  },
  {
    key: 'profile',
    label: 'Profile',
    to: '/profile',
    icon: <span aria-hidden="true">◉</span>,
  },
];

export const LEARNER_TOPBAR_TABS = [
  { label: 'Overview', to: '/' },
  { label: 'Tests', to: '/tests' },
  { label: 'Attempts', to: '/attempts' },
  { label: 'Schedule', to: '/schedule' },
];
