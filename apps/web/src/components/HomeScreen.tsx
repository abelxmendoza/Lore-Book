// HomeScreen — leads with BOTH: connected AIs (the wedge) and your story
// (biography + current-state role). Then one review queue, then recent chats.
// Ranking panels, full X panel, What Changed, and duplicate CTAs left home
// Dec 2026; their components remain in tree (docs/legacy-code-map.md).

import { MessageSquareText, ArrowRight, Clock, BookOpen } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { useChatThreadContext, useRecentChatThreads } from '../contexts/ChatThreadContext';
import { useAuth } from '../lib/supabase';
import { isDemoRuntimeActive } from '../lib/demoRuntime';

import { LivingBiographyCard } from './biography/LivingBiographyCard';
import { ConnectedAIsStrip } from './home/ConnectedAIsStrip';
import { CurrentRoleLine } from './home/CurrentRoleLine';
import { ReviewQueueCard } from './home/ReviewQueueCard';

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const HomeScreen = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const recentThreads = useRecentChatThreads(3);
  const { threadListState } = useChatThreadContext();

  const demoRuntime = isDemoRuntimeActive();
  const displayName = demoRuntime
    ? 'Demo'
    : user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email?.split('@')[0] ||
      'there';

  return (
    <div className="min-w-0 w-full">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 md:px-8 py-6 md:py-10 space-y-6">
        {/* Greeting + the one New chat CTA */}
        <div className="relative overflow-hidden rounded-2xl border border-white/8 bg-gradient-to-br from-white/[0.04] via-black/20 to-cyan-500/[0.06] px-4 py-5 sm:px-5">
          <div
            className="pointer-events-none absolute inset-0 opacity-70"
            style={{
              background:
                'radial-gradient(ellipse 70% 80% at 0% 50%, rgba(34,211,238,0.08), transparent 55%)',
            }}
          />
          <div className="relative flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-white truncate tracking-tight">
                {getGreeting()},{' '}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-200 to-violet-200">
                  {displayName}
                </span>
              </h1>
              <p className="text-sm text-white/40 mt-1">
                {new Date().toLocaleDateString(undefined, {
                  weekday: 'long', month: 'long', day: 'numeric',
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              aria-label="New chat"
              className="flex shrink-0 items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 hover:border-cyan-400/50 hover:bg-cyan-500/15 px-3 py-2 sm:px-4 text-sm font-medium text-cyan-200 transition-all touch-manipulation"
            >
              <MessageSquareText className="h-4 w-4" />
              <span className="hidden sm:inline">New chat</span>
            </button>
          </div>
        </div>

        {/* Lead with both: connected AIs + your story right now */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <ConnectedAIsStrip />
          <div className="space-y-4">
            <LivingBiographyCard />
            <div className="rounded-2xl border border-white/8 bg-gradient-to-b from-white/[0.03] to-black/30 p-4">
              <CurrentRoleLine />
            </div>
          </div>
        </div>

        {/* One review queue */}
        <ReviewQueueCard />

        {/* Recent conversations */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-cyan-400/70" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-white/40">
                Recent conversations
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              className="text-[11px] text-white/30 hover:text-white/60 transition-colors flex items-center gap-0.5"
            >
              All chats <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            {recentThreads.length > 0 ? (
              recentThreads.map((thread) => (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => navigate(`/chat/${thread.id}`)}
                  className="group flex-1 rounded-xl border border-white/5 bg-black/20 hover:border-cyan-500/30 hover:bg-cyan-500/5 px-3 py-2.5 text-left transition-all duration-200"
                >
                  <p className="text-sm font-medium text-white truncate group-hover:text-cyan-100 transition-colors">
                    {thread.title}
                  </p>
                  <div className="flex items-center gap-1 mt-1">
                    <Clock className="h-3 w-3 text-white/25" />
                    <span className="text-xs text-white/30">{formatRelativeTime(thread.updatedAt)}</span>
                  </div>
                </button>
              ))
            ) : threadListState.status === 'loading' ? (
              <div className="flex-1 rounded-xl border border-dashed border-white/8 px-3 py-4 text-center" role="status">
                <p className="text-xs text-white/25">Loading conversations…</p>
              </div>
            ) : threadListState.status === 'error' ? (
              <div className="flex-1 rounded-xl border border-dashed border-white/8 px-3 py-4 text-center" role="alert">
                <p className="text-xs text-white/25">Conversations unavailable</p>
              </div>
            ) : (
              <div className="flex-1 rounded-xl border border-dashed border-white/8 px-3 py-4 text-center">
                <p className="text-xs text-white/25">No conversations yet — start one above.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
