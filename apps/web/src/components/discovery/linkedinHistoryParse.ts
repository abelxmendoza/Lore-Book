/**
 * LinkedIn import — turn your own profile into dated career lore.
 *
 * Fast/easy/private by design, mirroring social/email history import:
 * - File path: user drops the LinkedIn data-export .zip as-is (Settings &
 *   Privacy -> Data privacy -> Get a copy of your data) or a single export
 *   .csv. Only allowlisted own-profile career sections are extracted from
 *   the zip; everything else is skipped without reading its bytes.
 * - Agent path: a connected AI guides the export (user logs in themselves,
 *   never shares a password), previews dated career stories, and ingests
 *   only approved ones via LoreBook MCP (provenance import:linkedin).
 * - Own profile only. Connections, messages, invitations, recommendations
 *   about other people, email addresses, phone numbers, street address,
 *   birth date, and license numbers are never read into lore.
 * - Positions/education/projects/etc. become one dated story each, so the
 *   career timeline lands in the right years and eras; skills/languages/
 *   courses cluster into undated profile stories (no invented dates).
 *   Parsing happens in the browser; the raw export never leaves the device.
 *   Preview first; duplicates merge and the Memory Review Queue guards canon.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type LinkedInSection =
  | 'profile'
  | 'positions'
  | 'education'
  | 'projects'
  | 'certifications'
  | 'honors'
  | 'volunteering'
  | 'organizations'
  | 'publications'
  | 'shares'
  | 'skills'
  | 'languages'
  | 'courses';

/** Export CSV basenames that are the user's own career profile. Allowlist:
 *  Connections.csv, messages.csv, Invitations.csv, Email Addresses.csv,
 *  PhoneNumbers.csv, Recommendations*.csv etc. are deliberately absent and
 *  are never extracted from the zip. */
const SECTION_BY_BASENAME: Record<string, LinkedInSection> = {
  'profile.csv': 'profile',
  'positions.csv': 'positions',
  'education.csv': 'education',
  'projects.csv': 'projects',
  'certifications.csv': 'certifications',
  'honors.csv': 'honors',
  'volunteering.csv': 'volunteering',
  'organizations.csv': 'organizations',
  'publications.csv': 'publications',
  'shares.csv': 'shares',
  'skills.csv': 'skills',
  'languages.csv': 'languages',
  'courses.csv': 'courses',
};

export function linkedinSectionForName(name: string): LinkedInSection | null {
  const base = (name.split('/').pop() ?? name).trim().toLowerCase();
  return SECTION_BY_BASENAME[base] ?? null;
}

/** Zip member predicate: only own-profile career CSVs are ever extracted. */
export function isLinkedInZipMember(name: string): boolean {
  return linkedinSectionForName(name) !== null;
}

const HEADER_SIGNATURES: Array<[LinkedInSection, RegExp]> = [
  ['positions', /company name.*title.*started on/i],
  ['education', /school name.*degree name/i],
  ['profile', /first name.*last name.*headline/i],
  ['certifications', /name.*authority.*started on/i],
  ['projects', /title.*description.*started on/i],
  ['shares', /date.*sharecommentary/i],
  ['volunteering', /company name.*role.*cause/i],
];

export function isLinkedInFile(name: string, raw: string): boolean {
  if (!/\.csv$/i.test(name)) return false;
  if (linkedinSectionForName(name)) return true;
  const head = raw.slice(0, 2000);
  return /linkedin/i.test(name) || HEADER_SIGNATURES.some(([, rule]) => rule.test(head));
}

/** Minimal RFC-4180 CSV parser: quoted fields, embedded commas/newlines. */
export function parseCsv(raw: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const text = raw.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => { record[h] = (cells[idx] ?? '').trim(); });
    return record;
  });
}

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/** LinkedIn dates: "Jan 2025", "2025", occasionally "Jan 15, 2025".
 *  Returns YYYY-MM-DD (first of month/year when coarser) or undefined.
 *  Impossible dates are rejected, never rolled over. */
export function parseLinkedInDate(value: string | undefined): string | undefined {
  const v = (value ?? '').trim();
  if (!v) return undefined;
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const [, y, mo, d] = m;
    return validDate(y, mo, d);
  }
  m = v.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    return mo ? validDate(m[3], mo, m[2].padStart(2, '0')) : undefined;
  }
  m = v.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    return mo ? validDate(m[2], mo, '01') : undefined;
  }
  m = v.match(/^(\d{4})$/);
  if (m) return validDate(m[1], '01', '01');
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

