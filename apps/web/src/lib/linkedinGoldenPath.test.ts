import { describe, it, expect } from 'vitest';
import {
  LINKEDIN_AGENT_PROMPT,
  LINKEDIN_EXPORT_URL,
  LINKEDIN_GOLDEN_PATH_STEPS,
} from './linkedinGoldenPath';

describe('LinkedIn golden path', () => {
  it('walks request -> wait -> drop -> preview -> approve', () => {
    expect(LINKEDIN_GOLDEN_PATH_STEPS.map((s) => s.id)).toEqual([
      'request',
      'wait',
      'drop',
      'preview',
      'approve',
    ]);
  });

  it('deep-links the official export page, never a scraper', () => {
    expect(LINKEDIN_EXPORT_URL).toContain('linkedin.com');
    expect(LINKEDIN_EXPORT_URL).toContain('download-my-data');
  });

  it('agent prompt is approve-only and password/scrape free', () => {
    expect(LINKEDIN_AGENT_PROMPT).toMatch(/never ask for or type my LinkedIn password/i);
    expect(LINKEDIN_AGENT_PROMPT).toMatch(/never scrape/i);
    expect(LINKEDIN_AGENT_PROMPT).toMatch(/only the ones I approve/i);
    expect(LINKEDIN_AGENT_PROMPT).toMatch(/import:linkedin/);
    expect(LINKEDIN_AGENT_PROMPT).toMatch(/never import connections, messages/i);
  });
});
