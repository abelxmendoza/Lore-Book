/**
 * Admin Console Routes (Production-Facing)
 * Access: only if user.role === "admin"
 */

import { Router } from 'express';
import { z } from 'zod';

import { config } from '../config';
import { queryInspector } from '../cognition/query/QueryInspector';
import {
  getFinanceMetrics,
  getMonthlyFinancials,
  getSubscriptions,
  getPaymentEvents,
  calculateLTV,
} from '../lib/admin/financeService';
import { getAdminMetrics } from '../lib/admin/getAdminMetrics';
import { logger } from '../logger';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { requireAdmin } from '../middleware/rbac';
import { resolveAccountAuthorityFromAuthUser } from '../lib/accountAuthority';
import { supabaseAdmin } from '../services/supabaseClient';
import { getCostSummary, costAttributionService } from '../services/costAttributionService';
import { getOpenAiBudgetSnapshot } from '../services/openaiBudgetService';
import { xConnectionService, ensureExternalAccountConnectionsTable } from '../integrations/x/xConnection.service';

import { chronicleAdminRouter } from './chronicleAdmin';

const router = Router();

// All admin routes require authentication and admin role
router.use(requireAuth);
router.use(requireAdmin);

router.use('/chronicle', chronicleAdminRouter);

router.get('/integrations/x', async (_req: AuthenticatedRequest, res) => {
  try {
    const summary = await xConnectionService.adminSummary();
    return res.json(summary);
  } catch (error) {
    logger.error({ error }, 'Error fetching X integration admin summary');
    return res.status(500).json({ error: 'Failed to fetch X integration summary' });
  }
});

/** One-click helper for admins to create the X connections table if missing (uses direct DB connection if available in env). */
router.post('/integrations/x/create-table', async (_req: AuthenticatedRequest, res) => {
  try {
    const created = await ensureExternalAccountConnectionsTable();
    if (created) {
      // Re-fetch summary after creation
      const summary = await xConnectionService.adminSummary();
      return res.json({ created: true, summary });
    }
    return res.status(400).json({
      created: false,
      error: 'Could not auto-create table. Set a direct DB connection string (SUPABASE_CONNECTION_STRING, SUPABASE_POOLER_SESSION_URL or DATABASE_URL) in the server environment, or run `npm run migrate base` manually.',
    });
  } catch (error: any) {
    logger.error({ error }, 'Error creating X connections table');
    return res.status(500).json({ created: false, error: error?.message || 'Failed to create table' });
  }
});

/**
 * Log admin action
 */
function logAdminAction(userId: string, action: string, details?: any) {
  logger.info({ userId, action, details, timestamp: new Date().toISOString() }, 'Admin action');
}

/** Aggregate journal entry counts per user without loading full row payloads. */
async function getMemoryCountsByUser(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const pageSize = 5000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabaseAdmin
      .from('journal_entries')
      .select('user_id')
      .range(offset, offset + pageSize - 1);

    if (error) {
      logger.warn({ error }, 'Admin users: journal count pagination failed');
      break;
    }
    if (!data?.length) break;

    for (const row of data) {
      if (!row.user_id) continue;
      counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
    }

    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return counts;
}

/**
 * GET /admin/metrics
 * Get admin dashboard metrics
 */
router.get('/metrics', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_metrics');
    const metrics = await getAdminMetrics();
    res.json(metrics);
  } catch (error) {
    logger.error({ error }, 'Error fetching metrics');
    res.status(500).json({ error: 'Failed to fetch metrics' });
  }
});

/**
 * GET /admin/query-inspector
 * In-memory retrieval traces for the authenticated admin's own queries only.
 * This intentionally cannot enumerate another user's query text or lore.
 */
router.get('/query-inspector', (req: AuthenticatedRequest, res) => {
  const parsed = z.coerce.number().int().min(1).max(100).safeParse(req.query.limit ?? 20);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid query trace limit' });
  }
  const traces = queryInspector.getRecentTracesForUser(req.user!.id, parsed.data);
  logAdminAction(req.user!.id, 'view_own_query_traces', { count: traces.length });
  return res.json({
    traces,
    count: traces.length,
    scope: 'authenticated_admin',
  });
});

/**
 * GET /admin/users
 * Get user metrics
 */
