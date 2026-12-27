import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useGuest } from '../contexts/GuestContext';
import { useEntityCounts } from '../hooks/useEntityCounts';
import { cn } from '../lib/cn';
import { isDemoRuntimeActive } from '../lib/demoRuntime';
import { useAuth } from '../lib/supabase';
import { getActiveNavTab, type NavSection } from '../utils/navSections';
import type { SurfaceKey } from '../utils/routeMapping';

type SectionTabsProps = {
  section: NavSection;
  surface: SurfaceKey;
};

/** Switches between the pages that share one menu entry. */
export function SectionTabs({ section, surface }: SectionTabsProps) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { isGuest } = useGuest();
  const demo = isDemoRuntimeActive();
  const counts = useEntityCounts(user?.id ?? (demo ? 'demo' : isGuest ? 'guest' : 'anonymous'));
  const active = getActiveNavTab(section, pathname, surface);
  const activeRef = useRef<HTMLAnchorElement>(null);

  // On a phone the row scrolls sideways; keep the open page's tab in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [active?.route]);

  if (!section.tabs) return null;

  const tabs = section.tabs.filter((tab) => !demo || !tab.hideInDemo || tab === active);

  return (
    <nav
      aria-label={`${section.label} pages`}
      data-testid="section-tabs"
      className="shrink-0 border-b border-white/10 bg-black"
    >
      <div className="flex gap-1 overflow-x-auto px-3 scrollbar-none sm:px-6 lg:px-8">
        {tabs.map((tab) => {
          const isActive = tab === active;
          const count = tab.count && counts ? counts[tab.count] : 0;
          return (
            <Link
              key={tab.route}
              ref={isActive ? activeRef : undefined}
              to={demo ? `/demo${tab.route}` : tab.route}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                isActive
                  ? 'border-primary text-white'
                  : 'border-transparent text-white/60 hover:text-white',
              )}
            >
              {tab.label}
              {count > 0 && <span className="text-xs text-white/50">{count}</span>}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
