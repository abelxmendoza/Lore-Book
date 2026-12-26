import path from 'node:path';

import dotenv from 'dotenv';

import { logger } from './logger';
import { resolveServerPort } from './config/serverPort';
import {
  assertStagingIdentity,
  formatSanitizedIdentityLog,
  isStagingRuntime,
} from './config/stagingIdentity';

// Load .env from project root (skip on hosted platforms — env vars are injected directly)
const currentDir = __dirname;
const serverDir = path.dirname(currentDir);
const appsDir = path.dirname(serverDir);
const rootDir = path.dirname(appsDir);

const isHostedRuntime = Boolean(
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.VERCEL ||
  process.env.RENDER ||
  process.env.FLY_APP_NAME
);

if (!isHostedRuntime) {
  const tempApiEnv = process.env.API_ENV || 'dev';
  const envFileName = tempApiEnv === 'production' ? '.env.production'
    : tempApiEnv === 'staging' ? '.env.staging'
    : '.env.development';
  const envPath = path.resolve(rootDir, envFileName);
  const defaultEnvPath = path.resolve(rootDir, '.env');

  const tryLoad = (filePath: string, label: string): boolean => {
    const result = dotenv.config({ path: filePath });
    if (!result.error) {
      if (process.env.NODE_ENV !== 'production') {
        logger.info(`Loaded ${label} from ${filePath}`);
      }
      return true;
    }
    return false;
  };

  if (!tryLoad(envPath, envFileName)) {
    if (!tryLoad(defaultEnvPath, '.env')) {
      tryLoad(path.resolve(process.cwd(), '.env'), 'cwd .env');
    }
  }
}

