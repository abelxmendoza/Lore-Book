/**
 * About you API.
 *   GET  /api/about-you       — topics, statements and goals, each with quotes
 *   POST /api/about-you/hide  — mark a line as not true, or undo that
 */
import { Router } from 'express';
import { z } from 'zod';

import { logger } from '../logger';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { getAboutYou, setLineHidden } from '../services/aboutYou/aboutYouService';

const router = Router();

const hideSchema = z.object({
  line: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('topic'), id: z.string().min(1).max(100) }),
    z.object({ kind: z.literal('statement'), id: z.string().uuid() }),
  ]),
  hidden: z.boolean(),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    return res.json(await getAboutYou(req.user!.id));
  } catch (error) {
    logger.error({ err: error, userId: req.user!.id }, 'Failed to load About you');
    return res.status(500).json({ error: 'Failed to load About you' });
  }
});

router.post('/hide', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = hideSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request', details: parsed.error.flatten() });
  try {
    const changed = await setLineHidden(req.user!.id, parsed.data.line, parsed.data.hidden);
    if (!changed) return res.status(404).json({ error: 'Not found' });
    return res.json({ ok: true });
  } catch (error) {
    logger.error({ err: error, userId: req.user!.id }, 'Failed to update About you');
    return res.status(500).json({ error: 'Failed to save' });
  }
});

export const aboutYouRouter = router;
