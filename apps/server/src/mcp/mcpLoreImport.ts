/**
 * MCP bulk lore import — `ingest_stories` (plural).
 *
 * The agent-side half of "Import your lore": when a user asks a connected
 * agent to transfer lore it already holds (memories from another assistant,
 * notes, a life-story document), the agent sends it in batches through the
 * same pipeline as `ingest_story`, with provenance source='import'.
 * Per-entry results; partial failure never fails the batch.
 */

import { z } from 'zod';

import {
  importLoreEntries,
  LoreImportGateError,
  LoreImportValidationError,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_ENTRY_CHARS,
  type LoreImportResult,
} from '../services/import/loreImportService';
import { auditMcpToolCall } from './mcpAuditService';
import { insufficientScopeMessage, missingScopes } from './mcpScopes';
import type { McpAuthContext } from './types';

export const ingestStoriesInputSchema = {
  entries: z
    .array(
      z.object({
        text: z.string().min(1).max(MAX_IMPORT_ENTRY_CHARS),
        /** ISO date the event happened, when the agent knows it. */
        occurred_at: z.string().max(64).optional(),
        /** Where this entry came from (e.g. "chatgpt_export", "notes"). */
        source: z.string().max(60).optional(),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_ENTRIES),
  /** Which agent/tool is sending this (e.g. "claude_code", "codex", "grok"). */
  source_tool: z.string().max(60).optional(),
  _version: z.string().optional(),
};

export type IngestStoriesResult =
  | ({ accepted: true; reason: 'stored'; note: string } & LoreImportResult)
  | { accepted: false; reason: string; note: string };

export async function mcpIngestStories(
  ctx: McpAuthContext,
  args: {
    entries: Array<{ text: string; occurred_at?: string; source?: string }>;
    source_tool?: string;
  },
): Promise<IngestStoriesResult> {
  const started = Date.now();
  const sourceTool = (args.source_tool ?? 'unknown_agent').replace(/[^a-z0-9_-]/gi, '_').slice(0, 60);
  const entryCount = Array.isArray(args.entries) ? args.entries.length : 0;

  // Defensive scope check: registration already hides this tool from
  // under-scoped contexts, but a direct call must be denied too.
  const missing = missingScopes(ctx, 'ingest_stories');
  if (missing.length > 0) {
    void auditMcpToolCall({
      ctx,
      toolName: 'ingest_stories',
      input: { source_tool: sourceTool, entry_count: entryCount },
      status: 'denied',
      latencyMs: Date.now() - started,
      errorCode: 'insufficient_scope',
    });
    return {
      accepted: false,
      reason: 'insufficient_scope',
      note: insufficientScopeMessage('ingest_stories', missing),
    };
  }

  try {
    const result = await importLoreEntries(
      ctx.user.id,
      args.entries.map((entry) => ({
        text: entry.text,
        occurredAt: entry.occurred_at,
        source: entry.source ?? sourceTool,
      })),
    );
    void auditMcpToolCall({
      ctx,
      toolName: 'ingest_stories',
      input: { source_tool: sourceTool, entry_count: entryCount },
      status: result.counts.failed === result.counts.total ? 'error' : 'ok',
      latencyMs: Date.now() - started,
      outputArtifactIds: result.results
        .map((r) => r.messageId)
        .filter((id): id is string => Boolean(id)),
      errorCode: result.counts.failed > 0 ? 'partial_failure' : undefined,
    });
    return {
      accepted: true,
      reason: 'stored',
      ...result,
      note: 'Entries queued through the full lore ingestion pipeline (entities, relationships, events, provenance). Exact duplicates report as merged; near-duplicates of known lore are resolved server-side, not re-created.',
    };
  } catch (error) {
    if (error instanceof LoreImportGateError || error instanceof LoreImportValidationError) {
      void auditMcpToolCall({
        ctx,
        toolName: 'ingest_stories',
        input: { source_tool: sourceTool, entry_count: entryCount },
        status: 'denied',
        latencyMs: Date.now() - started,
        errorCode: error.code,
      });
      return { accepted: false, reason: error.code, note: error.message };
    }
    throw error;
  }
}
