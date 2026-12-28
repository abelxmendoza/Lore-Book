// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.
import { INTEGRATION_COUNT, INTEGRATION_GROUPS } from '../../lib/integrationsCatalog';

const statusClass = (status: string) =>
  status === 'Built'
    ? 'border-green-500/30 text-green-300'
    : status === 'Building' || status === 'Planned'
      ? 'border-amber-500/30 text-amber-300'
      : 'border-cyan-500/30 text-cyan-300';

/**
 * variant="landing": grouped cards with chips + one-line why (visible, not buried).
 * variant="full": every integration with why, how it connects, honest status,
 * and the group's privacy guardrail.
 */
export function IntegrationsSection({ variant = 'landing' }: { variant?: 'landing' | 'full' }) {
  const full = variant === 'full';
  return (
    <section className="py-16 px-4 sm:px-6 lg:px-8" aria-label="Connections and integrations">
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-12">
          <span className="inline-block text-xs font-semibold tracking-widest uppercase text-primary/80 bg-primary/10 border border-primary/20 px-3 py-1 rounded-full">
            👻 Connections &amp; integrations
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold text-white mt-4 mb-3">
            {INTEGRATION_COUNT}+ ways your life gets in — and every AI that can read it back
          </h2>
          <p className="text-white/60 max-w-2xl mx-auto">
            Collect your lore from where it already lives, weave it into chapters, print your
            biography, and carry yourself into every AI. You export and log in yourself —
            LoreBook never asks for a password, and nothing is filed before you preview it.
          </p>
        </div>

        <div className={full ? 'space-y-10' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'}>
          {INTEGRATION_GROUPS.map((group) => (
            <div
              key={group.id}
              className="rounded-2xl border border-border/60 bg-black/40 backdrop-blur-sm p-6"
            >
              <h3 className="text-white font-semibold text-lg mb-2">{group.title}</h3>
              <p className="text-sm text-white/60 leading-relaxed mb-4">{group.why}</p>

              {full ? (
                <ul className="space-y-4">
                  {group.items.map((item) => (
                    <li key={item.name} className="border-t border-white/5 pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-white font-medium text-sm">{item.name}</span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border ${statusClass(item.status)}`}>
                          {item.status}
                        </span>
                      </div>
                      <p className="text-sm text-white/60 mt-1">{item.why}</p>
                      <p className="text-xs text-white/40 mt-1">How: {item.how}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="flex flex-wrap gap-2" aria-label={`${group.title} integrations`}>
                  {group.items.map((item) => (
                    <li
                      key={item.name}
                      title={`${item.why} (${item.status})`}
                      className="text-xs text-white/75 bg-white/5 border border-white/10 rounded-full px-3 py-1"
                    >
                      {item.name}
                      {(item.status === 'Building' || item.status === 'Planned') && (
                        <span className="text-amber-300"> · {item.status.toLowerCase()}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <p className="text-xs text-white/40 leading-relaxed mt-4">{group.guardrail}</p>
            </div>
          ))}
        </div>

        <p className="text-center text-sm text-white/50 mt-10 max-w-2xl mx-auto">
          Honest labels: <span className="text-green-300">Built</span> is live today,{' '}
          <span className="text-cyan-300">Built · new</span> is built but not yet run against a
          real export, <span className="text-cyan-300">Guided export</span> means you export or
          sign in yourself (no fake one-click sync), and{' '}
          <span className="text-amber-300">Building/Planned</span> is not available yet. Every
          story keeps its provenance and its real date — never the day you imported it.
        </p>
      </div>
    </section>
  );
}
