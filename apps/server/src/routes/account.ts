// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import fs from 'fs';
import path from 'path';

import { Router } from 'express';

import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { rateLimitMiddleware } from '../middleware/rateLimit';
import { readAgentSessionSummaries } from '../services/agentSessionSummaryReader';
import {
  AccountDataError,
  accountExportToCsv,
  deleteAccountData,
  exportAccountData,
  revokeOtherSessions,
  type AccountDataClient,
} from '../services/accountDataService';
import { logSecurityEvent } from '../services/securityLog';
import { supabaseAdmin } from '../services/supabaseClient';

export const accountRouter = Router();

// Explicitly requested in Settings → Integrations. Never accept a user ID
// from the request, and prevent browser/proxy caching of private handoffs.
accountRouter.get('/agent-handoffs', requireAuth, async (req: AuthenticatedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await readAgentSessionSummaries(req.user!.id, 20);
    if (!result.ok) return res.status(500).json({ error: 'Could not load agent handoffs.' });
    return res.json({ summaries: result.summaries });
  } catch {
    return res.status(500).json({ error: 'Could not load agent handoffs.' });
  }
});

const timelineRoot = path.resolve(process.cwd(), 'lorekeeper', 'timeline');
const client = () => supabaseAdmin as unknown as AccountDataClient;

function sendAccountDataError(res: any, error: unknown, fallback: string) {
  if (error instanceof AccountDataError) {
    return res.status(500).json({ error: error.message, failures: error.failures });
  }
  return res.status(500).json({ error: fallback });
}

// Export endpoint. ?summary=true returns counts + audit/session summary as
// JSON (the Account Safety panel reads it); it used to return an empty
// gzip mislabeled application/zip. ?format=csv returns real CSV.
accountRouter.get('/export', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  try {
    const exportData = await exportAccountData(client(), userId);

    if (req.query.summary === 'true') {
      const activity = (exportData.data.user_activity_logs ?? []) as Record<string, unknown>[];
      const auditLog = (exportData.data.mcp_tool_audit_log ?? []) as Record<string, unknown>[];
      return res.json({
        userId,
        exportedAt: exportData.exportedAt,
        summary: exportData.summary,
        unavailableTables: exportData.unavailableTables,
        audit: {
          lastLogin: req.user?.lastSignInAt ?? null,
          sessions: [
            {
              device: req.headers['user-agent'] || 'unknown',
              lastActive: new Date().toISOString(),
            },
          ],
          audit: [
            ...activity.map((row) => ({
              path: String(row.action ?? 'activity'),
              status: 200,
              timestamp: String(row.created_at ?? ''),
            })),
            ...auditLog.map((row) => ({
              path: `mcp:${String(row.tool_name ?? 'tool')}`,
              status: row.status === 'ok' ? 200 : 500,
              timestamp: String(row.created_at ?? ''),
            })),
          ].slice(0, 50),
        },
      });
    }

    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="lorebook-export-${new Date().toISOString().split('T')[0]}.csv"`,
      );
      return res.send(accountExportToCsv(exportData));
    }

    return res.json(exportData);
  } catch (error) {
    logSecurityEvent('export_error', { userId, error: (error as Error).message });
    return sendAccountDataError(res, error, 'Failed to export user data');
  }
});

// Delete endpoint. scope:'sessions' revokes other sessions for real (or
// fails loudly); otherwise deletes all account data + the auth user and
// only reports success when every step succeeded.
accountRouter.post('/delete', rateLimitMiddleware, requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  try {
    if (req.body?.scope === 'sessions') {
      await revokeOtherSessions(client(), userId);
      logSecurityEvent('sessions_revoked', { userId, ip: req.ip });
      return res.json({ success: true, message: 'Other sessions revoked.' });
    }

    const result = await deleteAccountData(client(), userId, {
      removeTimelineDir: () => {
        const userTimelineDir = path.join(timelineRoot, userId);
        if (fs.existsSync(userTimelineDir)) {
          fs.rmSync(userTimelineDir, { recursive: true, force: true });
        }
      },
    });
    logSecurityEvent('account_data_deleted', { userId, ip: req.ip });
    return res.json({ success: true, message: 'Account deleted successfully', ...result });
  } catch (error) {
    const err = error as Error;
    logSecurityEvent('delete_error', { userId, error: err.message });
    return sendAccountDataError(res, error, 'Account deletion failed.');
  }
});