router.get('/users', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_users');

    const { data: users, error } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1000   // Supabase max per page; sufficient until ~1k users
    });

    if (error) {
      logger.error({ error }, 'Failed to fetch users');
      return res.status(500).json({ error: 'Failed to fetch users' });
    }

    // Get memory counts per user (paginated — avoids one giant payload on mobile admin loads)
    const memoryCountMap = await getMemoryCountsByUser();

    // Get subscription status per user
    const { data: subscriptions } = await supabaseAdmin
      .from('subscriptions')
      .select('user_id, status, plan_type')
      .in('user_id', users.users.map(u => u.id))
      .then(r => r.error ? { data: [] } : r);

    // Get current-month usage per user
    const now = new Date();
    const monthStr = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
    const { data: usageRows } = await supabaseAdmin
      .from('subscription_usage')
      .select('user_id, ai_requests_count, entry_count')
      .in('user_id', users.users.map(u => u.id))
      .eq('month', monthStr)
      .then(r => r.error ? { data: [] } : r);

    const usersWithMetrics = users.users.map(user => {
      const providers = (user.identities || []).map((id: any) => id.provider as string);
      const uniqueProviders = [...new Set(providers)];
      const sub = (subscriptions || []).find((s: any) => s.user_id === user.id);
      const usage = (usageRows || []).find((u: any) => u.user_id === user.id);

      const authority = resolveAccountAuthorityFromAuthUser(user);

      return {
        id: user.id,
        email: user.email,
        createdAt: user.created_at,
        lastSignInAt: user.last_sign_in_at,
        memoryCount: memoryCountMap.get(user.id) ?? 0,
        role: authority.role,
        isFounderAccount: authority.isFounderAccount,
        privilegeSource: authority.privilegeSource,
        providers: uniqueProviders,
        hasLinkedAccounts: uniqueProviders.length > 1,
        subscriptionStatus: sub?.status || 'free',
        subscriptionTier: sub?.plan_type || 'free',
        aiRequestsThisMonth: usage?.ai_requests_count || 0,
        entriesThisMonth: usage?.entry_count || 0,
      };
    });

    res.json({ users: usersWithMetrics, total: usersWithMetrics.length });
  } catch (error) {
    logger.error({ error }, 'Error fetching users');
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

/**
 * GET /admin/logs
 * Get system logs with filtering support
 */
router.get('/logs', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_logs');

    const limit = Math.min(Number(req.query.limit) || 100, 1000); // Max 1000
    const level = req.query.level as string | undefined;
    const source = req.query.source as string | undefined;
    const timeRange = req.query.timeRange as string | undefined;
    const search = req.query.search as string | undefined;

    // Calculate time range filter
    let startDate: Date | null = null;
    if (timeRange && timeRange !== 'all') {
      const now = new Date();
      switch (timeRange) {
        case '1h':
          startDate = new Date(now.getTime() - 60 * 60 * 1000);
          break;
        case '24h':
          startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          break;
        case '7d':
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case '30d':
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
      }
    }

    // In a real implementation, you'd query from a logs table or service
    // Example query structure:
    // SELECT * FROM system_logs
    // WHERE (level = $1 OR $1 IS NULL)
    //   AND (source = $2 OR $2 IS NULL)
    //   AND (created_at >= $3 OR $3 IS NULL)
    //   AND (message ILIKE $4 OR $4 IS NULL)
    // ORDER BY created_at DESC
    // LIMIT $5
    
    // For now, return empty array - frontend will use mock data
    res.json({
      logs: [],
      message: 'Logs endpoint - implement with your logging service',
      limit,
      filters: {
        level,
        source,
        timeRange,
        search,
        startDate: startDate?.toISOString(),
      }
    });
  } catch (error) {
    logger.error({ error }, 'Error fetching logs');
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

/**
 * GET /admin/ai-events
 * Get AI generation logs
 */
router.get('/ai-events', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_ai_events');

    const limit = Number(req.query.limit) || 100;
    const userId = req.query.userId as string;

    // Query AI generation events (you'd need to log these in your services)
    // For now, return placeholder
    res.json({
      events: [],
      message: 'AI events endpoint - implement with your AI logging service',
      limit,
      userId
    });
  } catch (error) {
    logger.error({ error }, 'Error fetching AI events');
    res.status(500).json({ error: 'Failed to fetch AI events' });
  }
});

/**
 * GET /admin/cost
 * Whole-app OpenAI cost: total USD, where (operation), what (model), trend (day),
 * plus the monthly budget snapshot. Answers "where is the money going and why".
 */
router.get('/cost', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_cost');
    const rangeDays = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);

    // Flush buffered in-memory deltas first so the dashboard reflects the latest.
    await costAttributionService.flush();

    const [summary, budget] = await Promise.all([
      getCostSummary(rangeDays),
      getOpenAiBudgetSnapshot().catch(() => null),
    ]);

    // Derived: average $/message using chat operations as the message proxy.
    const chatOps = summary.byOperation.filter((o) => o.operation.startsWith('chat'));
    const chatUsd = chatOps.reduce((s, o) => s + o.usd, 0);
    const avgUsdPerDay = summary.byDay.length
      ? summary.totalUsd / summary.byDay.length
      : 0;

    res.json({
      ...summary,
      budget,
      derived: {
        chatUsd: Math.round(chatUsd * 1e6) / 1e6,
        avgUsdPerDay: Math.round(avgUsdPerDay * 1e6) / 1e6,
      },
    });
  } catch (error) {
    logger.error({ error }, 'Error fetching cost summary');
    res.status(500).json({ error: 'Failed to fetch cost summary' });
  }
});

