import express from 'express';
import type { NextFunction, Request, Response } from 'express';

/**
 * JSON body-size limits.
 *
 * Chat vision sends up to 4 inline base64 data URLs of up to 6M chars each
 * (see chatImageSchema in routes/chat.ts), so a multi-photo send can approach
 * ~25MB of JSON. The strict global production limit stays in place for every
 * other route; only the chat-send endpoints accept large bodies. Without this,
 * production rejected multi-photo sends before the chat handler ran and the
 * client surfaced "Cloud sync failed".
 */
export const JSON_LIMIT_DEV = '50mb';
export const JSON_LIMIT_PROD_DEFAULT = '1mb';
export const JSON_LIMIT_PROD_CHAT = '26mb';
export const JSON_LIMIT_PROD_MEDIA = '12mb';
/** Bulk lore import: up to 200 entries × 20,000 chars of story text. */
export const JSON_LIMIT_PROD_IMPORT = '8mb';

/** POST endpoints that accept inline chat image attachments. */
const CHAT_VISION_PATHS = new Set(['/api/chat/stream', '/api/chat']);

/** Character media still accepts JSON dataUrl fallbacks (prefer multipart). */
const CHARACTER_MEDIA_PATH = /^\/api\/characters\/[^/]+\/media\/?$/;

/** User-posted Life Log events may include inline flyer/photo data URLs. */
const EVENT_POST_PATH = '/api/conversation/events';

/** "Import your lore" bulk transfer (200 entries × 20k chars). */
const IMPORT_LORE_PATH = '/api/import/lore';

export function createJsonBodyParser(isDevelopment: boolean) {
  const chatParser = express.json({
    limit: isDevelopment ? JSON_LIMIT_DEV : JSON_LIMIT_PROD_CHAT,
  });
  const mediaParser = express.json({
    limit: isDevelopment ? JSON_LIMIT_DEV : JSON_LIMIT_PROD_MEDIA,
  });
  const defaultParser = express.json({
    limit: isDevelopment ? JSON_LIMIT_DEV : JSON_LIMIT_PROD_DEFAULT,
  });
  const importParser = express.json({
    limit: isDevelopment ? JSON_LIMIT_DEV : JSON_LIMIT_PROD_IMPORT,
  });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'POST' && CHAT_VISION_PATHS.has(req.path)) {
      return chatParser(req, res, next);
    }
    if (req.method === 'POST' && CHARACTER_MEDIA_PATH.test(req.path)) {
      return mediaParser(req, res, next);
    }
    if (req.method === 'POST' && req.path === EVENT_POST_PATH) {
      // Same budget as chat vision — up to ~8 compressed flyers/photos.
      return chatParser(req, res, next);
    }
    if (req.method === 'POST' && req.path === IMPORT_LORE_PATH) {
      return importParser(req, res, next);
    }
    return defaultParser(req, res, next);
  };
}
