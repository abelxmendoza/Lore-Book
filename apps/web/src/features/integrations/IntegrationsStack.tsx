import { AgentHandoffsPanel } from './AgentHandoffsPanel';
import { ConnectAiGuide } from './ConnectAiGuide';
import { ConnectedAppsPanel } from './ConnectedAppsPanel';
import { GithubPanel } from './GithubPanel';
import { InstagramPanel } from './InstagramPanel';
import { PrivacySimplePanel } from './PrivacySimplePanel';
import { SpotifyConnectionPanel } from './SpotifyConnectionPanel';
import { XConnectionPanel } from './XConnectionPanel';

/**
 * Every integration in one stack, shared by Settings → Integrations
 * (/settings/integrations) and the Account Center Integrations tab so
 * the two surfaces can never drift apart.
 *
 * Order is deliberate: what is already connected first (the visible
 * confirmation that a connection landed), then simple privacy (training
 * opt-out checklist + audit log), then how to add another, then the
 * personal-account syncs.
 */
export function IntegrationsStack() {
  return (
    <div className="space-y-4">
      <ConnectedAppsPanel />
      <AgentHandoffsPanel />
      <PrivacySimplePanel />
      <ConnectAiGuide />
      <XConnectionPanel />
      <SpotifyConnectionPanel />
      <GithubPanel />
      <InstagramPanel />
    </div>
  );
}
