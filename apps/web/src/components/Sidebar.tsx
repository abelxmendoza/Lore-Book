import { useEffect } from 'react';
import { BookMarked, CalendarDays, MessageSquareText, Search, Sparkles, Users, BookOpen, MapPin, Crown, Compass, Settings, UserCog, HelpCircle, Images, Eye, Hash, Building2, Zap, X, Heart, Target, ExternalLink, Briefcase, TreePine, FileText, Shield, ChevronRight, Anchor, Clock3, BrainCircuit, Plug } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';

import { Logo } from './Logo';
import { Button } from './ui/button';
import { config } from '../config/env';
import { useAuth } from '../lib/supabase';
import { useGuest } from '../contexts/GuestContext';
import { getGuestUsage } from '../components/guest/guestExperience';
import { useAccountAuthority } from '../hooks/useAccountAuthority';
import { canAccessAdmin } from '../middleware/roleGuard';
import { cn } from '../lib/cn';
import { isDemoRuntimeActive, clearDemoSession } from '../lib/demoRuntime';
import { lorebookEditUrl } from '../lib/lorebookLibrary';
import { UserAvatarButton } from './UserAvatarButton';

import { surfaceToRoute, type SurfaceKey } from '../utils/routeMapping';
import { useEntityCounts } from '../hooks/useEntityCounts';

interface SidebarProps {
  activeSurface?: SurfaceKey;
  onSurfaceChange?: (surface: SurfaceKey) => void;
  onToggleDevMode?: () => void;
  devModeEnabled?: boolean;
  isMobileDrawerOpen?: boolean;
  onMobileDrawerClose?: () => void;
}

