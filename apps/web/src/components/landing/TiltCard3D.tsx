// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { type HTMLAttributes, type PointerEvent, type ReactNode, useCallback, useRef } from 'react';
import { cn } from '../../lib/cn';

interface TiltCard3DProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** Maximum tilt angle in degrees (subtle by default for crisp readability). */
  maxTilt?: number;
  /** Glow tint for the radial pointer spotlight. */
  glowColor?: string;
}

/**
 * Interactive 3D perspective card with smooth pointer-tracked tilt and
 * radial spotlight sheen. Automatically degrades to flat static styling
 * for touch-only pointers and `prefers-reduced-motion: reduce`.
 */
export function TiltCard3D({
  children,
  className,
  maxTilt = 6,
  glowColor = 'rgba(154, 77, 255, 0.22)',
  onPointerMove,
  onPointerLeave,
  ...rest
}: TiltCard3DProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const handleMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(event);
      if (event.pointerType === 'touch') return;
      if (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        return;
      }
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;
      const rx = (0.5 - py) * maxTilt * 2;
      const ry = (px - 0.5) * maxTilt * 2;
      el.style.setProperty('--tilt-rx', `${rx.toFixed(2)}deg`);
      el.style.setProperty('--tilt-ry', `${ry.toFixed(2)}deg`);
      el.style.setProperty('--spot-x', `${(px * 100).toFixed(1)}%`);
      el.style.setProperty('--spot-y', `${(py * 100).toFixed(1)}%`);
      el.style.setProperty('--spot-opacity', '1');
    },
    [maxTilt, onPointerMove],
  );

  const handleLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      onPointerLeave?.(event);
      const el = cardRef.current;
      if (!el) return;
      el.style.setProperty('--tilt-rx', '0deg');
      el.style.setProperty('--tilt-ry', '0deg');
      el.style.setProperty('--spot-opacity', '0');
    },
    [onPointerLeave],
  );

  return (
    <div
      ref={cardRef}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={{
        transform:
          'perspective(1100px) rotateX(var(--tilt-rx, 0deg)) rotateY(var(--tilt-ry, 0deg)) translateZ(0)',
        transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), border-color 280ms ease, box-shadow 280ms ease',
        willChange: 'transform',
      }}
      className={cn('relative overflow-hidden', className)}
      {...rest}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: 'var(--spot-opacity, 0)',
          background: `radial-gradient(420px circle at var(--spot-x, 50%) var(--spot-y, 50%), ${glowColor}, transparent 68%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
