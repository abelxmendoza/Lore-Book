import { describe, it, expect } from 'vitest';
import { previewFixtureImport, chaptersAnswer, canConnectReadOnly, assertWriteAllowed, dropSecrets } from './strangerProof';
const fixture = { synthetic:true, person:'Alex Example',
  eras:[{name:'Austin Studio Year',start:'2024-06-01'},{name:'Portland School Years',start:'2012-09-01'},{name:'First Job Aurora Map',start:'2020-01-15'}],
  people:['Maya Example','Jordan Example','Sam Example'], secret_test:'sk-test-0000 must be dropped' };
describe('stranger proof fixture', () => {
  it('drops secrets, previews eras in occurred order with provenance', () => {
    const p = previewFixtureImport(fixture);
    expect(p.droppedSecrets).toBeGreaterThan(0);
    expect(JSON.stringify(p)).not.toContain('sk-test');
    expect(p.chapters.map(c=>c.title)).toEqual(['Portland School Years','First Job Aurora Map','Austin Studio Year']);
    expect(p.chapters.map(c=>c.occurredAt)).toEqual(['2012-09-01','2020-01-15','2024-06-01']);
    expect(p.chapters.every(c=>c.provenance==='import:fixture')).toBe(true);
    expect(chaptersAnswer(p)).toContain('Portland School Years (2012)');
  });
  it('read-only connect can read, write denied', () => {
    expect(canConnectReadOnly(['memory:read'])).toBe(true);
    expect(() => assertWriteAllowed(['memory:read'])).toThrow(/read-only/);
    expect(() => assertWriteAllowed(['memory:read','memory:write'])).not.toThrow();
  });
  it('dropSecrets covers common keys', () => {
    expect(dropSecrets('a sk-abcdefgh b').text).not.toContain('sk-abcdefgh');
  });
});
