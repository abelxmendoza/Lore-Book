/**
 * GitHub import — export/paste repo, commit, PR, and issue metadata and it
 * becomes dated maker stories, parsed entirely in the browser.
 *
 * - No token, ever: LoreBook never asks for, accepts, or stores a GitHub
 *   token. The user exports their own data (GitHub Settings -> Account ->
 *   Export account data), pastes a repo/commit list, or lets their own
 *   connected agent read their GitHub and hand over metadata. If a pasted
 *   token-shaped string slips in anyway, it is dropped and counted.
 * - Accepted shapes: GitHub API JSON (repos / commits / pulls / issues
 *   arrays, or an account-export object), CSV rows, Markdown/text lines
 *   (github.com/owner/repo URLs, owner/repo names, `git log` lines).
 * - Repos become one dated story each (created date); commits/PRs/issues
 *   cluster by repo + month. Only metadata the user supplied is filed —
 *   code itself is never imported.
 * - Provenance import:github (client source 'github').
 *
 * HONESTY: built from the documented GitHub API/export shapes and
 * synthetic fixtures. It has NOT yet been tested against a real GitHub
 * account export. Preview-before-import is the safety net; the UI says so.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { looksLikeSecret } from './chatgptHistoryParse';

export const GITHUB_IMPORT_SOURCE = 'github';

export type GithubItem = {
  kind: 'repo' | 'commit' | 'pull' | 'issue';
  title: string;
  /** ISO date (YYYY-MM-DD), when the export carries one. */
  date?: string;
  repo?: string;
  url?: string;
};

export type GithubParseResult = {
  entries: ImportLoreEntry[];
  items: GithubItem[];
  droppedSecrets: number;
};

const TOKEN_SHAPE =
  /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|ghr_[A-Za-z0-9]{20,})\b/;

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function toIsoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const year = date.getUTCFullYear();
  if (year < 2008 || year > 2100) return undefined;
  return date.toISOString().slice(0, 10);
}

function repoFromUrl(url: string): string | undefined {
  return url.match(/github\.com\/([\w.-]+\/[\w.-]+)/i)?.[1]?.replace(/\.git$/i, '');
}

function itemFromObject(obj: Record<string, unknown>): GithubItem | null {
  const htmlUrl = typeof obj.html_url === 'string' ? obj.html_url : undefined;
  // Commit (API shape: { sha, commit: { message, author: { date } } })
  const commit = obj.commit as Record<string, unknown> | undefined;
  if (commit && typeof commit.message === 'string') {
    const author = commit.author as Record<string, unknown> | undefined;
    const repoObj = obj.repository as Record<string, unknown> | undefined;
    return {
      kind: 'commit',
      title: cleanText(commit.message.split('\n')[0]).slice(0, 160),
      date: toIsoDate(author?.date),
      repo:
        (typeof repoObj?.full_name === 'string' ? repoObj.full_name : undefined) ??
        (htmlUrl ? repoFromUrl(htmlUrl) : undefined),
      url: htmlUrl,
    };
  }
  // Pull request / issue ({ title, created_at, merged_at, pull_request? })
  if (typeof obj.title === 'string' && (obj.created_at || obj.merged_at) && (htmlUrl || obj.number)) {
    const isPull = Boolean(obj.pull_request) || /\/pull\//.test(htmlUrl ?? '');
    const repoUrl = typeof obj.repository_url === 'string' ? obj.repository_url : undefined;
    return {
      kind: isPull ? 'pull' : 'issue',
      title: cleanText(obj.title).slice(0, 160),
      date: toIsoDate(obj.merged_at ?? obj.created_at),
      repo: repoUrl?.match(/repos\/([\w.-]+\/[\w.-]+)/)?.[1] ?? (htmlUrl ? repoFromUrl(htmlUrl) : undefined),
      url: htmlUrl,
    };
  }
  // Repository ({ full_name | name, description, created_at, language })
  const fullName =
    typeof obj.full_name === 'string'
      ? obj.full_name
      : typeof obj.name === 'string' && (obj.created_at || htmlUrl)
        ? obj.name
        : undefined;
  if (fullName) {
    const description = typeof obj.description === 'string' ? cleanText(obj.description) : '';
    const language = typeof obj.language === 'string' ? obj.language : '';
    const extras = [description, language ? `Written in ${language}.` : ''].filter(Boolean).join(' ');
    return {
      kind: 'repo',
      title: extras ? `${fullName} — ${extras}`.slice(0, 300) : fullName,
      date: toIsoDate(obj.created_at),
      repo: fullName,
      url: htmlUrl,
    };
  }
  return null;
}

function collectFromJson(parsed: unknown, items: GithubItem[]): void {
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const parsedItem = itemFromObject(item as Record<string, unknown>);
        if (parsedItem) items.push(parsedItem);
      }
    }
    return;
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const single = itemFromObject(obj);
    if (single) {
      items.push(single);
      return;
    }
    // Account-export object: { repositories: [...], issues: [...], ... }
    for (const value of Object.values(obj)) {
      if (Array.isArray(value)) collectFromJson(value, items);
    }
  }
}

