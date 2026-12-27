// Stranger-proof import fixture: secret-drop, preview, eras/chapters,
// read-only connect, provenance. Pure functions, no network, no storage.
export interface FixtureEra { name: string; start: string }
export interface Fixture { synthetic?: boolean; person?: string; eras?: FixtureEra[]; people?: string[]; secret_test?: string }
export interface PreviewChapter { title: string; occurredAt: string; provenance: string; people: string[] }
export interface ImportPreview { person: string; chapters: PreviewChapter[]; droppedSecrets: number; provenance: string }

const SECRET = /\b(sk-[A-Za-z0-9_-]{4,}|ghp_[A-Za-z0-9]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)\b/g;
export function dropSecrets(text: string): { text: string; dropped: number } {
  let dropped = 0;
  const clean = text.replace(SECRET, () => { dropped++; return '[secret dropped]'; });
  return { text: clean, dropped };
}
export function previewFixtureImport(f: Fixture, source = 'import:fixture'): ImportPreview {
  const person = dropSecrets(f.person ?? 'Alex Example');
  const people = (f.people ?? []).map(p => dropSecrets(p).text);
  let dropped = person.dropped + (f.secret_test ? dropSecrets(f.secret_test).dropped : 0);
  const chapters = [...(f.eras ?? [])]
    .filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.start) && !Number.isNaN(Date.parse(e.start)))
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(e => { const t = dropSecrets(e.name); dropped += t.dropped;
      return { title: t.text, occurredAt: e.start, provenance: source, people }; });
  return { person: person.text, chapters, droppedSecrets: dropped, provenance: source };
}
export function chaptersAnswer(p: ImportPreview): string {
  return p.chapters.map(c => `${c.title} (${c.occurredAt.slice(0,4)}) [${c.provenance}]`).join('; ');
}
export type Scope = 'memory:read' | 'memory:write' | 'hivemind:read' | 'hivemind:write';
export function canConnectReadOnly(scopes: Scope[]): boolean { return scopes.includes('memory:read'); }
export function assertWriteAllowed(scopes: Scope[]): void {
  if (!scopes.includes('memory:write')) throw new Error('write denied: read-only connection');
}
