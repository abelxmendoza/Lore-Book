/**
 * LOREBOOK PRIVACY, SCOPE & MEMORY OWNERSHIP ENGINE
 * API Routes
 */

import { Router } from 'express';

import { logger } from '../logger';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import {
  AccountDataError,
  exportAccountData,
  type AccountDataClient,
} from '../services/accountDataService';
import { privacyScopeService } from '../services/privacyScopeService';
import { supabaseAdmin } from '../services/supabaseClient';

const router = Router();

/**
 * GET/PUT /api/privacy/settings — compat alias.
 * Canonical privacy settings live at /api/user/privacy-settings (Account
 * Center privacy tab). This alias reads/writes the SAME user_privacy_settings
 * row so older clients cannot create a second source of truth. Only
 * allowDataSharing is a stored field shared with the canonical endpoint;
 * the remaining legacy fields are returned as fixed defaults.
 */
router.get('/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('user_privacy_settings')
      .select('allow_data_sharing')
      .eq('user_id', req.user!.id)
      .single();
    if (error && error.code !== 'PGRST116' && error.code !== 'PGRST205') throw error;
    res.json({
      dataRetentionDays: 365,
      allowAnalytics: false,
      allowDataSharing: data?.allow_data_sharing || false,
      encryptSensitiveData: true,
      autoDeleteAfterDays: null,
    });
  } catch (error) {
    logger.error({ err: error }, 'Failed to fetch privacy settings (alias)');
    res.status(500).json({ error: 'Failed to fetch privacy settings' });
  }
});

router.put('/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const allowDataSharing = req.body?.allowDataSharing ?? false;
    if (typeof allowDataSharing !== 'boolean') {
      return res.status(400).json({ error: 'allowDataSharing must be a boolean' });
    }
    const { error } = await supabaseAdmin
      .from('user_privacy_settings')
      .upsert(
        {
          user_id: req.user!.id,
          allow_data_sharing: allowDataSharing,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
    if (error && error.code !== 'PGRST205') throw error;
    res.json({
      dataRetentionDays: 365,
      allowAnalytics: false,
      allowDataSharing,
      encryptSensitiveData: true,
      autoDeleteAfterDays: null,
    });
  } catch (error) {
    logger.error({ err: error }, 'Failed to update privacy settings (alias)');
    res.status(500).json({ error: 'Failed to update privacy settings' });
  }
});


/**
 * PATCH /api/privacy/scope
 * Update resource scope
 */
router.patch('/scope', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { resource_type, resource_id, scope_type } = req.body;

    if (!resource_type || !resource_id || !scope_type) {
      return res.status(400).json({ error: 'resource_type, resource_id, and scope_type are required' });
    }

    if (!['PRIVATE', 'SHARED', 'ANONYMOUS', 'ARCHIVED', 'DELETED'].includes(scope_type)) {
      return res.status(400).json({ error: 'Invalid scope_type' });
    }

    const scopedResource = await privacyScopeService.updateScope(
      req.user!.id,
      resource_type,
      resource_id,
      scope_type
    );

    res.json({ scoped_resource: scopedResource });
  } catch (error) {
    logger.error({ err: error }, 'Failed to update scope');
    res.status(500).json({ error: 'Failed to update scope' });
  }
});

/**
 * DELETE /api/privacy/resources/:resource_type/:resource_id
 * Delete resource (hard deletion)
 */
router.delete('/resources/:resource_type/:resource_id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { resource_type, resource_id } = req.params;

    await privacyScopeService.deleteResource(
      req.user!.id,
      resource_type as any,
      resource_id
    );

    res.json({ success: true, message: 'Resource deleted permanently' });
  } catch (error) {
    logger.error({ err: error }, 'Failed to delete resource');
    res.status(500).json({ error: 'Failed to delete resource' });
  }
});

/**
 * POST /api/privacy/resources/:resource_type/:resource_id/archive
 * Archive resource (soft retention)
 */
router.post('/resources/:resource_type/:resource_id/archive', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { resource_type, resource_id } = req.params;

    const scopedResource = await privacyScopeService.archiveResource(
      req.user!.id,
      resource_type as any,
      resource_id
    );

    res.json({ scoped_resource: scopedResource });
  } catch (error) {
    logger.error({ err: error }, 'Failed to archive resource');
    res.status(500).json({ error: 'Failed to archive resource' });
  }
});

/**
 * GET /api/privacy/chat-visible
 * Get chat-visible state (enforces scope)
 */
router.get('/chat-visible', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const visibleState = await privacyScopeService.getChatVisibleState(req.user!.id);

    res.json({ visible_state: visibleState });
  } catch (error) {
    logger.error({ err: error }, 'Failed to get chat visible state');
    res.status(500).json({ error: 'Failed to get chat visible state' });
  }
});

/**
 * GET /api/privacy/export
 * Export user data — same unified export as /api/account/export and
 * /api/user/export (the old scope-stub returned empty arrays).
 */
router.get('/export', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const exportData = await exportAccountData(
      supabaseAdmin as unknown as AccountDataClient,
      req.user!.id,
    );
    return res.json(exportData);
  } catch (error) {
    logger.error({ err: error }, 'Failed to export user data');
    if (error instanceof AccountDataError) {
      return res.status(500).json({ error: error.message, failures: error.failures });
    }
    return res.status(500).json({ error: 'Failed to export user data' });
  }
});

/**
 * GET /api/privacy/access/:resource_type/:resource_id
 * Check access to resource
 */
router.get('/access/:resource_type/:resource_id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { resource_type, resource_id } = req.params;

    const accessResult = await privacyScopeService.canAccess(
      resource_type as any,
      resource_id,
      {
        user_id: req.user!.id,
      }
    );

    res.json(accessResult);
  } catch (error) {
    logger.error({ err: error }, 'Failed to check access');
    res.status(500).json({ error: 'Failed to check access' });
  }
});

export const privacyRouter = router;
