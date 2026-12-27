import { lazy, Suspense } from 'react';
import { useLocation } from 'react-router-dom';

import { stripDemoPrefix } from '../../utils/navSections';
import { LoadingSkeleton } from '../discovery/LoadingSkeleton';
import { PanelBoundary } from '../discovery/PanelBoundary';

const PANELS = {
  confirm: lazy(() =>
    import('../discovery/MemoryReviewQueuePanel').then((m) => ({ default: m.MemoryReviewQueuePanel })),
  ),
  contradictions: lazy(() =>
    import('../discovery/ContradictionsPanel').then((m) => ({ default: m.ContradictionsPanel })),
  ),
  resolve: lazy(() =>
    import('../discovery/TruthSeekerPanel').then((m) => ({ default: m.TruthSeekerPanel })),
  ),
  corrections: lazy(() =>
    import('../correction-dashboard/CorrectionDashboard').then((m) => ({ default: m.CorrectionDashboard })),
  ),
  continuity: lazy(() =>
    import('../continuity/ContinuityDashboard').then((m) => ({ default: m.ContinuityDashboard })),
  ),
};

type ReviewPanelId = keyof typeof PANELS;

function resolvePanel(pathname: string): ReviewPanelId {
  const segment = stripDemoPrefix(pathname).split('/')[2] ?? '';
  return segment in PANELS ? (segment as ReviewPanelId) : 'confirm';
}

/** Everything LoreBook needs a person to confirm, settle or correct. */
export function ReviewHub() {
  const { pathname } = useLocation();
  const id = resolvePanel(pathname);
  const Panel = PANELS[id];

  return (
    <PanelBoundary key={id}>
      <Suspense fallback={<LoadingSkeleton />}>
        <Panel />
      </Suspense>
    </PanelBoundary>
  );
}
