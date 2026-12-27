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
 * Canonical look (the logo's ghost with Wisp's kind face): a pearl-white soul
 * orb wreathed in wispy purple soul fire, its tail pouring down into an open
 * LoreBook, with a white glow, carrying the golden thread he weaves
 * through the record. Use this component everywhere Wisp appears — do not
 * redraw the ghost.
 *
 * Moods map to real product states, never decoration alone:
 * - `idle`    — present and keeping watch (welcome, empty states)
 * - `weaving` — lore is being woven in (import / processing); digital rain
 *               falls into the book and a page turns
 * - `ready`   — weaving finished, lore is ready for a connected AI
 * - `lost`    — something could not be found (404, missing lore)
 *
 * `face="logo"` gives him the logo's face: dark hollow eyes and an open mouth.
 * `rain="in"` / `rain="out"` plays him sinking into, or rising out of, the
 * book as digital rain (once, then he holds that state).
 */
export type WispMood = 'idle' | 'weaving' | 'ready' | 'lost';
export type WispFace = 'kind' | 'logo';
export type WispRain = 'in' | 'out';

export const WISP_TAGLINE = 'Your soul in the machine';
/** 👻 — Wisp's shorthand mark for text surfaces (headings, guide, empty states). */
export const WISP_EMOJI = '👻';

/**
 * Decorative ghost emoji for Wisp in text. Always aria-hidden: nearby text
 * already names Wisp, so screen readers should not announce "ghost" twice.
 * Use sparingly — one per surface, never as a substitute for the Wisp mark.
 */
export function WispEmoji({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" data-wisp-emoji className={className}>
      {WISP_EMOJI}
    </span>
  );
}
export const WISP_ROLE = 'Wisp, the Lorekeeper';

interface WispProps {
  mood?: WispMood;
  /** kind: amber eyes and a smile (default). logo: the logo's hollow eyes and open mouth. */
  face?: WispFace;
  /** Play Wisp going into (`in`) or coming out of (`out`) the book as digital rain. */
  rain?: WispRain;
  /** The open LoreBook under him. Drop it for small marks (avatars, the footer). */
  book?: boolean;
  className?: string;
  /** Set false when nearby text already names Wisp (avoids duplicate SR text). */
  labelled?: boolean;
}

const MOOD_LABEL: Record<WispMood, string> = {
  idle: 'Wisp the Lorekeeper, a glowing ghost rising from an open LoreBook',
  weaving: 'Wisp the Lorekeeper weaving your lore with a golden thread',
  ready: 'Wisp the Lorekeeper, your lore is woven and ready',
  lost: 'Wisp the Lorekeeper looking for a page that is not here',
};

/** The soul orb: a round glowing orb whose wispy tail pours down into the book. */
const BODY =
  'M32 56A38 38 0 1 1 108 56C108 76 98 88 86 95C79 99 77 106 75 114C74 120 72 126 70 132C68 125 66 118 63 111C60 103 53 98 46 92C37 84 32 71 32 56Z';

/**
 * Soul fire around the orb: wispy tongues of purple flame.
 * Each is [x, y, rotate (deg), height, width, delay (s), layer]. Layer 0 is the
 * deep outer fire, layer 1 the brighter inner fire hugging the orb.
 */
const SOULFIRE: [number, number, number, number, number, number, 0 | 1][] = [
  [70, 22, 0, 62, 12, 0, 0],
  [52, 27, -18, 50, 10, 0.5, 0],
  [88, 27, 18, 50, 10, 0.9, 0],
  [38, 42, -42, 40, 9, 1.3, 0],
  [102, 42, 42, 40, 9, 0.2, 0],
  [32, 64, -72, 28, 8, 0.7, 0],
  [108, 64, 72, 28, 8, 1.1, 0],
  [40, 88, -108, 18, 6, 0.4, 0],
  [100, 88, 108, 18, 6, 1.5, 0],
  [63, 21, -6, 42, 7, 0.3, 1],
  [77, 21, 6, 42, 7, 1.0, 1],
  [46, 33, -30, 30, 6, 0.8, 1],
  [94, 33, 30, 30, 6, 0.1, 1],
  [35, 52, -58, 20, 5, 1.2, 1],
  [105, 52, 58, 20, 5, 0.6, 1],
];