function collectFromLines(raw: string, items: GithubItem[]): void {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^[-*]\s+/, '');
    if (!trimmed) continue;
    // git log --date=short lines: "2024-03-04 abc1234 Commit subject"
    const logMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s+(?:[0-9a-f]{7,40}\s+)?(.+)$/i);
    const urlMatch = trimmed.match(/https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)(\/\S*)?/i);
    if (logMatch && !urlMatch) {
      items.push({ kind: 'commit', title: cleanText(logMatch[2]).slice(0, 160), date: logMatch[1] });
      continue;
    }
    if (urlMatch) {
      const repo = urlMatch[1].replace(/\.git$/i, '');
      const rest = cleanText(trimmed.replace(urlMatch[0], '').replace(/^[\s|—-]+/, ''));
      const date = trimmed.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
      items.push({
        kind: /\/pull\//.test(urlMatch[0]) ? 'pull' : /\/issues\//.test(urlMatch[0]) ? 'issue' : 'repo',
        title: rest && rest !== date ? `${repo} — ${rest}`.slice(0, 300) : repo,
        date,
        repo,
        url: urlMatch[0],
      });
      continue;
    }
    // Bare owner/repo line, optionally "owner/repo | description | 2024-01-02"
    const repoMatch = trimmed.match(/^([\w.-]+\/[\w.-]+)\b\s*(?:[|—-]\s*(.+))?$/);
    if (repoMatch && !/\s/.test(repoMatch[1])) {
      const rest = repoMatch[2] ? cleanText(repoMatch[2]) : '';
      const date = rest.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
      items.push({
        kind: 'repo',
        title: rest && rest !== date ? `${repoMatch[1]} — ${rest}`.slice(0, 300) : repoMatch[1],
        date,
        repo: repoMatch[1],
      });
    }
  }
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function itemsToStories(items: GithubItem[]): ImportLoreEntry[] {
  const entries: ImportLoreEntry[] = [];
  const clusters = new Map<string, GithubItem[]>();
  for (const item of items) {
    if (item.kind === 'repo') {
      entries.push({
        text: `GitHub repo: ${item.title}${item.url ? ` (${item.url})` : ''}`,
        occurredAt: item.date,
        source: GITHUB_IMPORT_SOURCE,
      });
      continue;
    }
    const key = `${item.repo ?? 'GitHub'}|${item.date ? item.date.slice(0, 7) : 'undated'}`;
    clusters.set(key, [...(clusters.get(key) ?? []), item]);
  }
  for (const [key, cluster] of [...clusters.entries()].sort()) {
    const [repo, month] = key.split('|');
    const dated = cluster.filter((item) => item.date);
    const label =
      month === 'undated'
        ? `GitHub — ${repo}: ${cluster.length} item${cluster.length === 1 ? '' : 's'}.`
        : `GitHub — ${repo}, ${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}: ${cluster.length} commit${cluster.length === 1 ? '' : 's'}/PRs/issues.`;
    // Chunk large clusters into multiple stories — never truncate history.
    for (let start = 0; start < cluster.length; start += 40) {
      const chunk = cluster.slice(start, start + 40);
      const part = cluster.length > 40 ? ` (part ${start / 40 + 1})` : '';
      const lines = chunk.map(
        (item) => `${item.date ?? 'undated'} — ${item.kind === 'commit' ? '' : `${item.kind}: `}${item.title}`,
      );
      entries.push({
        text: [`${label}${part}`, ...lines].join('\n'),
        occurredAt: chunk.find((item) => item.date)?.date ?? dated[0]?.date,
        source: GITHUB_IMPORT_SOURCE,
      });
    }
  }
  entries.sort((a, b) => (a.occurredAt ?? '9999').localeCompare(b.occurredAt ?? '9999'));
  return entries;
}

/** Content sniff: GitHub JSON / repo list vs other importers' files. */
export function looksLikeGithubExport(name: string, text: string): boolean {
  if (/github/i.test(name) && /\.(json|csv|txt|md)$/i.test(name)) return true;
  const head = text.slice(0, 20_000);
  if (/"full_name"\s*:/.test(head) && /github\.com/.test(head)) return true;
  if (/"html_url"\s*:\s*"https:\/\/github\.com\//.test(head)) return true;
  const lines = head.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return false;
  const githubLines = lines.filter((line) => /github\.com\/[\w.-]+\/[\w.-]+/.test(line)).length;
  return githubLines >= Math.max(1, Math.ceil(lines.length / 2));
}

export function parseGithubHistory(raw: string): GithubParseResult {
  const items: GithubItem[] = [];
  let droppedSecrets = 0;
  const trimmed = raw.trim();
  if (!trimmed) return { entries: [], items, droppedSecrets };

  // Token-shaped strings are dropped before anything else reads the text.
  const withoutTokens = trimmed.replace(new RegExp(TOKEN_SHAPE, 'g'), () => {
    droppedSecrets += 1;
    return '';
  });

  let parsedJson = false;
  if (withoutTokens.startsWith('[') || withoutTokens.startsWith('{')) {
    try {
      collectFromJson(JSON.parse(withoutTokens), items);
      parsedJson = items.length > 0;
    } catch {
      parsedJson = false;
    }
  }
  if (!parsedJson) collectFromLines(withoutTokens, items);

  const kept: GithubItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.title || looksLikeSecret(item.title) || TOKEN_SHAPE.test(item.title)) {
      droppedSecrets += 1;
      continue;
    }
    const key = `${item.kind}|${item.repo ?? ''}|${item.date ?? ''}|${item.title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
  }
  kept.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  return { entries: itemsToStories(kept), items: kept, droppedSecrets };
}
