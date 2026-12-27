// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

/**
 * Single source of truth for account export + deletion.
 *
 * Before this module, /api/account/*, /api/user/*, and /api/privacy/export
 * each had their own table list and failure semantics: exports silently
 * substituted [] for failed tables, the CSV option shipped JSON under a
 * .csv name, ?summary=true shipped an empty gzip mislabeled as zip, one
 * delete path reported success despite table/auth failures, the other
 * never deleted the auth user, and "revoke other sessions" returned 202
 * without revoking anything. All routes now delegate here.
 */

export interface AccountDataClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): PromiseLike<{ data: unknown[] | null; error: TableError | null }>;
    };
    delete(): {
      eq(column: string, value: string): PromiseLike<{ error: TableError | null }>;
    };
  };
  auth: {
    admin: {
      deleteUser(userId: string): PromiseLike<{ error: TableError | null }>;
      signOut?: (userId: string, scope?: string) => PromiseLike<{ error: TableError | null }>;
    };
  };
}

export interface TableError {
  message: string;
  code?: string;
}

/**
 * Every user-owned table covered by export AND deletion. Export and delete
 * use the same list so a user can always download exactly what deletion
 * would remove (plus derived handles, below).
 */
export const ACCOUNT_DATA_TABLES = [
  'journal_entries',
  'timeline_events',
  'tasks',
  'chapters',
  'characters',
  'relationships',
  'people_places',
  'character_relationships',
  'task_memory_bridges',
  'voice_memos',
  // Eras (three generations of the table exist across deployments)
  'eras',
  'timeline_eras',
  'narrative_life_eras',
  // Agent session summaries + audit/activity trails
  'agent_session_summaries',
  'mcp_tool_audit_log',
  'user_activity_logs',
  'user_privacy_settings',
] as const;

export const RETENTION_STATEMENT =
  'Deletion removes the exported records and your sign-in account from primary systems. ' +
  'Backups may persist briefly for disaster recovery before being purged, aggregated or ' +
  'de-identified analytics may be retained longer, and copies already shared with a ' +
  'connected AI are not deleted here — delete those in that AI too.';

/** Tables that may not exist in a given deployment; absence is reported, not fatal. */
const MISSING_TABLE_CODES = new Set(['PGRST205', '42P01']);

export interface TableFailure {
  table: string;
  error: string;
}

export interface AccountExport {
  userId: string;
  exportedAt: string;
  data: Record<string, unknown[]>;
  /** Social handles extracted from character records (also present raw in data.characters). */
  handles: { characterId: unknown; name: unknown; socialAccounts: unknown }[];
  summary: { counts: Record<string, number>; totalRecords: number };
  /** Tables absent in this deployment (exported as empty, listed here — never silent). */
  unavailableTables: string[];
  retention: string;
}

export class AccountDataError extends Error {
  failures: TableFailure[];
  constructor(message: string, failures: TableFailure[]) {
    super(message);
    this.failures = failures;
  }
}

export function extractHandles(characters: unknown[]): AccountExport['handles'] {
  const handles: AccountExport['handles'] = [];
  for (const row of characters) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const social = r.social_accounts ?? r.socialAccounts;
    if (social != null && !(Array.isArray(social) && social.length === 0)) {
      handles.push({ characterId: r.id ?? null, name: r.name ?? null, socialAccounts: social });
    }
  }
  return handles;
}

