import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/middleware/auth', () => ({
  requireAuth: (req: unknown, _res: unknown, next: () => void) => {
    (req as { user?: { id: string } }).user = { id: 'user-merge-1' };
    next();
  },
}));

const mockFindDuplicateGroups = vi.fn();
const mockMerge = vi.fn();

vi.mock('../../src/services/eventMergeService', () => ({
  eventMergeService: {
    findDuplicateGroups: (...args: unknown[]) => mockFindDuplicateGroups(...args),
    merge: (...args: unknown[]) => mockMerge(...args),
  },
}));

const mockFrom = vi.fn();
vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import conversationRouter from '../../src/routes/conversationCentered';

const app = express();
app.use(express.json());
app.use('/api/conversation', conversationRouter);

const SOURCE = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

describe('Moments duplicate review + merge routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /events/duplicates returns groups for the signed-in user', async () => {
    const groups = [{ match_type: 'duplicate', canonical_name: 'Demo day', events: [] }];
    mockFindDuplicateGroups.mockResolvedValue(groups);

    const res = await request(app).get('/api/conversation/events/duplicates');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ duplicate_groups: groups });
    expect(mockFindDuplicateGroups).toHaveBeenCalledWith('user-merge-1');
  });

  it('POST /events/merge keeps the target and returns the merged event', async () => {
    mockMerge.mockResolvedValue({ sourceId: SOURCE, sourceTitle: 'Old', targetId: TARGET, targetTitle: 'Demo day' });
    const chain: Record<string, unknown> = {};
    chain.select = vi.fn().mockReturnValue(chain);
    chain.eq = vi.fn().mockReturnValue(chain);
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: { id: TARGET, title: 'Demo day' }, error: null });
    mockFrom.mockReturnValue(chain);

    const res = await request(app)
      .post('/api/conversation/events/merge')
      .send({ source_id: SOURCE, target_id: TARGET, reason: 'Merged from duplicate review' });

    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(true);
    expect(res.body.event).toEqual({ id: TARGET, title: 'Demo day' });
    expect(mockMerge).toHaveBeenCalledWith('user-merge-1', SOURCE, TARGET, {
      reason: 'Merged from duplicate review',
      preserveTarget: true,
    });
  });

  it('POST /events/merge rejects non-uuid ids', async () => {
    const res = await request(app).post('/api/conversation/events/merge').send({ source_id: 'x', target_id: TARGET });
    expect(res.status).toBe(400);
    expect(mockMerge).not.toHaveBeenCalled();
  });

  it('POST /events/merge returns 404 when a moment is missing', async () => {
    mockMerge.mockRejectedValue(new Error('Source moment not found'));
    const res = await request(app).post('/api/conversation/events/merge').send({ source_id: SOURCE, target_id: TARGET });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Source moment not found');
  });
});
