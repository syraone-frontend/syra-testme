// Shared dock-items + top-bar tabs for the admin shell. Keeps the
// navigation declaration in one place so every admin page renders the
// same destinations and match rules.
import React from 'react';

export const ADMIN_DOCK_ITEMS = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    to: '/admin/dashboard',
    icon: <span aria-hidden="true">◇</span>,
    match: (p) => p === '/admin' || p === '/admin/dashboard',
  },
  {
    key: 'tests',
    label: 'Tests',
    to: '/admin/tests',
    icon: <span aria-hidden="true">▤</span>,
    match: (p) => p.startsWith('/admin/tests'),
  },
  {
    key: 'candidates',
    label: 'Candidates',
    to: '/admin/candidates',
    icon: <span aria-hidden="true">◉</span>,
    match: (p) => p.startsWith('/admin/candidates') || p.startsWith('/admin/users'),
  },
  {
    key: 'sessions',
    label: 'Sessions',
    to: '/admin/sessions',
    icon: <span aria-hidden="true">◴</span>,
    match: (p) => p.startsWith('/admin/sessions'),
  },
  {
    key: 'reports',
    label: 'Reports',
    to: '/admin/reports',
    icon: <span aria-hidden="true">▦</span>,
    match: (p) => p.startsWith('/admin/reports') || p.startsWith('/admin/predefined-reports'),
  },
  {
    key: 'settings',
    label: 'Settings',
    to: '/admin/settings',
    icon: <span aria-hidden="true">✦</span>,
    match: (p) => p.startsWith('/admin/settings') || p.startsWith('/admin/integrations'),
  },
];

export const ADMIN_TOPBAR_TABS = [
  { label: 'Dashboard', to: '/admin/dashboard' },
  { label: 'Tests', to: '/admin/tests' },
  { label: 'Candidates', to: '/admin/candidates' },
  { label: 'Sessions', to: '/admin/sessions' },
  { label: 'Reports', to: '/admin/reports' },
];