/**
 * POST /admin/reindex
 * Trigger embedding re-index
 */
router.post('/reindex', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'trigger_reindex', req.body);

    // Trigger re-indexing of embeddings
    // This would call your embedding service to re-process entries
    res.json({ 
      message: 'Re-indexing triggered',
      status: 'queued'
    });
  } catch (error) {
    logger.error({ error }, 'Error triggering reindex');
    res.status(500).json({ error: 'Failed to trigger reindex' });
  }
});

/**
 * POST /admin/flush-cache
 * Flush cache
 */
router.post('/flush-cache', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'flush_cache', req.body);

    const { flushMemoryCache } = await import('../lib/cache/flushMemoryCache');
    await flushMemoryCache();

    res.json({ 
      message: 'Cache flushed',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error({ error }, 'Error flushing cache');
    res.status(500).json({ error: 'Failed to flush cache' });
  }
});

/**
 * POST /admin/rebuild-clusters
 * Rebuild memory clusters
 */
router.post('/rebuild-clusters', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'rebuild_clusters', req.body);

    const { runClusterRebuild } = await import('../jobs/runClusterRebuild');
    
    // Run cluster rebuild job (fire and forget for now, could be queued)
    runClusterRebuild()
      .then(result => {
        logger.info({ result }, 'Cluster rebuild job completed');
      })
      .catch(error => {
        logger.error({ error }, 'Cluster rebuild job failed');
      });

    res.json({ 
      message: 'Memory clusters rebuild triggered',
      status: 'queued'
    });
  } catch (error) {
    logger.error({ error }, 'Error rebuilding clusters');
    res.status(500).json({ error: 'Failed to rebuild clusters' });
  }
});

// ============================================
// Finance Routes
// ============================================

/**
 * GET /admin/finance/metrics
 * Get finance KPIs (MRR, active subs, churn rate, refunds)
 */
router.get('/finance/metrics', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_finance_metrics');
    const metrics = await getFinanceMetrics();
    res.json(metrics);
  } catch (error) {
    logger.error({ error }, 'Error fetching finance metrics');
    res.status(500).json({ error: 'Failed to fetch finance metrics' });
  }
});

/**
 * GET /admin/finance/revenue
 * Get revenue graph data (monthly)
 */
router.get('/finance/revenue', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_revenue_graph');

    const days = Number(req.query.days) || 90;
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const monthlyData = await getMonthlyFinancials(startDate, endDate);
    res.json({ data: monthlyData });
  } catch (error) {
    logger.error({ error }, 'Error fetching revenue data');
    res.status(500).json({ error: 'Failed to fetch revenue data' });
  }
});

/**
 * GET /admin/finance/subscriptions
 * Get subscription list with LTV
 */
router.get('/finance/subscriptions', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_subscriptions');

    const status = req.query.status as string | undefined;
    const search = req.query.search as string | undefined;

    const subscriptions = await getSubscriptions({ status, search });
    res.json({ subscriptions });
  } catch (error) {
    logger.error({ error }, 'Error fetching subscriptions');
    res.status(500).json({ error: 'Failed to fetch subscriptions' });
  }
});

/**
 * GET /admin/finance/payment-events
 * Get payment events feed
 */
router.get('/finance/payment-events', async (req: AuthenticatedRequest, res) => {
  try {
    logAdminAction(req.user!.id, 'view_payment_events');

    const eventType = req.query.eventType as string | undefined;
    const status = req.query.status as string | undefined;
    const limit = Number(req.query.limit) || 100;

    const events = await getPaymentEvents({ eventType, status, limit });
    res.json({ events });
  } catch (error) {
    logger.error({ error }, 'Error fetching payment events');
    res.status(500).json({ error: 'Failed to fetch payment events' });
  }
});

/**
 * POST /admin/finance/subscriptions/:id/cancel
 * Cancel a subscription
 */
router.post('/finance/subscriptions/:id/cancel', async (req: AuthenticatedRequest, res) => {
  try {
    const subscriptionId = req.params.id;
    logAdminAction(req.user!.id, 'cancel_subscription', { subscriptionId });

    // Get subscription to find user_id and stripe_subscription_id
    const { data: subscription, error: subError } = await supabaseAdmin
      .from('subscriptions')
      .select('user_id, stripe_subscription_id')
      .eq('id', subscriptionId)
      .single();

    if (subError || !subscription) {
      return res.status(404).json({ error: 'Subscription not found' });
    }

    if (!subscription.stripe_subscription_id) {
      return res.status(400).json({ error: 'Subscription has no Stripe ID' });
    }

    await cancelSubscription(subscription.stripe_subscription_id, subscription.user_id);

    res.json({ 
      message: 'Subscription canceled',
      subscriptionId 
    });
  } catch (error) {
    logger.error({ error }, 'Error canceling subscription');
    res.status(500).json({ error: 'Failed to cancel subscription' });
  }
});

