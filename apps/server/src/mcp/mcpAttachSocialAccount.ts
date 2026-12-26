/**
 * MCP attach_social_account — "that's her Instagram, @handle" from any
 * connected AI. Attaches (or detaches, with an empty handle) a social
 * account on a character/person card. User-scoped, canonicalized to a
 * bare handle, provenance-stamped in metadata, and audit-logged.
 *
 * Only call when the user explicitly states the account belongs to that
 * person — never guess ownership from a similar name or handle.
 */

import { z } from 'zod';

import {
  mergeSocialMedia,
  socialAccountLabel,
  socialAccountUrl,
  SOCIAL_PLATFORMS,
  type SocialPlatform,
} from '../services/characters/socialAccounts';
import { auditMcpToolCall } from './mcpAuditService';
import { insufficientScopeMessage, missingScopes } from './mcpScopes';
import type { McpAuthContext } from './types';

export const attachSocialAccountInputSchema = {
  /** Character/person id from search_entities or get_entity. */
  character_id: z.string().uuid(),
  platform: z.enum(SOCIAL_PLATFORMS),
  /** @handle or profile URL. Empty string detaches the platform. */
  handle: z.string().max(300),
  /** The user's own words confirming this account is theirs. */
  note: z.string().max(1000).optional(),
  source_tool: z.string().max(60).optional(),
  _version: z.string().optional(),
};

export type AttachSocialAccountArgs = {
  character_id: string;
  platform: SocialPlatform;
  handle: string;
  note?: string;
  source_tool?: string;
};

export async function mcpAttachSocialAccount(
  ctx: McpAuthContext,
  args: AttachSocialAccountArgs,
): Promise<{
  success: boolean;
  error?: string;
  detail?: string;
  social_media?: Record<string, string>;
}> {
  const started = Date.now();
  const userId = ctx.user.id;
  const finish = async (status: 'ok' | 'error' | 'denied', errorCode?: string) => {
    void auditMcpToolCall({
      ctx,
      toolName: 'attach_social_account',
      input: { character_id: args.character_id, platform: args.platform },
      status,
      latencyMs: Date.now() - started,
      errorCode,
    });
  };

  const missing = missingScopes(ctx, 'attach_social_account');
  if (missing.length > 0) {
    await finish('denied', 'insufficient_scope');
    return { success: false, error: insufficientScopeMessage('attach_social_account', missing) };
  }

  const { supabaseAdmin } = await import('../services/supabaseClient');
  try {
    const { data: existing } = await supabaseAdmin
      .from('characters')
      .select('id, name, metadata')
      .eq('id', args.character_id)
      .eq('user_id', userId)
      .maybeSingle();
    if (!existing) {
      await finish('denied', 'not_found');
      return { success: false, error: 'Character not found in your book' };
    }

    const metadata = ((existing.metadata ?? {}) as Record<string, unknown>) || {};
    const merged = mergeSocialMedia(
      metadata.social_media as Record<string, unknown> | undefined,
      { [args.platform]: args.handle },
    );
    if (merged.invalid.length > 0) {
      await finish('denied', 'invalid_arguments');
      return {
        success: false,
        error: `"${args.handle}" is not a valid ${args.platform} handle or profile URL`,
      };
    }

    const provenance = {
      ...((metadata.social_media_provenance as Record<string, unknown>) ?? {}),
      [args.platform]: {
        source: 'user_confirmed',
        via: `mcp:${(args.source_tool ?? 'unknown_agent').replace(/[^a-z0-9_-]/gi, '_').slice(0, 60)}`,
        note: args.note ?? null,
        attached_at: new Date().toISOString(),
        detached: !(args.platform in merged.value),
      },
    };
    const { error } = await supabaseAdmin
      .from('characters')
      .update({
        metadata: { ...metadata, social_media: merged.value, social_media_provenance: provenance },
        updated_at: new Date().toISOString(),
      })
      .eq('id', args.character_id)
      .eq('user_id', userId);
    if (error) throw error;

    await finish('ok');
    const attached = merged.value[args.platform];
    return {
      success: true,
      detail: attached
        ? `Attached ${args.platform} ${socialAccountLabel(args.platform, attached)} to "${existing.name}" (${socialAccountUrl(args.platform, attached)}).`
        : `Detached ${args.platform} from "${existing.name}".`,
      social_media: merged.value,
    };
  } catch (err) {
    await finish('error', 'internal');
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to attach social account',
    };
  }
}
