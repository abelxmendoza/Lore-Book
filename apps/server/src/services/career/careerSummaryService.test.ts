import { describe, expect, it, vi } from 'vitest';

// careerSummaryService imports supabase-backed services at module load.
vi.mock('../supabaseClient', () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock('../profileClaims/profileClaimsService', () => ({ profileClaimsService: {} }));
vi.mock('../profileClaims/resumeParsingService', () => ({ resumeParsingService: {} }));
vi.mock('../skills/skillService', () => ({ skillService: {} }));

import { mergeEmployment, resolveCurrentRole } from './careerSummaryService';

const resume = (uploaded_at: string, employment: unknown[]) => ({
  uploaded_at,
  parsed_data: { structured: { employment } },
});

describe('resolveCurrentRole', () => {
  it('does not present first job of latest-uploaded old resume as current', () => {
    // Synthetic: an old food-service resume uploaded AFTER a newer tech resume.
    const merged = mergeEmployment([
      resume('2026-08-28', [
        { title: 'Line Cook', company: 'Noodle House', startDate: '2023-03', endDate: '2024-01' },
        { title: 'Line Cook', company: 'Taco Stand', startDate: '2022-10', endDate: '2023-03' },
      ]),
      resume('2026-08-27', [
        { title: 'Failure Analysis Technician', company: 'Vanguard Robotics', startDate: '2026-06', endDate: '2026-07' },
      ]),
    ]);
    const role = resolveCurrentRole(merged);
    expect(role?.company).toBe('Vanguard Robotics');
    expect(role?.basis).toBe('most-recent');
    expect(role?.sourceUploadedAt).toBe('2026-08-27');
  });

  it('prefers a role marked current with no end date, latest start wins', () => {
    const merged = mergeEmployment([
      resume('2026-01-01', [
        { title: 'Technician', company: 'MemoVault', startDate: '2025-01', isCurrent: true },
        { title: 'Senior Technician', company: 'Vanguard Robotics', startDate: '2026-11', isCurrent: true },
      ]),
    ]);
    const role = resolveCurrentRole(merged);
    expect(role?.title).toBe('Senior Technician');
    expect(role?.basis).toBe('marked-current');
  });

  it('returns null with no employment', () => {
    expect(resolveCurrentRole([])).toBeNull();
  });
});