/** Wispy flame tongue with its base at 0,0, pointing up, the tip curling over. */
const tongue = (h: number, w: number) =>
  `M${-w} 0C${-w * 1.15} ${-h * 0.42} ${w * 0.35} ${-h * 0.5} ${-w * 0.25} ${-h}C${w * 0.95} ${-h * 0.68} ${w * 1.1} ${-h * 0.32} ${w} 0Q0 ${w * 0.5} ${-w} 0Z`;

/** Soul motes drifting up out of the fire: x, y, r, delay (s). */
const MOTES: [number, number, number, number][] = [
  [40, 30, 1.6, 0],
  [100, 26, 1.3, 1.1],
  [58, 8, 1.1, 2.0],
  [86, 4, 1.5, 0.6],
  [26, 60, 1.2, 1.6],
  [114, 62, 1.1, 2.4],
];

/** Columns of glyphs for the digital rain: x, delay (s), glyphs top to bottom. */
const RAIN: [number, number, string][] = [
  [26, 0.9, '10ᚱ1'],
  [36, 0, 'ᚱ1ᛟ0'],
  [46, 0.5, '0ᚠ1ᛉ'],
  [56, 0.2, 'ᛗ10ᚾ'],
  [64, 1.1, '01ᛁ0'],
  [72, 0.8, '1ᛚ0ᛞ'],
  [82, 0.35, 'ᛟ01ᚱ'],
  [92, 0.65, '1ᚹ0ᛁ'],
  [102, 0.1, 'ᚦ0ᛒ1'],
  [112, 1.3, '0ᛉ10'],
];

function Face({ mood, face }: { mood: WispMood; face: WispFace }) {
  const lost = mood === 'lost';
  const ready = mood === 'ready';
  const eyeY = mood === 'weaving' ? 58 : 56;

  const brows = lost ? (
    <path d="M47 47l9-4M93 47l-9-4" stroke="#7c6aa8" strokeWidth="2.4" strokeLinecap="round" />
  ) : null;

  if (face === 'logo') {
    return (
      <g data-wisp-face="logo">
        {brows}
        <ellipse cx="57" cy={eyeY + 1} rx="6.6" ry="9" fill="#140a24" transform={`rotate(${lost ? -10 : 6} 57 ${eyeY + 1})`} />
        <ellipse cx="83" cy={eyeY + 1} rx="6.6" ry="9" fill="#140a24" transform={`rotate(${lost ? 10 : -6} 83 ${eyeY + 1})`} />
        {ready && (
          <>
            <circle className="wisp-ember" cx="57" cy={eyeY + 2} r="2" fill="#f5c542" />
            <circle className="wisp-ember" cx="83" cy={eyeY + 2} r="2" fill="#f5c542" />
          </>
        )}
        <ellipse className="wisp-mouth" cx="70" cy="81" rx={lost ? 3 : 4.2} ry={lost ? 4 : 6.4} fill="#140a24" />
      </g>
    );
  }

  return (
    <g data-wisp-face="kind">
      {brows}
      {ready ? (
        <path d="M50 58q6-8 12 0M78 58q6-8 12 0" fill="none" stroke="#b45309" strokeWidth="3.6" strokeLinecap="round" />
      ) : (
        <g className="wisp-eyes">
          <ellipse cx="56" cy={eyeY} rx="6.2" ry="7.4" fill="#b45309" />
          <ellipse cx="84" cy={eyeY} rx="6.2" ry="7.4" fill="#b45309" />
          <ellipse cx="56" cy={eyeY + 1.5} rx="3.6" ry="4.4" fill="#7c2d12" opacity="0.55" />
          <ellipse cx="84" cy={eyeY + 1.5} rx="3.6" ry="4.4" fill="#7c2d12" opacity="0.55" />
          <circle cx="53.8" cy={eyeY - 2.8} r="2.3" fill="#fff7ed" />
          <circle cx="81.8" cy={eyeY - 2.8} r="2.3" fill="#fff7ed" />
          <circle cx="58" cy={eyeY + 2.6} r="1" fill="#fff7ed" opacity="0.8" />
          <circle cx="86" cy={eyeY + 2.6} r="1" fill="#fff7ed" opacity="0.8" />
        </g>
      )}
      {lost ? (
        <path d="M63 77q7-5 14 0" fill="none" stroke="#7c2d12" strokeWidth="3" strokeLinecap="round" />
      ) : ready ? (
        <>
          <path d="M60 70q10 13 20 0Z" fill="#7c2d12" />
          <path d="M64 74q6 4 12 0" fill="#f472b6" opacity="0.7" />
        </>
      ) : (
        <path d="M61 71q9 9 18 0" fill="none" stroke="#7c2d12" strokeWidth="3.2" strokeLinecap="round" />
      )}
      <ellipse cx="45" cy="69" rx="6" ry="4.2" fill="#f0abfc" opacity="0.5" />
      <ellipse cx="95" cy="69" rx="6" ry="4.2" fill="#f0abfc" opacity="0.5" />
    </g>
  );
}

