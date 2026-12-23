import { useEffect, useState } from 'react';
import {
  Star, Sparkles, ChevronRight, BookOpen, Users, Tag,
  Briefcase, DollarSign, Activity, Smile, Heart as HeartIcon, Home, GitBranch,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Badge } from '../ui/badge';
import { CharacterAvatar } from './CharacterAvatar';
import { fetchJson } from '../../lib/api';
import { useGetCharactersBookQuery } from '../../store/api/entitiesApi';
import { canCallAuthenticatedApi } from '../../lib/runtimeIdentity';
import { useLoreKeeper } from '../../hooks/useLoreKeeper';
import { isSyntheticSelfId } from '../../lib/isSelfCharacter';
import { selfCharacterApi } from '../../api/selfCharacter';
import { selectProfileLifeArcs, type LifeArcLike } from '../../lib/durableLifeArcs';
import {
  getSceneNetwork,
  formatSceneNetworkTier,
} from '../../lib/publicFigure';
import {
  getCharacterContextHooks,
  getCharacterWittyTagline,
  getMainCharacterDisplayName,
  isTemplateProtagonistBlurb,
  resolveProfileContextHooks,
  resolveProfileTagline,
} from '../../lib/characterDisplay';
import { getCharacterDisplayTitle, getCharacterAliases } from '../../lib/characterDisplayTitle';
import type { Character } from './CharacterProfileCard';

type CharacterAttribute = {
  id: string;
  attributeType: string;
  attributeValue: string;
  confidence: number;
  isCurrent: boolean;
};

type LifeArc = LifeArcLike & {
  id: string;
  track?: string;
  emotional_arc?: string;
};

const EMOTIONAL_ARC_LABELS: Record<string, string> = {
  building:   '↑ Building',
  climax:     '⚡ Peak',
  resolution: '→ Resolving',
  grief:      '↓ Grief',
  recovery:   '↑ Recovery',
  neutral:    '— Stable',
};

const TRACK_COLORS: Record<string, string> = {
  career:        'text-orange-300',
  relationships: 'text-pink-300',
  creative:      'text-rose-300',
  health:        'text-teal-300',
  inner:         'text-violet-300',
  mixed:         'text-blue-300',
};

type Props = {
  character: Character;
  /** Auth user — avatar / name fallback when the character record is sparse. */
  user?: {
    user_metadata?: Record<string, unknown>;
    email?: string | null;
  } | null;
  onClick?: () => void;
  /** When false, card is display-only (legacy — prefer always passing onClick). */
  interactive?: boolean;
};

const getAttributeIcon = (type: string) => {
  switch (type) {
    case 'employment_status':
    case 'occupation':
    case 'workplace':
      return <Briefcase className="h-3 w-3" />;
    case 'financial_status':
      return <DollarSign className="h-3 w-3" />;
    case 'lifestyle_pattern':
      return <Activity className="h-3 w-3" />;
    case 'personality_trait':
      return <Smile className="h-3 w-3" />;
    case 'relationship_status':
      return <HeartIcon className="h-3 w-3" />;
    case 'living_situation':
      return <Home className="h-3 w-3" />;
    default:
      return <Tag className="h-3 w-3" />;
  }
};

const getAttributeColor = (type: string) => {
  switch (type) {
    case 'employment_status':
    case 'occupation':
    case 'workplace':
      return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
    case 'financial_status':
      return 'bg-green-500/20 text-green-300 border-green-500/30';
    case 'lifestyle_pattern':
      return 'bg-purple-500/20 text-purple-300 border-purple-500/30';
    case 'personality_trait':
      return 'bg-pink-500/20 text-pink-300 border-pink-500/30';
    case 'relationship_status':
      return 'bg-red-500/20 text-red-300 border-red-500/30';
    case 'living_situation':
      return 'bg-violet-500/20 text-violet-300 border-violet-500/30';
    default:
      return 'bg-white/10 text-white/60 border-white/20';
  }
};