function validDate(y: string, mo: string, d: string): string | undefined {
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(mo) - 1 ||
    date.getUTCDate() !== Number(d)
  ) return undefined;
  return `${y}-${mo}-${d}`;
}

/** Scrub contact details / secrets that can hide in free-text fields. */
export function scrubLinkedInText(value: string | undefined, cap = 600): string {
  return (value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email removed]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[phone removed]')
    .replace(/https?:\/\/\S+/g, '')
    .trim()
    .slice(0, cap)
    .trim();
}

function rangeLabel(start: string | undefined, end: string | undefined, openEnded: boolean): string {
  const fmt = (iso: string) => iso.slice(0, 7);
  if (start && end) return `${fmt(start)} to ${fmt(end)}`;
  if (start) return openEnded ? `since ${fmt(start)}` : `from ${fmt(start)}`;
  if (end) return `until ${fmt(end)}`;
  return '';
}

function entry(
  section: LinkedInSection,
  text: string,
  occurredAt: string | undefined,
  source: string,
): ImportLoreEntry {
  return { text, ...(occurredAt ? { occurredAt } : {}), source: `${source}:${section}` };
}

function sectionEntries(
  section: LinkedInSection,
  rows: Array<Record<string, string>>,
  source: string,
): ImportLoreEntry[] {
  const out: ImportLoreEntry[] = [];
  const push = (text: string, occurredAt?: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean) out.push(entry(section, clean, occurredAt, source));
  };
  for (const r of rows) {
    const start = parseLinkedInDate(r['started on'] ?? r['start date'] ?? r['issued on'] ?? r['published on'] ?? r.date);
    const end = parseLinkedInDate(r['finished on'] ?? r['end date']);
    const desc = scrubLinkedInText(r.description ?? r.notes ?? r.summary);
    switch (section) {
      case 'profile': {
        // Headline/summary/industry only — never address, birth date, zip,
        // or contact handles from Profile.csv.
        const headline = scrubLinkedInText(r.headline, 200);
        const industry = scrubLinkedInText(r.industry, 120);
        if (headline || desc) {
          push(`My LinkedIn profile${headline ? `: ${headline}` : ''}${industry ? ` (${industry})` : ''}.${desc ? ` ${desc}` : ''}`);
        }
        break;
      }
      case 'positions': {
        const title = scrubLinkedInText(r.title, 200);
        const company = scrubLinkedInText(r['company name'], 200);
        if (!title && !company) break;
        const where = scrubLinkedInText(r.location, 120);
        const range = rangeLabel(start, end, !r['finished on']);
        push(
          `Career: ${title || 'Role'}${company ? ` at ${company}` : ''}${where ? ` (${where})` : ''}${range ? `, ${range}` : ''}.${desc ? ` ${desc}` : ''}`,
          start,
        );
        break;
      }
      case 'education': {
        const school = scrubLinkedInText(r['school name'], 200);
        if (!school) break;
        const degree = scrubLinkedInText(r['degree name'], 200);
        const range = rangeLabel(start, end, false);
        push(
          `Education: ${degree ? `${degree} at ` : ''}${school}${range ? `, ${range}` : ''}.${desc ? ` ${desc}` : ''}`,
          start ?? end,
        );
        break;
      }
      case 'projects': {
        const title = scrubLinkedInText(r.title, 200);
        if (!title) break;
        const range = rangeLabel(start, end, !r['finished on']);
        push(`Project: ${title}${range ? `, ${range}` : ''}.${desc ? ` ${desc}` : ''}`, start);
        break;
      }
      case 'certifications': {
        const name = scrubLinkedInText(r.name, 200);
        if (!name) break;
        const authority = scrubLinkedInText(r.authority, 200);
        // License Number is deliberately never read.
        push(`Certification: ${name}${authority ? ` from ${authority}` : ''}${start ? `, earned ${start.slice(0, 7)}` : ''}.`, start);
        break;
      }
      case 'honors': {
        const title = scrubLinkedInText(r.title, 200);
        if (!title) break;
        push(`Honor: ${title}${start ? `, ${start.slice(0, 7)}` : ''}.${desc ? ` ${desc}` : ''}`, start);
        break;
      }
      case 'volunteering': {
        const role = scrubLinkedInText(r.role, 200);
        const org = scrubLinkedInText(r['company name'], 200);
        if (!role && !org) break;
        const cause = scrubLinkedInText(r.cause, 120);
        const range = rangeLabel(start, end, !r['finished on']);
        push(`Volunteering: ${role || 'Volunteer'}${org ? ` with ${org}` : ''}${cause ? ` (${cause})` : ''}${range ? `, ${range}` : ''}.${desc ? ` ${desc}` : ''}`, start);
        break;
      }
      case 'organizations': {
        const name = scrubLinkedInText(r.name, 200);
        if (!name) break;
        const position = scrubLinkedInText(r.position, 200);
        const range = rangeLabel(start, end, !r['finished on']);
        push(`Organization: ${position ? `${position} at ` : ''}${name}${range ? `, ${range}` : ''}.${desc ? ` ${desc}` : ''}`, start);
        break;
      }
      case 'publications': {
        const name = scrubLinkedInText(r.name, 300);
        if (!name) break;
        const publisher = scrubLinkedInText(r.publisher, 200);
        push(`Publication: ${name}${publisher ? ` (${publisher})` : ''}${start ? `, ${start.slice(0, 7)}` : ''}.${desc ? ` ${desc}` : ''}`, start);
        break;
      }
      default:
        break; // shares/skills/languages/courses cluster below
    }
  }
  if (section === 'shares') {
    // Own posts only (ShareCommentary); cluster by year like social import.
    const byYear = new Map<string, Array<{ date: string; text: string }>>();
    for (const r of rows) {
      const date = parseLinkedInDate(r.date);
      const text = scrubLinkedInText(r.sharecommentary, 280);
      if (!date || !text) continue;
      const year = date.slice(0, 4);
      byYear.set(year, [...(byYear.get(year) ?? []), { date, text }]);
    }
    for (const [year, items] of [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const examples = items.slice(0, 3).map((i) => `"${i.text}"`).join(', ');
      const earliest = items.map((i) => i.date).sort()[0];
      push(
        `In ${year}, my LinkedIn posts show my professional life (${items.length} ${items.length === 1 ? 'post' : 'posts'}, e.g. ${examples}).`,
        earliest,
      );
    }
  }
  if (section === 'skills' || section === 'languages' || section === 'courses') {
    const names = [...new Set(rows.map((r) => scrubLinkedInText(
      section === 'languages' && r.proficiency ? `${r.name} (${r.proficiency})` : r.name,
      120,
    )).filter(Boolean))];
    if (names.length > 0) {
      const label = section === 'skills' ? 'Skills on my LinkedIn profile' : section === 'languages' ? 'Languages on my LinkedIn profile' : 'Courses on my LinkedIn profile';
      // Undated on purpose: the export carries no date for these, and
      // inventing one would put false facts on the timeline.
      push(`${label}: ${names.slice(0, 60).join(', ')}${names.length > 60 ? `, and ${names.length - 60} more` : ''}.`);
    }
  }
  return out;
}

