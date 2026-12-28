// © 2026 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { LandingHeader } from '../components/landing/LandingHeader';
import { LandingFooter } from '../components/landing/LandingFooter';
import { LandingAtmosphere3D } from '../components/landing/LandingAtmosphere3D';
import { LoreOfLoreBookContent } from '../components/landing/LoreOfLoreBook';
import { CTASection } from '../components/landing/CTASection';

export default function Lore() {
  return (
    <div className="relative min-h-screen bg-[#07040d] bg-[radial-gradient(ellipse_75%_40%_at_50%_0%,rgba(120,45,235,0.22),transparent_65%),radial-gradient(ellipse_60%_45%_at_85%_60%,rgba(34,211,238,0.08),transparent_60%)] overflow-x-clip">
      <LandingAtmosphere3D />
      <LandingHeader />

      <main className="relative z-10 pt-16 min-w-0 overflow-x-clip">
        <LoreOfLoreBookContent />

        <CTASection
          title="Write your own lore."
          description="LoreBook Chronicle is the product remembering itself. Your story works the same way — talk once, carry forward forever."
          primaryAction={{
            label: 'Start a conversation',
            path: '/login',
          }}
          secondaryAction={{
            label: 'Explore features',
            path: '/features',
          }}
        />
      </main>

      <LandingFooter />
    </div>
  );
}
