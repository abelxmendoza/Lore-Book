import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import request from 'supertest';
import express from 'express';

const mockUser = { id: 'user-123', email: 'test@example.com' };

vi.mock('../../src/middleware/auth', () => ({
  requireAuth: (req: { user?: unknown }, _res: unknown, next: () => void) => {
    req.user = mockUser;
    next();
  },
}));
vi.mock('../../src/middleware/rateLimit', () => ({
  rateLimitMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../../src/services/securityLog', () => ({ logSecurityEvent: vi.fn() }));
vi.mock('../../src/services/supabaseClient', () => ({ supabaseAdmin: {} }));

const svc = vi.hoisted(() => {
  class AccountDataError extends Error {
    failures: { table: string; error: string }[];
    constructor(message: string, failures: { table: string; error: string }[]) {
      super(message);
      this.failures = failures;
    }
  }
  return {
    AccountDataError,
    exportAccountData: vi.fn(),
    accountExportToCsv: vi.fn(() => 'table,id\ncharacters,1\n'),
    deleteAccountData: vi.fn(),
    revokeOtherSessions: vi.fn(),
  };
});
vi.mock('../../src/services/accountDataService', () => svc);

const exportFixture = {
  userId: 'user-123',
  exportedAt: '2026-12-27T00:00:00.000Z',
  data: {
    characters: [{ id: 1 }],
    user_activity_logs: [{ action: 'login', created_at: '2026-12-26T00:00:00Z' }],
    mcp_tool_audit_log: [{ tool_name: 'search_memories', status: 'ok', created_at: '2026-12-26T01:00:00Z' }],
  },
  handles: [],
  summary: { counts: { characters: 1 }, totalRecords: 3 },
  unavailableTables: [],
  retention: 'retention statement',
};

let app: express.Express;

beforeAll(async () => {
  const { accountRouter } = await import('../../src/routes/account');
  app = express();
  app.use(express.json());
  app.use('/api/account', accountRouter);
});

describe('Account API Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    svc.exportAccountData.mockResolvedValue(exportFixture);
    svc.revokeOtherSessions.mockResolvedValue(undefined);
    svc.deleteAccountData.mockResolvedValue({ deletedTables: ['characters'], unavailableTables: [], retention: 'r' });
  });

  describe('GET /api/account/export', () => {
    it('returns the full JSON export by default', async () => {
      const response = await request(app).get('/api/account/export').expect(200);
      expect(response.body).toMatchObject({ userId: 'user-123', summary: { totalRecords: 3 } });
      expect(response.body.data.characters).toHaveLength(1);
    });

    it('returns counts and an audit summary when summary=true', async () => {
      const response = await request(app).get('/api/account/export?summary=true').expect(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.body.summary).toEqual(exportFixture.summary);
      expect(response.body.audit.audit).toEqual([
        { path: 'login', status: 200, timestamp: '2026-12-26T00:00:00Z' },
        { path: 'mcp:search_memories', status: 200, timestamp: '2026-12-26T01:00:00Z' },
      ]);
      expect(response.body).not.toHaveProperty('data');
    });

    it('returns CSV when format=csv', async () => {
      const response = await request(app).get('/api/account/export?format=csv').expect(200);
      expect(response.headers['content-type']).toContain('text/csv');
      expect(response.headers['content-disposition']).toContain('lorebook-export-');
      expect(response.text).toContain('characters,1');
    });

    it('reports table failures instead of a partial export', async () => {
      svc.exportAccountData.mockRejectedValue(
        new svc.AccountDataError('Export failed', [{ table: 'characters', error: 'boom' }]),
      );
      const response = await request(app).get('/api/account/export').expect(500);
      expect(response.body).toEqual({ error: 'Export failed', failures: [{ table: 'characters', error: 'boom' }] });
    });
  });

  describe('POST /api/account/delete', () => {
    it('revokes other sessions when scope=sessions', async () => {
      const response = await request(app).post('/api/account/delete').send({ scope: 'sessions' }).expect(200);
      expect(svc.revokeOtherSessions).toHaveBeenCalledWith(expect.anything(), 'user-123');
      expect(svc.deleteAccountData).not.toHaveBeenCalled();
      expect(response.body).toEqual({ success: true, message: 'Other sessions revoked.' });
    });

    it('deletes account data when no scope is given', async () => {
      const response = await request(app).post('/api/account/delete').send({}).expect(200);
      expect(svc.deleteAccountData).toHaveBeenCalledWith(expect.anything(), 'user-123', expect.any(Object));
      expect(response.body).toMatchObject({ success: true, deletedTables: ['characters'] });
    });

    it('never reports success for a partial deletion', async () => {
      svc.deleteAccountData.mockRejectedValue(
        new svc.AccountDataError('Deletion incomplete', [{ table: 'journal_entries', error: 'timeout' }]),
      );
      const response = await request(app).post('/api/account/delete').send({}).expect(500);
      expect(response.body.failures).toEqual([{ table: 'journal_entries', error: 'timeout' }]);
    });
  });
});
