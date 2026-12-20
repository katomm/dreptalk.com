// One simple geometric shape per governance type, drawn in a 150 by 150 box
// from plain primitives only (rect, circle, path), so the same markup could
// also render in satori.
import type { ReactElement } from 'react';
import type { ArchetypeId } from '@/lib/recap/types.js';

const C = '#d9f99d';

export const ARCHETYPE_SHAPES: Record<ArchetypeId, ReactElement> = {
  builder: (
    <>
      <rect x="20" y="90" width="40" height="40" fill={C} />
      <rect x="60" y="50" width="40" height="80" fill={C} opacity=".7" />
      <rect x="100" y="15" width="35" height="115" fill={C} />
    </>
  ),
  'early-bird': (
    <>
      <path d="M10 120 Q75 -10 140 120" fill="none" stroke={C} strokeWidth="14" strokeLinecap="round" />
      <circle cx="75" cy="55" r="16" fill={C} />
    </>
  ),
  'in-sync': (
    <>
      <circle cx="55" cy="75" r="42" fill="none" stroke={C} strokeWidth="14" />
      <circle cx="95" cy="75" r="42" fill="none" stroke={C} strokeWidth="14" opacity=".7" />
    </>
  ),
  'ever-present': (
    <>
      <circle cx="75" cy="75" r="60" fill="none" stroke={C} strokeWidth="14" />
      <circle cx="75" cy="75" r="30" fill={C} />
    </>
  ),
  independent: (
    <>
      <circle cx="30" cy="40" r="11" fill={C} opacity=".55" />
      <circle cx="30" cy="75" r="11" fill={C} opacity=".55" />
      <circle cx="30" cy="110" r="11" fill={C} opacity=".55" />
      <circle cx="65" cy="40" r="11" fill={C} opacity=".55" />
      <circle cx="65" cy="75" r="11" fill={C} opacity=".55" />
      <circle cx="65" cy="110" r="11" fill={C} opacity=".55" />
      <circle cx="115" cy="75" r="24" fill={C} />
    </>
  ),
  explainer: (
    <>
      <rect x="15" y="25" width="120" height="16" rx="8" fill={C} />
      <rect x="15" y="55" width="96" height="16" rx="8" fill={C} />
      <rect x="15" y="85" width="120" height="16" rx="8" fill={C} />
      <rect x="15" y="115" width="64" height="16" rx="8" fill={C} />
    </>
  ),
  'treasury-guardian': (
    <>
      <path
        d="M75 12 L130 32 L130 72 Q130 118 75 140 Q20 118 20 72 L20 32 Z"
        fill="none"
        stroke={C}
        strokeWidth="14"
        strokeLinejoin="round"
      />
      <circle cx="75" cy="74" r="18" fill={C} />
    </>
  ),
  rethinker: (
    <path
      d="M75 75 C55 40 15 40 15 75 C15 110 55 110 75 75 C95 40 135 40 135 75 C135 110 95 110 75 75 Z"
      fill="none"
      stroke={C}
      strokeWidth="14"
      strokeLinejoin="round"
    />
  ),
  deliberator: (
    <>
      <rect x="25" y="12" width="100" height="126" rx="12" fill="none" stroke={C} strokeWidth="12" />
      <rect x="45" y="40" width="60" height="10" rx="5" fill={C} />
      <rect x="45" y="62" width="60" height="10" rx="5" fill={C} />
      <rect x="45" y="84" width="60" height="10" rx="5" fill={C} />
      <rect x="45" y="106" width="36" height="10" rx="5" fill={C} />
    </>
  ),
};
