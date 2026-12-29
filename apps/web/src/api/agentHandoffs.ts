import { fetchJson } from '../lib/api';

export type AgentHandoff = {
  idempotency_key: string;
  agent: string;
  source_ref: string;
  summary: string;
  created_at: string;
};

export async function fetchAgentHandoffs(): Promise<AgentHandoff[]> {
  const data = await fetchJson<{ summaries: AgentHandoff[] }>(
    '/api/account/agent-handoffs',
    undefined,
    { cache: false }
  );
  return data.summaries;
}
