// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useEffect, useRef } from 'react';

interface Particle3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  hue: 'purple' | 'lavender' | 'cyan' | 'gold';
  phase: number;
}

const COLORS: Record<Particle3D['hue'], string> = {
  purple: '154, 77, 255',
  lavender: '216, 180, 254',
  cyan: '103, 232, 249',
  gold: '245, 197, 66',
};

/**
 * Lightweight 3D-projected atmospheric starfield & spectral lore threads
 * for the LoreBook landing page.
 *
 * - Runs on a single 2D canvas using true perspective projection (x/z, y/z)
 *   so there is zero heavy WebGL/Three.js bundle overhead.
 * - Responds subtly to pointer parallax and scroll depth.
 * - Renders one static atmospheric frame (or disables motion) when
 *   `prefers-reduced-motion: reduce` is enabled.
 */
export function LandingAtmosphere3D() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // Deterministic seeded PRNG for consistent initial layout
    let seed = 1337;
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    const count = width < 768 ? 48 : 88;
    const particles: Particle3D[] = Array.from({ length: count }, () => {
      const r = rand();
      const hue: Particle3D['hue'] =
        r > 0.86 ? 'gold' : r > 0.72 ? 'cyan' : r > 0.35 ? 'lavender' : 'purple';
      return {
        x: (rand() - 0.5) * 1800,
        y: (rand() - 0.5) * 1200,
        z: 180 + rand() * 1100,
        vx: (rand() - 0.5) * 10,
        vy: -8 - rand() * 16,
        vz: -18 - rand() * 24,
        radius: 1.4 + rand() * 2.6,
        hue,
        phase: rand() * Math.PI * 2,
      };
    });

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.tx = (e.clientX / Math.max(1, width) - 0.5) * 90;
      pointer.ty = (e.clientY / Math.max(1, height) - 0.5) * 60;
    };

    window.addEventListener('resize', resize, { passive: true });
    if (!reducedMotion) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
    }

    let rafId = 0;
    let last = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now * 0.001;

      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;

      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.45;
      const focal = 620;
      const scrollY = window.scrollY || 0;

      // Subtle 3D spectral lore ribbons curving across deep space
      ctx.save();
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        ctx.beginPath();
        const yBase = height * (rIdx === 0 ? 0.32 : 0.68) - (scrollY * (rIdx === 0 ? 0.08 : 0.05)) % height;
        for (let x = 0; x <= width; x += 36) {
          const nx = x / Math.max(1, width);
          const wave =
            Math.sin(nx * 5.2 + t * (0.45 + rIdx * 0.15) + rIdx * 2.1) * 44 +
            Math.cos(nx * 2.4 - t * 0.3) * 22 +
            pointer.y * 0.25;
          const y = yBase + wave;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        const grad = ctx.createLinearGradient(0, 0, width, 0);
        grad.addColorStop(0, 'rgba(154, 77, 255, 0)');
        grad.addColorStop(0.3, rIdx === 0 ? 'rgba(154, 77, 255, 0.14)' : 'rgba(103, 232, 249, 0.09)');
        grad.addColorStop(0.7, rIdx === 0 ? 'rgba(245, 197, 66, 0.11)' : 'rgba(185, 140, 255, 0.13)');
        grad.addColorStop(1, 'rgba(154, 77, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = rIdx === 0 ? 1.8 : 1.3;
        ctx.stroke();
      }
      ctx.restore();

      // 3D perspective motes
      const projected: Array<{ sx: number; sy: number; size: number; alpha: number; rgb: string }> = [];
      for (const p of particles) {
        if (!reducedMotion) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          if (p.z < 90) {
            p.z = 1220;
            p.x = (rand() - 0.5) * 1800;
            p.y = (rand() - 0.5) * 1200;
          }
          if (p.y < -680) p.y = 680;
        }

        const scale = focal / p.z;
        const sx = cx + (p.x - pointer.x * 1.4) * scale;
        const sy = cy + (p.y - pointer.y * 1.4 - (scrollY * 0.18) % 900) * scale;
        if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) continue;

        const depthFade = Math.min(1, Math.max(0, (1240 - p.z) / 860));
        const twinkle = 0.55 + 0.45 * Math.sin(t * 2.2 + p.phase);
        const alpha = depthFade * twinkle * 0.72;
        const size = Math.max(0.8, p.radius * scale * 1.15);
        projected.push({ sx, sy, size, alpha, rgb: COLORS[p.hue] });
      }

      // Faint constellation links between close foreground motes
      ctx.lineWidth = 0.7;
      for (let i = 0; i < projected.length; i++) {
        const a = projected[i];
        if (a.size < 1.8) continue;
        for (let j = i + 1; j < projected.length; j++) {
          const b = projected[j];
          const dx = a.sx - b.sx;
          const dy = a.sy - b.sy;
          const dist2 = dx * dx + dy * dy;
          if (dist2 < 14500) {
            const linkAlpha = (1 - dist2 / 14500) * 0.12 * Math.min(a.alpha, b.alpha);
            ctx.strokeStyle = `rgba(185, 140, 255, ${linkAlpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.stroke();
          }
        }
      }

      // Draw glowing depth motes
      for (const pt of projected) {
        ctx.beginPath();
        ctx.fillStyle = `rgba(${pt.rgb}, ${pt.alpha.toFixed(3)})`;
        ctx.arc(pt.sx, pt.sy, pt.size, 0, Math.PI * 2);
        ctx.fill();
        if (pt.size > 2.2) {
          ctx.beginPath();
          ctx.fillStyle = `rgba(${pt.rgb}, ${(pt.alpha * 0.22).toFixed(3)})`;
          ctx.arc(pt.sx, pt.sy, pt.size * 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 opacity-85"
    />
  );
}
