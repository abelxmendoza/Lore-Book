import { BookMarked } from 'lucide-react';
import { type PointerEvent, useCallback, useRef, useState } from 'react';

import './HeroLogo.css';

/** Primary asset first; fall back through alternates then bundled SVG. */
export const HERO_LOGO_SOURCES = [
  '/images/LoreBookLogo.jpg',
  '/images/LoreBookLogo2.jpg',
  '/images/logo.svg',
] as const;

type HeroLogoProps = {
  variant?: 'hero' | 'compact';
};

type LogoLoadState = 'loading' | 'ready' | 'fallback';

function useHeroLogoImage() {
  const [sourceIndex, setSourceIndex] = useState(0);
  const [loadState, setLoadState] = useState<LogoLoadState>('loading');

  const src = HERO_LOGO_SOURCES[sourceIndex] ?? null;
  const canRetry = sourceIndex < HERO_LOGO_SOURCES.length - 1;

  const handleLoad = useCallback(() => {
    setLoadState('ready');
  }, []);

  const handleError = useCallback(() => {
    if (canRetry) {
      setSourceIndex((index) => index + 1);
      setLoadState('loading');
      return;
    }
    setLoadState('fallback');
  }, [canRetry]);

  return { src, loadState, handleLoad, handleError };
}

function HeroLogoFallback({ variant }: { variant: 'hero' | 'compact' }) {
  return (
    <div
      className={`hero-logo-shell hero-logo-shell--fallback ${variant === 'compact' ? 'hero-logo-shell--compact' : ''}`}
      role="img"
      aria-label="LoreBook"
    >
      <div className="hero-logo-halo" aria-hidden />
      <div className="hero-logo-ring" aria-hidden />
      <div className="hero-logo-fallback-content">
        <BookMarked className="hero-logo-fallback-icon" aria-hidden />
        <span className="hero-logo-fallback-text">LoreBook</span>
      </div>
    </div>
  );
}

const SMOKE_WISPS = [1, 2, 3, 4, 5, 6] as const;
const SOUL_MOTES = [1, 2, 3, 4, 5] as const;
const BOTTOM_FLAMES = [1, 2, 3] as const;
const TOP_FLAMES = [1, 2, 3] as const;
const LEFT_FLAMES = [1, 2] as const;
const RIGHT_FLAMES = [1, 2] as const;

/** Preserves all original ghost smoke, soul motes, spectral veil, aura rim & flames,
 *  augmented with a 3D orbital spectral halo ring. */
function HeroLogoEffects() {
  return (
    <div className="hero-logo-fx" aria-hidden>
      <div className="hero-logo-spectral">
        <div className="hero-logo-veil" />
        <div className="hero-logo-aura-rim" />
        <div className="hero-logo-orbit hero-logo-orbit--outer" />
        <div className="hero-logo-orbit hero-logo-orbit--inner" />
        <div className="hero-logo-smoke">
          {SMOKE_WISPS.map((n) => (
            <span key={n} className={`hero-logo-smoke-wisp hero-logo-smoke-wisp--${n}`} />
          ))}
        </div>
        <div className="hero-logo-motes">
          {SOUL_MOTES.map((n) => (
            <span key={n} className={`hero-logo-mote hero-logo-mote--${n}`} />
          ))}
        </div>
        <div className="hero-logo-flames">
          {BOTTOM_FLAMES.map((n) => (
            <span key={`b${n}`} className={`hero-logo-flame hero-logo-flame--bottom hero-logo-flame--b${n}`} />
          ))}
          {TOP_FLAMES.map((n) => (
            <span key={`t${n}`} className={`hero-logo-flame hero-logo-flame--top hero-logo-flame--t${n}`} />
          ))}
          {LEFT_FLAMES.map((n) => (
            <span key={`l${n}`} className={`hero-logo-flame hero-logo-flame--left hero-logo-flame--l${n}`} />
          ))}
          {RIGHT_FLAMES.map((n) => (
            <span key={`r${n}`} className={`hero-logo-flame hero-logo-flame--right hero-logo-flame--r${n}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function HeroLogo({ variant = 'hero' }: HeroLogoProps) {
  const { src, loadState, handleLoad, handleError } = useHeroLogoImage();
  const stageRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    el.style.setProperty('--logo-rx', `${((0.5 - py) * 14).toFixed(2)}deg`);
    el.style.setProperty('--logo-ry', `${((px - 0.5) * 14).toFixed(2)}deg`);
    el.style.setProperty('--logo-glare-x', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--logo-glare-y', `${(py * 100).toFixed(1)}%`);
    el.style.setProperty('--logo-glare-op', '1');
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--logo-rx', '0deg');
    el.style.setProperty('--logo-ry', '0deg');
    el.style.setProperty('--logo-glare-op', '0');
  }, []);

  return (
    <div
      className={`hero-logo-frame ${variant === 'compact' ? 'hero-logo-frame--compact' : 'hero-logo-frame--hero'}`}
      data-testid="hero-logo"
      data-logo-state={loadState}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div ref={stageRef} className="hero-logo-stage hero-logo-stage--3d">
        <HeroLogoEffects />

        {loadState === 'fallback' || !src ? (
          <HeroLogoFallback variant={variant} />
        ) : (
          <div
            className={`hero-logo-shell ${variant === 'compact' ? 'hero-logo-shell--compact' : ''} ${loadState === 'loading' ? 'hero-logo-shell--loading' : ''}`}
          >
            <div className="hero-logo-halo" aria-hidden />
            <div className="hero-logo-ring" aria-hidden />
            <div className="hero-logo-glare" aria-hidden />
            <img
              key={src}
              src={src}
              alt="LoreBook"
              className="hero-logo-image"
              width={384}
              height={384}
              decoding="async"
              onLoad={handleLoad}
              onError={handleError}
            />
          </div>
        )}
      </div>
    </div>
  );
}