/**
 * POST /admin/finance/subscriptions/:id/reset-billing
 * Reset billing retry (clear past_due status)
 */
router.post('/finance/subscriptions/:id/reset-billing', async (req: AuthenticatedRequest, res) => {
  try {
    const subscriptionId = req.params.id;
    logAdminAction(req.user!.id, 'reset_billing', { subscriptionId });

    const { error } = await supabaseAdmin
      .from('subscriptions')
      .update({ status: 'active' })
      .eq('id', subscriptionId)
      .eq('status', 'past_due');

    if (error) {
      logger.error({ error }, 'Error resetting billing');
      return res.status(500).json({ error: 'Failed to reset billing' });
    }

    res.json({ 
      message: 'Billing retry reset',
      subscriptionId 
    });
  } catch (error) {
    logger.error({ error }, 'Error resetting billing');
    res.status(500).json({ error: 'Failed to reset billing' });
  }
});

/**
 * GET /admin/agent/skills/workflows
 * List available OpenAI skills agent workflows and readiness.
 */
router.get('/agent/skills/workflows', async (req: AuthenticatedRequest, res) => {
  try {
    const { openAiSkillsAgentService } = await import('../services/openaiSkills/openaiSkillsAgentService');
    logAdminAction(req.user!.id, 'list_skills_workflows');
    res.json({
      enabled: config.openAiSkillsAgentEnabled,
      workflows: openAiSkillsAgentService.listWorkflows(),
    });
  } catch (error) {
    logger.error({ error }, 'Error listing skills workflows');
    res.status(500).json({ error: 'Failed to list skills workflows' });
  }
});

/**
 * POST /admin/agent/skills/run
 * Run a bounded OpenAI hosted-shell agent with LoreBook skill bundles (admin only).
 */
router.post('/agent/skills/run', async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        workflow: z.enum(['character_card_audit', 'rescan_ops', 'lorebook_ops']),
        targetUserId: z.string().uuid(),
        input: z.string().min(1).max(8000),
      })
      .parse(req.body ?? {});

    logAdminAction(req.user!.id, 'run_skills_agent', {
      workflow: body.workflow,
      targetUserId: body.targetUserId,
    });

    const { openAiSkillsAgentService } = await import('../services/openaiSkills/openaiSkillsAgentService');
    const result = await openAiSkillsAgentService.run({
      workflow: body.workflow,
      targetUserId: body.targetUserId,
      input: body.input,
      requestedByUserId: req.user!.id,
    });

    res.json({ success: true, result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.flatten() });
    }
    const message = error instanceof Error ? error.message : 'Skills agent run failed';
    logger.error({ error }, 'Skills agent run failed');
    res.status(error instanceof Error && message.includes('disabled') ? 503 : 500).json({ error: message });
  }
});

/**
 * POST /admin/import/backfill-occurred-at
 * Re-date the CALLER's suffix-dated imported lore (see
 * services/import/backfillImportOccurredAt). Caller-scoped only — there is
 * deliberately no target-user parameter. Dry-run unless { apply: true }.
 * Apply is capped per request (default BACKFILL_APPLY_BATCH_LIMIT);
 * loop until `remaining` is 0.
 */
router.post('/import/backfill-occurred-at', async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        apply: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(req.body ?? {});
    logAdminAction(req.user!.id, 'backfill_import_occurred_at', { apply: body.apply === true });
    const { runBackfillImportOccurredAt, BACKFILL_APPLY_BATCH_LIMIT } = await import(
      '../services/import/backfillImportOccurredAt'
    );
    const apply = body.apply === true;
    const result = await runBackfillImportOccurredAt({
      userId: req.user!.id,
      apply,
      limit: apply ? (body.limit ?? BACKFILL_APPLY_BATCH_LIMIT) : undefined,
    });
    if (result.failures.length > 0) {
      logger.warn(
        {
          candidates: result.candidates.length,
          updated: result.updated,
          remaining: result.remaining,
          failureSummary: result.failureSummary,
        },
        'Backfill import occurredAt: some entries could not be updated',
      );
    }
    res.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.flatten() });
    }
    logger.error({ error }, 'Backfill import occurredAt failed');
    res.status(500).json({ error: 'Backfill failed' });
  }
});

export const adminRouter = router;
