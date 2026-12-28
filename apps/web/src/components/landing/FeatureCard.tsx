// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { ReactNode } from 'react';
import { LucideIcon } from 'lucide-react';
import { TiltCard3D } from './TiltCard3D';

interface FeatureCardProps {
  icon: LucideIcon;
  title: string;
  description: string;
  highlight?: string;
  children?: ReactNode;
}

export const FeatureCard = ({
  icon: Icon,
  title,
  description,
  highlight,
  children,
}: FeatureCardProps) => {
  return (
    <TiltCard3D
      maxTilt={5}
      glowColor="rgba(154, 77, 255, 0.24)"
      className="group rounded-2xl border border-purple-400/20 bg-gradient-to-b from-[#140a26]/85 to-[#090512]/90 backdrop-blur-md p-5 sm:p-6 hover:border-purple-400/50 hover:shadow-[0_20px_50px_rgba(0,0,0,0.55),0_0_32px_rgba(154,77,255,0.22)]"
    >
      <div className="flex items-start space-x-3.5 sm:space-x-4">
        <div className="flex-shrink-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl border border-purple-400/30 bg-gradient-to-br from-purple-500/25 via-fuchsia-500/15 to-cyan-400/15 flex items-center justify-center shadow-[0_0_20px_rgba(154,77,255,0.25)] group-hover:scale-105 transition-transform duration-300">
            <Icon className="h-5 w-5 sm:h-6 sm:w-6 text-purple-200" />
          </div>
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-base sm:text-lg font-semibold text-white mb-1">{title}</h3>
          {highlight && (
            <p className="text-xs sm:text-sm text-purple-300/90 font-medium mb-2">{highlight}</p>
          )}
          <p className="text-xs sm:text-sm text-white/70 leading-relaxed">{description}</p>
          {children && <div className="mt-3 sm:mt-4">{children}</div>}
        </div>
      </div>
    </TiltCard3D>
  );
};
