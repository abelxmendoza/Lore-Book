// =====================================================
// SKILLS BOOK
// Purpose: Full-page book component listing all skills
// Enhanced with advanced filters and optimized for large datasets
// =====================================================

import { subDays } from 'date-fns';
import { RefreshCw, ChevronLeft, ChevronRight, BookOpen, SlidersHorizontal, GitMerge } from 'lucide-react';
import { useState, useEffect, useMemo, useRef } from 'react';

import type { Skill, SkillCategory } from '../../types/skill';
import { readSkillProfile } from '../../lib/skillProfile';
import { buildSkillBookClipboardText } from '../../lib/skillBookClipboard';
import { clipboardFilterLines } from '../../lib/listClipboard';
import { skillCategoryTheme, skillFilterChipActive } from '../../lib/skillCategoryTheme';
import { epistemicFieldLabel } from '../../lib/epistemicLabels';
import { cn } from '../../lib/cn';
import { fetchSkillById } from '../../lib/hydrateBookEntity';
import { consumeHighlightItemId, resolveBookHighlightItem } from '../../lib/resolveBookHighlight';


import { BookTrustSummary } from '../trust/BookTrustSummary';
import { mockDataService } from '../../services/mockDataService';
import { skillBookDemoSkills } from '../../mocks/skillBookDemo';
import {
  levelLabel,
  skillStatus,
  statusLabel,
  usageCountLabel,
} from '../../lib/skillStory';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { useSkillsBookData } from '../../store/hooks/useEntityBooks';
import {
  setSearchTerm,
  setActiveCategory,
  setSortBy,
  goToNextPage,
  goToPrevPage,
  clampCurrentPage,
  toggleAdvancedFilters,
  setFilterLevelMin,
  setFilterLevelMax,
  setFilterConfidenceMin,
  setFilterConfidenceMax,
  setFilterProficiencyMin,
  type SkillCategoryFilter,
  type SkillSortOption,
} from '../../store/slices/skillsBookSlice';
import {
  selectSkillsBookSearchTerm,
  selectSkillsBookActiveCategory,
  selectSkillsBookSortBy,
  selectSkillsBookCurrentPage,
  selectSkillsBookShowAdvancedFilters,
  selectSkillsBookNumericFilters,
} from '../../store/selectors';
import { Button } from '../ui/button';
import { MergeKeepSelectionBar, mergeNoticeWithReview } from '../common/MergeKeepSelectionBar';
import { skillsApi } from '../../api/skills';
import { skillAliasesFromMetadata } from '../../lib/skillAliases';
import {
  GridListViewToolbar,
  readStoredCardViewMode,
  type CardViewMode,
} from '../ui/GridListViewToolbar';
import { Input } from '../ui/input';
import { SearchWithAutocomplete } from '../ui/SearchWithAutocomplete';

import {
  capabilityEntityTypeLabel,
  isPrimarySkillBookRecord,
  readSkillOntologyMeta,
} from '../../lib/skillOntology';
import { DetectedSkillSuggestions } from './DetectedSkillSuggestions';
import { SkillDetailModal } from './SkillDetailModal';
import { SkillProfileCard } from './SkillProfileCard';

/** Match Places book — 2 columns × 6 rows on mobile */
const ITEMS_PER_PAGE = 12;
const SKILLS_VIEW_STORAGE_KEY = 'lk_skills_view';

function skillMatchesCategory(skill: Skill, category: SkillCategoryFilter): boolean {
  const profile = readSkillProfile(skill.metadata);
  switch (category) {
    case 'all':
      return true;
    case 'recent': {
      const thirtyDaysAgo = subDays(new Date(), 30);
      return Boolean(skill.last_practiced_at && new Date(skill.last_practiced_at) >= thirtyDaysAgo);
    }
    case 'high_level':
      return skill.current_level >= 5;
    case 'low_level':
      return skill.current_level <= 3;
    case 'active':
      return skill.is_active;
    case 'inactive':
      return !skill.is_active;
    case 'auto_detected':
      return skill.auto_detected;
    case 'paid':
      return profile?.monetization === 'paid' || profile?.monetization === 'potentially_paid';
    case 'hobby':
      return profile?.monetization === 'hobby_only' || profile?.skill_type === 'hobby';
    case 'improving':
      return profile?.trajectory === 'improving';
    case 'high_proficiency':
      return (profile?.proficiency ?? 0) >= 70;
    case 'physical_type':
      return profile?.skill_type === 'physical' || skill.skill_category === 'physical';
    case 'technical_type':
      return profile?.skill_type === 'technical' || skill.skill_category === 'technical';
    default:
      return skill.skill_category === category;
  }
}

