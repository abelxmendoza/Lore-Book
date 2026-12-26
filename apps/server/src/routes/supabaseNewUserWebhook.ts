import type { Request, Response } from 'express';

import { config } from '../config';
import { logger } from '../logger';
import {
  isNewUserAlertConfigured,
  parseNewUserWebhook,
  sendNewUserAlert,
  verifyWebhookSecret,
} from '../services/newUserAlert';

/**
 * POST /api/webhooks/supabase/new-user
 * Supabase Database Webhook on auth.users INSERT. Mounted in index.ts before
 * express.json() with express.raw(). The webhook must send header
 * `x-lorebook-webhook-secret: <SUPABASE_NEW_USER_WEBHOOK_SECRET>`.
 * Setup: docs/new-user-alert.md.
 */
export async function handleSupabaseNewUserWebhook(req: Request, res: Response) {
  const cfg = {
    webhookSecret: config.supabaseNewUserWebhookSecret,
    resendApiKey: config.resendApiKey,
    alertEmail: config.newUserAlertEmail,
    alertFrom: config.newUserAlertFrom,
  };
  if (!isNewUserAlertConfigured(cfg)) {
    return res.status(503).json({ error: 'New-user alerts are not configured' });
  }
  const provided = req.header('x-lorebook-webhook-secret');
  if (!verifyWebhookSecret(provided, cfg.webhookSecret!)) {
    return res.status(401).json({ error: 'Invalid webhook secret' });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(
      Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body ?? {}),
    );
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  const user = parseNewUserWebhook(payload);
  if (!user) return res.json({ received: true, ignored: true });

  try {
    await sendNewUserAlert(user, cfg);
    logger.info({ userId: user.id }, 'New-user alert email sent');
    return res.json({ received: true });
  } catch (error) {
    logger.warn({ error, userId: user.id }, 'New-user alert email failed');
    return res.status(502).json({ error: 'Alert email failed' });
  }
}
