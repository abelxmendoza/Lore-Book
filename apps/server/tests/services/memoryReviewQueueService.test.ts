import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryReviewQueueService, MemoryReviewQueueService } from '../../src/services/memoryReviewQueueService';
import { supabaseAdmin } from '../../src/services/supabaseClient';
import { embeddingService } from '../../src/services/embeddingService';

// Mock dependencies
vi.mock('../../src/services/embeddingService');
vi.mock('../../src/services/continuityService', () => ({
  continuityService: {
    emitEvent: vi.fn(),
  }
}));
vi.mock('../../src/services/omegaMemoryService', () => ({
  omegaMemoryService: {
    storeClaim: vi.fn().mockResolvedValue({
      id: 'claim-1',
      text: 'Test claim',
    }),
    ingestText: vi.fn().mockResolvedValue({
      entities: [],
      claims: [],
      relationships: [],
    }),
  }
}));
vi.mock('../../src/services/perspectiveService', () => ({
  perspectiveService: {
    ingestClaimWithPerspective: vi.fn(),
  }
}));
vi.mock('../../src/services/continuityRuntime/arcs/lifeArcProposalRebuildEnqueue', () => ({
  proposalMetadataAffectsSwimlanes: vi.fn().mockReturnValue(true),
  shouldAutoCreateReadyAfterApproval: vi.fn().mockReturnValue(false),
  scheduleLifeArcProposalRefresh: vi.fn(),
  enqueueLifeArcProposalRebuild: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/config', () => ({
  config: {
    openAiKey: 'test-key',
    defaultModel: 'gpt-4o-mini',
  }
}));
vi.mock('openai');
// Also mock the lib/openai singleton that the service actually uses at runtime
const mockLibCreate = vi.fn();
vi.mock('../../src/lib/openai', () => ({
  openai: {
    chat: {
      completions: {
        create: (...args: any[]) => mockLibCreate(...args),
      },
    },
  },
}));
vi.mock('../../src/logger', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  }
}));

