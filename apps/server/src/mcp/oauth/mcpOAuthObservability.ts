import { logger } from '../../logger';

/**
 * Structured observability for the MCP OAuth flow.
 *
 * Why: on 2026-12-18 a connect attempt failed somewhere between the
 * authorize redirect and the consent tap and left no trace to read —
 * registration, authorize, consent, and approve were all healthy when
 * probed afterwards, but nothing recorded where the real attempt stopped.
 * Every OAuth step now emits one allowlisted structured event and feeds
 * the in-memory status surface at GET /oauth/status.
 *
 * Hard rule: events carry ONLY the fields below. Never add tokens,
 * authorization codes, client secrets, passwords, pending tokens, user
 * ids/emails, or lore content here — client_id is an app identifier, not
 * a credential, and is the only identifier recorded.
 */

export type OAuthStep = 'register' | 'authorize' | 'approve' | 'token' | 'revoke';
export type OAuthOutcome = 'success' | 'error';

export interface OAuthEventInput {
  step: OAuthStep;
  outcome: OAuthOutcome;
  clientId?: string | null;
  errorCode?: string | null;
  /** e.g. authorization_code / refresh_token — never the credential itself. */
  grantType?: string | null;
  scopes?: string[] | null;
}

interface OAuthEventRecord {
  timestamp: string;
  step: OAuthStep;
  outcome: OAuthOutcome;
  clientId: string | null;
  errorCode: string | null;
}

const MAX_RECENT_EVENTS = 100;
const MAX_CLIENT_ID_LENGTH = 128;

const lastSuccessByStep = new Map<OAuthStep, OAuthEventRecord>();
const errorCounts = new Map<string, number>();
const recentEvents: OAuthEventRecord[] = [];

/** Client ids are app identifiers; still bound them before logging. */
function sanitizeClientId(clientId: string | null | undefined): string | null {
  if (!clientId) return null;
  const trimmed = clientId.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_CLIENT_ID_LENGTH);
}

export function recordOAuthEvent(input: OAuthEventInput): OAuthEventRecord {
  const record: OAuthEventRecord = {
    timestamp: new Date().toISOString(),
    step: input.step,
    outcome: input.outcome,
    clientId: sanitizeClientId(input.clientId),
    errorCode: input.outcome === 'error' ? (input.errorCode ?? 'unknown_error') : null,
  };

  if (record.outcome === 'success') {
    lastSuccessByStep.set(record.step, record);
  } else if (record.errorCode) {
    errorCounts.set(record.errorCode, (errorCounts.get(record.errorCode) ?? 0) + 1);
  }

  recentEvents.push(record);
  if (recentEvents.length > MAX_RECENT_EVENTS) {
    recentEvents.splice(0, recentEvents.length - MAX_RECENT_EVENTS);
  }

  const fields = {
    oauthEvent: true,
    timestamp: record.timestamp,
    step: record.step,
    outcome: record.outcome,
    clientId: record.clientId,
    errorCode: record.errorCode,
    grantType: input.grantType ?? null,
    scopes: input.scopes ?? null,
  };
  if (record.outcome === 'success') {
    logger.info(fields, 'oauth step succeeded');
  } else {
    logger.warn(fields, 'oauth step failed');
  }

  return record;
}

/**
 * Status surface for GET /oauth/status. Counts and timestamps only —
 * no personal data, no credentials. In-memory by design: it answers
 * "where did the last connect attempt stop?" for the running instance;
 * a restart resets it.
 */
export function getOAuthStatus() {
  const steps: OAuthStep[] = ['register', 'authorize', 'approve', 'token', 'revoke'];
  const lastSuccess: Record<string, OAuthEventRecord | null> = {};
  for (const step of steps) {
    lastSuccess[step] = lastSuccessByStep.get(step) ?? null;
  }
  return {
    status: 'ok',
    generatedAt: new Date().toISOString(),
    lastSuccess,
    errorCounts: Object.fromEntries(
      [...errorCounts.entries()].sort((a, b) => b[1] - a[1])
    ),
    recentEvents: [...recentEvents].reverse(),
  };
}

/** Test hook — production code never calls this. */
export function resetOAuthObservabilityForTests(): void {
  lastSuccessByStep.clear();
  errorCounts.clear();
  recentEvents.length = 0;
}

const ERROR_DESCRIPTIONS: Record<string, string> = {
  invalid_request: 'The request is missing a required parameter or is otherwise malformed.',
  invalid_client: 'The client is unknown or its credentials are invalid.',
  invalid_redirect_uri: 'The redirect_uri is missing or does not match a registered URI.',
  invalid_code_challenge: 'A PKCE code_challenge is required.',
  invalid_code_challenge_method: 'Only the S256 PKCE code_challenge_method is supported.',
  invalid_grant: 'The authorization code or refresh token is invalid, expired, or already used.',
  invalid_pending_token:
    'This connection link is invalid or has expired. Start the connection again from the app you are linking.',
  unsupported_response_type: 'Only response_type=code is supported.',
  unsupported_grant_type: 'Only authorization_code and refresh_token grants are supported.',
  server_error: 'The authorization server encountered an unexpected error.',
};

/** Uniform OAuth error body: { error, error_description } on every failure. */
export function oauthErrorBody(error: string, description?: string) {
  return {
    error,
    error_description: description ?? ERROR_DESCRIPTIONS[error] ?? error,
  };
}
