import { lazy, Suspense, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { isDemoRuntimeActive } from '../../lib/demoRuntime';
import { MOVED_DISCOVERY_PANELS } from '../../utils/navSections';
import { DiscoveryLayout } from './DiscoveryLayout';
import { DiscoveryOverview } from './DiscoveryOverview';
import { LoadingSkeleton } from './LoadingSkeleton';
import { PanelBoundary } from './PanelBoundary';
import { PanelBreadcrumb } from './PanelBreadcrumb';
import { DiscoveryDevelopmentNotice } from './DiscoveryDevelopmentNotice';

// Each panel is lazy-loaded — zero cost until its route is active.
const RelationshipsAnalyticsPanel = lazy(() =>
  import('./RelationshipsAnalyticsPanel').then(m => ({ default: m.RelationshipsAnalyticsPanel }))
);
const InsightsAndPredictionsPanel = lazy(() =>
  import('./InsightsAndPredictionsPanel').then(m => ({ default: m.InsightsAndPredictionsPanel }))
);
const DecisionMemoryPanel = lazy(() =>
  import('./DecisionMemoryPanel').then(m => ({ default: m.DecisionMemoryPanel }))
);
const ShadowAnalyticsPanel = lazy(() =>
  import('./ShadowAnalyticsPanel').then(m => ({ default: m.ShadowAnalyticsPanel }))
);
const XpAnalyticsPanel = lazy(() =>
  import('./XpAnalyticsPanel').then(m => ({ default: m.XpAnalyticsPanel }))
);
const ReactionsResiliencePanel = lazy(() =>
  import('./ReactionsResiliencePanel').then(m => ({ default: m.ReactionsResiliencePanel }))
);
const MemoryManagementPanel = lazy(() =>
  import('./MemoryManagementPanel').then(m => ({ default: m.MemoryManagementPanel }))
);
const ImportLorePanel = lazy(() =>
  import('./ImportLorePanel').then(m => ({ default: m.ImportLorePanel }))
);
const MemoryFadePanel = lazy(() =>
  import('./MemoryFadePanel').then(m => ({ default: m.MemoryFadePanel }))
);
const ActivityCalendarPanel = lazy(() =>
  import('./ActivityCalendarPanel').then(m => ({ default: m.ActivityCalendarPanel }))
);
const LifeStatsPanel = lazy(() =>
  import('./LifeStatsPanel').then(m => ({ default: m.LifeStatsPanel }))
);
const AchievementsPanel = lazy(() =>
  import('./AchievementsPanel').then(m => ({ default: m.AchievementsPanel }))
);
const MemoryFabricPanel = lazy(() =>
  import('./MemoryFabricPanel').then(m => ({ default: m.MemoryFabricPanel }))
);
const CharactersAnalyticsPanel = lazy(() =>
  import('./CharactersAnalyticsPanel').then(m => ({ default: m.CharactersAnalyticsPanel }))
);
const AnalyticsModuleRoute = lazy(() =>
  import('./AnalyticsModuleRoute').then(m => ({ default: m.AnalyticsModuleRoute }))
);
const KnowledgeRecords = lazy(() =>
  import('../../routes/WhatAIKnows')
);

const PanelFallback = () => (
  <div className="pt-2">
    <LoadingSkeleton />
  </div>
);

// Wraps every panel route: isolated error boundary + breadcrumb nav
const Panel = ({ children }: { children: ReactNode }) => (
  <PanelBoundary>
    <PanelBreadcrumb />
    {children}
  </PanelBoundary>
);

/** Old hub links keep their query, and stay in the demo when opened there. */
const MovedPanel = ({ to }: { to: string }) => {
  const { search, hash } = useLocation();
  const pathname = isDemoRuntimeActive() ? `/demo${to}` : to;
  return <Navigate to={{ pathname, search, hash }} replace />;
};

export const DiscoveryHub = ({ onOpenAppSidebar }: { onOpenAppSidebar?: () => void } = {}) => (
  <DiscoveryLayout onOpenAppSidebar={onOpenAppSidebar}>
    <DiscoveryDevelopmentNotice />
    <Suspense fallback={<PanelFallback />}>
      <Routes>
        {/* Overview — the intelligence dashboard */}
        <Route index element={<DiscoveryOverview />} />

        {/* Panels that moved into the main menu. Their components are unchanged. */}
        {Object.entries(MOVED_DISCOVERY_PANELS).map(([segment, route]) => (
          <Route key={segment} path={segment} element={<MovedPanel to={route} />} />
        ))}

        {/* Insights panels */}
        <Route path="relationships"        element={<Panel><RelationshipsAnalyticsPanel /></Panel>} />
        <Route path="insights-predictions" element={<Panel><InsightsAndPredictionsPanel /></Panel>} />
        <Route path="decisions"            element={<Panel><DecisionMemoryPanel /></Panel>} />
        <Route path="shadow"               element={<Panel><ShadowAnalyticsPanel /></Panel>} />
        <Route path="xp"                   element={<Panel><XpAnalyticsPanel /></Panel>} />
        <Route path="reactions-resilience" element={<Panel><ReactionsResiliencePanel /></Panel>} />
        <Route path="activity"             element={<Panel><ActivityCalendarPanel /></Panel>} />
        <Route path="life-stats"           element={<Panel><LifeStatsPanel /></Panel>} />
        <Route path="achievements"         element={<Panel><AchievementsPanel /></Panel>} />
        <Route path="characters"           element={<Panel><CharactersAnalyticsPanel /></Panel>} />
        <Route path="memory-fabric"        element={<Panel><MemoryFabricPanel /></Panel>} />
        {/* Legacy analytics module keys → shared handler */}
        {/* Life Saga is the single canonical story-reading surface. */}
        <Route path="saga"                 element={<Navigate to="/saga" replace />} />
        <Route path="map"                  element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="predictions"          element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="search"               element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="insights"             element={<Navigate to="/discovery/insights-predictions" replace />} />

        {/* Data & Control panels */}
        {/* Living Memory controls moved to Account → Memory & Data (2026-12-22). */}
        <Route path="living-memory"        element={<Navigate to="/account?tab=memory" replace />} />
        <Route path="import-lore"          element={<Panel><ImportLorePanel /></Panel>} />
        <Route path="memory-management"    element={<Panel><MemoryManagementPanel /></Panel>} />
        <Route path="memory-fade"          element={<Panel><MemoryFadePanel /></Panel>} />
        <Route path="knowledge-records"    element={<Panel><KnowledgeRecords /></Panel>} />
      </Routes>
    </Suspense>
  </DiscoveryLayout>
);