const CATEGORY_LABELS: Partial<Record<SkillCategoryFilter, string>> = {
  all: 'All',
  recent: 'Recent',
  active: 'Active',
  inactive: 'Inactive',
  auto_detected: 'Auto',
  paid: 'Paid',
  hobby: 'Hobby',
  improving: 'Growing',
  high_proficiency: '70%+',
  high_level: 'High Lv',
  low_level: 'Low Lv',
  physical_type: 'Physical',
  technical_type: 'Technical',
  professional: 'Pro',
  creative: 'Creative',
  physical: 'Physical',
  social: 'Social',
  intellectual: 'Intel',
  emotional: 'Emotion',
  practical: 'Practical',
  artistic: 'Art',
  technical: 'Tech',
  other: 'Other',
};

function formatCategoryLabel(category: SkillCategoryFilter): string {
  if (CATEGORY_LABELS[category]) return CATEGORY_LABELS[category]!;
  return category.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

const SORT_LABELS: Record<SkillSortOption, string> = {
  name_asc: 'A–Z',
  name_desc: 'Z–A',
  level_desc: 'Level ↓',
  level_asc: 'Level ↑',
  xp_desc: 'XP ↓',
  xp_asc: 'XP ↑',
  practice_desc: 'Practice ↓',
  practice_asc: 'Practice ↑',
  recent: 'Recent',
};


export const SkillsBook: React.FC = () => {
  const { data, loading, refetch, isMockEnabled: isMockDataEnabled } = useSkillsBookData();
  const dispatch = useAppDispatch();
  const searchTerm = useAppSelector(selectSkillsBookSearchTerm);
  const activeCategory = useAppSelector(selectSkillsBookActiveCategory);
  const sortBy = useAppSelector(selectSkillsBookSortBy);
  const currentPage = useAppSelector(selectSkillsBookCurrentPage);
  const showAdvancedFilters = useAppSelector(selectSkillsBookShowAdvancedFilters);
  const {
    filterLevelMin,
    filterLevelMax,
    filterConfidenceMin,
    filterConfidenceMax,
    filterProficiencyMin,
  } = useAppSelector(selectSkillsBookNumericFilters);

  // ── Ephemeral, component-local UI state (not worth persisting in Redux) ──
  const [error, setError] = useState<string | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
  const [mockRegistryTick, setMockRegistryTick] = useState(0);
  const [viewMode, setViewMode] = useState<CardViewMode>(() =>
    readStoredCardViewMode(SKILLS_VIEW_STORAGE_KEY, 'grid'),
  );
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedForMerge, setSelectedForMerge] = useState<Set<string>>(new Set());
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const bookPageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const existing = mockDataService.get.skills();
    if (existing.length === 0 || existing.length < skillBookDemoSkills.length) {
      mockDataService.register.skills(skillBookDemoSkills);
    }
  }, []);

  useEffect(() => {
    if (!isMockDataEnabled) return;
    return mockDataService.subscribe(() => setMockRegistryTick((tick) => tick + 1));
  }, [isMockDataEnabled]);

  const skills = useMemo(() => {
    if (isMockDataEnabled) {
      const registered = mockDataService.get.skills();
      return registered.length > 0 ? registered : skillBookDemoSkills;
    }
    return data?.skills ?? [];
  }, [data, isMockDataEnabled, mockRegistryTick]);

  const loadSkills = async () => {
    setError(null);
    if (isMockDataEnabled) return;
    try {
      await refetch();
    } catch (err: unknown) {
      console.error('Failed to load skills:', err);
      setError(err instanceof Error ? err.message : 'Failed to load skills');
    }
  };

  /** Demoted / non-skill ontology rows (projects, activities, archived merges) */
  const contextRecords = useMemo(
    () => skills.filter((s) => !isPrimarySkillBookRecord(s)),
    [skills],
  );

  /** Same population filteredSkills starts from — category chips must count only records that can actually appear in the grid. */
  const primarySkills = useMemo(
    () => skills.filter((s) => isPrimarySkillBookRecord(s)),
    [skills],
  );

  // Dynamic categories based on actual skill categories in data
  const availableCategories = useMemo(() => {
    const categoryCounts = new Map<SkillCategoryFilter, number>();

    primarySkills.forEach(skill => {
      categoryCounts.set(skill.skill_category, (categoryCounts.get(skill.skill_category) || 0) + 1);
    });

    const categories: SkillCategoryFilter[] = [
      'all',
      'recent',
      'active',
      'inactive',
      'auto_detected',
      'paid',
      'hobby',
      'improving',
      'high_proficiency',
      'high_level',
      'low_level',
      'physical_type',
      'technical_type',
    ];
    
    // Add actual skill categories that exist
    const skillCategories: SkillCategory[] = ['professional', 'creative', 'physical', 'social', 'intellectual', 'emotional', 'practical', 'artistic', 'technical', 'other'];
    skillCategories.forEach(cat => {
      if ((categoryCounts.get(cat) || 0) > 0) {
        categories.push(cat);
      }
    });

    return categories;
  }, [primarySkills]);

  const filteredSkills = useMemo(() => {
    // Default Skills Book = durable skills only (cognition ontology)
    let filtered = primarySkills;

    if (activeCategory !== 'all') {
      filtered = filtered.filter(skill => skillMatchesCategory(skill, activeCategory));
    }

    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(skill => {
        const profile = readSkillProfile(skill.metadata);
        return (
          skill.skill_name.toLowerCase().includes(term) ||
          skill.description?.toLowerCase().includes(term) ||
          skill.skill_category.toLowerCase().includes(term) ||
          profile?.origin_story?.toLowerCase().includes(term) ||
          profile?.related_projects?.some(p => p.toLowerCase().includes(term)) ||
          profile?.related_jobs?.some(j => j.toLowerCase().includes(term))
        );
      });
    }

    filtered = filtered.filter(skill =>
      skill.current_level >= filterLevelMin && skill.current_level <= filterLevelMax
    );

    filtered = filtered.filter(skill =>
      skill.confidence_score >= filterConfidenceMin && skill.confidence_score <= filterConfidenceMax
    );

    filtered = filtered.filter(skill => {
      const prof = readSkillProfile(skill.metadata)?.proficiency ?? 0;
      return prof >= filterProficiencyMin;
    });

    return filtered;
  }, [primarySkills, activeCategory, searchTerm, filterLevelMin, filterLevelMax, filterConfidenceMin, filterConfidenceMax, filterProficiencyMin]);

  const sortedSkills = useMemo(() => {
    const sorted = [...filteredSkills];
    
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.skill_name.localeCompare(b.skill_name);
        case 'name_desc':
          return b.skill_name.localeCompare(a.skill_name);
        case 'level_desc':
          return b.current_level - a.current_level;
        case 'level_asc':
          return a.current_level - b.current_level;
        case 'xp_desc':
          return b.total_xp - a.total_xp;
        case 'xp_asc':
          return a.total_xp - b.total_xp;
        case 'practice_desc':
          return b.practice_count - a.practice_count;
        case 'practice_asc':
          return a.practice_count - b.practice_count;
        case 'recent':
          const aDate = a.last_practiced_at ? new Date(a.last_practiced_at).getTime() : 0;
          const bDate = b.last_practiced_at ? new Date(b.last_practiced_at).getTime() : 0;
          return bDate - aDate;
        default:
          return 0;
      }
    });

    return sorted;
  }, [filteredSkills, sortBy]);

  const clipboardText = useMemo(
    () =>
      buildSkillBookClipboardText(sortedSkills, {
        filters: clipboardFilterLines([
          searchTerm.trim() && `search="${searchTerm.trim()}"`,
          activeCategory !== 'all' && `category=${activeCategory}`,
          `sort=${sortBy}`,
        ]),
      }),
    [sortedSkills, searchTerm, activeCategory, sortBy],
  );

  const paginatedSkills = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return sortedSkills.slice(start, start + ITEMS_PER_PAGE);
  }, [sortedSkills, currentPage]);

  const totalPages = Math.max(1, Math.ceil(sortedSkills.length / ITEMS_PER_PAGE));
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const visibleStart = sortedSkills.length === 0 ? 0 : startIndex + 1;
  const visibleEnd = Math.min(startIndex + ITEMS_PER_PAGE, sortedSkills.length);

  useEffect(() => {
    dispatch(clampCurrentPage(totalPages));
  }, [dispatch, totalPages]);

  // Follow page turns, but leave the scroll position alone when the page opens.
  const lastScrolledPageRef = useRef(currentPage);
  useEffect(() => {
    if (lastScrolledPageRef.current === currentPage) return;
    lastScrolledPageRef.current = currentPage;
    bookPageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [currentPage]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (totalPages <= 1) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        dispatch(goToPrevPage());
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        dispatch(goToNextPage(totalPages));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dispatch, totalPages, currentPage]);

  const categoryFilters = useMemo(
    () =>
      availableCategories.map((id) => ({
        id,
        label: formatCategoryLabel(id),
        // Count against primarySkills (same population filteredSkills starts from) —
        // otherwise a chip can show a count that includes demoted/non-primary records
        // that can never actually appear once the category is selected.
        count: primarySkills.filter((skill) => skillMatchesCategory(skill, id)).length,
      })),
    [availableCategories, primarySkills],
  );

  const bookTheme = useMemo(
    () => skillCategoryTheme(activeCategory === 'all' ? 'technical' : activeCategory),
    [activeCategory],
  );

  const handleSkillClick = (skill: Skill) => {
    if (selectionMode) {
      setSelectedForMerge((prev) => {
        const next = new Set(prev);
        if (next.has(skill.id)) next.delete(skill.id);
        else next.add(skill.id);
        return next;
      });
      return;
    }
    setSelectedSkill(skill);
  };

  const cancelMerge = () => {
    setSelectionMode(false);
    setSelectedForMerge(new Set());
    setMergeError(null);
  };

  const mergeSelectedSkills = async (targetId: string) => {
    const sources = [...selectedForMerge].filter((id) => id !== targetId);
    if (sources.length === 0) return;
    setMergeBusy(true);
    setMergeError(null);
    setMergeNotice(null);
    try {
      let mergedName = skills.find((row) => row.id === targetId)?.skill_name ?? 'the selected skill';
      let reviewCount = 0;
      if (isMockDataEnabled) {
        for (const sourceId of sources) {
          mockDataService.mutate.skills.mergeInto(sourceId, targetId);
        }
        cancelMerge();
        setMergeNotice(`Merged ${sources.length + 1} selected skills into ${mergedName}.`);
        return;
      }
      for (const sourceId of sources) {
        const result = await skillsApi.mergeSkills(sourceId, targetId);
        mergedName = result.skill?.skill_name ?? mergedName;
        reviewCount += result.report?.reviewFlags?.length ?? 0;
      }
      cancelMerge();
      setMergeNotice(mergeNoticeWithReview(mergedName, reviewCount, 'combined aliases, evidence, and practice'));
      await loadSkills();
    } catch (err) {
      setMergeError(err instanceof Error ? err.message : 'Failed to merge skills');
    } finally {
      setMergeBusy(false);
    }
  };

  const handleNavigateToSkill = (skillNameOrId: string) => {
    const needle = skillNameOrId.trim().toLowerCase();
    const match = skills.find(
      (s) =>
        s.id === skillNameOrId ||
        s.skill_name.toLowerCase() === needle ||
        s.skill_name.toLowerCase().includes(needle),
    );
    if (match) setSelectedSkill(match);
  };

  useEffect(() => {
    if (loading) return;
    const id = consumeHighlightItemId();
    if (!id) return;

    let cancelled = false;
    (async () => {
      const resolved = await resolveBookHighlightItem({
        id,
        items: skills,
        match: (skill, needle) =>
          skill.id === needle ||
          skill.skill_name.toLowerCase() === needle.toLowerCase() ||
          skill.skill_name.toLowerCase().includes(needle.toLowerCase()),
        fetchById: fetchSkillById,
      });
      if (!cancelled && resolved) setSelectedSkill(resolved);
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, skills]);

  const handleCloseModal = () => {
    setSelectedSkill(null);
    void loadSkills();
  };

  if (loading) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-7xl space-y-4 sm:space-y-5 pb-4 sm:pb-10">
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {Array.from({ length: ITEMS_PER_PAGE }).map((_, i) => (
            <div key={i} className="min-h-[11rem] rounded-xl bg-white/5 border border-white/8 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }


  return (
    <div className={`mx-auto w-full min-w-0 max-w-7xl space-y-3 sm:space-y-5 ${selectionMode && selectedForMerge.size >= 2 ? 'pb-28 sm:pb-10' : 'pb-4 sm:pb-10'}`}>
      <DetectedSkillSuggestions
        demoMode={isMockDataEnabled}
        existingBookEntries={skills.map((s) => ({
          id: s.id,
          name: s.skill_name,
          aliases: skillAliasesFromMetadata(s.metadata),
        }))}
        existingSkillNames={skills.map(s => s.skill_name)}
        onSkillAdded={() => void loadSkills()}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-bold text-white truncate">Skills</h2>
          <p className="text-[11px] sm:text-xs text-white/40 mt-0.5">
            {sortedSkills.length} durable skill{sortedSkills.length === 1 ? '' : 's'}
            {contextRecords.length > 0
              ? ` · ${contextRecords.length} related (projects, activities, demoted)`
              : skills.length !== sortedSkills.length
                ? ` of ${skills.length} records`
                : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <GridListViewToolbar
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            copyText={clipboardText}
            copyDisabled={sortedSkills.length === 0}
            storageKey={SKILLS_VIEW_STORAGE_KEY}
          />
          <button
            type="button"
            onClick={() => {
              setSelectionMode((mode) => !mode);
              setSelectedForMerge(new Set());
              setMergeError(null);
            }}
            className="flex items-center gap-1.5 text-xs text-white/40 hover:text-teal-400 transition-colors"
          >
            <GitMerge className="h-3.5 w-3.5" />
            {selectionMode ? 'Cancel merge' : 'Merge skills'}
          </button>
          <button
            type="button"
            onClick={() => void loadSkills()}
            disabled={loading}
            className="flex items-center gap-1.5 text-xs text-white/40 hover:text-teal-400 transition-colors disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      <SearchWithAutocomplete<Skill>
        value={searchTerm}
        onChange={(value) => dispatch(setSearchTerm(value))}
        placeholder="Search by name, category, or description…"
        items={skills}
        getSearchableText={(skill) => {
          const profile = readSkillProfile(skill.metadata);
          return [
            skill.skill_name,
            skill.skill_category,
            skill.description ?? '',
            profile?.origin_story ?? '',
            ...(profile?.related_projects ?? []),
          ].join(' ');
        }}
        getDisplayLabel={(skill) => skill.skill_name}
        maxSuggestions={8}
        className="w-full"
        inputClassName="bg-black/40 border-white/10 text-white placeholder:text-white/30 text-sm"
        emptyHint="No matching skills"
      />

      {mergeNotice && (
        <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
          {mergeNotice}
        </p>
      )}
      {selectionMode && (
        <div className="rounded-lg border border-teal-500/25 bg-teal-500/10 px-3 py-2 text-xs text-teal-100 space-y-2">
          <p>
            Select two or more related skills, then choose which name to keep. The others become aliases on that card.
          </p>
          {selectedForMerge.size >= 2 && (
            <div className="flex flex-wrap gap-2">
              {skills
                .filter((skill) => selectedForMerge.has(skill.id))
                .map((skill) => (
                  <button
                    key={skill.id}
                    type="button"
                    disabled={mergeBusy}
                    onClick={() => void mergeSelectedSkills(skill.id)}
                    className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50"
                  >
                    {mergeBusy ? 'Merging…' : `Keep ${skill.skill_name}`}
                  </button>
                ))}
            </div>
          )}
          {mergeError && (
            <p className="text-red-200" role="alert">
              {mergeError}
            </p>
          )}
        </div>
      )}

      <div
        className={cn(
          'rounded-xl border p-2 sm:p-2.5 space-y-2 min-w-0 overflow-x-hidden bg-gradient-to-br from-white/[0.04] via-black/20 to-white/[0.02]',
          activeCategory === 'all' ? 'border-white/12' : bookTheme.border,
        )}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <label htmlFor="skills-sort" className="sr-only">
            Sort skills
          </label>
          <select
            id="skills-sort"
            value={sortBy}
            onChange={(e) => dispatch(setSortBy(e.target.value as SkillSortOption))}
            className="flex-1 min-w-0 h-8 sm:h-9 bg-black/40 border border-white/10 text-white rounded-lg px-2 text-[11px] sm:text-xs font-medium"
          >
            {(Object.keys(SORT_LABELS) as SkillSortOption[]).map((key) => (
              <option key={key} value={key}>
                {SORT_LABELS[key]}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => dispatch(toggleAdvancedFilters())}
            aria-expanded={showAdvancedFilters}
            className={`inline-flex items-center justify-center gap-1 h-8 sm:h-9 shrink-0 px-2.5 rounded-lg text-[11px] font-medium border transition-colors touch-manipulation ${
              showAdvancedFilters
                ? 'bg-purple-500/15 border-purple-500/40 text-purple-300'
                : 'bg-white/4 border-white/10 text-white/55 hover:border-white/25 hover:text-white/75'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            More
          </button>
        </div>

        <div
          className="grid grid-cols-2 min-[420px]:grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1 sm:gap-1.5"
          role="group"
          aria-label="Filter by category"
        >
          {categoryFilters.map(({ id, label, count }) => {
            const isActive = activeCategory === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => dispatch(setActiveCategory(id))}
                aria-pressed={isActive}
                className={`relative flex flex-col items-center justify-center w-full min-h-[2.125rem] sm:min-h-[2.25rem] px-1 py-1 rounded-md border text-center transition-colors touch-manipulation ${
                  isActive
                    ? skillFilterChipActive(id)
                    : 'bg-black/30 border-white/8 text-white/55 hover:border-white/20 hover:text-white/75'
                }`}
              >
                <span className="text-[10px] sm:text-[11px] font-semibold leading-tight line-clamp-2">
                  {label}
                </span>
                <span
                  className={`text-[9px] tabular-nums leading-none mt-0.5 ${
                    isActive ? 'opacity-90' : 'text-white/35'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {activeCategory !== 'all' && (
          <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-white/5">
            <p className="text-[10px] text-white/45 truncate">
              Showing{' '}
              <span className={cn('font-medium', skillCategoryTheme(activeCategory).accentText)}>
                {formatCategoryLabel(activeCategory)}
              </span>
            </p>
            <button
              type="button"
              onClick={() => dispatch(setActiveCategory('all'))}
              className="text-[10px] text-white/40 hover:text-white/70 shrink-0"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {showAdvancedFilters && (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5 sm:p-4 space-y-3">
          <p className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-white/45">
            Advanced filters
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4">
            <div>
              <label className="text-[10px] sm:text-xs text-white/55 mb-1 block">Level</label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min="1"
                  max="20"
                  value={filterLevelMin}
                  onChange={(e) => dispatch(setFilterLevelMin(parseInt(e.target.value, 10)))}
                  className="h-8 sm:h-9 bg-black/40 border-white/20 text-white text-xs"
                />
                <span className="text-white/35 text-xs">–</span>
                <Input
                  type="number"
                  min="1"
                  max="20"
                  value={filterLevelMax}
                  onChange={(e) => dispatch(setFilterLevelMax(parseInt(e.target.value, 10)))}
                  className="h-8 sm:h-9 bg-black/40 border-white/20 text-white text-xs"
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] sm:text-xs text-white/55 mb-1 block">
                {epistemicFieldLabel()} (0–100%)
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  value={Math.round(filterConfidenceMin * 100)}
                  onChange={(e) => dispatch(setFilterConfidenceMin(parseFloat(e.target.value) / 100))}
                  className="h-8 sm:h-9 bg-black/40 border-white/20 text-white text-xs"
                  aria-label="Minimum certainty percent"
                />
                <span className="text-white/35 text-xs">–</span>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="5"
                  value={Math.round(filterConfidenceMax * 100)}
                  onChange={(e) => dispatch(setFilterConfidenceMax(parseFloat(e.target.value) / 100))}
                  className="h-8 sm:h-9 bg-black/40 border-white/20 text-white text-xs"
                  aria-label="Maximum certainty percent"
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] sm:text-xs text-white/55 mb-1 block">Min proficiency</label>
              <Input
                type="number"
                min="0"
                max="100"
                value={filterProficiencyMin}
                onChange={(e) => dispatch(setFilterProficiencyMin(parseInt(e.target.value, 10)))}
                className="h-8 sm:h-9 bg-black/40 border-white/20 text-white text-xs"
              />
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-red-400 text-sm">{error}</p>
        </div>
      )}

      {sortedSkills.length === 0 ? (
        <div className="text-center py-16">
          <BookOpen className="h-10 w-10 mx-auto mb-3 text-white/15" />
          <p className="text-sm font-medium text-white/50 mb-1">No skills found</p>
          <p className="text-xs text-white/30">Mention skills in chat and LoreBook will track them</p>
        </div>
      ) : (
        <div
          ref={bookPageRef}
          className={cn(
            // Tall shell + mt-auto footer. Grow with cards (no nested scroll / clipping).
            'relative w-full min-w-0 min-h-[88dvh] sm:min-h-[640px] lg:min-h-[720px] rounded-lg border-2 shadow-2xl flex flex-col bg-black scroll-mt-4',
            activeCategory === 'all' ? 'border-violet-700/35' : bookTheme.border,
          )}
        >
          <div
            className={cn(
              'pointer-events-none absolute inset-0 bg-gradient-to-br',
              activeCategory === 'all'
                ? 'from-violet-950/80 via-black to-cyan-950/55'
                : bookTheme.bodyGrad,
            )}
            aria-hidden
          />
          <div className={cn('pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b opacity-50', bookTheme.headerGrad)} />
          <div className="relative flex flex-1 flex-col p-3 sm:p-5">
            <div className={cn('mb-3 flex shrink-0 flex-col gap-2 border-b pb-3', bookTheme.border)}>
              <div className="flex items-center gap-2.5 min-w-0">
                <BookOpen className={cn('h-5 w-5 shrink-0', bookTheme.icon)} />
                <div className="min-w-0">
                  <h3 className={cn('text-xs font-semibold uppercase tracking-wider', bookTheme.accentText)}>
                    Skills Book
                  </h3>
                  <p className={cn('mt-0.5 truncate text-[11px] opacity-80', bookTheme.accentText)}>
                    Page {currentPage} of {totalPages} · {sortedSkills.length} skills
                  </p>
                  <BookTrustSummary domain="skills" className="mt-1" />
                </div>
              </div>
            </div>

            {viewMode === 'list' ? (
              <div className="mb-3 flex-1 rounded-xl border border-white/10 bg-black/70 divide-y divide-white/6">
                {paginatedSkills.map((skill) => {
                  const profile = readSkillProfile(skill.metadata);
                  const status = skillStatus(skill, profile);
                  const blurb = (profile?.story_summary || skill.description || profile?.origin_story || '').trim();
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      onClick={() => handleSkillClick(skill)}
                      className={`flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-white/5 ${
                        selectedForMerge.has(skill.id) ? 'bg-primary/10' : ''
                      }`}
                    >
                      {selectionMode && (
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                            selectedForMerge.has(skill.id)
                              ? 'border-primary bg-primary text-black'
                              : 'border-white/30 text-transparent'
                          }`}
                        >
                          ✓
                        </span>
                      )}
                      <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-violet-300/70" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="truncate text-sm font-medium text-white">{skill.skill_name}</p>
                          <span className="shrink-0 text-[10px] text-white/45">
                            {levelLabel(skill.current_level)}
                          </span>
                        </div>
                        {blurb ? (
                          <p className="mt-0.5 line-clamp-2 text-xs text-white/50">{blurb}</p>
                        ) : null}
                        <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-white/40">
                          <span className="capitalize">{skill.skill_category.replace(/_/g, ' ')}</span>
                          <span>{statusLabel(status)}</span>
                          <span>{usageCountLabel(skill.practice_count)}</span>
                          {skill.last_practiced_at && (
                            <span>Last {new Date(skill.last_practiced_at).toLocaleDateString()}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mb-3 grid flex-1 content-start grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4">
                {paginatedSkills.map((skill) => (
                  <SkillProfileCard
                    key={skill.id}
                    skill={skill}
                    onClick={() => handleSkillClick(skill)}
                    showProgress
                    selected={selectedForMerge.has(skill.id)}
                    selectionMode={selectionMode}
                    className="h-full"
                  />
                ))}
              </div>
            )}

            <div
              className={cn(
                'mt-auto flex shrink-0 flex-col gap-2 border-t pt-3',
                'pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0',
                bookTheme.border,
              )}
            >
              <p className={cn('order-2 text-center text-[10px] tabular-nums opacity-70', bookTheme.accentText)}>
                {visibleStart}–{visibleEnd} of {sortedSkills.length} skills
              </p>

              <div className="order-1 flex w-full items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => dispatch(goToPrevPage())}
                  disabled={currentPage === 1}
                  className={cn(
                    'min-h-[44px] flex-1 touch-manipulation sm:min-h-[40px]',
                    bookTheme.accentText,
                    'opacity-70 hover:bg-white/5 hover:opacity-100 disabled:opacity-30',
                  )}
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  Prev
                </Button>

                <div className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-black/40 px-2 py-1">
                  <span className={cn('px-1 text-[11px] font-medium tabular-nums', bookTheme.accentText)}>
                    {currentPage}/{totalPages}
                  </span>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => dispatch(goToNextPage(totalPages))}
                  disabled={currentPage === totalPages}
                  className={cn(
                    'min-h-[44px] flex-1 touch-manipulation sm:min-h-[40px]',
                    bookTheme.accentText,
                    'opacity-70 hover:bg-white/5 hover:opacity-100 disabled:opacity-30',
                  )}
                >
                  Next
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {contextRecords.length > 0 && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/60 p-3 sm:p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white/50">
              Related context (not Skills Book peers)
            </h3>
            <span className="text-[10px] text-white/35">{contextRecords.length}</span>
          </div>
          <p className="text-[11px] text-white/40">
            Projects, activities, knowledge areas, responsibilities, and demoted or merged
            records from skill cognition. These no longer inflate your durable skill list.
          </p>
          <ul className="divide-y divide-white/6 overflow-hidden rounded-lg border border-white/8">
            {contextRecords.map((skill) => {
              const ont = readSkillOntologyMeta(skill.metadata);
              return (
                <li key={skill.id}>
                  <button
                    type="button"
                    onClick={() => handleSkillClick(skill)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-white/5"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm text-white/80">{skill.skill_name}</span>
                    <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-amber-100/90">
                      {capabilityEntityTypeLabel(ont.capabilityEntityType)}
                    </span>
                    {ont.migrationStatus && (
                      <span className="hidden shrink-0 text-[9px] text-white/35 sm:inline">
                        {ont.migrationStatus.replace(/_/g, ' ')}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {selectedSkill && (
        <SkillDetailModal
          skill={selectedSkill}
          onClose={handleCloseModal}
          onUpdate={loadSkills}
          onNavigateToSkill={handleNavigateToSkill}
          peerSkills={primarySkills}
        />
      )}

      <MergeKeepSelectionBar
        visible={selectionMode && selectedForMerge.size >= 2}
        selectedCount={selectedForMerge.size}
        options={primarySkills
          .filter((skill) => selectedForMerge.has(skill.id))
          .map((skill) => ({ id: skill.id, name: skill.skill_name }))}
        busy={mergeBusy}
        error={mergeError}
        onKeep={(targetId) => void mergeSelectedSkills(targetId)}
        hint="Choose which skill name to keep — the others become aliases on that card."
      />
    </div>
  );
};
