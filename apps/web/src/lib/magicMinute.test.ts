import { describe, expect, it } from 'vitest';
import { previewMagicMinute } from './magicMinute';
describe('magicMinute 60s onboarding', () => {
  it('instant eras/chapters/biography from first journal, chronology occurred not import', () => {
    const p = previewMagicMinute('In 2024 I moved to Austin and started the studio.\nIn 2019 I graduated in Portland with Maya.', '2026-12-27');
    expect(p.chapters.map(c => c.year)).toEqual([2019, 2024]);
    expect(p.eras).toHaveLength(2);
    expect(p.biographyPreview).toContain('in 2019');
    expect(p.provenance).toBe('journal:first-entry');
  });
  it('drops secrets, rejects future, undated becomes today first entry', () => {
    const p = previewMagicMinute('Today I started my lorebook sk-test-0000 and felt hopeful.\nIn 2099 I will fly.', '2026-12-27');
    expect(p.droppedSecrets).toBe(1);
    expect(JSON.stringify(p)).not.toContain('sk-test');
    expect(p.chapters[0].occurredAt).toBe('2026-12-27');
  });
});