type EnvConfig = {
  port: number;
  openAiKey: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  databaseUrl: string;
  supabasePoolerTransactionUrl?: string;
  supabasePoolerSessionUrl?: string;
  supabasePublishableKey?: string;
  supabaseSecretKey?: string;
  supabaseJwksUrl?: string;
  defaultModel: string;
  /** User-facing chat responses — flagship tier (quality is felt here) */
  chatModel: string;
  /** Opt-in bridge for the user-facing chat stream to use OpenAI Responses API. */
  useResponsesApiForChat: boolean;
  /** Chain chat turns via OpenAI `previous_response_id` (requires store: true). */
  openAiResponseChaining: boolean;
  /** Use OpenAI Conversations API (`conv_...`) alongside Supabase thread state. */
  openAiConversationsApi: boolean;
  /** Allow long-running Responses with `background: true` + webhook completion. */
  openAiBackgroundResponses: boolean;
  /** Opt-in OpenAI Vector Stores + file_search tool on chat (separate from pgvector RAG). */
  openAiVectorStoreEnabled: boolean;
  /** Existing OpenAI vector store id; created per-user when unset. */
  openAiVectorStoreId?: string;
  /** Use OpenAI `/responses/compact` for rolling compaction (fallback: chat summarizer). */
  openAiUseCompactApi: boolean;
  /** Server-side compaction threshold (tokens) on Responses create — OPENAI_COMPACT_THRESHOLD. */
  openAiServerCompactionThreshold?: number;
  /** Prompt cache retention for Responses API (`24h` | `in-memory`). */
  openAiPromptCacheRetention?: 'in-memory' | '24h';
  /** Use `/responses/input_tokens` for accurate pre-flight token counts. */
  openAiUseInputTokenCountApi: boolean;
  /** Webhook signing secret from OpenAI dashboard (for background response events). */
  openAiWebhookSecret?: string;
  /** Shared secret for the Supabase auth.users INSERT webhook (new-user alert). */
  supabaseNewUserWebhookSecret?: string;
  /** Resend API key for transactional alert email (new-user alert). */
  resendApiKey?: string;
  /** Inbox that receives a new-user alert email on every signup. */
  newUserAlertEmail?: string;
  /** From header for new-user alerts; defaults to noreply@lorebookai.com. */
  newUserAlertFrom?: string;
  /** Admin-only OpenAI shell + skills agent (Responses API). */
  openAiSkillsAgentEnabled: boolean;
  /** Model for hosted shell + skills agent runs. */
  openAiAgentModel: string;
  openAiSkillCharacterCardAuditId?: string;
  openAiSkillRescanOpsId?: string;
  /**
   * Route non-streaming chat.completions.create calls through the Responses API.
   * Default on; set OPENAI_USE_RESPONSES=false to revert all paths.
   */
  useResponsesApi: boolean;
  /** Extraction, facts, titles — mini tier (quality is remembered here) */
  extractionModel: string;
  /** High-volume classification/routing — nano tier */
  nanoModel: string;
  embeddingModel: string;
  xBearerToken?: string;
  xConsumerKey?: string;
  xConsumerSecret?: string;
  xOAuthClientId?: string;
  xOAuthClientSecret?: string;
  xOAuthRedirectUri?: string;
  xDefaultHandle?: string;
  xDefaultUserId?: string;
  spotifyClientId?: string;
  spotifyClientSecret?: string;
  spotifyRedirectUri?: string;
  microsoftClientId?: string;
  microsoftClientSecret?: string;
  microsoftTenantId?: string;
  microsoftRedirectUri?: string;
  encryptionSalt?: string;
  githubToken?: string;
  stripeSecretKey?: string;
  stripePublishableKey?: string;
  stripeWebhookSecret?: string;
  subscriptionPriceId?: string;
  freeTierEntryLimit?: number;
  freeTierAiLimit?: number;
  /** Platform-wide monthly OpenAI spend cap in USD (0 = disabled). */
  monthlyOpenAiBudgetUsd: number;
  apiEnv: 'dev' | 'staging' | 'production';
  enableExperimental: boolean;
  /** System Cognition / Agent Layer — runs LoreAgents after the interpretation pipeline. */
  enableLoreAgents: boolean;
  /** Shadow A/B merged extractor — extra LLM call per message; off by default. */
  enableShadowExtraction: boolean;
  /** Production merged extractor — one LLM call replaces quest/skill/interest cluster. */
  enableMergedExtraction: boolean;
  /** Generate character portraits from lore via OpenAI Images (costly — opt in, deferred). */
  enableLoreAvatars: boolean;
  /** OpenAI image model for lore avatars (gpt-image-1, dall-e-3, etc.). */
  avatarImageModel: string;
  adminUserId?: string;
  adminEmail?: string;
  /** Canonical owner / founder account — never billed, never downgraded. */
  ownerUserId?: string;
  ownerEmail?: string;
  /** Developer test account — premium without billing. */
  developerEmail?: string;
  /**
   * Who can use Hivemind (cross-agent workspace):
   * 'founder' (owner + admin, default), 'privileged' (owner/admin/developer),
   * 'all' (every signed-in account). Per-account grants via
   * app_metadata.hivemind_access=true work at every level.
   */
  hivemindAccess: 'founder' | 'privileged' | 'all';
  /** LoreBook MCP memory platform at POST/GET /mcp */
  mcpEnabled: boolean;
  /** Free-tier MCP read RPM */
  mcpReadRpmFree: number;
  /** Premium-tier MCP read RPM */
  mcpReadRpmPremium: number;
  /** Restrict /mcp to OpenAI ChatGPT connector egress IPs (production) */
  mcpChatGptIpAllowlist: boolean;
  /** OAuth 2.1 authorization server for ChatGPT / third-party MCP clients */
  mcpOAuthEnabled: boolean;
  mcpOAuthIssuer: string;
  mcpResourceAudience: string;
  mcpOAuthJwtSecret: string;
  mcpOAuthAccessTokenTtlSec: number;
  mcpWebAppUrl: string;
};

const apiEnv = (process.env.API_ENV ?? 'dev') as 'dev' | 'staging' | 'production';
const enableExperimental = process.env.ENABLE_EXPERIMENTAL === 'true';

