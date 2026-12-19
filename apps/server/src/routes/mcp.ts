import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import { isDevelopmentRuntime } from '../config/runtimePolicy';
import { resolveAccountAuthority } from '../lib/accountAuthority';
import { logger } from '../logger';

import { mcpAuthMiddleware } from '../mcp/mcpAuth';
import { mcpChatGptIpAllowlistMiddleware } from '../mcp/mcpChatGptIpAllowlist';
import { mcpRateLimitMiddleware } from '../mcp/mcpRateLimit';
import { createMcpServerForUser } from '../mcp/mcpServerFactory';
import type { LivingMemoryPreferences } from '../services/preferences/livingMemoryPreferences';

export const mcpRouter = Router();

mcpRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'lorebook-mcp', version: '1.0.0' });
});

async function handleMcpRequest(
  req: import('express').Request,
  res: import('express').Response
): Promise<void> {
  const ctx = req.mcpContext;
  if (!ctx) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  // Account features are resolved server-side, only when the token could
  // use them (saves an auth lookup for the common lore-only connection).
  if (ctx.scopes.some((s) => s.startsWith('hivemind:'))) {
    ctx.features = { ...ctx.features, hivemind: await resolveHivemindFeature(ctx.user.id) };
  }

  // Living Memory preferences shape the per-user MCP instructions
  // (auto-file notable events). Only write-scoped connections can file,
  // so read-only connections skip the lookup and get default instructions.
  // Note: instructions are delivered at initialize, so a preference change
  // takes effect on the client's next connection/session.
  let prefs: LivingMemoryPreferences | null = null;
  if (ctx.scopes.includes('memory:write')) {
    try {
      const { loadLivingMemoryPreferences } = await import(
        '../services/preferences/livingMemoryPreferences'
      );
      prefs = await loadLivingMemoryPreferences(ctx.user.id);
    } catch (error) {
      logger.warn({ error, userId: ctx.user.id }, 'Failed to load Living Memory preferences for MCP');
    }
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  const server = createMcpServerForUser(ctx, prefs);

  res.on('close', () => {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    logger.error({ error, requestId: ctx.requestId }, 'MCP request failed');
    if (!res.headersSent) {
      res.status(500).json({ error: 'MCP transport error' });
    }
  }
}

async function resolveHivemindFeature(userId: string): Promise<boolean> {
  if (isDevelopmentRuntime() && process.env.DISABLE_AUTH_FOR_DEV === 'true') return true;
  try {
    return (await resolveAccountAuthority(userId)).canUseHivemind;
  } catch (error) {
    logger.warn({ error, userId }, 'Failed to resolve Hivemind access for MCP');
    return false;
  }
}

mcpRouter.post('/', mcpChatGptIpAllowlistMiddleware, mcpAuthMiddleware, mcpRateLimitMiddleware, (req, res) => {
  void handleMcpRequest(req, res);
});

mcpRouter.get('/', mcpChatGptIpAllowlistMiddleware, mcpAuthMiddleware, mcpRateLimitMiddleware, (req, res) => {
  void handleMcpRequest(req, res);
});
