/**
 * Story API — narrative IR-powered story surfaces.
 */
import { Router } from 'express';

import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { compileBookOutline } from '../services/narrative/bookCompilerService';
import { historyEngineService } from '../services/narrative/history';
import { narrativeCompilerService } from '../services/narrative/narrativeCompilerService';
import { narrativeStoryChapterService } from '../services/narrative/narrativeStoryChapterService';
import { narrativeLifeEraService } from '../services/narrative/narrativeLifeEraService';
import { storyChapterReprocessService } from '../services/narrative/storyChapterReprocessService';
import { lifeSagaService } from '../services/narrative/lifeSagaService';
import { buildCanonicalEraList } from '../services/narrative/canonicalEras';
import { answerGoldenQuestions } from '../services/narrative/storyGoldenQuestions';
import { computeStoryHealth } from '../services/narrative/storyHealthService';
import {
  reorderCuration,
  updateCuration,
  type CurationKind,
} from '../services/narrative/eraStoryCuration';
import type { BookOutline } from '../services/narrative/types';

const router = Router();

/** GET /api/story — full NarrativeIR */
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, ir });
  })
);

function parseStoryLimit(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.min(n, 5000);
}

/** GET /api/story/life-history — classified events, life chapters, turning points */
router.get(
  '/life-history',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const limit = parseStoryLimit(req.query.limit);
    const history = await historyEngineService.compile(req.user!.id, [], { limit });
    res.json({ success: true, history });
  }),
);

/** GET /api/story/life-chapters */
router.get(
  '/life-chapters',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const limit = parseStoryLimit(req.query.limit);
    const history = await historyEngineService.compile(req.user!.id, [], { limit });
    res.json({
      success: true,
      generatedAt: history.generatedAt,
      chapters: history.chapters,
      eventCount: history.eventCount,
    });
  }),
);

/** GET /api/story/story-chapters — durable chapters assembled from Scenes */
router.get(
  '/story-chapters',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const limit = parseStoryLimit(req.query.limit) ?? 100;
    const chapters = await narrativeStoryChapterService.listChapters(req.user!.id, { limit });
    res.json({
      success: true,
      chapters,
      chapterCount: chapters.length,
    });
  }),
);

/**
 * POST /api/story/story-chapters/reprocess
 * Rebuild Story Chapters (+ Life Eras) from existing Scenes using Narrative Ownership.
 */
router.post(
  '/story-chapters/reprocess',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await storyChapterReprocessService.reprocessForUser(req.user!.id);
    res.json({
      success: true,
      ...result,
    });
  }),
);

/** GET /api/story/life-saga — full Era → Chapter → Storyline tree for the Saga screen */
router.get(
  '/life-saga',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const saga = await lifeSagaService.build(req.user!.id);
    res.json({ success: true, saga });
  }),
);

/** GET /api/story/life-eras — durable eras assembled from Story Chapters */
router.get(
  '/life-eras',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const limit = parseStoryLimit(req.query.limit) ?? 50;
    const eras = await narrativeLifeEraService.listEras(req.user!.id, { limit });
    res.json({
      success: true,
      eras,
      eraCount: eras.length,
    });
  }),
);

/**
 * PATCH /api/story/life-eras/:id/curation and
 * PATCH /api/story/story-chapters/:id/curation — review/correct an era or
 * story and attach the user's own Spotify playlists (followed/editorial
 * excluded; validated in eraStoryCuration). Body: {title?, summary?,
 * playlists?}. Stored in metadata.curation; survives rebuilds.
 */
function curationPatchHandler(kind: CurationKind) {
  return asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const item = await updateCuration(req.user!.id, kind, req.params.id, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        summary: typeof req.body?.summary === 'string' ? req.body.summary : undefined,
        playlists: req.body?.playlists,
        excludedTitles: req.body?.excludedTitles,
      });
      if (!item) {
        res.status(404).json({ success: false, error: 'era/story not found' });
        return;
      }
      res.json({ success: true, item });
    } catch (error) {
      res.status(400).json({
        success: false,
        error: error instanceof Error ? error.message : 'could not save',
      });
    }
  });
}

router.patch('/life-eras/:id/curation', requireAuth, curationPatchHandler('era'));
router.patch('/story-chapters/:id/curation', requireAuth, curationPatchHandler('story'));

/** POST /api/story/curation/reorder — {kind: 'era'|'story', orderedIds: string[]} */
router.post(
  '/curation/reorder',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const kind = req.body?.kind;
    if (kind !== 'era' && kind !== 'story') {
      res.status(400).json({ success: false, error: "kind must be 'era' or 'story'" });
      return;
    }
    try {
      const moved = await reorderCuration(req.user!.id, kind, req.body?.orderedIds);
      res.json({ success: true, moved });
    } catch (error) {
      res.status(400).json({
        success: false,
        error: error instanceof Error ? error.message : 'could not reorder',
      });
    }
  }),
);

/**
 * GET /api/story/life-eras/canonical — the single ordered era list:
 * chronological, deduped, corrected titles, chapters attached, only
 * user-created playlists, not-owned names stripped. This is the answer
 * surface for "what chapters of my life do you know?" (also MCP get_eras).
 */
router.get(
  '/life-eras/canonical',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [eras, chapters] = await Promise.all([
      narrativeLifeEraService.listEras(req.user!.id, { limit: 500 }),
      narrativeStoryChapterService.listChapters(req.user!.id, { limit: 5000 }),
    ]);
    res.json({ success: true, ...buildCanonicalEraList(eras, chapters) });
  }),
);

/** GET /api/story/current-chapter */
router.get(
  '/current-chapter',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({
      success: true,
      generatedAt: ir.generatedAt,
      chapter: ir.currentChapter,
      provenance: ir.provenance,
    });
  })
);

/** GET /api/story/arcs */
router.get(
  '/arcs',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({
      success: true,
      generatedAt: ir.generatedAt,
      active: ir.activeArcs,
      dormant: ir.dormantArcs,
      provenance: ir.provenance,
    });
  })
);

/** GET /api/story/turning-points */
router.get(
  '/turning-points',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, generatedAt: ir.generatedAt, turningPoints: ir.turningPoints });
  })
);

/** GET /api/story/relationships */
router.get(
  '/relationships',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, generatedAt: ir.generatedAt, relationships: ir.relationships });
  })
);

/** GET /api/story/family */
router.get(
  '/family',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, generatedAt: ir.generatedAt, family: ir.family });
  })
);

/** GET /api/story/timeline */
router.get(
  '/timeline',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, generatedAt: ir.generatedAt, timeline: ir.timeline });
  })
);

/** GET /api/story/health */
router.get(
  '/health',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    const health = await computeStoryHealth(req.user!.id, ir);
    res.json({ success: true, generatedAt: ir.generatedAt, health });
  })
);

/** GET /api/story/golden-questions */
router.get(
  '/golden-questions',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const ir = await narrativeCompilerService.compile(req.user!.id);
    res.json({ success: true, generatedAt: ir.generatedAt, answers: answerGoldenQuestions(ir) });
  })
);

/** GET /api/story/book-outline?kind=autobiography */
router.get(
  '/book-outline',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const kind = (req.query.kind as BookOutline['kind']) || 'autobiography';
    const ir = await narrativeCompilerService.compile(req.user!.id);
    const outline = compileBookOutline(ir, kind);
    res.json({ success: true, outline });
  })
);

export const storyRouter = router;