export const MainCharacterProfileCard = ({ character, user, onClick, interactive = true }: Props) => {
  const [attributes, setAttributes] = useState<CharacterAttribute[]>([]);
  const [loadingAttributes, setLoadingAttributes] = useState(false);
  const [resolvedCharacter, setResolvedCharacter] = useState(character);
  const [wittyTagline, setWittyTagline] = useState<string | null>(getCharacterWittyTagline(character));
  const [roleTagline, setRoleTagline] = useState<string | null>(character.role ?? null);
  const [contextHooks, setContextHooks] = useState<string[]>(getCharacterContextHooks(character));
  const [profileSummary, setProfileSummary] = useState<string | null>(character.summary ?? null);
  const [activeArcs, setActiveArcs] = useState<LifeArc[]>([]);
  const { dataUpdatedAt } = useGetCharactersBookQuery(undefined, {
    skip: !canCallAuthenticatedApi(),
  });
  const { entries = [] } = useLoreKeeper();

  useEffect(() => {
    setResolvedCharacter(character);
    setWittyTagline(getCharacterWittyTagline(character));
    setRoleTagline(character.role ?? null);
    setContextHooks(getCharacterContextHooks(character));
    setProfileSummary(character.summary ?? null);
  }, [character]);

  const displayName = getMainCharacterDisplayName(resolvedCharacter, user);
  const showMeBadge = /^me$/i.test(resolvedCharacter.name?.trim() ?? '') && displayName !== 'Me';

  // Structured names + aliases under official title (match modal header exactly)
  const officialTitle = getCharacterDisplayTitle(resolvedCharacter);
  const first = resolvedCharacter.first_name || '';
  const middle = (typeof resolvedCharacter.metadata?.middle_name === 'string' ? resolvedCharacter.metadata.middle_name : resolvedCharacter.middle_name) || '';
  const last = resolvedCharacter.last_name || '';
  const fullStructured = [first, middle, last].filter(Boolean).join(' ').trim();
  const aliases = getCharacterAliases(resolvedCharacter).filter(
    (alias) => alias.toLowerCase() !== displayName.toLowerCase() && alias.toLowerCase() !== officialTitle.toLowerCase(),
  );
  const namesUnderTitle = fullStructured || aliases.length > 0
    ? `${fullStructured}${aliases.length > 0 ? (fullStructured ? ' · ' : '') + aliases.join(' / ') : ''}`
    : null;

  const avatarUrl =
    resolvedCharacter.avatar_url ||
    (user?.user_metadata?.custom_avatar_url as string | undefined) ||
    (user?.user_metadata?.avatar_url as string | undefined) ||
    null;

  const canOpenDetail = interactive && Boolean(onClick);

  useEffect(() => {
    if (!canCallAuthenticatedApi()) {
      setAttributes([]);
      setLoadingAttributes(false);
      return;
    }

    let cancelled = false;
    setLoadingAttributes(true);

    const load = async () => {
      try {
        if (isSyntheticSelfId(character.id)) {
          await selfCharacterApi.ensureSelf().catch(() => {});
        }
        const profile = await selfCharacterApi.getProfile();
        if (cancelled) return;
        setResolvedCharacter(profile.character as Character);
        setAttributes(
          (profile.attributes ?? []).map((a, i) => ({
            id: `attr-${i}`,
            attributeType: a.attributeType,
            attributeValue: a.attributeValue,
            confidence: a.confidence,
            isCurrent: a.isCurrent,
          }))
        );
        setWittyTagline(resolveProfileTagline(profile.character, profile.wittyTagline));
        setRoleTagline(profile.roleTagline ?? profile.character.role ?? null);
        setContextHooks(resolveProfileContextHooks(profile.character, profile.contextHooks));
        setProfileSummary(profile.profileSummary ?? profile.character.summary ?? null);
      } catch {
        if (!cancelled && !isSyntheticSelfId(character.id)) {
          fetchJson<{ attributes: CharacterAttribute[] }>(
            `/api/characters/${character.id}/attributes?currentOnly=true`
          )
            .then(r => { if (!cancelled) setAttributes(r.attributes || []); })
            .catch(() => { if (!cancelled) setAttributes([]); });
        } else if (!cancelled) {
          setAttributes([]);
        }
      } finally {
        if (!cancelled) setLoadingAttributes(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [character.id, dataUpdatedAt]);

  useEffect(() => {
    if (!canCallAuthenticatedApi()) {
      setActiveArcs([]);
      return;
    }
    let cancelled = false;
    fetchJson<{ arcs?: LifeArc[]; life_arcs?: LifeArc[] }>('/api/life-arcs?is_active=true&limit=5')
      .then(r => { if (!cancelled) setActiveArcs(selectProfileLifeArcs(r.arcs ?? r.life_arcs ?? [])); })
      .catch(() => { if (!cancelled) setActiveArcs([]); });
    return () => {
      cancelled = true;
    };
  }, [dataUpdatedAt]);

  const summary =
    [wittyTagline, profileSummary, resolvedCharacter.summary].find(
      (value) =>
        Boolean(value?.trim()) &&
        !isTemplateProtagonistBlurb(value) &&
        !/your story grows with every chat/i.test(value ?? ''),
    ) ||
    'Your story grows with every conversation — attributes and facts sync from chat and resume.';
  // Reflect modal's occupation emphasis
  const occupationFromAttrs = attributes.length > 0 ? attributes.find((a: any) => a.attributeType === 'occupation')?.attributeValue : null;
  const occupation = resolvedCharacter.display_role || roleTagline || resolvedCharacter.role || occupationFromAttrs;
  const subtitle = occupation || 'Protagonist · Your story';
  const sceneNetwork = getSceneNetwork(resolvedCharacter);
  const displayTags = (resolvedCharacter.tags ?? []).filter(
    (tag) => !/auto-generated|mentioned in relation/i.test(tag),
  );
  const primaryArc = activeArcs[0] ?? null;
  const additionalArcCount = Math.max(0, activeArcs.length - 1);
  const activeSince = (() => {
    const valid = entries.map(e => new Date(e.date)).filter(d => !isNaN(d.getTime()));
    if (!valid.length) return null;
    return new Date(Math.min(...valid.map(d => d.getTime())))
      .toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  })();

  return (
    <Card
      className={`group relative min-w-0 overflow-hidden border-amber-500/40 bg-gradient-to-br from-amber-950/30 via-black/70 to-purple-950/25 shadow-[0_0_32px_rgba(251,191,36,0.12)] transition-all duration-300 ${
        canOpenDetail
          ? 'cursor-pointer hover:border-amber-400/60 hover:shadow-[0_0_40px_rgba(251,191,36,0.22)] hover:-translate-y-0.5 active:scale-[0.995] touch-manipulation'
          : 'cursor-default'
      }`}
      onClick={canOpenDetail ? onClick : undefined}
      onKeyDown={canOpenDetail ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(); } } : undefined}
      role={canOpenDetail ? 'button' : undefined}
      tabIndex={canOpenDetail ? 0 : undefined}
      data-testid="main-character-card"
    >
      {/* Ambient glow */}
      <div className="pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-12 -left-12 h-32 w-32 rounded-full bg-purple-500/10 blur-3xl" />

        <div className="relative flex flex-col sm:flex-row sm:items-stretch gap-0 min-w-0">
        {/* Hero strip */}
        <div className="relative flex sm:flex-col items-center justify-center gap-2 sm:gap-3 sm:w-36 md:w-44 px-3 py-3 sm:px-4 sm:py-6 bg-gradient-to-br from-amber-500/15 via-primary/10 to-purple-600/10 border-b sm:border-b-0 sm:border-r border-amber-500/20">
          <CharacterAvatar
            url={avatarUrl}
            characterId={resolvedCharacter.id}
            archetype={resolvedCharacter.archetype}
            role={resolvedCharacter.role}
            name={displayName}
            size={48}
            className="sm:w-16 sm:h-16 ring-2 ring-amber-400/50 ring-offset-2 ring-offset-black/80"
          />
          <Badge
            variant="outline"
            className="bg-amber-500/20 text-amber-200 border-amber-400/50 text-[10px] px-2 py-0.5 flex items-center gap-1 shadow-[0_0_12px_rgba(251,191,36,0.25)]"
          >
            <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
            Main Character
          </Badge>
        </div>

        <div className="flex-1 min-w-0">
          <CardHeader className="pb-2 pt-3 px-3 sm:pt-4 sm:px-4 md:px-5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  <h3 className="text-base sm:text-xl font-bold text-white group-hover:text-amber-100 transition-colors truncate max-w-full">
                    {displayName}
                  </h3>
                  {showMeBadge && (
                    <span className="text-[10px] font-mono uppercase tracking-widest text-amber-400/80 border border-amber-500/30 rounded px-1.5 py-0.5">
                      Me
                    </span>
                  )}
                  <span className="text-[10px] font-mono uppercase tracking-widest text-amber-400/80 border border-amber-500/30 rounded px-1.5 py-0.5">
                    you
                  </span>
                </div>
                {namesUnderTitle && (
                  <p className="text-[10px] sm:text-xs text-amber-300/70 mt-0.5 leading-tight truncate">
                    {namesUnderTitle}
                  </p>
                )}
                {officialTitle &&
                  officialTitle !== displayName &&
                  officialTitle.toLowerCase() !== namesUnderTitle?.toLowerCase() && (
                  <p className="text-xs sm:text-sm text-amber-200/70 mt-0.5 font-medium">
                    {officialTitle}
                  </p>
                )}
                <p className="text-xs sm:text-sm text-amber-200/70 mt-0.5 font-medium line-clamp-2">
                  {subtitle}
                </p>
                {sceneNetwork && (
                  <p className="hidden sm:block text-[11px] text-fuchsia-200/70 mt-1 capitalize line-clamp-2">
                    Scene network · {formatSceneNetworkTier(sceneNetwork.tier)} ({sceneNetwork.score ?? 0})
                    {(sceneNetwork.public_figure_count ?? 0) > 0
                      ? ` · ${sceneNetwork.public_figure_count} public figure${sceneNetwork.public_figure_count === 1 ? '' : 's'}`
                      : ''}
                  </p>
                )}
                {resolvedCharacter.archetype && (
                  <Badge
                    variant="outline"
                    className="mt-2 bg-primary/15 text-primary border-primary/30 text-[10px] px-1.5 py-0"
                  >
                    <Sparkles className="h-2.5 w-2.5 mr-1" />
                    {resolvedCharacter.archetype}
                  </Badge>
                )}
              </div>
              {canOpenDetail && (
                <ChevronRight className="h-5 w-5 text-amber-400/40 group-hover:text-amber-300 group-hover:translate-x-0.5 transition-all flex-shrink-0 mt-1" />
              )}
            </div>
          </CardHeader>

          <CardContent className="px-3 sm:px-4 md:px-5 pb-3 sm:pb-4 pt-0 space-y-2.5 sm:space-y-3">
            <p className="text-xs sm:text-sm text-white/75 leading-relaxed line-clamp-2 sm:line-clamp-4 italic">
              {summary}
            </p>
            {primaryArc && (
              <div className="rounded-lg border border-amber-500/15 bg-black/30 px-3 py-2">
                <p className="text-[9px] font-semibold text-amber-200/50 uppercase tracking-widest mb-1">
                  Currently In
                </p>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <GitBranch className={`h-3.5 w-3.5 flex-shrink-0 ${TRACK_COLORS[primaryArc.track ?? ''] ?? 'text-white/50'}`} />
                    <span className="text-xs sm:text-sm font-semibold text-white/90 truncate">
                      {primaryArc.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {primaryArc.emotional_arc && (
                      <span className="text-[10px] text-white/40">
                        {EMOTIONAL_ARC_LABELS[primaryArc.emotional_arc] ?? primaryArc.emotional_arc}
                      </span>
                    )}
                    {additionalArcCount > 0 && (
                      <span className="text-[10px] text-white/30">+{additionalArcCount} more</span>
                    )}
                  </div>
                </div>
              </div>
            )}
            {contextHooks.length > 0 && (
              <div className="hidden sm:flex flex-wrap gap-1.5">
                {contextHooks.slice(0, 4).map((hook) => (
                  <Badge
                    key={hook}
                    variant="outline"
                    className="bg-amber-500/10 text-amber-200/90 border-amber-500/25 text-[10px] px-2 py-0.5"
                  >
                    {hook}
                  </Badge>
                ))}
              </div>
            )}

            {/* Quick stats */}
            <div className="flex flex-wrap gap-2 sm:gap-3 text-[10px] sm:text-xs text-white/45 font-mono">
              {(resolvedCharacter.memory_count ?? 0) > 0 && (
                <span className="flex items-center gap-1">
                  <BookOpen className="h-3 w-3 text-amber-400/70" />
                  {resolvedCharacter.memory_count} memories
                </span>
              )}
              {(resolvedCharacter.relationship_count ?? 0) > 0 && (
                <span className="flex items-center gap-1">
                  <Users className="h-3 w-3 text-amber-400/70" />
                  {resolvedCharacter.relationship_count} connections
                </span>
              )}
              {displayTags.length > 0 && (
                <span className="flex items-center gap-1 truncate max-w-[12rem]">
                  <Tag className="h-3 w-3 text-amber-400/70 flex-shrink-0" />
                  {displayTags.slice(0, 3).join(' · ')}
                </span>
              )}
              {activeArcs.length > 0 && (
                <span className="flex items-center gap-1">
                  <GitBranch className="h-3 w-3 text-amber-400/70" />
                  {activeArcs.length} active arc{activeArcs.length !== 1 ? 's' : ''}
                </span>
              )}
              {activeSince && <span>since {activeSince}</span>}
            </div>

            {/* Life attributes */}
            {loadingAttributes ? (
              <p className="text-[10px] text-white/35 italic">Reading your profile…</p>
            ) : attributes.length > 0 ? (
              <div className="hidden sm:flex flex-wrap gap-1.5">
                {attributes.slice(0, 6).map(attr => (
                  <Badge
                    key={attr.id}
                    variant="outline"
                    className={`${getAttributeColor(attr.attributeType)} text-[10px] px-2 py-0.5 flex items-center gap-1`}
                    title={`${attr.attributeType}: ${attr.attributeValue}`}
                  >
                    {getAttributeIcon(attr.attributeType)}
                    <span className="truncate max-w-[9rem]">{attr.attributeValue}</span>
                  </Badge>
                ))}
              </div>
            ) : occupation ? null : (
              <p className="text-[10px] text-white/35 italic line-clamp-2">
                {canOpenDetail
                  ? 'Upload a resume or keep chatting — LoreBook fills in occupation, skills, and contact.'
                  : 'Keep chatting — your main character profile builds automatically.'}
              </p>
            )}
          </CardContent>
        </div>
      </div>
    </Card>
  );
};

/** Fallback when no self character exists in the database yet. */
export function buildSyntheticMainCharacter(
  user?: Props['user'],
): Character {
  const displayName =
    (user?.user_metadata?.full_name as string | undefined) ||
    (user?.user_metadata?.name as string | undefined) ||
    user?.email?.split('@')[0] ||
    'You';

  return {
    id: 'self-synthetic',
    name: displayName,
    role: 'Main Character',
    archetype: 'protagonist',
    importance_level: 'protagonist',
    status: 'active',
    summary: 'The protagonist of your story — your hopes, arcs, and growth live here.',
    tags: ['your story'],
    metadata: { is_self: true, is_user: true },
    avatar_url:
      (user?.user_metadata?.custom_avatar_url as string | undefined) ||
      (user?.user_metadata?.avatar_url as string | undefined) ||
      null,
  };
}