export async function exportAccountData(
  client: AccountDataClient,
  userId: string,
): Promise<AccountExport> {
  const data: Record<string, unknown[]> = {};
  const unavailableTables: string[] = [];
  const failures: TableFailure[] = [];

  for (const table of ACCOUNT_DATA_TABLES) {
    const { data: rows, error } = await client.from(table).select('*').eq('user_id', userId);
    if (error) {
      if (error.code && MISSING_TABLE_CODES.has(error.code)) {
        unavailableTables.push(table);
        data[table] = [];
      } else {
        failures.push({ table, error: error.message });
      }
      continue;
    }
    data[table] = rows ?? [];
  }

  // A partial export presented as complete is worse than a failed one:
  // the user may delete their account trusting this file.
  if (failures.length > 0) {
    throw new AccountDataError('Export incomplete: some tables could not be read', failures);
  }

  const counts: Record<string, number> = {};
  let totalRecords = 0;
  for (const table of ACCOUNT_DATA_TABLES) {
    counts[table] = data[table].length;
    totalRecords += data[table].length;
  }

  return {
    userId,
    exportedAt: new Date().toISOString(),
    data,
    handles: extractHandles(data.characters ?? []),
    summary: { counts, totalRecords },
    unavailableTables,
    retention: RETENTION_STATEMENT,
  };
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Real CSV: one row per record, full record preserved as JSON in the last column. */
export function accountExportToCsv(exportData: AccountExport): string {
  const lines = ['table,record_id,record_json'];
  for (const table of ACCOUNT_DATA_TABLES) {
    for (const row of exportData.data[table] ?? []) {
      const id =
        row && typeof row === 'object' && 'id' in (row as Record<string, unknown>)
          ? String((row as Record<string, unknown>).id ?? '')
          : '';
      lines.push([csvCell(table), csvCell(id), csvCell(JSON.stringify(row))].join(','));
    }
  }
  for (const handle of exportData.handles) {
    lines.push(
      [csvCell('handles'), csvCell(String(handle.characterId ?? '')), csvCell(JSON.stringify(handle))].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

export interface AccountDeletionResult {
  deletedTables: string[];
  unavailableTables: string[];
  retention: string;
}

/**
 * Deletes every exported table, then the auth user. Any table failure
 * aborts BEFORE the auth user is touched and throws with the failure
 * list, so callers can never report success for a partial deletion.
 * If the auth deletion itself fails, that also throws (data is gone,
 * sign-in remains — stated plainly so support can finish the job).
 */
export async function deleteAccountData(
  client: AccountDataClient,
  userId: string,
  opts: { removeTimelineDir?: () => void } = {},
): Promise<AccountDeletionResult> {
  const deletedTables: string[] = [];
  const unavailableTables: string[] = [];
  const failures: TableFailure[] = [];

  for (const table of ACCOUNT_DATA_TABLES) {
    const { error } = await client.from(table).delete().eq('user_id', userId);
    if (error) {
      if (error.code && MISSING_TABLE_CODES.has(error.code)) {
        unavailableTables.push(table);
      } else {
        failures.push({ table, error: error.message });
      }
      continue;
    }
    deletedTables.push(table);
  }

  if (failures.length > 0) {
    throw new AccountDataError(
      'Account deletion incomplete: some tables could not be deleted; sign-in account was NOT deleted',
      failures,
    );
  }

  opts.removeTimelineDir?.();

  const { error: authError } = await client.auth.admin.deleteUser(userId);
  if (authError) {
    throw new AccountDataError(
      'Account data was deleted but the sign-in account could not be deleted',
      [{ table: 'auth.users', error: authError.message }],
    );
  }

  return { deletedTables, unavailableTables, retention: RETENTION_STATEMENT };
}

/**
 * Revoke the user's other sessions. Throws if the auth admin API cannot
 * do it — callers must surface that, never fake a 202 "scheduled".
 */
export async function revokeOtherSessions(
  client: AccountDataClient,
  userId: string,
): Promise<void> {
  const signOut = client.auth.admin.signOut;
  if (typeof signOut !== 'function') {
    throw new AccountDataError('Session revocation is not available on this deployment', [
      { table: 'auth.sessions', error: 'auth.admin.signOut unavailable' },
    ]);
  }
  const { error } = await signOut.call(client.auth.admin, userId, 'others');
  if (error) {
    throw new AccountDataError('Failed to revoke other sessions', [
      { table: 'auth.sessions', error: error.message },
    ]);
  }
}