const portResolution = resolveServerPort(process.env);
for (const warning of portResolution.warnings) {
  logger.warn({ port: portResolution.port, source: portResolution.source }, warning);
}

export const config: EnvConfig = {
  port: portResolution.port,
  openAiKey: process.env.OPENAI_API_KEY ?? '',
  supabaseUrl: (process.env.SUPABASE_URL ?? '').trim().replace(/\/$/, ''),
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  databaseUrl: process.env.DATABASE_URL ?? '',
  supabasePoolerTransactionUrl: process.env.SUPABASE_POOLER_TRANSACTION_URL,
  supabasePoolerSessionUrl: process.env.SUPABASE_POOLER_SESSION_URL,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  supabaseJwksUrl: process.env.SUPABASE_JWKS_URL,
  // Tiered defaults: cheap extraction/nano for ~20 detector calls per message; upgrade chat via OPENAI_CHAT_MODEL.
  extractionModel:
    process.env.OPENAI_EXTRACTION_MODEL ?? 'gpt-4o-mini',
  nanoModel:
    process.env.OPENAI_NANO_MODEL ??
    process.env.OPENAI_EXTRACTION_MODEL ??
    'gpt-4o-mini',
  defaultModel:
    process.env.OPENAI_API_MODEL ??
    process.env.OPENAI_MODEL ??
    process.env.OPENAI_EXTRACTION_MODEL ??
    'gpt-4o-mini',
  chatModel:
    process.env.OPENAI_CHAT_MODEL ??
    process.env.OPENAI_API_MODEL ??
    process.env.OPENAI_EXTRACTION_MODEL ??
    'gpt-4o-mini',
  useResponsesApi: process.env.OPENAI_USE_RESPONSES !== 'false',
  useResponsesApiForChat:
    process.env.OPENAI_CHAT_USE_RESPONSES === 'false'
      ? false
      : process.env.OPENAI_CHAT_USE_RESPONSES === 'true'
        ? true
        : process.env.OPENAI_USE_RESPONSES !== 'false',
  openAiResponseChaining: process.env.OPENAI_RESPONSE_CHAINING === 'true',
  openAiConversationsApi: process.env.OPENAI_CONVERSATIONS_API === 'true',
  openAiBackgroundResponses: process.env.OPENAI_BACKGROUND_RESPONSES === 'true',
  openAiVectorStoreEnabled: process.env.OPENAI_VECTOR_STORE_ENABLED === 'true',
  openAiVectorStoreId: process.env.OPENAI_VECTOR_STORE_ID,
  openAiUseCompactApi: process.env.OPENAI_USE_COMPACT_API === 'true',
  openAiServerCompactionThreshold: process.env.OPENAI_COMPACT_THRESHOLD
    ? Number(process.env.OPENAI_COMPACT_THRESHOLD)
    : undefined,
  openAiPromptCacheRetention:
    process.env.OPENAI_PROMPT_CACHE_RETENTION === 'in-memory'
      ? 'in-memory'
      : process.env.OPENAI_PROMPT_CACHE_RETENTION === '24h'
        ? '24h'
        : undefined,
  openAiUseInputTokenCountApi: process.env.OPENAI_USE_INPUT_TOKEN_COUNT !== 'false',
  openAiWebhookSecret: process.env.OPENAI_WEBHOOK_SECRET,
  supabaseNewUserWebhookSecret: process.env.SUPABASE_NEW_USER_WEBHOOK_SECRET,
  resendApiKey: process.env.RESEND_API_KEY,
  newUserAlertEmail: process.env.NEW_USER_ALERT_EMAIL,
  newUserAlertFrom: process.env.NEW_USER_ALERT_FROM,
  openAiSkillsAgentEnabled: process.env.OPENAI_SKILLS_AGENT_ENABLED === 'true',
  openAiAgentModel:
    process.env.OPENAI_AGENT_MODEL ??
    process.env.OPENAI_CHAT_MODEL ??
    process.env.OPENAI_API_MODEL ??
    'gpt-4o',
  openAiSkillCharacterCardAuditId: process.env.OPENAI_SKILL_CHARACTER_CARD_AUDIT_ID,
  openAiSkillRescanOpsId: process.env.OPENAI_SKILL_RESCAN_OPS_ID,
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL ?? 'text-embedding-3-small',
  xBearerToken: process.env.X_API_BEARER_TOKEN ?? process.env.TWITTER_BEARER_TOKEN ?? '',
  xConsumerKey: process.env.X_API_CONSUMER_KEY ?? process.env.TWITTER_CONSUMER_KEY ?? '',
  xConsumerSecret: process.env.X_API_CONSUMER_SECRET ?? process.env.TWITTER_CONSUMER_SECRET ?? '',
  xOAuthClientId:
    process.env.X_OAUTH_CLIENT_ID ??
    process.env.X_API_CLIENT_ID ??
    '',
  xOAuthClientSecret:
    process.env.X_OAUTH_CLIENT_SECRET ??
    process.env.X_API_CLIENT_SECRET ??
    '',
  xOAuthRedirectUri: process.env.X_OAUTH_REDIRECT_URI,
  xDefaultHandle: process.env.X_API_HANDLE ?? process.env.X_HANDLE ?? process.env.TWITTER_HANDLE,
  xDefaultUserId: process.env.X_API_USER_ID ?? process.env.TWITTER_USER_ID,
  // Spotify own-playlists OAuth. Unset = feature reports "not configured"
  // and stays inert; see docs/integrations/spotify-own-playlists.md.
  spotifyClientId: process.env.SPOTIFY_CLIENT_ID ?? '',
  spotifyClientSecret: process.env.SPOTIFY_CLIENT_SECRET ?? '',
  spotifyRedirectUri: process.env.SPOTIFY_REDIRECT_URI,
  microsoftClientId: process.env.MICROSOFT_CLIENT_ID ?? '',
  microsoftClientSecret: process.env.MICROSOFT_CLIENT_SECRET ?? '',
  microsoftTenantId: process.env.MICROSOFT_TENANT_ID ?? 'common',
  microsoftRedirectUri: process.env.MICROSOFT_REDIRECT_URI ?? '',
  encryptionSalt: process.env.ENCRYPTION_SALT ?? '',
  githubToken: process.env.GITHUB_TOKEN ?? process.env.GITHUB_API_TOKEN ?? '',
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  subscriptionPriceId: process.env.SUBSCRIPTION_PRICE_ID ?? '',
  freeTierEntryLimit: Number(process.env.FREE_TIER_ENTRY_LIMIT ?? 50),
  // ~30 chat turns/month at gpt-4o-mini + ingestion — fits a ~$5 platform budget.
  freeTierAiLimit: Number(process.env.FREE_TIER_AI_LIMIT ?? 30),
  monthlyOpenAiBudgetUsd: (() => {
    if (process.env.MONTHLY_OPENAI_BUDGET_USD != null && process.env.MONTHLY_OPENAI_BUDGET_USD !== '') {
      return Math.max(0, Number(process.env.MONTHLY_OPENAI_BUDGET_USD));
    }
    return apiEnv === 'production' ? 5 : 0;
  })(),
  apiEnv,
  enableExperimental,
  enableLoreAgents: process.env.ENABLE_LORE_AGENTS === 'true',
  enableShadowExtraction: process.env.ENABLE_SHADOW_EXTRACTION === 'true',
  enableMergedExtraction: process.env.ENABLE_MERGED_EXTRACTION !== 'false',
  enableLoreAvatars: process.env.ENABLE_LORE_AVATARS === 'true',
  avatarImageModel: process.env.AVATAR_IMAGE_MODEL ?? 'gpt-image-1',
  adminUserId: process.env.ADMIN_USER_ID,
  adminEmail: process.env.ADMIN_EMAIL?.trim().toLowerCase(),
  ownerUserId: process.env.OWNER_USER_ID || process.env.FOUNDER_USER_ID,
  ownerEmail: (
    process.env.OWNER_EMAIL ||
    process.env.FOUNDER_EMAIL ||
    process.env.ADMIN_EMAIL ||
    ''
  ).trim().toLowerCase() || undefined,
  developerEmail: process.env.DEVELOPER_EMAIL?.trim().toLowerCase(),
  hivemindAccess: (['founder', 'privileged', 'all'] as const).find(
    (level) => level === process.env.HIVEMIND_ACCESS?.trim().toLowerCase()
  ) ?? 'all',
  mcpEnabled: process.env.ENABLE_MCP === 'true',
  mcpReadRpmFree: Number(process.env.MCP_READ_RPM_FREE ?? process.env.MCP_READ_RPM ?? 60),
  mcpReadRpmPremium: Number(process.env.MCP_READ_RPM_PREMIUM ?? 300),
  mcpChatGptIpAllowlist: process.env.MCP_CHATGPT_IP_ALLOWLIST === 'true',
  mcpOAuthEnabled: process.env.ENABLE_MCP_OAUTH !== 'false',
  mcpOAuthIssuer: (process.env.MCP_OAUTH_ISSUER ?? '').trim().replace(/\/$/, ''),
  mcpResourceAudience: process.env.MCP_RESOURCE_AUDIENCE ?? 'mcp.lorebookai.com',
  mcpOAuthJwtSecret: process.env.MCP_OAUTH_JWT_SECRET ?? '',
  mcpOAuthAccessTokenTtlSec: Number(process.env.MCP_OAUTH_ACCESS_TTL_SEC ?? 900),
  mcpWebAppUrl: (process.env.MCP_WEB_APP_URL ?? process.env.FRONTEND_URL ?? 'https://lorebookai.com').trim().replace(/\/$/, ''),
};

