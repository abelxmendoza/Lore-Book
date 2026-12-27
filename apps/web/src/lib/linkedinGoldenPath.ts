/**
 * LinkedIn golden path for new users.
 *
 * Honest automation boundary: LinkedIn offers no consumer API/OAuth that
 * reads a member's own profile history for LoreBook, and scraping profiles
 * is a consent/ToS risk. So the automated part is everything around the
 * export: one-click deep link to request it, a copyable agent prompt that
 * guides the wait, in-browser parsing of the export .zip as-is, preview,
 * and approve-only import. The user signs into LinkedIn themselves;
 * LoreBook never asks for, types, or stores a LinkedIn password.
 */
export const LINKEDIN_EXPORT_URL =
  'https://www.linkedin.com/mypreferences/d/download-my-data';

export const LINKEDIN_GOLDEN_PATH_STEPS = [
  {
    id: 'request',
    title: 'Request your export',
    detail:
      'Open LinkedIn Settings & Privacy → Data privacy → Get a copy of your data and request the archive. You sign in yourself — LoreBook never sees your password.',
  },
  {
    id: 'wait',
    title: 'Connect an AI while it brews',
    detail:
      'LinkedIn emails the download link (often minutes, sometimes longer). Connect Claude, ChatGPT, Gemini, or Muse to LoreBook meanwhile.',
  },
  {
    id: 'drop',
    title: 'Drop the .zip as-is',
    detail:
      'No unzipping. Import Lore reads only your own profile files in your browser; connections, messages, and contact info are never read.',
  },
  {
    id: 'preview',
    title: 'Preview dated career stories',
    detail:
      'Positions, education, projects, certifications, and your own posts become dated stories. Stale profile info is flagged, not imported as fact.',
  },
  {
    id: 'approve',
    title: 'Approve what becomes lore',
    detail:
      'Nothing is imported without your approval. Duplicates merge and the Memory Review Queue guards canon.',
  },
] as const;

export const LINKEDIN_AGENT_PROMPT =
  'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then run my LinkedIn golden path: (1) guide me to request my own export myself at LinkedIn Settings & Privacy, Data privacy, Get a copy of your data — never ask for or type my LinkedIn password, and never scrape my profile; (2) while LinkedIn prepares it, help me connect you to LoreBook; (3) when the export .zip arrives, have me drop it into LoreBook Import Lore as-is, or read the export file I give you. Only my own profile becomes lore: positions, education, projects, certifications, honors, volunteering, organizations, publications, my own posts, skills, languages, and courses, as dated career stories. Never import connections, messages, invitations, recommendations about other people, email addresses, phone numbers, my street address, birth date, or license numbers, and flag stale profile info instead of importing it as fact. Preview the dated stories with me first and ingest only the ones I approve via LoreBook MCP with import:linkedin provenance. Duplicates merge and the Memory Review Queue guards canon. If the export is not ready yet, remind me to check my email and resume from the drop step.';
