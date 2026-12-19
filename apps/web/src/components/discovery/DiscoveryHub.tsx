import { lazy, Suspense, type ReactNode } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DiscoveryLayout } from './DiscoveryLayout';
import { DiscoveryOverview } from './DiscoveryOverview';
import { LoadingSkeleton } from './LoadingSkeleton';
import { PanelBoundary } from './PanelBoundary';
import { PanelBreadcrumb } from './PanelBreadcrumb';
import { DiscoveryDevelopmentNotice } from './DiscoveryDevelopmentNotice';

// Each panel is lazy-loaded — zero cost until its route is active.
const SoulProfilePanel = lazy(() =>
  import('./SoulProfilePanel').then(m => ({ default: m.SoulProfilePanel }))
);
const RevealedSelfPanel = lazy(() =>
  import('./RevealedSelfPanel').then(m => ({ default: m.RevealedSelfPanel }))
);
const ContradictionsPanel = lazy(() =>
  import('./ContradictionsPanel').then(m => ({ default: m.ContradictionsPanel }))
);
const IdentityPulsePanel = lazy(() =>
  import('../identity/IdentityPulsePanel').then(m => ({ default: m.IdentityPulsePanel }))
);
const RelationshipsAnalyticsPanel = lazy(() =>
  import('./RelationshipsAnalyticsPanel').then(m => ({ default: m.RelationshipsAnalyticsPanel }))
);
const InsightsAndPredictionsPanel = lazy(() =>
  import('./InsightsAndPredictionsPanel').then(m => ({ default: m.InsightsAndPredictionsPanel }))
);
const ValuesAndHabitsPanel = lazy(() =>
  import('./ValuesAndHabitsPanel').then(m => ({ default: m.ValuesAndHabitsPanel }))
);
const DecisionMemoryPanel = lazy(() =>
  import('./DecisionMemoryPanel').then(m => ({ default: m.DecisionMemoryPanel }))
);
const LifeArcPanel = lazy(() =>
  import('./LifeArcPanel').then(m => ({ default: m.LifeArcPanel }))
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
const LivingMemoryPanel = lazy(() =>
  import('./LivingMemoryPanel').then(m => ({ default: m.LivingMemoryPanel }))
);
const ImportLorePanel = lazy(() =>
  import('./ImportLorePanel').then(m => ({ default: m.ImportLorePanel }))
);
const MemoryReviewQueuePanel = lazy(() =>
  import('./MemoryReviewQueuePanel').then(m => ({ default: m.MemoryReviewQueuePanel }))
);
const ContinuityDashboard = lazy(() =>
  import('../continuity/ContinuityDashboard').then(m => ({ default: m.ContinuityDashboard }))
);
const CorrectionDashboard = lazy(() =>
  import('../correction-dashboard/CorrectionDashboard').then(m => ({ default: m.CorrectionDashboard }))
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
const TruthSeekerPanel = lazy(() =>
  import('./TruthSeekerPanel').then(m => ({ default: m.TruthSeekerPanel }))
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

export const DiscoveryHub = ({ onOpenAppSidebar }: { onOpenAppSidebar?: () => void } = {}) => (
  <DiscoveryLayout onOpenAppSidebar={onOpenAppSidebar}>
    <DiscoveryDevelopmentNotice />
    <Suspense fallback={<PanelFallback />}>
      <Routes>
        {/* Overview — the intelligence dashboard */}
        <Route index element={<DiscoveryOverview />} />

        {/* Insights panels */}
        <Route path="soul-profile"         element={<Panel><SoulProfilePanel /></Panel>} />
        <Route path="revealed-self"        element={<Panel><RevealedSelfPanel /></Panel>} />
        <Route path="contradictions"       element={<Panel><ContradictionsPanel /></Panel>} />
        <Route path="identity"             element={<Panel><IdentityPulsePanel /></Panel>} />
        <Route path="relationships"        element={<Panel><RelationshipsAnalyticsPanel /></Panel>} />
        <Route path="insights-predictions" element={<Panel><InsightsAndPredictionsPanel /></Panel>} />
        <Route path="values-habits"        element={<Panel><ValuesAndHabitsPanel /></Panel>} />
        <Route path="decisions"            element={<Panel><DecisionMemoryPanel /></Panel>} />
        <Route path="life-arc"             element={<Panel><LifeArcPanel /></Panel>} />
        <Route path="shadow"               element={<Panel><ShadowAnalyticsPanel /></Panel>} />
        <Route path="xp"                   element={<Panel><XpAnalyticsPanel /></Panel>} />
        <Route path="reactions-resilience" element={<Panel><ReactionsResiliencePanel /></Panel>} />
        <Route path="activity"             element={<Panel><ActivityCalendarPanel /></Panel>} />
        <Route path="life-stats"           element={<Panel><LifeStatsPanel /></Panel>} />
        <Route path="achievements"         element={<Panel><AchievementsPanel /></Panel>} />
        <Route path="characters"           element={<Panel><CharactersAnalyticsPanel /></Panel>} />
        <Route path="memory-fabric"        element={<Panel><MemoryFabricPanel /></Panel>} />
        <Route path="truth-seeker"         element={<Panel><TruthSeekerPanel /></Panel>} />
        {/* Legacy analytics module keys → shared handler */}
        {/* Life Saga is the single canonical story-reading surface. */}
        <Route path="saga"                 element={<Navigate to="/saga" replace />} />
        <Route path="map"                  element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="predictions"          element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="search"               element={<Panel><AnalyticsModuleRoute /></Panel>} />
        <Route path="insights"             element={<Navigate to="/discovery/insights-predictions" replace />} />

        {/* Data & Control panels */}
        <Route path="living-memory"        element={<Panel><LivingMemoryPanel /></Panel>} />
        <Route path="import-lore"          element={<Panel><ImportLorePanel /></Panel>} />
        <Route path="memory-management"    element={<Panel><MemoryManagementPanel /></Panel>} />
        <Route path="memory-review"        element={<Panel><MemoryReviewQueuePanel /></Panel>} />
        <Route path="continuity"           element={<Panel><ContinuityDashboard /></Panel>} />
        <Route path="correction-dashboard" element={<Panel><CorrectionDashboard /></Panel>} />
        <Route path="memory-fade"          element={<Panel><MemoryFadePanel /></Panel>} />
        <Route path="knowledge-records"    element={<Panel><KnowledgeRecords /></Panel>} />
      </Routes>
    </Suspense>
  </DiscoveryLayout>
);