export const assertConfig = () => {
  // Staging identity: hard-fail if API_ENV/RAILWAY claims staging but targets production.
  if (isStagingRuntime(process.env)) {
    const identity = assertStagingIdentity(process.env);
    if (!identity.ok) {
      console.error('\n🚨 STAGING IDENTITY CHECK FAILED — refusing to start');
      for (const reason of identity.reasons) {
        console.error(`   - ${reason}`);
      }
      console.error(
        '   Sanitized:',
        formatSanitizedIdentityLog(identity.sanitized)
      );
      process.exit(1);
    }
    console.log(
      '[staging-identity]',
      formatSanitizedIdentityLog(identity.sanitized)
    );
  }

  const required: (keyof EnvConfig)[] = [
    'openAiKey',
    'supabaseUrl',
    'supabaseAnonKey',
    'supabaseServiceRoleKey'
  ];

  const missing = required.filter((key) => {
    const value = config[key];
    // Check for placeholder values
    if (typeof value === 'string') {
      return !value || 
             value === 'service-role-key' || 
             value === 'sk-xxx' || 
             value.startsWith('your-') ||
             value.includes('placeholder');
    }
    return !value;
  });
  
  if (missing.length) {
    if (isStagingRuntime(process.env)) {
      // Staging must not boot half-configured — fail closed.
      console.error(`\n🚨 Missing required staging variables: ${missing.join(', ')}`);
      process.exit(1);
    }
    console.error(`\n⚠️  Missing or placeholder environment variables: ${missing.join(', ')}`);
    console.error('⚠️  Backend will start but authentication and API features will not work.');
    console.error('\n📝 To fix:');
    console.error('   1. Get your Supabase keys from the staging project dashboard (not production)');
    console.error('   2. Get your OpenAI API Key from: https://platform.openai.com/api-keys');
    console.error('   3. Update your staging env with the real values\n');
    // Don't throw - allow server to start for development
  }
};