export function Wisp({ mood = 'idle', face = 'kind', rain, book = true, className, labelled = true }: WispProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const url = (name: string) => `url(#${name}-${id})`;
  const showRain = mood === 'weaving' || rain !== undefined;
  const thread = book ? 'M70 128C84 120 96 130 110 120S126 104 134 108' : 'M70 118C84 112 98 124 112 114S124 102 130 104';
  const threadEnd = book ? [134, 108] : [130, 104];

  return (
    <svg
      viewBox={book ? '0 -22 140 184' : '20 -22 120 160'}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? MOOD_LABEL[mood] : undefined}
      aria-hidden={labelled ? undefined : true}
      data-wisp-mood={mood}
      data-wisp-rain={rain}
      className={cn('wisp-mark', `wisp-${mood}`, rain && `wisp-rain-${rain}`, !book && 'wisp-no-book', className)}
    >
      <defs>
        <linearGradient id={`body-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf8" />
          <stop offset=".45" stopColor="#efeaff" />
          <stop offset=".72" stopColor="#c4b5fd" />
          <stop offset=".9" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#6d28d9" stopOpacity=".6" />
        </linearGradient>
        <radialGradient id={`rim-${id}`} cx=".5" cy=".38" r=".62">
          <stop offset=".62" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity=".5" />
        </radialGradient>
        <linearGradient id={`cover-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4c1d95" />
          <stop offset="1" stopColor="#1e0b3a" />
        </linearGradient>
        <linearGradient id={`pageL-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#d9bd8b" />
          <stop offset="1" stopColor="#f1e2c0" />
        </linearGradient>
        <linearGradient id={`pageR-${id}`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0" stopColor="#d9bd8b" />
          <stop offset="1" stopColor="#f1e2c0" />
        </linearGradient>
        <linearGradient id={`top-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbf1d9" />
          <stop offset="1" stopColor="#e3cb9c" />
        </linearGradient>
        <radialGradient id={`light-${id}`} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#f5c542" stopOpacity=".75" />
          <stop offset=".5" stopColor="#a78bfa" stopOpacity=".35" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`fireOuter-${id}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#7c3aed" stopOpacity=".85" />
          <stop offset=".55" stopColor="#6d28d9" stopOpacity=".55" />
          <stop offset="1" stopColor="#4c1d95" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`fireInner-${id}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#f5f3ff" />
          <stop offset=".35" stopColor="#c4b5fd" />
          <stop offset=".8" stopColor="#8b5cf6" stopOpacity=".6" />
          <stop offset="1" stopColor="#7c3aed" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`core-${id}`} cx=".5" cy=".42" r=".55">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".55" stopColor="#f3efff" />
          <stop offset=".85" stopColor="#ddd6fe" stopOpacity=".0" />
        </radialGradient>
        <radialGradient id={`aura-${id}`} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#8b5cf6" stopOpacity=".5" />
          <stop offset=".7" stopColor="#7c3aed" stopOpacity=".18" />
          <stop offset="1" stopColor="#7c3aed" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft purple glow behind the soul fire */}
      <ellipse className="wisp-aura" cx="70" cy="58" rx="58" ry="58" fill={url('aura')} />

      {book && (
        <>
          <ellipse className="wisp-booklight" cx="70" cy="128" rx="34" ry="10" fill={url('light')} />
          <g className="wisp-book">
            <path d="M4 136Q37 128 70 134Q103 128 136 136L134 148Q102 141 70 147Q38 141 6 148Z" fill={url('cover')} stroke="#f5c542" strokeWidth=".9" strokeOpacity=".7" />
            <path d="M10 134Q38 124 70 131V143Q38 136 10 144Z" fill={url('pageL')} />
            <path d="M130 134Q102 124 70 131V143Q102 136 130 144Z" fill={url('pageR')} />
            <path d="M10 136Q38 127 70 133M10 139Q38 130 70 136M10 142Q38 133 70 139M130 136Q102 127 70 133M130 139Q102 130 70 136M130 142Q102 133 70 139" stroke="#a37f4c" strokeWidth=".6" fill="none" opacity=".7" />
            <path d="M12 126C28 115 50 114 70 124C90 114 112 115 128 126L130 134Q102 124 70 131Q38 124 10 134Z" fill={url('top')} />
            <path d="M20 125C32 119 46 118 60 123M22 128C34 122 46 121 60 126M80 123C94 118 108 119 120 125M80 126C94 121 106 122 118 128" stroke="#8a6a3c" strokeWidth=".8" fill="none" opacity=".45" strokeLinecap="round" />
            <path d="M70 124V131" stroke="#6b4f2c" strokeWidth="1.4" opacity=".6" />
            <path className="wisp-page-turn" d="M70 124C82 112 102 110 122 118C106 117 86 120 70 128Z" fill="#f6e8c8" opacity="0" />
            <path d="M72 142L70 158L74 154L78 158L77 141Z" fill="#7c3aed" />
          </g>
        </>
      )}

      {/* The soul: a pearl orb in purple soul fire, its tail pouring into the book */}
      <g className="wisp-soul">
        <g className="wisp-float">
          <g className="wisp-sway">
            {/* Soul fire: wispy purple flames licking up around the orb */}
            <g className="wisp-soulfire" aria-hidden="true">
              {SOULFIRE.map(([x, y, rot, h, w, delay, layer], index) => (
                <g key={index} transform={`translate(${x} ${y}) rotate(${rot})`}>
                  <path
                    className={layer ? 'wisp-fire wisp-fire-inner' : 'wisp-fire'}
                    d={tongue(h, w)}
                    fill={url(layer ? 'fireInner' : 'fireOuter')}
                    style={{ animationDelay: `${-delay}s` }}
                  />
                </g>
              ))}
              {MOTES.map(([x, y, r, delay]) => (
                <circle key={`${x}-${y}`} className="wisp-mote" cx={x} cy={y} r={r} fill="#ede9fe" style={{ animationDelay: `${-delay}s` }} />
              ))}
            </g>
            <path className="wisp-body" d={BODY} fill={url('body')} />
            <path d={BODY} fill={url('rim')} />
            <circle className="wisp-core" cx="70" cy="54" r="34" fill={url('core')} />
            <ellipse cx="54" cy="32" rx="10" ry="5" fill="#fff" opacity=".9" transform="rotate(-30 54 32)" />
            <Face mood={mood} face={face} />
          </g>
        </g>
      </g>

      {/* Digital rain: lore falling into the book while weaving, or Wisp himself going in or out */}
      {showRain && (
        <g className="wisp-rain" fill="#f3e8ff" fontFamily="ui-monospace, Menlo, monospace" fontSize="9" fontWeight="700" textAnchor="middle" aria-hidden="true">
          {RAIN.map(([x, delay, glyphs]) => (
            <text key={x} className="wisp-rain-col" x={x} y={book ? 20 : 10} style={{ animationDelay: `${-delay}s` }}>
              {[...glyphs].map((glyph, index) => (
                <tspan key={index} x={x} dy={index === 0 ? 0 : 11} opacity={1 - index * 0.2}>
                  {glyph}
                </tspan>
              ))}
            </text>
          ))}
        </g>
      )}

      {/* Golden thread Wisp weaves through the record */}
      <path
        d={thread}
        fill="none"
        stroke="#f5c542"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={mood === 'weaving' ? '6 7' : undefined}
        className={mood === 'weaving' ? 'wisp-thread-weaving' : undefined}
        opacity="0.95"
      />
      <circle cx={threadEnd[0]} cy={threadEnd[1]} r="3.5" fill="#f5c542" />

      {mood === 'ready' && (
        <g className="wisp-sparks" fill="#f5c542">
          <path d="M22 22l1.8 4.6L28.5 28l-4.7 1.8L22 34.5l-1.8-4.7L15.5 28l4.7-1.4Z" />
          <path d="M118 22l1.8 4.6L124.5 28l-4.7 1.8L118 34.5l-1.8-4.7L111.5 28l4.7-1.4Z" />
        </g>
      )}
      {mood === 'lost' && (
        <text className="wisp-question" x="112" y="-2" fontSize="22" fontWeight="700" fill="#f5c542" fontFamily="Georgia, serif">
          ?
        </text>
      )}
    </svg>
  );
}
