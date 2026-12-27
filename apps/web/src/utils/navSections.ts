/**
 * The app menu: one entry per question a person brings to their lorebook.
 *
 * Pages that answer the same question share an entry and switch with tabs
 * (SectionTabs). Every page keeps its own route, so old links keep working.
 *
 * Reachable by link but deliberately not in the menu: Quests and Discovery Hub
 * (kept for later) and Entities (a maintenance tool, linked from Account).
 */
import type { SurfaceKey } from './routeMapping';
import type { EntityCounts } from '../hooks/useEntityCounts';

export type NavSectionId =
  | 'home' | 'chat' | 'people' | 'places' | 'timeline' | 'work'
  | 'lorebooks' | 'files' | 'review' | 'connected' | 'account';

export type NavTab = {
  label: string;
  route: string;
  surface: SurfaceKey;
  count?: keyof EntityCounts;
  /** No sample data behind it, so the demo leaves the tab out. */
  hideInDemo?: boolean;
};

export type NavSection = {
  id: NavSectionId;
  label: string;
  route: string;
  count?: keyof EntityCounts;
  /** Every surface that should light this entry up. */
  surfaces: readonly SurfaceKey[];
  /** Omitted when the section is one page, or brings its own tabs. */
  tabs?: readonly NavTab[];
};

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: 'home',
    label: 'Home',
    route: '/home',
    surfaces: ['home', 'about-you', 'recent'],
    tabs: [
      { label: 'Home', route: '/home', surface: 'home' },
      { label: 'About you', route: '/about-you', surface: 'about-you' },
      { label: 'Recent moments', route: '/recent', surface: 'recent' },
    ],
  },
  { id: 'chat', label: 'Chat', route: '/chat', surfaces: ['chat'] },
  {
    id: 'people',
    label: 'People',
    route: '/characters',
    count: 'characters',
    surfaces: ['characters', 'family', 'love', 'organizations', 'perceptions'],
    tabs: [
      { label: 'Everyone', route: '/characters', surface: 'characters', count: 'characters' },
      { label: 'Family', route: '/family', surface: 'family', count: 'family' },
      { label: 'Romance', route: '/love', surface: 'love', count: 'romantic' },
      { label: 'Groups', route: '/organizations', surface: 'organizations', count: 'organizations' },
      { label: 'Perceptions', route: '/perceptions', surface: 'perceptions' },
    ],
  },
  { id: 'places', label: 'Places', route: '/locations', count: 'locations', surfaces: ['locations'] },
  {
    id: 'timeline',
    label: 'Timeline',
    route: '/memories',
    count: 'events',
    surfaces: ['events', 'timeline', 'saga', 'anchors'],
    tabs: [
      { label: 'Life log', route: '/memories', surface: 'events', count: 'events' },
      { label: 'Timeline', route: '/timeline', surface: 'timeline' },
      { label: 'Story', route: '/saga', surface: 'saga' },
      { label: 'Anchors', route: '/narrative-anchors', surface: 'anchors', count: 'anchors' },
    ],
  },
  {
    id: 'work',
    label: 'Projects & Skills',
    route: '/projects',
    count: 'projects',
    surfaces: ['projects', 'skills'],
    tabs: [
      { label: 'Projects', route: '/projects', surface: 'projects', count: 'projects' },
      { label: 'Skills', route: '/skills', surface: 'skills', count: 'skills' },
    ],
  },
  // Library, Create and Editor are LorebookShell's own tabs.
  { id: 'lorebooks', label: 'LoreBooks', route: '/lorebook/library', surfaces: ['lorebook', 'memoir'] },
  {
    id: 'files',
    label: 'Files',
    route: '/documents',
    surfaces: ['documents', 'photos'],
    tabs: [
      { label: 'Documents', route: '/documents', surface: 'documents' },
      { label: 'Photos', route: '/photos', surface: 'photos' },
    ],
  },
  {
    id: 'review',
    label: 'Review',
    route: '/review',
    surfaces: ['review', 'gaps', 'continuity'],
    tabs: [
      { label: 'To confirm', route: '/review', surface: 'review' },
      { label: 'Gaps', route: '/gaps', surface: 'gaps' },
      { label: 'Contradictions', route: '/review/contradictions', surface: 'review', hideInDemo: true },
      { label: 'Resolve', route: '/review/resolve', surface: 'review' },
      { label: 'Corrections', route: '/review/corrections', surface: 'review', hideInDemo: true },
      { label: 'Continuity', route: '/review/continuity', surface: 'review' },
    ],
  },
  { id: 'connected', label: 'Connected AIs', route: '/account?tab=connected', surfaces: [] },
  {
    id: 'account',
    label: 'Account',
    route: '/account',
    surfaces: ['security', 'guide', 'subscription', 'pricing', 'privacy-settings', 'privacy-policy'],
  },
];

export function getNavSection(surface: SurfaceKey | undefined): NavSection | undefined {
  return surface ? NAV_SECTIONS.find((section) => section.surfaces.includes(surface)) : undefined;
}

/** `/demo/family` and `/family` are the same page. */
export function stripDemoPrefix(pathname: string): string {
  if (pathname === '/demo') return '/chat';
  return pathname.startsWith('/demo/') ? pathname.slice('/demo'.length) : pathname;
}

/** Tab for the current page: exact route first, then surface (aliases, sub-routes). */
export function getActiveNavTab(
  section: NavSection,
  pathname: string,
  surface: SurfaceKey,
): NavTab | undefined {
  const path = stripDemoPrefix(pathname);
  return (
    section.tabs?.find((tab) => tab.route === path) ??
    section.tabs?.find((tab) => tab.surface === surface)
  );
}

/**
 * Pages that used to live in the Discovery Hub and moved into the menu.
 * Keyed by the old /discovery/<segment>.
 */
export const MOVED_DISCOVERY_PANELS: Readonly<Record<string, string>> = {
  'revealed-self': '/about-you',
  identity: '/about-you',
  'values-habits': '/about-you',
  'soul-profile': '/about-you',
  'life-arc': '/recent',
  'memory-review': '/review',
  contradictions: '/review/contradictions',
  'truth-seeker': '/review/resolve',
  'correction-dashboard': '/review/corrections',
  continuity: '/review/continuity',
};
