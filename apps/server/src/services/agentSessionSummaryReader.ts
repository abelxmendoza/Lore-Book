import { supabaseAdmin } from './supabaseClient';

/** Read only the signed-in user's handoffs. Shared by the web and MCP surfaces. */
export async function readAgentSessionSummaries(userId: string, limit: number) {
  const { data, error } = await supabaseAdmin.from('agent_session_summaries')
    .select('idempotency_key,agent,source_ref,summary,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('idempotency_key')
    .limit(Math.max(1, Math.min(50, Math.trunc(limit) || 1)));

  return error
    ? { ok: false as const, reason: 'storage_failed' as const }
    : { ok: true as const, summaries: data ?? [] };
}