const SidebarContent = ({
  activeSurface,
  onSurfaceChange,
  onToggleDevMode,
  devModeEnabled,
  onMobileDrawerClose
}: Omit<SidebarProps, 'isMobileDrawerOpen'>) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { isGuest, guestState } = useGuest();
  const guestUsage = getGuestUsage(guestState);
  const demoRuntime = isDemoRuntimeActive();
  // Demo sandbox never shows the authenticated account / admin chrome.
  const showRealAccount = Boolean(user) && !demoRuntime;
  const { authority, loading: authorityLoading } = useAccountAuthority();
  const counts = useEntityCounts(user?.id ?? (demoRuntime ? 'demo' : isGuest ? 'guest' : 'anonymous'));
  const userIsAdmin = showRealAccount && canAccessAdmin(authority);
  const userCanUseHivemind = showRealAccount && authority?.canUseHivemind === true;
  const runtimeRoute = (route: string) => demoRuntime ? `/demo${route}` : route;

  const handleSurfaceChange = (surface: SurfaceKey) => {
    const route = surfaceToRoute[surface];
    if (route) {
      navigate(runtimeRoute(route));
    }
    onSurfaceChange?.(surface);
    // Close mobile drawer when navigating
    onMobileDrawerClose?.();
  };

  const openLorebookEditor = () => {
    // The public/sample demo's canonical editor is the fully populated demo-1
    // interface. Bare /memoir waits for readiness/default resolution and can
    // flash the gate or select a different generated core edition.
    if (demoRuntime) {
      navigate(lorebookEditUrl('demo-1'));
      onSurfaceChange?.('memoir');
      onMobileDrawerClose?.();
      return;
    }
    handleSurfaceChange('memoir');
  };

  const isActiveRoute = (path: string) => {
    return location.pathname === path || location.pathname.startsWith(path + '/');
  };

  return (
    <div className="relative flex h-full min-w-0 max-w-full flex-col overflow-x-hidden">
      <div
        className="flex-1 min-w-0 max-w-full overflow-x-hidden overflow-y-auto overscroll-x-none pb-20"
        data-testid="sidebar-scroll"
      >
        <div className="mb-6 hidden lg:block">
          {/* Logo — clicking returns to Home dashboard */}
          <button
            type="button"
            onClick={() => handleSurfaceChange('home')}
            className="block w-full text-left hover:opacity-80 transition-opacity"
            aria-label="Go to home"
          >
            <Logo size="lg" showText={true} />
          </button>
          <p className="mt-4 text-xs text-white/50">Your personal memory system. Remember everything that matters.</p>
          <p className="mt-1.5 text-xs text-primary/70">Chat first — timelines & views help you explore what you&apos;ve shared.</p>
          <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-green-500/20 bg-green-500/5 px-2 py-1">
            <Shield className="h-3 w-3 text-green-400" />
            <p className="text-xs text-green-400/80">100% Private & Secure</p>
          </div>
        </div>
        <div className="mt-8 space-y-2">
          {/* 0. Home — dashboard overview */}
          <button
            type="button"
            onClick={() => handleSurfaceChange('home')}
            aria-label="Go to home dashboard"
            aria-current={activeSurface === 'home' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'home'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <BookMarked className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Home</span>
          </button>

          {/* 1. Chat — main feature: accent bar + tagline */}
          <button
            onClick={() => handleSurfaceChange('chat')}
            aria-label="Open chat interface"
            aria-current={activeSurface === 'chat' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border border-l-4 px-3 py-2.5 text-left transition",
              activeSurface === 'chat'
                ? "border-primary border-l-primary bg-primary/15 text-white"
                : "border-transparent border-l-primary bg-primary/5 text-white/90 hover:bg-primary/10"
            )}
          >
            <MessageSquareText className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <span className="block text-sm font-medium">Chat</span>
              <span className="block text-xs text-primary/80 mt-0.5">Your story starts here</span>
            </div>
          </button>

          {/* 2. Focus on… / Story entities */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Focus on…</p>
          <button
            type="button"
            onClick={() => handleSurfaceChange('characters')}
            aria-label="Open characters view"
            aria-current={activeSurface === 'characters' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'characters'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Users className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Characters</span>
            {counts && counts.characters > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.characters}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('family')}
            aria-label="Open family view"
            aria-current={activeSurface === 'family' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'family'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <TreePine className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Family</span>
            {counts && counts.family > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.family}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('love')}
            aria-label="Open love and relationships"
            aria-current={activeSurface === 'love' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'love'
                ? 'border-pink-500 bg-pink-500/10 text-white'
                : 'border-transparent text-white/70 hover:border-pink-500 hover:bg-pink-500/10'
            )}
          >
            <Heart className="h-4 w-4 text-pink-400 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Dating & Romance</span>
            {counts && counts.romantic > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.romantic}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('organizations')}
            aria-label="Open groups view"
            aria-current={activeSurface === 'organizations' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'organizations'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Building2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Groups</span>
            {counts && counts.organizations > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.organizations}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('locations')}
            aria-label="Open locations view"
            aria-current={activeSurface === 'locations' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'locations'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <MapPin className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Locations</span>
            {counts && counts.locations > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.locations}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('events')}
            aria-label="Open life log"
            aria-current={activeSurface === 'events' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'events'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Sparkles className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Life Log</span>
            {counts && counts.events > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.events}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('projects')}
            aria-label="Open projects view"
            aria-current={activeSurface === 'projects' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'projects'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Briefcase className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Projects</span>
            {counts && counts.projects > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.projects}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('skills')}
            aria-label="Open skills view"
            aria-current={activeSurface === 'skills' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'skills'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Zap className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Skills</span>
            {counts && counts.skills > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.skills}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSurfaceChange('anchors')}
            aria-label="Open narrative anchors"
            aria-current={activeSurface === 'anchors' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'anchors'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Anchor className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">Narrative Anchors</span>
            {counts && counts.anchors > 0 && (
              <span className="ml-auto text-xs text-white/40 bg-white/8 rounded-full px-1.5 py-0.5 leading-none">{counts.anchors}</span>
            )}
          </button>

          {/* 3. Beliefs & evidence */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Beliefs &amp; evidence</p>
          <button
            onClick={() => handleSurfaceChange('perceptions')}
            aria-label="Open perceptions and claims"
            aria-current={activeSurface === 'perceptions' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'perceptions'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Eye className="h-4 w-4 text-primary" aria-hidden="true" />
            Perceptions &amp; Claims
          </button>

          {/* 4. Explore your story */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Explore your story</p>
          <button
            onClick={() => handleSurfaceChange('quests')}
            aria-label="Open quests"
            aria-current={activeSurface === 'quests' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'quests'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Target className="h-4 w-4 text-primary" aria-hidden="true" />
            Quests
          </button>
          <button
            onClick={() => {
              navigate('/timeline');
              onSurfaceChange?.('timeline');
              onMobileDrawerClose?.();
            }}
            aria-label="Open timeline view"
            aria-current={activeSurface === 'timeline' && !location.search.includes('view=library') ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'timeline' && !location.search.includes('view=library')
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <CalendarDays className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="flex-1 text-left">Omni Timeline</span>
          </button>
          <button
            onClick={() => {
              navigate('/timeline?view=library');
              onSurfaceChange?.('timeline');
              onMobileDrawerClose?.();
            }}
            aria-label="Open Timelines Library"
            aria-current={activeSurface === 'timeline' && location.search.includes('view=library') ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border pl-8 pr-3 py-2 text-sm transition",
              activeSurface === 'timeline' && location.search.includes('view=library')
                ? 'border-cyan-500/50 bg-cyan-500/10 text-white'
                : 'border-transparent text-white/60 hover:border-cyan-500/40 hover:bg-cyan-500/10 hover:text-white/85'
            )}
            data-testid="sidebar-timelines-library"
          >
            <Clock3 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            <span className="flex-1 text-left">Timelines Library</span>
          </button>
          <button
            onClick={() => handleSurfaceChange('saga')}
            aria-label="Open life saga"
            aria-current={activeSurface === 'saga' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'saga'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            Life Saga
          </button>
          <button
            onClick={() => handleSurfaceChange('documents')}
            aria-label="Open documents library"
            aria-current={activeSurface === 'documents' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'documents'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
            Documents
          </button>
          <button
            onClick={() => handleSurfaceChange('gaps')}
            aria-label="Open knowledge gaps and coverage"
            aria-current={activeSurface === 'gaps' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'gaps'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <HelpCircle className="h-4 w-4 text-primary" aria-hidden="true" />
            Knowledge Gaps
          </button>
          <button
            onClick={() => handleSurfaceChange('discovery')}
            aria-label="Open discovery hub"
            aria-current={activeSurface === 'discovery' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'discovery'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Compass className="h-4 w-4 text-primary" aria-hidden="true" />
            Discovery Hub
          </button>

          {/* 5. Your content */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Your content</p>
          <button
            onClick={() => {
              navigate('/lorebook/library');
              onSurfaceChange?.('lorebook');
              onMobileDrawerClose?.();
            }}
            aria-label="Open LoreBooks library"
            aria-current={activeSurface === 'lorebook' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-sm font-bold transition",
              activeSurface === 'lorebook'
                ? 'border-primary bg-primary/20 text-white shadow-lg shadow-primary/20'
                : 'border-primary/50 bg-primary/5 text-white hover:border-primary hover:bg-primary/15 hover:shadow-md hover:shadow-primary/10'
            )}
          >
            <BookMarked className="h-5 w-5 text-primary shrink-0" aria-hidden="true" />
            LoreBooks
          </button>
          <button
            onClick={() => {
              navigate('/lorebook');
              onSurfaceChange?.('lorebook');
              onMobileDrawerClose?.();
            }}
            aria-label="Create a new lorebook"
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-sm transition ml-3",
              location.pathname === '/lorebook' && !location.search.includes('book=')
                ? 'border-primary/40 bg-primary/10 text-white'
                : 'border-transparent text-white/50 hover:border-primary/30 hover:text-white/80 hover:bg-primary/5'
            )}
          >
            <Sparkles className="h-3.5 w-3.5 text-primary/70 shrink-0" aria-hidden="true" />
            Create
          </button>
          <button
            onClick={openLorebookEditor}
            aria-label="Open lorebook editor"
            aria-current={activeSurface === 'memoir' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-sm transition ml-3",
              activeSurface === 'memoir'
                ? 'border-primary/40 bg-primary/10 text-white'
                : 'border-transparent text-white/50 hover:border-primary/30 hover:text-white/80 hover:bg-primary/5'
            )}
          >
            <BookOpen className="h-3.5 w-3.5 text-primary/70 shrink-0" aria-hidden="true" />
            Editor
          </button>
          <button
            onClick={() => handleSurfaceChange('photos')}
            aria-label="Open photo album"
            aria-current={activeSurface === 'photos' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'photos'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Images className="h-4 w-4 text-primary" aria-hidden="true" />
            Photo Album
          </button>

          {/* 6. Data */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Data</p>
          <button
            onClick={() => handleSurfaceChange('entities')}
            aria-label="Open entity resolution"
            aria-current={activeSurface === 'entities' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'entities'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Hash className="h-4 w-4 text-primary" aria-hidden="true" />
            Entities
          </button>

          {userCanUseHivemind && (
            <button
              type="button"
              onClick={() => { navigate('/hivemind'); onMobileDrawerClose?.(); }}
              aria-label="Open Hivemind"
              aria-current={isActiveRoute('/hivemind') ? 'page' : undefined}
              data-testid="sidebar-hivemind"
              className={cn(
                "mt-1 flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                isActiveRoute('/hivemind')
                  ? 'border-primary bg-primary/10 text-white'
                  : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
              )}
            >
              <BrainCircuit className="h-4 w-4 text-primary" aria-hidden="true" />
              Hivemind
            </button>
          )}

          {/* Admin platform tools — the Admin Console entry remains in the sticky footer. */}
          {userIsAdmin && (
            <div className="mt-4" data-testid="sidebar-admin-section">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-primary/70 px-1">
                Platform
              </p>
              <button
                type="button"
                onClick={() => { navigate('/ontology'); onMobileDrawerClose?.(); }}
                aria-label="Open ontology explorer"
                aria-current={isActiveRoute('/ontology') ? 'page' : undefined}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                  isActiveRoute('/ontology')
                    ? 'border-primary bg-primary/10 text-white'
                    : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
                )}
              >
                <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
                Ontology
              </button>
              <button
                type="button"
                onClick={() => { navigate('/intelligence'); onMobileDrawerClose?.(); }}
                aria-label="Open intelligence surface"
                aria-current={isActiveRoute('/intelligence') ? 'page' : undefined}
                className={cn(
                  "mt-1 flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                  isActiveRoute('/intelligence') || activeSurface === 'intelligence'
                    ? 'border-primary bg-primary/10 text-white'
                    : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
                )}
              >
                <Zap className="h-4 w-4 text-primary" aria-hidden="true" />
                Intelligence
              </button>
            </div>
          )}
          {authorityLoading && user && !userIsAdmin && (
            <div className="mt-4 px-1" data-testid="sidebar-admin-loading">
              <p className="text-[10px] text-white/30">Checking admin access…</p>
            </div>
          )}

          {/* 7. Account & help */}
          <p className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 px-1">Account & help</p>
          <button
            onClick={() => handleSurfaceChange('subscription')}
            aria-label="Open subscription management"
            aria-current={activeSurface === 'subscription' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'subscription'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Crown className="h-4 w-4 text-primary" aria-hidden="true" />
            Subscription
          </button>
          <button
            onClick={() => handleSurfaceChange('security')}
            aria-label="Open privacy and security settings"
            aria-current={activeSurface === 'security' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'security'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
            Privacy & Security
          </button>
          {showRealAccount && (
            <button
              onClick={() => { navigate('/settings/integrations'); onMobileDrawerClose?.(); }}
              aria-label="Open integrations settings"
              aria-current={isActiveRoute('/settings/integrations') ? 'page' : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                isActiveRoute('/settings/integrations')
                  ? 'border-primary bg-primary/10 text-white'
                  : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
              )}
            >
              <Plug className="h-4 w-4 text-primary" aria-hidden="true" />
              Integrations
            </button>
          )}
          <button
            onClick={() => handleSurfaceChange('guide')}
            aria-label="Open user guide"
            aria-current={activeSurface === 'guide' ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
              activeSurface === 'guide'
                ? 'border-primary bg-primary/10 text-white'
                : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
            )}
          >
            <HelpCircle className="h-4 w-4 text-primary" aria-hidden="true" />
            User Guide
          </button>
        </div>
      
      {/* Development Routes - Admin only */}
      {userIsAdmin && !config.env.isProduction && (
        <div className="mt-8 border-t border-border/30 pt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/40">Development</p>
          <div className="space-y-2">
            <button
              onClick={() => { navigate('/dev-console'); onMobileDrawerClose?.(); }}
              aria-label="Open dev console"
              aria-current={isActiveRoute('/dev-console') ? 'page' : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                isActiveRoute('/dev-console')
                  ? 'border-primary bg-primary/10 text-white'
                  : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
              )}
            >
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              Dev Console
            </button>
            {onToggleDevMode && (
              <button
                onClick={onToggleDevMode}
                aria-label={devModeEnabled ? 'Hide dev mode' : 'Show dev mode'}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition",
                  devModeEnabled
                    ? 'border-primary bg-primary/10 text-white'
                    : 'border-transparent text-white/70 hover:border-primary hover:bg-primary/10'
                )}
              >
                <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
                {devModeEnabled ? 'Hide Dev Mode' : 'Dev Mode'}
              </button>
            )}
          </div>
        </div>
      )}
      </div>

      {/* Sticky bottom — profile when logged in, sign-in prompt when logged out */}
      <div className="sticky bottom-0 pt-3 pb-2 border-t border-border/30 bg-black/20 backdrop-blur-md z-10 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.3)] space-y-2">
        {/* Admin Console */}
        {userIsAdmin && (
          <button
            type="button"
            onClick={() => { navigate('/admin'); onMobileDrawerClose?.(); }}
            aria-label="Open admin console"
            aria-current={isActiveRoute('/admin') ? 'page' : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-all relative overflow-hidden group",
              isActiveRoute('/admin')
                ? 'border-primary bg-gradient-to-r from-primary/20 to-purple-600/20 text-white shadow-lg shadow-primary/20'
                : 'border-primary/60 bg-gradient-to-r from-primary/10 to-purple-600/10 text-white hover:border-primary hover:from-primary/20 hover:to-purple-600/20'
            )}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-primary/0 via-primary/20 to-primary/0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 -translate-x-full group-hover:translate-x-full" />
            <Settings className="h-4 w-4 text-primary relative z-10" aria-hidden="true" />
            <span className="relative z-10">Admin Console</span>
            <span className="ml-auto relative z-10 text-xs bg-primary/30 text-primary px-2 py-0.5 rounded-full border border-primary/50">Admin</span>
          </button>
        )}

        {showRealAccount ? (
          /* Logged-in: avatar + name + account link */
          <button
            type="button"
            onClick={() => { navigate('/account'); onMobileDrawerClose?.(); }}
            aria-label="Open account center"
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-white/5 group"
          >
            <UserAvatarButton user={user!} size={36} editable={false} />
            <div className="flex-1 min-w-0 text-left">
              <p className="text-white font-medium truncate leading-tight">
                {user!.user_metadata?.full_name || user!.user_metadata?.name || 'My Account'}
              </p>
              <p className="text-white/40 text-xs truncate leading-tight">{user!.email}</p>
            </div>
            <UserCog className="h-4 w-4 text-white/30 group-hover:text-white/60 flex-shrink-0 transition-colors" aria-hidden="true" />
          </button>
        ) : demoRuntime ? (
          <div
            className="flex w-full items-center gap-3 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2.5 text-sm"
            data-testid="demo-runtime-account-chrome"
          >
            <div className="w-8 h-8 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center flex-shrink-0">
              <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0 text-left">
              <p className="text-white font-medium truncate leading-tight">Demo showcase</p>
              <p className="text-amber-200/70 text-xs truncate leading-tight">
                Synthetic data only — your account stays private
              </p>
            </div>
            <button
              type="button"
              onClick={() => { clearDemoSession(); navigate('/login'); onMobileDrawerClose?.(); }}
              className="text-xs text-amber-100/80 hover:text-white underline underline-offset-2 flex-shrink-0"
            >
              Exit
            </button>
          </div>
        ) : isGuest ? (
          <button
            type="button"
            onClick={() => { navigate('/account'); onMobileDrawerClose?.(); }}
            aria-label="Open guest account"
            className="flex w-full items-center gap-3 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 text-sm transition hover:bg-primary/10"
          >
            <div className="w-8 h-8 rounded-full bg-primary/15 border border-primary/30 flex items-center justify-center flex-shrink-0">
              <UserCog className="h-4 w-4 text-primary" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0 text-left">
              <p className="text-white font-medium truncate leading-tight">Guest session</p>
              <p className="text-primary/70 text-xs truncate leading-tight">
                {guestUsage.limitReached
                  ? 'Limit reached — sign up to continue'
                  : `${guestUsage.remaining} chat ${guestUsage.remaining === 1 ? 'message' : 'messages'} left`}
              </p>
            </div>
            <ChevronRight className="h-4 w-4 text-primary/50 flex-shrink-0" aria-hidden="true" />
          </button>
        ) : (
          /* Logged-out: sign-in prompt */
          <button
            type="button"
            onClick={() => { navigate('/login'); onMobileDrawerClose?.(); }}
            aria-label="Sign in"
            className="flex w-full items-center gap-3 rounded-lg border border-white/10 px-3 py-2.5 text-sm text-white/60 hover:border-primary/40 hover:text-white hover:bg-primary/5 transition"
          >
            <div className="w-8 h-8 rounded-full bg-white/5 border border-white/10 flex items-center justify-center flex-shrink-0">
              <UserCog className="h-4 w-4 text-white/30" aria-hidden="true" />
            </div>
            <span className="flex-1 text-left">Sign in</span>
            <Shield className="h-3.5 w-3.5 text-white/20" aria-hidden="true" />
          </button>
        )}

        {/* Back to landing page */}
        <button
          type="button"
          onClick={() => { navigate('/'); onMobileDrawerClose?.(); }}
          aria-label="Back to homepage"
          className="flex w-full items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-white/30 hover:text-white/60 transition-colors group"
        >
          <ExternalLink className="h-3 w-3 shrink-0 group-hover:text-primary/60 transition-colors" aria-hidden="true" />
          <span>Back to homepage</span>
        </button>
      </div>
    </div>
  );
};

export const Sidebar = ({
  activeSurface,
  onSurfaceChange,
  onToggleDevMode,
  devModeEnabled,
  isMobileDrawerOpen = false,
  onMobileDrawerClose
}: SidebarProps) => {
  // Prevent body scroll when drawer is open
  useEffect(() => {
    if (isMobileDrawerOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileDrawerOpen]);

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 flex-col border-r border-border/60 bg-black/20 p-6 text-white lg:flex h-screen sticky top-0 overflow-hidden">
        <SidebarContent
          activeSurface={activeSurface}
          onSurfaceChange={onSurfaceChange}
          onToggleDevMode={onToggleDevMode}
          devModeEnabled={devModeEnabled}
        />
      </aside>

      {/* Mobile Drawer */}
      {isMobileDrawerOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={onMobileDrawerClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 max-w-[100vw] min-w-0 flex-col overflow-x-hidden border-r border-border/60 bg-black/95 backdrop-blur-lg transform transition-transform duration-300 ease-in-out overscroll-x-none touch-pan-y lg:hidden",
          isMobileDrawerOpen ? "translate-x-0" : "-translate-x-full"
        )}
        style={{ paddingTop: 'env(safe-area-inset-top, 0)', paddingBottom: 'env(safe-area-inset-bottom, 0)' }}
        aria-label="Navigation menu"
        aria-hidden={!isMobileDrawerOpen}
        data-testid="mobile-sidebar-drawer"
      >
        <div className="flex min-w-0 max-w-full shrink-0 items-center justify-between overflow-x-hidden p-4 border-b border-border/60 lg:hidden">
          <Logo size="md" showText={true} />
          <Button
            variant="ghost"
            size="icon"
            onClick={onMobileDrawerClose}
            className="h-8 w-8 text-white/70 hover:text-white hover:bg-white/10"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
        <div className="flex-1 min-h-0 min-w-0 max-w-full overflow-x-hidden p-4 lg:hidden">
          <SidebarContent
            activeSurface={activeSurface}
            onSurfaceChange={onSurfaceChange}
            onToggleDevMode={onToggleDevMode}
            devModeEnabled={devModeEnabled}
            onMobileDrawerClose={onMobileDrawerClose}
          />
        </div>
      </aside>
    </>
  );
};
