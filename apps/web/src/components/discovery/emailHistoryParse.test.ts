import { describe, expect, it } from 'vitest';

import { isEmailFile, parseEmailHeaders, parseEmailHistory } from './emailHistoryParse';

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
