// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import {
  AtSign,
  Briefcase,
  Instagram,
  Layers,
  MapPin,
  Music,
} from 'lucide-react';

/**
 * "Your life already left a trail" — collection sources beyond chat:
 * socials, LinkedIn, Google Maps places, Spotify playlists, handles on
 * people, and eras. Copy stays honest about scope: own posts only, no
 * DMs, Maps is opt-in places (never live tracking), preview before import.
 */

const SOURCES = [
  {
    icon: Instagram,
    title: 'Instagram, Facebook, Threads, X',
    body: 'Your own posts and reels become dated stories, grouped by era and theme. No DMs, no comments, no follower lists — just what you chose to publish.',
  },
  {
    icon: Briefcase,
    title: 'LinkedIn is your career chapter',
    body: 'Roles, schools, and milestones anchor the work side of your timeline, so your AI knows the job arc alongside the life around it.',
  },
  {
    icon: MapPin,
    title: 'Google Maps places, opt-in',
    body: 'Drop in your Timeline export and the places you actually went attach to the eras they belong to. Places only — no live tracking, no home address, no coordinates in your lore.',
  },
  {
    icon: Music,
    title: 'Playlists are chapters too',
    body: 'The playlists you created — only yours, never followed or editorial ones — carry date ranges that name the era you were living in.',
  },
  {
    icon: AtSign,
    title: 'Handles belong to people',
    body: 'Attach social handles and accounts to the characters in your lore, so @someone in a post resolves to the actual person in your life — not a stranger with a similar name.',
  },
  {
    icon: Layers,
    title: 'Eras, in order',
    body: 'Stories, people, places, and playlists weave into named chapters of your life, ordered on one timeline. Ask any connected AI: “What chapters of my life do you know?”',
  },
] as const;

export function CollectLoreSection() {
  return (
    <section
      className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8"
      aria-labelledby="collect-lore-heading"
    >
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-8 sm:mb-12">
          <p className="text-xs font-mono text-primary/80 uppercase tracking-widest mb-3">
            Collect your lore
          </p>
          <h2
            id="collect-lore-heading"
            className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3 sm:mb-4 px-2 sm:px-0"
          >
            Your life already <span className="text-primary">left a trail</span>
          </h2>
          <p className="text-base sm:text-lg md:text-xl text-white/70 max-w-2xl mx-auto px-4 sm:px-0">
            ChatGPT, Gmail, socials, LinkedIn, Maps, Spotify — the evidence of
            who you have been is scattered across accounts. LoreBook gathers it
            into eras, previewing everything with you before anything is kept.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {SOURCES.map(({ icon: Icon, title, body }) => (
            <div
              key={title}
              className="rounded-2xl border border-white/10 bg-black/40 p-6 text-left"
            >
              <div className="rounded-lg bg-purple-500/20 p-2 w-fit mb-4">
                <Icon className="h-5 w-5 text-purple-300" aria-hidden="true" />
              </div>
              <h3 className="text-lg font-semibold text-white mb-2">{title}</h3>
              <p className="text-sm text-white/65 leading-relaxed">{body}</p>
            </div>
          ))}
        </div>

        <p className="mt-8 text-center text-sm text-white/45 max-w-2xl mx-auto">
          Every import keeps its provenance — where it came from, how confident
          LoreBook is, and what needs your call. Contradictions get flagged for
          review, never silently overwritten.
        </p>
      </div>
    </section>
  );
}
