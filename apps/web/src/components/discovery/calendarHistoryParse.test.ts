import { describe, expect, it } from 'vitest';

import { isCalendarFile, isCalendarZipMember, parseCalendarHistory } from './calendarHistoryParse';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:event-1@example.com',
  'DTSTART:20240304T093000Z',
  'SUMMARY:First day at Vanguard Robotics',
  'LOCATION:Anaheim office',
  'ATTENDEE;CN=Jamie Example:mailto:jamie@example.com',
  'ATTENDEE;CN=Sam Example:mailto:sam@example.com',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-2@example.com',
  'DTSTART;VALUE=DATE:20240315',
  'SUMMARY:Marathon training run',
  'RRULE:FREQ=WEEKLY;BYDAY=FR',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-3@example.com',
  'DTSTART:20240320T180000',
  'SUMMARY:Cancelled dinner',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-4@example.com',
  'DTSTART:20240401T100000Z',
  'SUMMARY:Video call https://zoom.us/j/123456789 passcode 9999',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('isCalendarZipMember / isCalendarFile', () => {
  it('matches .ics and skips forks/other files', () => {
    expect(isCalendarZipMember('Calendar/Work.ics')).toBe(true);
    expect(isCalendarZipMember('__MACOSX/._Work.ics')).toBe(false);
    expect(isCalendarZipMember('photo.png')).toBe(false);
    expect(isCalendarFile('cal.ics', '')).toBe(true);
    expect(isCalendarFile('cal.txt', 'BEGIN:VCALENDAR')).toBe(true);
    expect(isCalendarFile('notes.txt', 'hello')).toBe(false);
  });
});

describe('parseCalendarHistory', () => {
  it('clusters synthetic events by month with provenance, no attendee data', () => {
    const { entries, events, skippedCancelled } = parseCalendarHistory([
      { name: 'Work.ics', text: ICS },
      { name: 'Work-copy.ics', text: ICS },
    ]);
    expect(events).toHaveLength(3);
    expect(skippedCancelled).toBe(2);
    expect(entries).toHaveLength(2);
    expect(entries[0].source).toBe('calendar');
    expect(entries[0].occurredAt).toBe('2024-03-04');
    expect(entries[0].text).toContain('Calendar — March 2024: 2 events');
    expect(entries[0].text).toContain('First day at Vanguard Robotics at Anaheim office with 2 others');
    expect(entries[0].text).toContain('(recurring weekly)');
    expect(entries[0].text).not.toContain('jamie@example.com');
    expect(entries[0].text).not.toContain('Jamie Example');
    expect(entries[1].text).not.toContain('zoom.us');
    expect(entries[1].text).not.toContain('9999');
  });

  it('returns nothing for a non-calendar file', () => {
    expect(parseCalendarHistory([{ name: 'x.ics', text: 'not a calendar' }]).entries).toEqual([]);
  });
});
