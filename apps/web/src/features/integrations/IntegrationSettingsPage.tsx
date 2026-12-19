import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

import { IntegrationsStack } from './IntegrationsStack';

/**
 * Settings → Integrations (/settings/integrations): the one place that
 * shows every app connected to this account and how to connect another.
 * Same dark surface as Account Center, which embeds the same stack in
 * its Integrations tab.
 */
export function IntegrationSettingsPage() {
  return (
    <div className="min-h-screen bg-[#080510] text-white">
      <div className="relative z-10 mx-auto max-w-3xl px-4 py-10 sm:px-8">
        <Link
          to="/account"
          className="mb-8 inline-flex w-fit items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3 py-2 text-sm font-medium text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Settings
        </Link>

        <div className="mb-6">
          <p className="text-sm uppercase tracking-widest text-white/40">Settings</p>
          <h1 className="mt-1 text-3xl font-bold">Integrations</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/50">
            Everything connected to your lore, in one place. AI apps you approve appear
            under Connected AI apps with their permissions — revoke one and its access
            stops immediately. Connect another AI, or sync a personal account, below.
          </p>
        </div>

        <IntegrationsStack />
      </div>
    </div>
  );
}
