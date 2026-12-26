import { describe, expect, it } from 'vitest';

import {
  isLinkedInFile,
  isLinkedInZipMember,
  parseLinkedInDate,
  parseLinkedInHistory,
} from './linkedinHistoryParse';

// Synthetic fixtures only — no real accounts or profiles.
const positions = [
  'Company Name,Title,Description,Location,Started On,Finished On',
  '"Acme Robotics, Inc.",Integration Technician,"Built test rigs, calibrated sensors. Reach me at tech@example.com or 555-010-2233","Torrance, CA",Jan 2025,',
  'State University,Research Assistant,Robotics lab,Long Beach,2023,May 2024',
].join('\n');

const education = [
  'School Name,Start Date,End Date,Notes,Degree Name,Activities',
  'State University,2020,2024,,B.S. Computer Science,Robotics club',
].join('\n');

const profile = [
  'First Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location,Twitter Handles,Websites,Instant Messengers',
  'Sam,Example,,1 Private Street,Jan 1 1990,Robotics technician,Building robots.,Aviation,90001,Los Angeles,,,',
].join('\n');

const connections = [
  'First Name,Last Name,Email Address,Company,Position,Connected On',
  'Other,Person,other@example.com,Elsewhere,Manager,Jan 2024',
].join('\n');

describe('linkedinHistoryParse', () => {
  it('turns own positions/education into dated career stories, scrubbing contact info', () => {
    const { entries, items, sections } = parseLinkedInHistory([
      { name: 'Positions.csv', text: positions },
      { name: 'Education.csv', text: education },
    ]);
    expect(items).toBe(3);
    expect(sections).toEqual(['positions', 'education']);
    const acme = entries.find((e) => e.text.includes('Acme Robotics'));
    expect(acme?.occurredAt).toBe('2025-01-01');
    expect(acme?.source).toBe('import:linkedin:positions');
    expect(acme?.text).toContain('since 2025-01');
    expect(acme?.text).not.toContain('tech@example.com');
    expect(acme?.text).not.toContain('555-010-2233');
    const degree = entries.find((e) => e.text.includes('B.S. Computer Science'));
    expect(degree?.occurredAt).toBe('2020-01-01');
    // Chronological order.
    expect(entries.map((e) => e.occurredAt)).toEqual([...entries.map((e) => e.occurredAt)].sort());
  });

  it('never reads connections/messages or profile address/birth date', () => {
    expect(isLinkedInZipMember('Connections.csv')).toBe(false);
    expect(isLinkedInZipMember('messages.csv')).toBe(false);
    expect(isLinkedInZipMember('Basic_LinkedInDataExport/Positions.csv')).toBe(true);
    const { entries } = parseLinkedInHistory([
      { name: 'Connections.csv', text: connections },
      { name: 'Profile.csv', text: profile },
    ]);
    const joined = entries.map((e) => e.text).join(' ');
    expect(joined).toContain('Robotics technician');
    expect(joined).not.toContain('Other');
    expect(joined).not.toContain('Private Street');
    expect(joined).not.toContain('1990');
    expect(joined).not.toContain('90001');
  });

  it('clusters skills undated and rejects impossible dates', () => {
    const skills = ['Name', 'Soldering', 'Python', 'Soldering'].join('\n');
    const { entries } = parseLinkedInHistory([{ name: 'Skills.csv', text: skills }]);
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toContain('Soldering, Python');
    expect(entries[0].occurredAt).toBeUndefined();
    expect(parseLinkedInDate('Jan 2025')).toBe('2025-01-01');
    expect(parseLinkedInDate('2024')).toBe('2024-01-01');
    expect(parseLinkedInDate('Feb 30, 2025')).toBeUndefined();
    expect(parseLinkedInDate('')).toBeUndefined();
  });

  it('detects LinkedIn export CSVs, not generic files', () => {
    expect(isLinkedInFile('Positions.csv', positions)).toBe(true);
    expect(isLinkedInFile('export.csv', positions)).toBe(true);
    expect(isLinkedInFile('notes.csv', 'a,b\n1,2')).toBe(false);
    expect(isLinkedInFile('Positions.json', positions)).toBe(false);
  });
});