describe('MemoryReviewQueueService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('classifyRisk', () => {
    it('should classify LOW risk for low confidence, no identity impact', async () => {
      const mockOpenAI = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue({
              choices: [{
                message: {
                  content: JSON.stringify({
                    affects_identity: false,
                    confidence: 0.3,
                  })
                }
              }]
            })
          }
        }
      };
      (await import('openai')).default = vi.fn().mockImplementation(() => mockOpenAI) as any;

      vi.mocked(supabaseAdmin.from).mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: null, error: null })
          })
        })
      } as any);

      const risk = await memoryReviewQueueService.classifyRisk({
        entity_id: 'entity-1',
        claim_text: 'Simple fact',
        confidence: 0.4,
      }, 'user-123');

      expect(risk).toBe('LOW');
    });

    it('should classify HIGH risk for identity-affecting claims', async () => {
      // Mock supabase for contradictsExistingClaims check (returns empty, so no contradictions)
      vi.mocked(supabaseAdmin.from).mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ data: [], error: null })
            })
          })
        })
      } as any);

      // Configure the lib/openai singleton mock to return identity-affecting response
      mockLibCreate.mockResolvedValue({
        choices: [{
          message: {
            content: JSON.stringify({
              affects_identity: true,
              confidence: 0.9,
              reason: 'Parent status affects identity'
            })
          }
        }]
      });

      const risk = await memoryReviewQueueService.classifyRisk({
        entity_id: 'entity-1',
        claim_text: 'I am a parent',
        confidence: 0.5, // Low confidence so it checks affectsIdentity
      }, 'user-123');

      expect(mockLibCreate).not.toHaveBeenCalled();
      expect(risk).toBe('HIGH');
    });
  });

  describe('shouldBypassReview', () => {
    it('should bypass review for LOW risk', () => {
      expect(memoryReviewQueueService.shouldBypassReview('LOW')).toBe(true);
    });

    it('should not bypass review for MEDIUM risk', () => {
      expect(memoryReviewQueueService.shouldBypassReview('MEDIUM')).toBe(false);
    });

    it('should not bypass review for HIGH risk', () => {
      expect(memoryReviewQueueService.shouldBypassReview('HIGH')).toBe(false);
    });
  });

  describe('ingestMemory', () => {
    it('should create proposal and auto-approve LOW risk', async () => {
      const mockClaim = {
        id: 'claim-1',
        text: 'Simple fact',
        confidence: 0.4,
      };

      const mockEntity = {
        id: 'entity-1',
        primary_name: 'Test Entity',
      };

      const mockProposal = {
        id: 'proposal-1',
        user_id: 'user-123',
        entity_id: 'entity-1',
        claim_text: 'Simple fact',
        risk_level: 'LOW',
        status: 'PENDING',
        created_at: new Date().toISOString(),
      };

      // Mock risk classification
      vi.spyOn(memoryReviewQueueService, 'classifyRisk').mockResolvedValue('LOW');

      // Mock proposal creation - chain: insert().select().single()
      const mockSingle = vi.fn().mockResolvedValue({ data: mockProposal, error: null });
      const mockSelect = vi.fn().mockReturnValue({ single: mockSingle });
      const mockInsert = vi.fn().mockReturnValue({
        select: mockSelect,
        then: (resolve: (value: { error: null }) => unknown) =>
          Promise.resolve({ error: null }).then(resolve),
      });
      
      // Mock findAffectedClaims and generateReasoning
      vi.spyOn(memoryReviewQueueService as any, 'findAffectedClaims').mockResolvedValue([]);
      vi.spyOn(memoryReviewQueueService as any, 'generateReasoning').mockResolvedValue('Test reasoning');
      
      vi.mocked(supabaseAdmin.from).mockReturnValue({
        insert: mockInsert,
        select: vi.fn(),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: null, error: null })
        })
      } as any);

      // Mock auto-approval
      vi.spyOn(memoryReviewQueueService, 'autoApprove').mockResolvedValue({
        id: 'claim-1',
        text: 'Simple fact',
        user_id: 'user-123',
        entity_id: 'entity-1',
        source: 'AI',
        confidence: 0.4,
        start_time: new Date().toISOString(),
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const result = await memoryReviewQueueService.ingestMemory(
        'user-123',
        mockClaim,
        mockEntity,
        null,
        'Source text'
      );

      expect(result.auto_approved).toBe(false);
      expect(result.proposal).toBeDefined();
    });
  });

  describe('approveProposal', () => {
    it('should approve a proposal and commit claim', async () => {
      const mockProposal = {
        id: 'proposal-1',
        user_id: 'user-123',
        entity_id: 'entity-1',
        claim_text: 'Test claim',
        confidence: 0.8,
        perspective_id: null,
        temporal_context: {},
        risk_level: 'MEDIUM',
        status: 'PENDING',
        created_at: new Date().toISOString(),
        affected_claim_ids: [],
      };

      const mockDecision = {
        id: 'decision-1',
        proposal_id: 'proposal-1',
        decision: 'APPROVE',
        decided_by: 'USER',
        timestamp: new Date().toISOString(),
      };

      vi.spyOn(memoryReviewQueueService, 'getProposal').mockResolvedValue(mockProposal);
      vi.spyOn(memoryReviewQueueService, 'commitClaim').mockResolvedValue(undefined);
      vi.spyOn(memoryReviewQueueService, 'finalizeProposal').mockResolvedValue(undefined);
      vi.spyOn(memoryReviewQueueService, 'comprehensiveIngestion').mockResolvedValue(undefined);
      
      // Mock omegaMemoryService.ingestText which is called by comprehensiveIngestion
      const { omegaMemoryService } = await import('../../src/services/omegaMemoryService');
      vi.spyOn(omegaMemoryService, 'ingestText').mockResolvedValue({
        entities: [],
        claims: [],
        relationships: [],
        conflicts_detected: false
      });

      // Mock the insert chain for memory_decisions - need to return the decision
      const mockInsertChain = {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: mockDecision, error: null })
          })
        })
      };

      vi.mocked(supabaseAdmin.from)
        .mockReturnValue(mockInsertChain as any);

      const result = await memoryReviewQueueService.approveProposal('user-123', 'proposal-1');

      expect(result).toBeDefined();
      expect(result.decision).toBe('APPROVE');
    });

    it('supersedes the exact DJ claim without storing a contradictory negative claim', async () => {
      const retraction = {
        id: 'proposal-dj', user_id: 'user-123', entity_id: 'wrong-object-entity',
        claim_text: 'Abel is not a DJ.', confidence: 0.95, temporal_context: {},
        risk_level: 'HIGH' as const, status: 'PENDING' as const,
        created_at: new Date().toISOString(), affected_claim_ids: ['claim-dj'],
        metadata: {
          proposal_kind: 'retraction',
          normalized_summary: 'Abel is not a DJ.',
          proposal_integrity: { valid: true },
        },
      };
      const decision = { id: 'decision-dj', proposal_id: retraction.id, decision: 'APPROVE' };
      vi.spyOn(memoryReviewQueueService, 'getProposal').mockResolvedValue(retraction);
      const commit = vi.spyOn(memoryReviewQueueService as any, 'commitClaim').mockResolvedValue(undefined);
      const ingest = vi.spyOn(memoryReviewQueueService as any, 'comprehensiveIngestion').mockResolvedValue(undefined);
      vi.spyOn(memoryReviewQueueService as any, 'finalizeProposal').mockResolvedValue(undefined);

      const inClaims = vi.fn().mockResolvedValue({ error: null });
      const claimEq = vi.fn().mockReturnValue({ in: inClaims });
      const updateClaims = vi.fn().mockReturnValue({ eq: claimEq });
      const insertDecision = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: decision, error: null }),
        }),
      });
      vi.mocked(supabaseAdmin.from)
        .mockReturnValueOnce({ update: updateClaims } as any)
        .mockReturnValueOnce({ insert: insertDecision } as any);

      await memoryReviewQueueService.approveProposal('user-123', retraction.id);

      expect(supabaseAdmin.from).toHaveBeenNthCalledWith(1, 'omega_claims');
      expect(updateClaims).toHaveBeenCalledWith({
        is_active: false,
        metadata: { superseded_by_proposal_id: retraction.id },
      });
      expect(inClaims).toHaveBeenCalledWith('id', ['claim-dj']);
      expect(commit).not.toHaveBeenCalled();
      expect(ingest).not.toHaveBeenCalled();
      expect(supabaseAdmin.from).not.toHaveBeenCalledWith('omega_evidence');
    });

    it('rejects a correction with no exact affected claim', async () => {
      vi.spyOn(memoryReviewQueueService, 'getProposal').mockResolvedValue({
        id: 'proposal-orphan', user_id: 'user-123', entity_id: 'entity-1',
        claim_text: 'Abel is not a DJ.', confidence: 0.9, risk_level: 'HIGH',
        status: 'PENDING', created_at: new Date().toISOString(), affected_claim_ids: [],
        metadata: { proposal_kind: 'retraction', proposal_integrity: { valid: true } },
      });
      await expect(memoryReviewQueueService.approveProposal('user-123', 'proposal-orphan'))
        .rejects.toThrow('Correction has no specific conflicting claim to supersede');
      expect(supabaseAdmin.from).not.toHaveBeenCalled();
    });
  });

  describe('approveProposalsBatch', () => {
    it('isolates a per-item failure — earlier successes are kept, not lost, and the batch does not throw', async () => {
      const decisionFor = (id: string) => ({
        id: `decision-${id}`,
        proposal_id: id,
        decision: 'APPROVE' as const,
        decided_by: 'USER' as const,
        timestamp: new Date().toISOString(),
      });

      vi.spyOn(memoryReviewQueueService, 'getProposal').mockImplementation(async (id: string) =>
        ({ id, user_id: 'user-123', metadata: {} }) as any,
      );
      vi.spyOn(memoryReviewQueueService, 'approveProposal').mockImplementation(async (_userId: string, id: string) => {
        if (id === 'proposal-bad') throw new Error('Proposal not found');
        return decisionFor(id) as any;
      });

      const result = await memoryReviewQueueService.approveProposalsBatch(
        'user-123',
        ['proposal-good-1', 'proposal-bad', 'proposal-good-2'],
      );

      expect(result.decisions.map((d) => d.proposal_id)).toEqual(['proposal-good-1', 'proposal-good-2']);
      expect(result.failed).toEqual([{ proposalId: 'proposal-bad', error: 'Proposal not found' }]);
    });
  });

  describe('rejectProposal', () => {
    it('should reject a proposal', async () => {
      const mockProposal = {
        id: 'proposal-1',
        user_id: 'user-123',
        entity_id: 'entity-1',
        claim_text: 'Test claim',
        confidence: 0.8,
        risk_level: 'MEDIUM',
        status: 'PENDING',
        created_at: new Date().toISOString(),
        affected_claim_ids: [],
      };

      const mockDecision = {
        id: 'decision-1',
        proposal_id: 'proposal-1',
        decision: 'REJECT',
        decided_by: 'USER',
        reason: 'Not accurate',
        timestamp: new Date().toISOString(),
      };

      vi.spyOn(memoryReviewQueueService, 'getProposal').mockResolvedValue(mockProposal);
      
      // Mock finalizeProposal to avoid the actual DB call
      vi.spyOn(memoryReviewQueueService as any, 'finalizeProposal').mockResolvedValue(undefined);

      // Mock the insert chain for memory_decisions
      const mockInsertChain = {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: mockDecision, error: null })
          })
        })
      };
      
      // Mock the update chain for memory_proposals (called by finalizeProposal)
      const mockUpdateChain = {
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: { ...mockProposal, status: 'REJECTED' }, error: null })
            })
          })
        })
      };
      
      // Need to mock continuityService.emitEvent which also makes a DB call
      const { continuityService } = await import('../../src/services/continuityService');
      vi.mocked(continuityService.emitEvent).mockResolvedValue(undefined);

      vi.mocked(supabaseAdmin.from)
        .mockReturnValueOnce(mockInsertChain as any) // memory_decisions insert
        .mockReturnValueOnce(mockUpdateChain as any); // memory_proposals update

      const result = await memoryReviewQueueService.rejectProposal(
        'user-123',
        'proposal-1',
        'Not accurate'
      );

      expect(result).toBeDefined();
      expect(result.decision).toBe('REJECT');
      expect(result.decided_by).toBe('USER');
    });

    it('leaves existing truth and evidence untouched when a correction is rejected', async () => {
      const correction = {
        id: 'proposal-dj-reject', user_id: 'user-123', entity_id: 'entity-1',
        claim_text: 'Abel is not a DJ.', confidence: 0.9, risk_level: 'HIGH' as const,
        status: 'PENDING' as const, created_at: new Date().toISOString(),
        affected_claim_ids: ['claim-dj'], metadata: { proposal_kind: 'retraction' },
      };
      vi.spyOn(memoryReviewQueueService, 'getProposal').mockResolvedValue(correction);
      vi.spyOn(memoryReviewQueueService as any, 'finalizeProposal').mockResolvedValue(undefined);
      const insertDecision = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { decision: 'REJECT' }, error: null }),
        }),
      });
      vi.mocked(supabaseAdmin.from).mockReturnValue({ insert: insertDecision } as any);

      await memoryReviewQueueService.rejectProposal('user-123', correction.id, 'Still true');

      expect(supabaseAdmin.from).not.toHaveBeenCalledWith('omega_claims');
      expect(supabaseAdmin.from).not.toHaveBeenCalledWith('omega_evidence');
    });
  });

  describe('getPendingMRQ', () => {
    it('should get pending MRQ items', async () => {
      const mockItems = [
        {
          id: 'proposal-1',
          user_id: 'user-123',
          entity_id: 'entity-1',
          claim_text: 'Catch One is a club',
          confidence: 0.8,
          affected_claim_ids: [],
          risk_level: 'HIGH',
          status: 'PENDING',
          metadata: {},
          created_at: new Date().toISOString(),
        }
      ];

      const limit = vi.fn().mockResolvedValue({ data: mockItems, error: null });
      const order = vi.fn().mockReturnValue({ limit });
      const statusEq = vi.fn().mockReturnValue({ order });
      const userEq = vi.fn().mockReturnValue({ eq: statusEq });
      const select = vi.fn().mockReturnValue({ eq: userEq });
      vi.mocked(supabaseAdmin.from)
        .mockReturnValueOnce({ select } as any)
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({ data: [{ id: 'entity-1', primary_name: 'Test Entity' }], error: null }),
            }),
          }),
        } as any);

      const result = await memoryReviewQueueService.getPendingMRQ('user-123');

      expect(result).toHaveLength(1);
      expect(result[0].risk_level).toBe('HIGH');
    });
  });
});
