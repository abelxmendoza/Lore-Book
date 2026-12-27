import { describe, expect, it } from 'vitest';

import { createEmailStoryAggregator, isEmailFile, parseEmailHeaders, parseEmailHistory, parseMboxStream } from './emailHistoryParse';

const MBOX = `From MAILER-DAEMON Mon Jun 16 00:00:00 2009
From: Skype <noreply@skype.com>
Subject: Welcome to Skype, Marcus
Date: Tue, 16 Jun 2009 10:00:00 -0700

body is never read

From MAILER-DAEMON Wed Jun 17 00:00:00 2009
From: Example Bank <alerts@example.com>
Subject: Your verification code is 123456
Date: Wed, 17 Jun 2009 10:00:00 -0700

secret

From MAILER-DAEMON Thu Sep 01 00:00:00 2011
From: Vanguard Robotics <hr@vanguard.example>
Subject: Welcome aboard — offer letter inside
Date: Thu, 01 Sep 2011 09:00:00 -0700

body
`;

describe('parseEmailHeaders', () => {
  it('parses mbox headers and drops secret subjects', () => {
    const headers = parseEmailHeaders(MBOX);
    expect(headers).toHaveLength(2);
    expect(headers[0]).toMatchObject({ from: 'Skype', category: 'welcome' });
    expect(headers[1].category).toBe('job');
  });

  it('clusters into dated stories by year and category', () => {
    const { entries } = parseEmailHistory(MBOX, 'import:email:yahoo');
    expect(entries).toHaveLength(2);
    expect(entries[0].occurredAt).toBe('2009-06-16');
    expect(entries[0].source).toBe('import:email:yahoo');
    expect(entries[0].text).toContain('accounts I joined');
    expect(entries[1].text).toContain('2011');
  });

  it('detects email files by extension or content', () => {
    expect(isEmailFile('inbox.mbox', '')).toBe(true);
    expect(isEmailFile('notes.txt', MBOX)).toBe(true);
    expect(isEmailFile('notes.txt', 'just a memory')).toBe(false);
  });
});

describe('code subjects and encoded-word headers (synthetic finding)', () => {
  const raw = [
    'From a@b Mon Apr  6 10:00:00 2015',
    'From: Shop <orders@shop.example>',
    'Subject: Your code is 731204 — order confirmation',
    'Date: Mon, 06 Apr 2015 10:00:00 -0700',
    '',
    'body',
    '',
    'From a@b Thu May  7 10:00:00 2015',
    'From: Cafe Club <hi@cafe.example>',
    'Subject: =?UTF-8?Q?Welcome_to_Caf=C3=A9_Club?=',
    'Date: Thu, 07 May 2015 10:00:00 -0700',
    '',
    'body',
  ].join('\n');

  it('drops a live code in the subject and decodes encoded-words', () => {
    const { headers, entries } = parseEmailHistory(raw);
    expect(JSON.stringify(entries)).not.toContain('731204');
    expect(headers.map((h) => h.subject)).toContain('Welcome to Café Club');
    expect(entries[0].text).toContain('Café Club');
    expect(entries[0].text).toContain('(1 message,');
  });
});

describe('parseMboxStream (multi-GB headers-only scan)', () => {
  const bigBody = `From the team, welcome back\n${'x'.repeat(200_000)}\n`;
  const raw = [
    'From 123456789@xxx Tue Jun 16 10:00:00 2009',
    'From: Skype <noreply@skype.com>',
    'Subject: Welcome to Skype, Marcus',
    'Date: Tue, 16 Jun 2009 10:00:00 -0700',
    '',
    bigBody,
    'From 987654321@xxx Wed Jun 17 10:00:00 2009',
    'From: Example Bank <alerts@example.com>',
    'Subject: Your verification code is 123456',
    'Date: Wed, 17 Jun 2009 10:00:00 -0700',
    '',
    'secret body',
    '',
    'From - Thu Sep 01 09:00:00 2011',
    'From: Vanguard Robotics <hr@vanguard.example>',
    'Subject: Welcome aboard — offer letter inside',
    'Date: Thu, 01 Sep 2011 09:00:00 -0700',
    '',
    'body',
  ].join('\n');

  function chunked(text: string, size: number): ReadableStream<Uint8Array> {
    const bytes = new TextEncoder().encode(text);
    let at = 0;
    return new ReadableStream({
      pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.subarray(at, at + size));
        at += size;
      },
    });
  }

  it('matches the whole-text parse at awkward chunk boundaries', async () => {
    const expected = parseEmailHistory(raw, 'import:email');
    for (const size of [1, 7, 64, 4096]) {
      const result = await parseMboxStream(chunked(raw, size));
      expect(result.messages).toBe(3);
      expect(result.headers).toBe(expected.headers.length);
      expect(result.entries).toEqual(expected.entries);
      expect(JSON.stringify(result.entries)).not.toContain('123456');
    }
  });

  it('reports progress and shares an aggregator across members', async () => {
    const aggregator = createEmailStoryAggregator('import:email');
    const progress: number[] = [];
    await parseMboxStream(chunked(raw, 8192), {
      aggregator,
      onProgress: (p) => progress.push(p.bytesScanned),
    });
    const again = await parseMboxStream(chunked(raw, 8192), { aggregator });
    expect(progress.at(-1)).toBeGreaterThan(200_000);
    expect(again.headers).toBe(4);
    expect(again.entries[0].text).toContain('(2 messages,');
  });
});
