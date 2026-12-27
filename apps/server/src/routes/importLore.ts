import { Router } from 'express';
import { z } from 'zod';

import { logger } from '../logger';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import {
  importLoreEntries,
  LoreImportGateError,
  LoreImportValidationError,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_ENTRY_CHARS,
} from '../services/import/loreImportService';

const router = Router();

const importLoreSchema = z.object({
  entries: z
    .array(
      z.object({
        text: z.string(),
        occurredAt: z.string().max(64).optional(),
        source: z.string().max(60).optional(),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_ENTRIES),
});

/**
 * POST /api/import/lore
 * "Import your lore" — bulk-transfer existing lore (memories exported from
 * another AI assistant, notes, a life-story document) into LoreBook.
 * Each entry runs through the same ingestion pipeline as ingest_story with
 * provenance source='import'. Per-entry results; partial failure does not
 * fail the batch. Caps: ≤200 entries/request, ≤20,000 chars/entry.
 */
router.post('/lore', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = importLoreSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'invalid_import_batch',
      message: `Send { entries: [{ text, occurredAt?, source? }] } with 1-${MAX_IMPORT_ENTRIES} entries, each at most ${MAX_IMPORT_ENTRY_CHARS} characters.`,
      details: parsed.error.flatten(),
    });
  }

  try {
    const result = await importLoreEntries(req.user!.id, parsed.data.entries);
    return res.json(result);
  } catch (error) {
    if (error instanceof LoreImportGateError) {
      return res.status(403).json({ error: error.code, message: error.message });
    }
    if (error instanceof LoreImportValidationError) {
      return res.status(400).json({ error: error.code, message: error.message });
    }
    logger.error({ error, userId: req.user?.id }, 'Failed to import lore');
    return res.status(500).json({ error: 'Failed to import lore' });
  }
});

/**
 * POST /api/import/backfill-occurred-at
 * "Fix import dates" — re-date the CALLER's older imports that were bucketed
 * at import day instead of their original date. Caller-scoped only (no
 * target-user parameter, no admin role needed: it can only touch your own
 * lore). Dry-run unless { apply: true }. Apply is capped per request
 * (default BACKFILL_APPLY_BATCH_LIMIT) so a large repair finishes
 * inside the client timeout; callers loop until `remaining` is 0.
 */
router.post('/backfill-occurred-at', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = z
    .object({
      apply: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'invalid_request', message: 'Send {} to check, or { apply: true } to fix.' });
  }
  try {
    const { runBackfillImportOccurredAt, BACKFILL_APPLY_BATCH_LIMIT } = await import(
      '../services/import/backfillImportOccurredAt'
    );
    const apply = parsed.data.apply === true;
    const result = await runBackfillImportOccurredAt({
      userId: req.user!.id,
      apply,
      limit: apply ? (parsed.data.limit ?? BACKFILL_APPLY_BATCH_LIMIT) : undefined,
    });
    if (result.failures.length > 0) {
      // Counts by table + sanitized reason only — no ids or content —
      // so a stuck repair is diagnosable from logs/response alone.
      logger.warn(
        {
          candidates: result.candidates.length,
          updated: result.updated,
          remaining: result.remaining,
          failureSummary: result.failureSummary,
        },
        'Fix import dates: some entries could not be updated',
      );
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    logger.error({ error, userId: req.user?.id }, 'Fix import dates failed');
    return res.status(500).json({ error: 'Fix import dates failed' });
  }
});

export const importLoreRouter = router;
