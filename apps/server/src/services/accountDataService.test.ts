import { describe, expect, it, vi } from 'vitest';

import {
  ACCOUNT_DATA_TABLES,
  AccountDataError,
  accountExportToCsv,
  deleteAccountData,
  exportAccountData,
  revokeOtherSessions,
  type AccountDataClient,
} from './accountDataService';

function fakeClient(opts: {
  rows?: Record<string, unknown[]>;
  selectErrors?: Record<string, { message: string; code?: string }>;
  deleteErrors?: Record<string, { message: string; code?: string }>;
  authDeleteError?: { message: string } | null;
  signOut?: AccountDataClient['auth']['admin']['signOut'];
} = {}): AccountDataClient & { authDelete: ReturnType<typeof vi.fn> } {
  const authDelete = vi.fn(async () => ({ error: opts.authDeleteError ?? null }));
  return {
    authDelete,
    from(table: string) {
      return {
        select: () => ({
          eq: async () => ({
            data: opts.rows?.[table] ?? [],
            error: opts.selectErrors?.[table] ?? null,
          }),
        }),
        delete: () => ({
          eq: async () => ({ error: opts.deleteErrors?.[table] ?? null }),
        }),
      };
    },
    auth: { admin: { deleteUser: authDelete, signOut: opts.signOut } },
  };
}

describe('exportAccountData', () => {
  it('includes eras, audit, session summaries, and extracted handles', async () => {
    const client = fakeClient({
      rows: {
        eras: [{ id: 'e1' }],
        timeline_eras: [{ id: 'e2' }],
        narrative_life_eras: [{ id: 'e3' }],
        agent_session_summaries: [{ id: 's1', summary: 'did things' }],
        mcp_tool_audit_log: [{ id: 'a1', tool_name: 'search' }],
        user_activity_logs: [{ id: 'l1', action: 'login' }],
        characters: [
          { id: 'c1', name: 'Ana', social_accounts: [{ platform: 'instagram', handle: '@ana' }] },
          { id: 'c2', name: 'No Handles', social_accounts: [] },
        ],
      },
    });
    const result = await exportAccountData(client, 'u1');
    expect(result.data.eras).toHaveLength(1);
    expect(result.data.timeline_eras).toHaveLength(1);
    expect(result.data.narrative_life_eras).toHaveLength(1);
    expect(result.data.agent_session_summaries).toHaveLength(1);
    expect(result.data.mcp_tool_audit_log).toHaveLength(1);
    expect(result.handles).toEqual([
      { characterId: 'c1', name: 'Ana', socialAccounts: [{ platform: 'instagram', handle: '@ana' }] },
    ]);
    expect(result.summary.counts.characters).toBe(2);
    expect(result.summary.totalRecords).toBe(8);
    expect(result.retention).toMatch(/Backups may persist briefly/);
  });

  it('fails loudly instead of substituting [] for a failed table', async () => {
    const client = fakeClient({ selectErrors: { journal_entries: { message: 'boom' } } });
    await expect(exportAccountData(client, 'u1')).rejects.toBeInstanceOf(AccountDataError);
  });

  it('reports missing tables as unavailable, not as empty-by-silence', async () => {
    const client = fakeClient({
      selectErrors: { eras: { message: 'no table', code: 'PGRST205' } },
    });
    const result = await exportAccountData(client, 'u1');
    expect(result.unavailableTables).toContain('eras');
    expect(result.data.eras).toEqual([]);
  });
});

describe('accountExportToCsv', () => {
  it('produces real CSV with quoting, not JSON under a .csv name', async () => {
    const client = fakeClient({
      rows: { journal_entries: [{ id: 'j1', text: 'hello, "world"\nline2' }] },
    });
    const csv = accountExportToCsv(await exportAccountData(client, 'u1'));
    const [header, row] = csv.split('\n');
    expect(header).toBe('table,record_id,record_json');
    expect(row.startsWith('journal_entries,j1,"')).toBe(true);
    expect(csv).toContain('\\""world\\""');
    expect(() => JSON.parse(csv)).toThrow();
  });
});

describe('deleteAccountData', () => {
  it('deletes every export table, then the auth user', async () => {
    const client = fakeClient();
    const result = await deleteAccountData(client, 'u1');
    expect(result.deletedTables).toEqual([...ACCOUNT_DATA_TABLES]);
    expect(client.authDelete).toHaveBeenCalledWith('u1');
  });

  it('does NOT delete the auth user or report success when a table fails', async () => {
    const client = fakeClient({ deleteErrors: { characters: { message: 'fk violation' } } });
    await expect(deleteAccountData(client, 'u1')).rejects.toBeInstanceOf(AccountDataError);
    expect(client.authDelete).not.toHaveBeenCalled();
  });

  it('surfaces auth-user deletion failure instead of claiming success', async () => {
    const client = fakeClient({ authDeleteError: { message: 'auth down' } });
    await expect(deleteAccountData(client, 'u1')).rejects.toThrow(/sign-in account could not be deleted/);
  });

  it('tolerates missing tables and lists them', async () => {
    const client = fakeClient({
      deleteErrors: { timeline_eras: { message: 'no table', code: '42P01' } },
    });
    const result = await deleteAccountData(client, 'u1');
    expect(result.unavailableTables).toEqual(['timeline_eras']);
    expect(client.authDelete).toHaveBeenCalled();
  });
});

describe('revokeOtherSessions', () => {
  it('actually calls the auth admin sign-out for other sessions', async () => {
    const signOut = vi.fn(async () => ({ error: null }));
    await revokeOtherSessions(fakeClient({ signOut }), 'u1');
    expect(signOut).toHaveBeenCalledWith('u1', 'others');
  });

  it('throws when revocation is unavailable instead of faking scheduled', async () => {
    await expect(revokeOtherSessions(fakeClient(), 'u1')).rejects.toBeInstanceOf(AccountDataError);
  });

  it('throws when the auth API returns an error', async () => {
    const signOut = vi.fn(async () => ({ error: { message: 'nope' } }));
    await expect(revokeOtherSessions(fakeClient({ signOut }), 'u1')).rejects.toThrow(
      /Failed to revoke/,
    );
  });
});