export type LinkedInImportResult = {
  entries: ImportLoreEntry[];
  /** Career items read (rows across allowlisted sections). */
  items: number;
  /** Allowlisted sections that produced stories. */
  sections: LinkedInSection[];
};

/**
 * Parse one or more LinkedIn export files (single CSV, or the career CSVs
 * extracted from the export zip). Non-allowlisted files are ignored.
 */
export function parseLinkedInHistory(
  files: Array<{ name: string; text: string }>,
  source = 'import:linkedin',
): LinkedInImportResult {
  const entries: ImportLoreEntry[] = [];
  const sections: LinkedInSection[] = [];
  let items = 0;
  for (const file of files) {
    let section = linkedinSectionForName(file.name);
    if (!section) {
      const head = file.text.slice(0, 2000);
      section = HEADER_SIGNATURES.find(([, rule]) => rule.test(head))?.[0] ?? null;
    }
    if (!section) continue; // connections/messages/etc. — never lore
    const rows = parseCsv(file.text);
    const stories = sectionEntries(section, rows, source);
    if (stories.length > 0) {
      items += rows.length;
      if (!sections.includes(section)) sections.push(section);
      entries.push(...stories);
    }
  }
  const seen = new Set<string>();
  const deduped = entries.filter((e) => {
    const key = `${e.occurredAt ?? ''}|${e.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  deduped.sort((a, b) => (a.occurredAt ?? '9999').localeCompare(b.occurredAt ?? '9999'));
  return { entries: deduped, items, sections };
}
