// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useRef, useState } from 'react';
import { Play } from 'lucide-react';

/**
 * Product trailer v6 — a journal entry about a hard day. Wisp remembers a
 * night like it, gives advice, and the day joins the life story that every
 * connected AI can read. All people and events in it are fictional.
 * The digital-replica and robot beats are framed in the film as future
 * vision, not current capability.
 *
 * The video file lives in apps/web/public/trailer/ and is served as a static
 * asset. Nothing downloads until the visitor presses play (preload="none"
 * plus a poster frame). If the asset is ever missing, the section removes
 * itself instead of showing a broken player.
 */
export const TRAILER_SRC = '/trailer/lorebook-trailer-v6.mp4';
export const TRAILER_POSTER = '/trailer/lorebook-trailer-v6-poster.jpg';

export function TrailerSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  if (unavailable) return null;

  const start = () => {
    setPlaying(true);
    void videoRef.current?.play().catch(() => setUnavailable(true));
  };

  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8" aria-labelledby="trailer-heading">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-8">
          <p className="text-xs font-mono text-primary/80 uppercase tracking-widest mb-2">
            Watch the trailer
          </p>
          <h2 id="trailer-heading" className="text-3xl sm:text-4xl font-bold text-white mb-4">
            Put your soul into the <span className="text-primary">AI</span>
          </h2>
          <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto leading-relaxed">
            Write down your day. Wisp remembers the rest of your life, tells
            you what helped last time, and comes with you into every AI you
            connect.
          </p>
        </div>

        <div className="group relative overflow-hidden rounded-3xl border border-purple-400/35 bg-[#090512]/90 shadow-[0_28px_90px_rgba(0,0,0,0.75),0_0_80px_rgba(154,77,255,0.28)] transition-all duration-300 hover:border-purple-300/55 hover:shadow-[0_32px_100px_rgba(0,0,0,0.8),0_0_95px_rgba(154,77,255,0.38)]">
          <video
            ref={videoRef}
            className="block aspect-video w-full"
            src={TRAILER_SRC}
            poster={TRAILER_POSTER}
            preload="none"
            playsInline
            controls={playing}
            onError={() => setUnavailable(true)}
            aria-label="LoreBook trailer: someone writes about a hard day, and Wisp remembers what helped last time"
          />
          {!playing && (
            <button
              type="button"
              onClick={start}
              className="group absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/25 transition-colors hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label="Play the LoreBook trailer"
            >
              <span className="flex h-20 w-20 items-center justify-center rounded-full border border-purple-300/40 bg-purple-500/25 backdrop-blur-sm transition-transform group-hover:scale-105">
                <Play className="h-9 w-9 fill-white text-white" aria-hidden="true" />
              </span>
              <span className="text-sm font-mono uppercase tracking-widest text-white/85">
                Play trailer · 1:09
              </span>
            </button>
          )}
        </div>

        <p className="mt-6 text-center text-sm sm:text-base text-white/55">
          Then ask your AI: <span className="text-white/85">“What chapters of my life do you know?”</span>
        </p>
      </div>
    </section>
  );
}
