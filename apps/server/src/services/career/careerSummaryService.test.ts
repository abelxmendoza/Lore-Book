import { describe, expect, it, vi } from 'vitest';

// careerSummaryService imports supabase-backed services at module load.
vi.mock('../supabaseClient', () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock('../profileClaims/profileClaimsService', () => ({ profileClaimsService: {} }));
vi.mock('../profileClaims/resumeParsingService', () => ({ resumeParsingService: {} }));
vi.mock('../skills/skillService', () => ({ skillService: {} }));

import { formatCurrentRoleLabel, mergeEmployment, resolveCurrentRole } from './careerSummaryService';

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

  it('newer resume end date beats older resume marking the same job current', () => {
    // Regression: the older document says MemoVault is current; the newer
    // document ends that job and starts a new current role. The former role
    // must not resurface as Current, regardless of array order.
    const older = resume('2026-01-15', [
      { title: 'Technician', company: 'MemoVault', startDate: '2024-03', isCurrent: true },
    ]);
    const newer = resume('2026-11-20', [
      { title: 'Technician', company: 'MemoVault', startDate: '2024-03', endDate: '2026-10' },
      { title: 'Senior Technician', company: 'Vanguard Robotics', startDate: '2026-11', isCurrent: true },
    ]);
    for (const docs of [[older, newer], [newer, older]]) {
      const merged = mergeEmployment(docs);
      const former = merged.find((e) => e.company === 'MemoVault');
      expect(former?.endDate).toBe('2026-10');
      expect(former?.isCurrent).toBeFalsy();
      expect(former?.sourceUploadedAt).toBe('2026-11-20');
      const role = resolveCurrentRole(merged);
      expect(role?.company).toBe('Vanguard Robotics');
      expect(role?.basis).toBe('marked-current');
    }
  });

  it('newer resume marking a job current beats an older end date for it', () => {
    const merged = mergeEmployment([
      resume('2026-11-20', [
        { title: 'Technician', company: 'MemoVault', startDate: '2024-03', isCurrent: true },
      ]),
      resume('2026-01-15', [
        { title: 'Technician', company: 'MemoVault', startDate: '2024-03', endDate: '2025-12' },
      ]),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].isCurrent).toBe(true);
    expect(merged[0].endDate).toBeFalsy();
    expect(resolveCurrentRole(merged)?.basis).toBe('marked-current');
  });
});

describe('formatCurrentRoleLabel', () => {
  it('marked-current role shows plainly', () => {
    expect(formatCurrentRoleLabel({
      title: 'Test Technician', company: 'MemoVault', basis: 'marked-current', sourceUploadedAt: null,
    })).toEqual({ label: 'Test Technician at MemoVault', basis: 'marked-current' });
  });

  it('unproven role is labeled most-recent documented, never current', () => {
    expect(formatCurrentRoleLabel({
      title: 'Failure Analysis Technician', company: 'Vanguard Robotics', basis: 'most-recent', sourceUploadedAt: null,
    })?.label).toBe('Most recent documented role: Failure Analysis Technician at Vanguard Robotics');
    expect(formatCurrentRoleLabel(null)).toBeNull();
  });
});
