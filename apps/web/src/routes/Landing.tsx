// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { LandingHeader } from '../components/landing/LandingHeader';
import { LandingFooter } from '../components/landing/LandingFooter';
import { LandingAtmosphere3D } from '../components/landing/LandingAtmosphere3D';
import { HeroSection } from '../components/landing/HeroSection';
import { WispSection } from '../components/landing/WispSection';
import { TrailerSection } from '../components/landing/TrailerSection';
import { LandingTabsSection } from '../components/landing/LandingTabsSection';
import { IntegrationsSection } from '../components/landing/IntegrationsSection';
import { CTASection } from '../components/landing/CTASection';
import { FounderContact } from '../components/landing/FounderContact';

export default function Landing() {
  return (
    <div className="relative min-h-screen bg-[#07040d] bg-[radial-gradient(ellipse_75%_40%_at_50%_0%,rgba(120,45,235,0.22),transparent_65%),radial-gradient(ellipse_60%_45%_at_85%_60%,rgba(34,211,238,0.08),transparent_60%)] overflow-x-clip">
      <LandingAtmosphere3D />
      <LandingHeader />

      <main className="relative z-10">
        <HeroSection />

        <TrailerSection />

        <WispSection />

        <IntegrationsSection />

        <LandingTabsSection />

        <CTASection
          title="Ready to stop starting over?"
          description="Collect your lore, weave your chapters, print your biography, carry yourself into every AI — or explore the demo with no account first."
          primaryAction={{
            label: 'Start a conversation',
            path: '/login',
          }}
          secondaryAction={{
            label: 'Try demo',
            path: '/demo',
          }}
        />

        <section className="py-12 sm:py-16 px-4 sm:px-6 lg:px-8 bg-black/20">
          <div className="max-w-4xl mx-auto">
            <h2 className="text-2xl sm:text-3xl font-bold text-white mb-6 sm:mb-8 text-center px-2 sm:px-0">
              From the founder
            </h2>
            <div className="rounded-xl border border-border/60 bg-black/40 backdrop-blur-sm p-4 sm:p-6 md:p-8">
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-6">
                <img
                  src="/branding/mePro.JPG"
                  alt="Abel Mendoza, Founder"
                  className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover flex-shrink-0 border-2 border-white/10"
                />
                <div className="flex-1 text-center sm:text-left">
                  <p className="text-xs font-mono text-primary/70 uppercase tracking-widest mb-1">
                    Abel Mendoza · Founder
                  </p>
                  <p className="text-sm sm:text-base text-white/70 leading-relaxed mb-3">
                    I built LoreBook after pouring my life into general AI tools that forgot everything between
                    sessions — and after trying to write my own autobiography and drowning in tangents.
                  </p>
                  <p className="text-sm sm:text-base text-white/55 leading-relaxed">
                    The goal is simple: talk once, carry forward forever, and turn a life into lore you can
                    actually read.
                  </p>
                  <FounderContact className="text-center sm:text-left" />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <LandingFooter />
    </div>
  );
}
