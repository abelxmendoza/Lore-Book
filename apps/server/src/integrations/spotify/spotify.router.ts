import { Router } from 'express';
import { z } from 'zod';

import { logger } from '../../logger';
import { requireAuth, type AuthenticatedRequest } from '../../middleware/auth';
import {
  LoreImportGateError,
  LoreImportValidationError,
} from '../../services/import/loreImportService';

import {
  MAX_PREVIEW_PLAYLISTS,
  SpotifyNotConfiguredError,
  spotifyConnectionService,
  spotifyRedirectUri,
} from './spotifyConnection.service';

export const spotifyIntegrationRouter = Router();
export const spotifyIntegrationCallbackRouter = Router();

const beginSchema = z.object({ returnTo: z.string().max(200).optional() });
const previewSchema = z.object({
  playlistIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_PREVIEW_PLAYLISTS),
});
const reorderSchema = z.object({
  orderedIds: z.array(z.string().min(1).max(64)).max(1000),
});
const importSchema = z.object({
  items: z
    .array(
      z.object({
        playlistId: z.string().min(1).max(64),
        correctedTitle: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(MAX_PREVIEW_PLAYLISTS),
});

function sendError(res: any, error: any, fallback: string) {
  if (error instanceof SpotifyNotConfiguredError) {
    return res.status(503).json({ error: error.code, message: error.message });
  }
  if (error instanceof LoreImportGateError) {
    return res.status(403).json({ error: error.code, message: error.message });
  }
  if (error instanceof LoreImportValidationError) {
    return res.status(400).json({ error: error.code, message: error.message });
  }
  const message = error?.message ?? fallback;
  const status = /not connected|not one of your own|Select |Approve |exactly once|appears twice/.test(message)
    ? 400
    : 500;
  if (status === 500) logger.error({ error }, fallback);
  return res.status(status).json({ error: message });
}

spotifyIntegrationRouter.get('/status', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    return res.json(await spotifyConnectionService.status(req.user!.id));
  } catch (error: any) {
    return sendError(res, error, 'Failed to load Spotify connection status');
  }
});

spotifyIntegrationRouter.get('/callback-url', requireAuth, (req: AuthenticatedRequest, res) => {
  return res.json({ redirectUri: spotifyRedirectUri(req as any) });
});

spotifyIntegrationRouter.post('/begin', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = beginSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  try {
    return res.json(
      spotifyConnectionService.begin(req.user!.id, req as any, parsed.data.returnTo),
    );
  } catch (error: any) {
    return sendError(res, error, 'Failed to start Spotify OAuth');
  }
});

spotifyIntegrationRouter.delete('/connection', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    return res.json(await spotifyConnectionService.disconnect(req.user!.id));
  } catch (error: any) {
    return sendError(res, error, 'Failed to disconnect Spotify');
  }
});

/** Own playlists only — followed/editorial are excluded and only counted. */
spotifyIntegrationRouter.get('/playlists', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    return res.json(await spotifyConnectionService.listOwnPlaylists(req.user!.id));
  } catch (error: any) {
    return sendError(res, error, 'Failed to list Spotify playlists');
  }
});

/** Preview selected own playlists with added_at date ranges; imports nothing. */
spotifyIntegrationRouter.post('/preview', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = previewSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  try {
    return res.json(await spotifyConnectionService.preview(req.user!.id, parsed.data.playlistIds));
  } catch (error: any) {
    return sendError(res, error, 'Failed to preview Spotify playlists');
  }
});

spotifyIntegrationRouter.post('/reorder', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = reorderSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  try {
    return res.json(await spotifyConnectionService.reorder(req.user!.id, parsed.data.orderedIds));
  } catch (error: any) {
    return sendError(res, error, 'Failed to reorder Spotify playlists');
  }
});

/** Import only the playlists the user reviewed and approved. */
spotifyIntegrationRouter.post('/import', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = importSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  try {
    return res.json(await spotifyConnectionService.importApproved(req.user!.id, parsed.data.items));
  } catch (error: any) {
    return sendError(res, error, 'Failed to import Spotify playlists');
  }
});

spotifyIntegrationCallbackRouter.get('/', async (req, res) => {
  const frontend = (process.env.FRONTEND_URL || 'https://lorebookai.com').replace(/\/$/, '');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const error = typeof req.query.error === 'string' ? req.query.error : '';
  if (error || !code || !state) {
    if (error) logger.warn({ error }, 'Spotify OAuth returned error');
    return res.redirect(`${frontend}/settings/integrations?spotify=error`);
  }
  try {
    const result = await spotifyConnectionService.complete(code, state, req as any);
    return res.redirect(result.redirectTo);
  } catch (err: any) {
    logger.error({ err }, 'Failed to complete Spotify OAuth');
    return res.redirect(`${frontend}/settings/integrations?spotify=error`);
  }
});
