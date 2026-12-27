// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useId } from 'react';

import { cn } from '../lib/cn';
import './Wisp.css';

/**
 * Wisp the Lorekeeper — LoreBook's one canonical mascot.
 *
 * Wisp is not another assistant personality bolted onto the product. Wisp
 * represents the user's soul in the machine: the ghost of who they have been,
 * kept in their lore, so every AI they connect meets the same person.
 *
 * Canonical look (landing, app, and trailer all match): pearl-white ghost,
 * amber eyes, and a golden thread Wisp weaves through the record.
 * Use this component everywhere Wisp appears — do not redraw the ghost.
 *
 * Moods map to real product states, never decoration alone:
 * - `idle`    — present and keeping watch (welcome, empty states)
 * - `weaving` — lore is being woven in (import / processing)
 * - `ready`   — weaving finished, lore is ready for a connected AI
 * - `lost`    — something could not be found (404, missing lore)
 */
export type WispMood = 'idle' | 'weaving' | 'ready' | 'lost';

export const WISP_TAGLINE = 'Your soul in the machine';
export const WISP_ROLE = 'Wisp, the Lorekeeper';

interface WispProps {
  mood?: WispMood;
  className?: string;
  /** Set false when nearby text already names Wisp (avoids duplicate SR text). */
  labelled?: boolean;
}

const MOOD_LABEL: Record<WispMood, string> = {
  idle: 'Wisp the Lorekeeper, a small pearl-white ghost holding a golden thread',
  weaving: 'Wisp the Lorekeeper weaving your lore with a golden thread',
  ready: 'Wisp the Lorekeeper, your lore is woven and ready',
  lost: 'Wisp the Lorekeeper looking for a page that is not here',
};

export function Wisp({ mood = 'idle', className, labelled = true }: WispProps) {
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <svg
      viewBox="0 0 120 132"
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? MOOD_LABEL[mood] : undefined}
      aria-hidden={labelled ? undefined : true}
      data-wisp-mood={mood}
      className={cn(
        'wisp-mark drop-shadow-[0_0_24px_rgba(245,197,66,0.35)]',
        mood === 'lost' && '-rotate-6',
        className,
      )}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fffdf5" />
          <stop offset="55%" stopColor="#f5f3ff" />
          <stop offset="100%" stopColor="#ddd6fe" stopOpacity="0.65" />
        </linearGradient>
      </defs>

      {/* Golden thread Wisp weaves through the record */}
      <path
        d="M8 104c18-14 30 8 48-4s30-16 56-6"
        fill="none"
        stroke="#f5c542"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={mood === 'weaving' ? '6 7' : undefined}
        className={mood === 'weaving' ? 'wisp-thread-weaving' : undefined}
        opacity="0.9"
      />
      <circle cx="112" cy="94" r="3.5" fill="#f5c542" />

      <path
        d="M60 6c26 0 44 20 44 46v58l-13-10-11 12-10-11-10 11-10-11-11 12-13-10V52C16 26 34 6 60 6Z"
        fill={`url(#${gradientId})`}
      />

      {/* Amber eyes — the trailer/landing canonical look */}
      <circle cx="44" cy="54" r="5.5" fill="#b45309" />
      <circle cx="76" cy="54" r="5.5" fill="#b45309" />
      <circle cx="45.8" cy="52.2" r="1.8" fill="#fff7ed" />
      <circle cx="77.8" cy="52.2" r="1.8" fill="#fff7ed" />

      {mood === 'lost' ? (
        <path
          d="M50 74c3-2.5 6.5-3.5 10-3.5s7 1 10 3.5"
          fill="none"
          stroke="#92400e"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M50 72c3 3.5 6.5 5 10 5s7-1.5 10-5"
          fill="none"
          stroke="#92400e"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      )}

      <circle cx="34" cy="67" r="5" fill="#f0abfc" opacity="0.45" />
      <circle cx="86" cy="67" r="5" fill="#f0abfc" opacity="0.45" />

      {mood === 'ready' && (
        <g fill="#f5c542">
          <path d="M22 30l1.8 4.6L28.5 36l-4.7 1.8L22 42.5l-1.8-4.7L15.5 36l4.7-1.4Z" />
          <path d="M98 22l1.4 3.6 3.6 1.4-3.6 1.4L98 32l-1.4-3.6L93 27l3.6-1.4Z" />
        </g>
      )}
      {mood === 'lost' && (
        <text x="94" y="34" fontSize="22" fontWeight="700" fill="#f5c542">
          ?
        </text>
      )}
    </svg>
  );
}
