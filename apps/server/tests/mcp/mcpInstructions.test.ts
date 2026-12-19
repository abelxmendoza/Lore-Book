import { describe, expect, it } from 'vitest';

import {
  buildMcpServerInstructions,
  isAutoFileNotableEventsEnabled,
  MCP_SERVER_INSTRUCTIONS,
} from '../../src/mcp/types';

const AUTO_FILE_ON = {
  writeLivingMemory: true,
  ambientCapturePaused: false,
  autoFileNotableEvents: true,
};

describe('buildMcpServerInstructions — auto-file notable events', () => {
  it('carries the whole-life privacy line in both modes', () => {
    for (const prefs of [undefined, AUTO_FILE_ON]) {
      const text = buildMcpServerInstructions(prefs);
      expect(text).toContain('private whole-life record');
      expect(text).toContain('never share it with third parties or put it in public outputs');
    }
  });

  it('defaults to explicit-intent writes (auto-file off)', () => {
    for (const prefs of [undefined, null, {}, { autoFileNotableEvents: false }]) {
      const text = buildMcpServerInstructions(prefs);
      expect(text).toContain('Write tools require explicit user intent');
      expect(text).not.toContain('auto-filing of notable life events');
    }
    expect(MCP_SERVER_INSTRUCTIONS).toBe(buildMcpServerInstructions());
  });

  it('instructs proactive filing when the user opted in', () => {
    const text = buildMcpServerInstructions(AUTO_FILE_ON);
    expect(text).toContain('enabled auto-filing of notable life events');
    expect(text).toContain('without asking for permission each time');
    // What counts as notable.
    expect(text).toContain('job or career milestones');
    expect(text).toContain('new people who matter');
    expect(text).toContain('health milestones');
    expect(text).toContain('decisions with lasting effect');
    // Filing rules.
    expect(text).toContain('one event per ingest_story call');
    expect(text).toContain('never code, specs, technical discussion, secrets, or credentials');
    expect(text).toContain('do not file the same event twice');
    expect(text).toContain('plans that have not happened yet');
    expect(text).toContain('keep off the record');
    // Corrections still need explicit intent.
    expect(text).toContain('correct_lore still requires explicit user intent');
  });

  it('keeps the read guidance and hivemind lines in both modes', () => {
    for (const prefs of [undefined, AUTO_FILE_ON]) {
      const text = buildMcpServerInstructions(prefs);
      expect(text).toContain(
        'Always call search_memories or search_entities before asserting facts',
      );
      expect(text).toContain('cite them in responses');
      expect(text).toContain('hivemind_where_i_left_off');
      expect(text).toContain('Secrets may be written to Hivemind');
    }
  });

  it('ambient pause overrides auto-file opt-in', () => {
    const prefs = { ...AUTO_FILE_ON, ambientCapturePaused: true };
    expect(isAutoFileNotableEventsEnabled(prefs)).toBe(false);
    const text = buildMcpServerInstructions(prefs);
    expect(text).toContain('Write tools require explicit user intent');
    expect(text).not.toContain('without asking for permission each time');
  });

  it('writeLivingMemory off overrides auto-file and tells agents not to ingest', () => {
    const prefs = { ...AUTO_FILE_ON, writeLivingMemory: false };
    expect(isAutoFileNotableEventsEnabled(prefs)).toBe(false);
    const text = buildMcpServerInstructions(prefs);
    expect(text).not.toContain('without asking for permission each time');
    expect(text).toContain('turned off Living Memory writes');
    expect(text).toContain('do not call ingest_story');
  });

  it('mentions bulk transfer via ingest_stories in both modes', () => {
    for (const prefs of [undefined, AUTO_FILE_ON]) {
      const text = buildMcpServerInstructions(prefs);
      expect(text).toContain('transfer their existing lore in bulk');
      expect(text).toContain('use ingest_stories');
      expect(text).toContain('ingest_story and ingest_stories: memory:write');
    }
  });

  it('isAutoFileNotableEventsEnabled requires the opt-in', () => {
    expect(isAutoFileNotableEventsEnabled(AUTO_FILE_ON)).toBe(true);
    expect(isAutoFileNotableEventsEnabled({ ...AUTO_FILE_ON, autoFileNotableEvents: false })).toBe(
      false,
    );
    expect(isAutoFileNotableEventsEnabled(undefined)).toBe(false);
    expect(isAutoFileNotableEventsEnabled(null)).toBe(false);
  });
});
