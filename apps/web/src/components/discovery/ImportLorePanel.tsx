/**
 * Import your lore — bring existing lore into LoreBook in bulk.
 *
 * Paste memories exported from another AI assistant, notes, or a life-story
 * document (one memory or life event per paragraph, or a JSON array), or
 * upload a .txt / .md / .json file. Entries run through the same ingestion
 * pipeline as everything else, with import provenance; duplicates merge.
 */

import { useMemo, useRef, useState } from 'react';
import { Briefcase, CalendarDays, Camera, CheckCircle2, Clapperboard, Copy, FileText, FileUp, GitBranch, HeartPulse, Images, Import, Loader2, Mail, MessageSquare, MessagesSquare, MapPin, Music2, NotebookText, Plane, Sparkles, Ticket, Video } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { Button } from '../ui/button';
import { chatGptYearSummary, isChatGptFile, isChatGptFileName, parseChatGptHistory } from './chatgptHistoryParse';
import { isClaudeFileName, looksLikeClaudeExport, parseClaudeHistory } from './claudeHistoryParse';
import { createEmailStoryAggregator, isEmailFile, parseEmailHistory, parseMboxStream } from './emailHistoryParse';
import { extractConversationsFromZip, extractZipMembers, isConversationsMember, isMboxMember, listZipMembers, streamZipMember } from './largeZip';
import { isMemMarkdownMember, parseMemMarkdownNotes } from './memMarkdownParse';
import { trackActivation } from '../../lib/activationMetrics';
import { isLinkedInFile, isLinkedInZipMember, parseLinkedInHistory } from './linkedinHistoryParse';
import { isHealthFile, isHealthZipMember, parseHealthHistory } from './healthHistoryParse';
import { isMessagesFile, isMessagesZipMember, parseMessagesHistory } from './messagesHistoryParse';
import { isMediaFile, isMediaZipMember, parseMediaHistory } from './mediaHistoryParse';
import { isTravelFile, parseTravelHistory } from './travelHistoryParse';
import { isSocialFile, parseSocialHistory } from './socialHistoryParse';
import {
  EVENT_PLATFORMS,
  eventPlatform,
  eventPlatformForFile,
  parseEventHistory,
  type EventPlatformId,
} from './eventHistoryParse';
import { isOwnContentFile, isOwnContentZipMember, ownYearSummary, parseOwnContent } from './ownContentParse';
import { isCalendarFile, isCalendarZipMember, parseCalendarHistory } from './calendarHistoryParse';
import { isPhotosMetadataFile, isPhotosMetadataMember, looksLikePhotosZip, parsePhotosMetadata } from './photosMetadataParse';
import { isNotesFile, isNotesZipMember, looksLikeNotesZip, parseNotesDocs } from './notesDocsParse';
import { looksLikeGithubExport, parseGithubHistory } from './githubHistoryParse';
import { isMapsTimelineFile, parseMapsTimeline } from './mapsTimelineParse';
import {
  parseSpotifyPlaylistChapters,
  playlistChaptersToEntries,
} from './spotifyPlaylistChaptersParse';
import {
  chunkImportEntries,
  MAX_IMPORT_ENTRY_CHARS,
  parseImportLoreInput,
} from './importLoreParse';

type ImportCounts = { created: number; merged: number; failed: number; total: number };
type ImportResponse = { counts: ImportCounts };

export function ImportLorePanel() {
  const [raw, setRaw] = useState('');
  const [emailEntries, setEmailEntries] = useState<ReturnType<typeof parseEmailHistory>['entries'] | null>(null);
  const [emailCount, setEmailCount] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportCounts | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [socialEntries, setSocialEntries] = useState<ReturnType<typeof parseSocialHistory>['entries'] | null>(null);
  const [socialCount, setSocialCount] = useState(0);
  const [socialPlatform, setSocialPlatform] = useState('');
  const [copiedSocial, setCopiedSocial] = useState(false);
  const [mapsEntries, setMapsEntries] = useState<ReturnType<typeof parseMapsTimeline>['entries'] | null>(null);
  const [mapsCount, setMapsCount] = useState(0);
  const [copiedMaps, setCopiedMaps] = useState(false);
  const [linkedinEntries, setLinkedinEntries] = useState<ReturnType<typeof parseLinkedInHistory>['entries'] | null>(null);
  const [linkedinCount, setLinkedinCount] = useState(0);
  const [linkedinSections, setLinkedinSections] = useState<string[]>([]);
  const [memEntries, setMemEntries] = useState<ReturnType<typeof parseMemMarkdownNotes>['entries'] | null>(null);
  const [memCount, setMemCount] = useState(0);
  const [copiedMem, setCopiedMem] = useState(false);
  const memAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me rescue my Mem notes before Mem shuts down on January 15, 2027: guide me to export my notes from Mem myself (never ask for or type my Mem password), then drop the export .zip of Markdown notes into LoreBook Import Lore as-is. Each note becomes a dated story with import:mem provenance — titles and note dates preserved, undated notes stay undated, nothing invented. Preview the stories with me first and ingest only the ones I approve via LoreBook MCP. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.';
  const copyMemPrompt = async () => { try { await navigator.clipboard.writeText(memAgentPrompt); setCopiedMem(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [eventPlatformId, setEventPlatformId] = useState<EventPlatformId>('ticketmaster');
  const [eventEntries, setEventEntries] = useState<ReturnType<typeof parseEventHistory>['entries'] | null>(null);
  const [eventPast, setEventPast] = useState(0);
  const [eventUpcoming, setEventUpcoming] = useState(0);
  const [eventDuplicates, setEventDuplicates] = useState(0);
  const [eventRaw, setEventRaw] = useState('');
  const [eventMine, setEventMine] = useState(false);
  const [copiedEvents, setCopiedEvents] = useState(false);
  const selectedPlatform = eventPlatform(eventPlatformId);
  const eventAgentPrompt = `Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my ${selectedPlatform.label} events as lore. Sign-in flow: I sign in to my own ${selectedPlatform.label} account myself — never ask for, type, store, or file my password, token, or any credential; credentials are never lore, and the session lives only in that browser session. Read-only, pull my past events and upcoming tickets/RSVPs (event name, date, venue, city, group/host/calendar only — never order numbers, barcodes, seat/row, prices, payment details, guest lists, or other people's emails). Honest API limits: ${selectedPlatform.apiNote} If automated reading is blocked, stop, do not bypass bot protection or risk my account, and guide me to paste the event list into LoreBook Import Lore manually instead. Preview the dated stories with me first (past as attended/RSVP chapters, upcoming as plans, duplicates deduped) and ingest only the ones I approve via LoreBook MCP with ${selectedPlatform.source} provenance. Duplicates merge and the Memory Review Queue guards canon.`;
  const copyEventPrompt = async () => { try { await navigator.clipboard.writeText(eventAgentPrompt); setCopiedEvents(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [copiedPlanning, setCopiedPlanning] = useState(false);
  const planningLoopPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then run my event planning loop: crawl Ticketmaster/Live Nation, Eventbrite, Meetup, DICE, Partiful, Posh, Plots, and Luma, plus Instagram flyers and Facebook Events, read-only. I sign in to my own accounts myself — never ask for, type, store, or file credentials, and never bypass bot protection. Apply my rules: goth/darkwave and robotics/tech interests, in-person only (no virtual events), no UCI venues/events, no ska. Verify date, start time, venue, city, price/fees, and source link/flyer before presenting any option; label anything unverified. Lifecycle: discovered -> planned/option -> RSVP/ticketed -> attended (confirmed) / skipped / missed; multiple events the same day are fine. Present options, let me pick, track the pick as planned/RSVP/ticketed, and after the event confirm attendance with me before filing. Only attended-confirmed events become past lore stories with import:<platform> provenance; upcoming RSVP/ticketed/planned become plan stories; discovered/option/skipped/missed never become attended stories. Sync schedule: daily poll + permanent snapshot of my Luma iCal and Partiful ICS feeds (secret feed URLs are credentials, never lore); weekly discovery crawl presenting options; import confirmation emails on purchase/RSVP; confirm attendance the day after each event; monthly past-history re-import, preview first, deduped across platforms by event name + date + venue. Honest limits: no consumer my-tickets API except Luma/Partiful feeds — Ticketmaster Discovery is enrichment only, Eventbrite/Meetup are organizer/Pro, DICE/Posh/Plots are email/paste fallback, Instagram flyers are paste/share flyer OCR first + DYI export (Business Discovery prototype only), Facebook Events is DYI export only, Firecrawl is public-pages-only and there is no logged-in scraping product. Never overclaim native sync where it is fallback only.';
  const copyPlanningPrompt = async () => { try { await navigator.clipboard.writeText(planningLoopPrompt); setCopiedPlanning(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [flyerName, setFlyerName] = useState('');
  const [flyerPreview, setFlyerPreview] = useState('');
  const [copiedFlyer, setCopiedFlyer] = useState(false);
  const flyerPrompt = `Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import this event flyer${flyerName ? ` (${flyerName})` : ''} as lore. Easy setup, one-click connect: I attach/share the flyer image here or in our chat; you OCR it (event name, date, start time, venue, city, price/fees, source link), verify against the source, and preview the dated story with me before filing anything. Provenance ${selectedPlatform.id === 'facebook-events' ? 'import:facebook-events' : 'import:instagram-flyer'}; lifecycle discovered -> planned/option -> RSVP/ticketed -> attended (confirmed) / skipped / missed; only attended-confirmed becomes a past story. Firecrawl/login workflow: Firecrawl only for public pages I own or point you at (map + markdown, capped, preview first); never scrape Instagram/Facebook profiles, never use cookies or logged-in sessions as a product, and never ask for, type, store, or file my credentials — I sign in to my own accounts myself, session only. Honest limits: Instagram Business Discovery is a prototype (Standard Access; Advanced Access + Business Verification for other users), Facebook Events is DYI export only, and there is no logged-in scraping product. Dedupe against my other platforms by name + date + venue; order numbers, barcodes, seats, and prices never become lore.`;
  const copyFlyerPrompt = async () => { try { await navigator.clipboard.writeText(flyerPrompt); setCopiedFlyer(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const onFlyerFile = (file?: File | null) => {
    if (!file) return;
    setFlyerName(file.name);
    setCopiedFlyer(false);
    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => setFlyerPreview(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsDataURL(file);
    } else {
      setFlyerPreview('');
    }
  };
  const [copiedLinkedin, setCopiedLinkedin] = useState(false);
  const linkedinAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my LinkedIn profile as career lore: guide me to export my own data myself (LinkedIn Settings & Privacy, Data privacy, Get a copy of your data — never ask for or type my LinkedIn password), then drop the export .zip into LoreBook Import Lore as-is. Only my own profile becomes lore: positions, education, projects, certifications, honors, volunteering, organizations, publications, my own posts, skills, languages, and courses, as dated career stories. Never import connections, messages, invitations, recommendations about other people, email addresses, phone numbers, my street address, birth date, or license numbers, and flag stale profile info instead of importing it as fact. Preview the dated stories with me first and ingest only the ones I approve via LoreBook MCP with import:linkedin provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyLinkedinPrompt = async () => { try { await navigator.clipboard.writeText(linkedinAgentPrompt); setCopiedLinkedin(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const mapsAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my Google Maps Timeline as places attached to my eras: guide me to export it myself (Google Takeout Location History, or Maps Timeline export on my phone — never ask for my Google password, no live tracking), parse it locally, drop every Home visit and all coordinates/precise addresses, cluster the remaining places by year/era, preview the dated era stories with me first, and ingest only the ones I approve via LoreBook MCP with import:google-maps-timeline provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyMapsPrompt = async () => { try { await navigator.clipboard.writeText(mapsAgentPrompt); setCopiedMaps(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [chatgptEntries, setChatgptEntries] = useState<ReturnType<typeof parseChatGptHistory>['entries'] | null>(null);
  const [chatgptCount, setChatgptCount] = useState(0);
  const [chatgptYears, setChatgptYears] = useState<ReturnType<typeof chatGptYearSummary>>([]);
  const [chatgptSkipped, setChatgptSkipped] = useState(0);
  const [fileProgress, setFileProgress] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [copiedChatgpt, setCopiedChatgpt] = useState(false);
  const chatgptAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my ChatGPT history: guide me to export my data (ChatGPT Settings, Data controls, Export data), read only the conversations*.json files from the export zip (skip all media), use only my own messages, preview the dated stories grouped by year with me first, and ingest only the ones I approve via LoreBook MCP with import:chatgpt provenance. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.';
  const copyChatgptPrompt = async () => { try { await navigator.clipboard.writeText(chatgptAgentPrompt); setCopiedChatgpt(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [claudeEntries, setClaudeEntries] = useState<ReturnType<typeof parseClaudeHistory>['entries'] | null>(null);
  const [claudeCount, setClaudeCount] = useState(0);
  const [claudeYears, setClaudeYears] = useState<ReturnType<typeof chatGptYearSummary>>([]);
  const [claudeSkipped, setClaudeSkipped] = useState(0);
  const [copiedClaude, setCopiedClaude] = useState(false);
  const claudeAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my Claude history: guide me to export my data myself (Claude Settings, Privacy, Export data — never ask for or type my password), then drop the export .zip into LoreBook Import Lore as-is. Read only the conversations.json file (skip projects, users, and media), use only my own (human) messages, preview the dated stories grouped by year with me first, and ingest only the ones I approve via LoreBook MCP with import:claude provenance. Honest note: this importer is new and not yet tested against a real Claude export, so check the preview carefully and stop if it looks wrong. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.';
  const copyClaudePrompt = async () => { try { await navigator.clipboard.writeText(claudeAgentPrompt); setCopiedClaude(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [healthEntries, setHealthEntries] = useState<ReturnType<typeof parseHealthHistory>['entries'] | null>(null);
  const [healthSummary, setHealthSummary] = useState('');
  const [copiedHealth, setCopiedHealth] = useState(false);
  const healthAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my health history as aggregate eras only: guide me to export it myself (Apple Health: profile photo, Export All Health Data; Health Connect: Settings, Export data — never ask for or type my password), then drop export.xml / the export file into LoreBook Import Lore as-is. Only yearly aggregates become lore: workout counts by broad activity and days with recorded activity. Never import weight, heart rate, blood pressure, glucose, sleep duration, menstrual/sexual-health, lab, or medication detail, and never file raw measurements. Preview the era stories with me first and ingest only the ones I approve via LoreBook MCP with import:apple-health or import:health-connect provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyHealthPrompt = async () => { try { await navigator.clipboard.writeText(healthAgentPrompt); setCopiedHealth(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [messagesEntries, setMessagesEntries] = useState<ReturnType<typeof parseMessagesHistory>['entries'] | null>(null);
  const [messagesSummary, setMessagesSummary] = useState('');
  const [messagesOwnName, setMessagesOwnName] = useState('');
  const [copiedMessages, setCopiedMessages] = useState(false);
  const messagesAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my own messages as lore: guide me to export them myself (WhatsApp chat export .txt, Discord data package, Messenger Download Your Information, or an iMessage export file — never ask for or type my password), ask me for my exact name/handle as it appears in the export, then drop the file into LoreBook Import Lore. Only my own messages become lore, clustered by year and theme; other people\'s messages are never quoted and their names never appear in lore. Drop codes, passwords, card numbers, addresses, and anything sensitive. Preview the dated stories with me first and ingest only the ones I approve via LoreBook MCP with import:whatsapp / import:discord / import:messenger / import:imessage provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyMessagesPrompt = async () => { try { await navigator.clipboard.writeText(messagesAgentPrompt); setCopiedMessages(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [mediaEntries, setMediaEntries] = useState<ReturnType<typeof parseMediaHistory>['entries'] | null>(null);
  const [mediaSummary, setMediaSummary] = useState('');
  const [copiedMedia, setCopiedMedia] = useState(false);
  const mediaAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my YouTube and music history as taste chapters: guide me to export it myself (YouTube: Google Takeout YouTube watch-history; Apple Music / Last.fm / SoundCloud / Bandcamp: their data exports — never ask for or type my password), then drop the file into LoreBook Import Lore as-is. Items cluster by year into taste chapters naming the channels/artists that defined each year; YouTube search history is never imported, and Bandcamp prices/payment details are never read. Preview the chapters with me first and ingest only the ones I approve via LoreBook MCP with import:youtube / import:apple-music / import:lastfm / import:soundcloud / import:bandcamp provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyMediaPrompt = async () => { try { await navigator.clipboard.writeText(mediaAgentPrompt); setCopiedMedia(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [travelEntries, setTravelEntries] = useState<ReturnType<typeof parseTravelHistory>['entries'] | null>(null);
  const [travelSummary, setTravelSummary] = useState('');
  const [travelRaw, setTravelRaw] = useState('');
  const [copiedTravel, setCopiedTravel] = useState(false);
  const travelAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my trips as chapters: I will paste or drop TripIt / Airbnb / airline receipts or exports myself (never ask for or type my password, never log in as me). Only destination, dates, and broad kind (flight/stay/trip) become lore — never confirmation codes, ticket numbers, seats, prices, payment/card data, passenger or host names, or exact street addresses. Future trips are planned chapters, never attended; drop anything cancelled. Preview the trip chapters with me first and ingest only the ones I approve via LoreBook MCP with import:tripit / import:airbnb / import:travel provenance. Duplicates merge and the Memory Review Queue guards canon.';
  const copyTravelPrompt = async () => { try { await navigator.clipboard.writeText(travelAgentPrompt); setCopiedTravel(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  // Integrations slice A (Calendar / Photos metadata / Notes-Docs / GitHub)
  // shares one preview slot: same drop -> parse in browser -> preview ->
  // import flow as every other importer, one source at a time.
  type SliceSource = 'calendar' | 'photos' | 'notes' | 'github';
  const [sliceEntries, setSliceEntries] = useState<ReturnType<typeof parseCalendarHistory>['entries'] | null>(null);
  const [sliceSource, setSliceSource] = useState<SliceSource | null>(null);
  const [sliceLabel, setSliceLabel] = useState('');
  const [sliceCount, setSliceCount] = useState(0);
  const [sliceDetail, setSliceDetail] = useState('');
  const [copiedSlice, setCopiedSlice] = useState<SliceSource | null>(null);
  const [githubRaw, setGithubRaw] = useState('');
  const sliceAgentPrompts: Record<SliceSource, string> = {
    calendar: 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my calendar as dated life stories: guide me to export it myself (Google Calendar Settings, Import & export, Export — or Apple Calendar File, Export; never ask for or type my password), then drop the .ics file or Takeout .zip into LoreBook Import Lore as-is. Events cluster by month with import:calendar provenance; attendee names/emails, meeting links, dial-ins, and passcodes never become lore, cancelled events are skipped, and recurring events file once with the recurrence named. Honest note: this importer is new and not yet tested against a real Google/Apple export, so preview the stories with me first, ingest only the ones I approve via LoreBook MCP, and stop if the preview looks wrong. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.',
    photos: 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my photo history from metadata only: guide me to export it myself (Google Takeout, Google Photos — or Apple privacy export; never ask for or type my password), then drop the export .zip into LoreBook Import Lore as-is. Only the metadata .json sidecars are read in my browser; image files are never read or uploaded, there is no face recognition (people labels are dropped), and precise coordinates are dropped. Photos cluster by month with import:photos provenance. Honest note: this importer is new and not yet tested against a real Apple/Google export, so preview the stories with me first, ingest only the ones I approve via LoreBook MCP, and stop if the preview looks wrong. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.',
    notes: 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my notes and docs: guide me to export them myself (Apple Notes export, Notion Settings, Export all workspace content, an Obsidian vault folder zipped, or Google Takeout Drive/Docs — never ask for or type my password), then drop the export .zip into LoreBook Import Lore as-is. Each Markdown/text/HTML note becomes a dated story with import:notes provenance — titles and note dates preserved, undated notes stay undated, scripts and secret-shaped lines dropped, nothing invented. Honest note: this importer is new and not yet tested against real Apple Notes/Notion/Obsidian/Google Docs exports, so preview the stories with me first, ingest only the ones I approve via LoreBook MCP, and stop if the preview looks wrong. Never import codes, password resets, API keys, or secrets; duplicates merge and the Memory Review Queue guards canon.',
    github: 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my GitHub history as maker lore: read only my own repos, commits, pull requests, and issues through whatever GitHub access I have already connected for you (never ask me to paste a GitHub token anywhere — LoreBook never accepts or stores tokens, and a token is never lore), or guide me to export my account data myself (GitHub Settings, Account, Export account data) and drop/paste the metadata into LoreBook Import Lore. Repos become dated stories, commits/PRs/issues cluster by repo and month, with import:github provenance; code itself is never imported. Honest note: this importer is new and not yet tested against a real GitHub account export, so preview the stories with me first, ingest only the ones I approve via LoreBook MCP, and stop if the preview looks wrong. Never import codes, password resets, API keys, tokens, or secrets; duplicates merge and the Memory Review Queue guards canon.',
  };
  const copySlicePrompt = async (source: SliceSource) => { try { await navigator.clipboard.writeText(sliceAgentPrompts[source]); setCopiedSlice(source); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const showSlice = (source: SliceSource, label: string, count: number, detail: string, stories: ReturnType<typeof parseCalendarHistory>['entries'], emptyError: string) => {
    setSliceSource(source);
    setSliceLabel(label);
    setSliceCount(count);
    setSliceDetail(detail);
    setSliceEntries(stories);
    setEmailEntries(null);
    setSocialEntries(null);
    setMapsEntries(null);
    setLinkedinEntries(null);
    setMemEntries(null);
    setChatgptEntries(null);
    setClaudeEntries(null);
    setEventEntries(null);
    setHealthEntries(null);
    setMessagesEntries(null);
    setMediaEntries(null);
    setTravelEntries(null);
    setOwnEntries(null);
    setRaw('');
    trackActivation('activation_import_preview_ready', { source, entryCount: stories.length, noteCount: count });
    if (stories.length === 0) setError(emptyError);
  };
  const socialAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then audit the social accounts I have already connected (Instagram, Facebook, Threads, X) read-only and turn my own posts and profile history into lore fast: preview dated stories with me first, ingest only the ones I approve via LoreBook MCP with import:social provenance, and let duplicates merge and the Memory Review Queue guard canon. Privacy: my own posts only — never DMs, never other people\'s private content, no precise locations, no codes, password resets, or secrets, and flag stale/public profile info instead of importing it as fact.';
  const copySocialPrompt = async () => { try { await navigator.clipboard.writeText(socialAgentPrompt); setCopiedSocial(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [ownEntries, setOwnEntries] = useState<ReturnType<typeof parseOwnContent>['entries'] | null>(null);
  const [ownCount, setOwnCount] = useState(0);
  const [ownYears, setOwnYears] = useState<ReturnType<typeof ownYearSummary>>([]);
  const [copiedOwn, setCopiedOwn] = useState(false);
  const ownAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import content I created myself — my own X posts/threads, my own TikTok videos/captions, and my own YouTube channel videos (titles/descriptions/dates, captions/transcripts where my export has them): guide me to export my data myself (X Settings, Download an archive; TikTok Settings, Download your data; Google Takeout, YouTube — never ask for or type my passwords), then drop the export .zip/files into LoreBook Import Lore as-is. Own content only: never DMs, followers/following, likers, comments by others, saved/liked content, watch history, precise locations, codes, or secrets. Preview the dated stories by year/theme with me first and ingest only the ones I approve via LoreBook MCP with import:x / import:tiktok / import:youtube-own provenance. Importing is lore storage only — it does not grant training/replication consent (per-source opt-in, default OFF, separate; replication is not live today). Duplicates merge and the Memory Review Queue guards canon.';
  const copyOwnPrompt = async () => { try { await navigator.clipboard.writeText(ownAgentPrompt); setCopiedOwn(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [dragging, setDragging] = useState(false);
  const [playlistRaw, setPlaylistRaw] = useState('');
  const [playlistsMine, setPlaylistsMine] = useState(false);
  const [copiedPlaylists, setCopiedPlaylists] = useState(false);
  const playlistAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then turn my own Spotify playlists into life chapters fast. Fastest path: if you are a connected AI / MCP agent, or a browser agent where I log in to Spotify myself (never ask for or type my Spotify password), list only the playlists I created — exclude every playlist I merely follow and all Spotify editorial playlists. For each of my own playlists, read its public metadata where it is public (title, description, and any date range in the description) via Firecrawl/scrape of the public playlist page; for private playlists, use only the links/titles/dates I paste to you. Never invent tracks, descriptions, or dates. Preview the eras/chapters with me in chronological order first, then ingest only the ones I approve via LoreBook MCP (or /api/import/lore) with import:spotify-playlist provenance, one dated story per playlist chapter; duplicates merge and the Memory Review Queue guards canon.';
  const copyPlaylistPrompt = async () => { try { await navigator.clipboard.writeText(playlistAgentPrompt); setCopiedPlaylists(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const agentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my email history: guide me to export Gmail (Google Takeout, Mail only) or Yahoo (.mbox via Thunderbird/Apple Mail), then drop the whole .zip or .mbox into LoreBook Import Lore as-is — even if it is gigabytes, never unzip, split, or recompress it, and never ask for my password. LoreBook streams it in my browser, headers only; bodies and attachments are never decoded or uploaded. Preview the dated stories with me and ingest only the ones I approve via LoreBook MCP with import:email provenance. Never import codes, password resets, or secrets; duplicates merge and the Memory Review Queue guards canon.';
  const copyAgentPrompt = async () => { try { await navigator.clipboard.writeText(agentPrompt); setCopied(true); } catch { setError('Copy failed — select the prompt text manually.'); } };

  const parsed = useMemo(() => (raw.trim() ? parseImportLoreInput(raw) : null), [raw]);
  const playlistPreview = useMemo(
    () => (playlistRaw.trim() ? parseSpotifyPlaylistChapters(playlistRaw) : null),
    [playlistRaw],
  );
  const playlistEntries = useMemo(
    () =>
      playlistPreview
        ? playlistChaptersToEntries(playlistPreview.chapters, { createdByUser: playlistsMine })
        : [],
    [playlistPreview, playlistsMine],
  );
  const eventPreview = useMemo(
    () => (eventRaw.trim() ? parseEventHistory(eventRaw, eventPlatformId) : null),
    [eventRaw, eventPlatformId],
  );
  const eventPasteEntries = eventMine && eventPreview ? eventPreview.entries : [];
  const entries = sliceEntries ?? eventEntries ?? healthEntries ?? messagesEntries ?? mediaEntries ?? travelEntries ?? ownEntries ?? memEntries ?? linkedinEntries ?? mapsEntries ?? claudeEntries ?? chatgptEntries ?? socialEntries ?? emailEntries ?? (parsed?.ok ? parsed.entries : []);
  const tooLongCount = entries.filter((e) => e.text.length > MAX_IMPORT_ENTRY_CHARS).length;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    trackActivation('activation_import_started', {
      source: /\.zip$/i.test(file.name) ? 'zip' : /\.(md|markdown)$/i.test(file.name) ? 'markdown' : /\.json$/i.test(file.name) ? 'json' : /\.csv$/i.test(file.name) ? 'csv' : /\.mbox$/i.test(file.name) ? 'mbox' : /\.txt$/i.test(file.name) ? 'txt' : 'other',
    });
    setError(null);
    setResult(null);
    setFileProgress(null);
    const showChatGpt = (texts: string[], skippedMembers: number) => {
      const { conversations, entries: stories } = parseChatGptHistory(texts);
      setChatgptCount(conversations.length);
      setChatgptYears(chatGptYearSummary(conversations));
      setChatgptEntries(stories);
      setChatgptSkipped(skippedMembers);
      setClaudeEntries(null);
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setRaw('');
      setOwnEntries(null);
      if (stories.length === 0) setError('No dated conversations found in that ChatGPT export — only your own messages are read, codes and secrets are dropped, and the file never leaves your browser.');
    };
    const showClaude = (texts: string[], skippedMembers: number) => {
      const { conversations, entries: stories } = parseClaudeHistory(texts);
      setClaudeCount(conversations.length);
      setClaudeYears(chatGptYearSummary(conversations));
      setClaudeEntries(stories);
      setClaudeSkipped(skippedMembers);
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setChatgptEntries(null);
      setRaw('');
      setOwnEntries(null);
      trackActivation('activation_import_preview_ready', { source: 'claude', entryCount: stories.length, noteCount: conversations.length });
      if (stories.length === 0) setError('No dated conversations found in that Claude export — only your own (human) messages are read, codes and secrets are dropped, and the file never leaves your browser. Honest note: this importer is new and not yet tested against a real Claude export; if your preview is empty or wrong, nothing was imported — the format may differ from what we expect.');
    };
    const showEmail = (count: number, stories: ReturnType<typeof parseEmailHistory>['entries']) => {
      setEmailCount(count);
      setEmailEntries(stories);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setRaw('');
      setOwnEntries(null);
      if (stories.length === 0) setError('No dated life stories found in that mailbox — headers only are read, bodies never leave your browser.');
    };
    const showLinkedin = (files: Array<{ name: string; text: string }>) => {
      const { entries: stories, items, sections } = parseLinkedInHistory(files);
      setLinkedinCount(items);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setLinkedinSections(sections);
      setLinkedinEntries(stories);
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setRaw('');
      setOwnEntries(null);
      if (stories.length === 0) setError('No career stories found in that LinkedIn export — only your own profile sections (positions, education, projects, skills…) are read; connections, messages, and contact info are never touched, and the file never leaves your browser.');
    };
    const showMem = (files: Array<{ name: string; text: string }>) => {
      const { entries: stories, notes } = parseMemMarkdownNotes(files);
      setMemCount(notes);
      setMemEntries(stories);
      setEventEntries(null);
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setRaw('');
      setOwnEntries(null);
      setSliceEntries(null);
      trackActivation('activation_import_preview_ready', { source: 'mem', entryCount: stories.length, noteCount: notes });
      if (stories.length === 0) setError('No readable Markdown notes found in that export — drop the .zip of .md notes from your Mem export, or a single .md note; the file never leaves your browser.');
    };
    const showEvents = (text: string, platformId: EventPlatformId) => {
      const result = parseEventHistory(text, platformId);
      setEventPlatformId(platformId);
      setEventEntries(result.entries);
      setEventPast(result.pastCount);
      setEventUpcoming(result.upcomingCount);
      setEventDuplicates(result.duplicateCount);
      setOwnEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setSliceEntries(null);
      setRaw('');
      trackActivation('activation_import_preview_ready', { source: platformId, entryCount: result.entries.length, noteCount: result.pastCount + result.upcomingCount });
      if (result.entries.length === 0) setError(`No dated events found in that ${eventPlatform(platformId).label} list — each event needs a name and a real show date; order numbers, barcodes, prices, and seats are always dropped, and the file never leaves your browser.`);
    };
    const showOwn = (files: Array<{ name: string; text: string }>) => {
      const { items, entries: stories } = parseOwnContent(files);
      setOwnCount(items.length);
      setOwnYears(ownYearSummary(items));
      setOwnEntries(stories);
      setEventEntries(null);
      setSliceEntries(null);
      setEmailEntries(null); setSocialEntries(null); setMapsEntries(null);
      setLinkedinEntries(null); setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setChatgptEntries(null); setClaudeEntries(null); setEventEntries(null);
      setRaw('');
      trackActivation('activation_import_preview_ready', { source: 'own-content', entryCount: stories.length, noteCount: items.length });
      if (stories.length === 0) setError('No own posts/videos found in that export — only content you created is read (no DMs, followers, likers, comments by others, or watch history), codes/secrets are dropped, and the file never leaves your browser. This importer is new and not yet tested against real X/TikTok/YouTube exports; if the preview is empty or wrong, nothing was imported.');
    };
    const clearOthers = () => {
      setEmailEntries(null); setSocialEntries(null); setMapsEntries(null);
      setLinkedinEntries(null); setMemEntries(null); setChatgptEntries(null); setClaudeEntries(null);
      setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setOwnEntries(null); setEventEntries(null); setSliceEntries(null);
      setRaw('');
    };
    const showHealth = (name: string, text: string) => {
      const result = parseHealthHistory(name, text);
      clearOthers();
      setHealthEntries(result.entries);
      setHealthSummary(`${result.counted.toLocaleString()} allowlisted records/workouts became ${result.entries.length} aggregate era ${result.entries.length === 1 ? 'story' : 'stories'} (${result.provenance}); ${result.ignoredSensitive.toLocaleString()} sensitive records were ignored unread into lore.`);
      trackActivation('activation_import_preview_ready', { source: 'health', entryCount: result.entries.length, noteCount: result.counted });
      if (result.entries.length === 0) setError('No aggregate health eras found in that export — only workout counts and active days are counted, raw measurements are never imported, and the file never leaves your browser.');
    };
    const showMessages = (files: Array<{ name: string; text: string }>) => {
      const result = parseMessagesHistory(files, messagesOwnName);
      clearOthers();
      setMessagesEntries(result.entries);
      setMessagesSummary(`${result.ownMessages.toLocaleString()} of your own ${result.platform} messages became ${result.entries.length} dated ${result.entries.length === 1 ? 'story' : 'stories'} (${result.provenance}); ${result.othersExcluded.toLocaleString()} messages from other people were excluded unquoted and ${result.droppedSensitive.toLocaleString()} sensitive messages were dropped.`);
      trackActivation('activation_import_preview_ready', { source: 'messages', entryCount: result.entries.length, noteCount: result.ownMessages });
      if (result.needsOwnName) setError('No messages matched your name — type your exact name/handle as it appears in the export in the Messages card, then drop the file again. Other people\'s messages are never imported.');
      else if (result.entries.length === 0) setError('No dated stories found in that messages export — only your own messages are read, sensitive messages are dropped, and the file never leaves your browser.');
    };
    const showMedia = (files: Array<{ name: string; text: string }>) => {
      const result = parseMediaHistory(files);
      clearOthers();
      setMediaEntries(result.entries);
      setMediaSummary(`${result.items.toLocaleString()} items became ${result.entries.length} taste ${result.entries.length === 1 ? 'chapter' : 'chapters'} (${result.provenance}); search history and payment details were never read.`);
      trackActivation('activation_import_preview_ready', { source: result.source === 'youtube' ? 'youtube' : 'music', entryCount: result.entries.length, noteCount: result.items });
      if (result.entries.length === 0) setError('No taste chapters found in that file — drop a YouTube watch-history, Apple Music, Last.fm, SoundCloud, or Bandcamp export; the file never leaves your browser.');
    };
    const showTravel = (files: Array<{ name: string; text: string }>) => {
      const result = parseTravelHistory(files);
      clearOthers();
      setTravelEntries(result.entries);
      setTravelSummary(`${result.trips} trip ${result.trips === 1 ? 'chapter' : 'chapters'} previewed (${result.provenance})${result.planned > 0 ? `, including ${result.planned} planned (not yet taken)` : ''}${result.excludedUndated > 0 ? `; ${result.excludedUndated} undated fragments excluded` : ''}. Codes, prices, payment, and exact addresses were never read.`);
      trackActivation('activation_import_preview_ready', { source: 'travel', entryCount: result.entries.length, noteCount: result.trips });
      if (result.entries.length === 0) setError('No dated trips found — paste a TripIt/Airbnb/airline receipt with a destination and dates, or drop the export file. Nothing was imported.');
    };
    // Stream a mailbox (plain .mbox, or .mbox members inside a Takeout zip)
    // headers-only: bodies/attachments are scanned past, never decoded,
    // retained, or uploaded — so a multi-GB archive needs no unzipping,
    // splitting, or recompressing first.
    const streamMailbox = async (streams: Array<{ name: string; stream: ReadableStream<Uint8Array> }>) => {
      const aggregator = createEmailStoryAggregator('import:email');
      let messages = 0;
      let lastShown = 0;
      for (const { name, stream } of streams) {
        const result = await parseMboxStream(stream, {
          aggregator,
          onProgress: ({ bytesScanned, messages: seen }) => {
            const now = Date.now();
            if (now - lastShown < 250) return;
            lastShown = now;
            setFileProgress(`Streaming ${name} — ${(bytesScanned / 1e6).toFixed(0)} MB scanned, ${(messages + seen).toLocaleString()} messages, headers only…`);
          },
        });
        messages += result.messages;
      }
      setFileProgress(`Scanned ${messages.toLocaleString()} messages headers-only — bodies and attachments were never decoded or uploaded.`);
      showEmail(aggregator.kept, aggregator.entries());
    };
    try {
      // Huge export zip: read its directory first (largeZip) — never
      // file.text() the whole archive. A Takeout mailbox streams
      // headers-only; a ChatGPT export reads only conversations*.json and
      // skips media without reading it at all.
      if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
        setFileProgress(`Reading the directory of ${file.name} (${(file.size / 1e9).toFixed(2)} GB)…`);
        const members = await listZipMembers(file);
        // Own-content export zip (X archive / TikTok data / YouTube
        // Takeout): extract only allowlisted own-content members; DMs,
        // followers, likers, comments, watch history, media skipped unread.
        if (members.some((m) => isOwnContentZipMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isOwnContentZipMember(m.name));
          setFileProgress(`Read ${extracted.length} own-content file${extracted.length === 1 ? '' : 's'} (${extracted.map((n) => n.split('/').pop()).join(', ')}); skipped ${skippedMembers} other files unread.`);
          showOwn(extracted.map((name, i) => ({ name, text: texts[i] })));
          return;
        }
        if (members.some((m) => isHealthZipMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isHealthZipMember(m.name));
          setFileProgress(`Read ${extracted.length} health export file; skipped ${skippedMembers} other files unread. Aggregates only — raw measurements never become lore.`);
          showHealth(extracted[0] ?? 'export.xml', texts[0] ?? '');
          return;
        }
        if (members.some((m) => isMessagesZipMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isMessagesZipMember(m.name));
          setFileProgress(`Read ${extracted.length} message file${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files (media etc.) unread.`);
          showMessages(extracted.map((name, i) => ({ name, text: texts[i] })));
          return;
        }
        if (members.some((m) => isMediaZipMember(m.name)) && !members.some((m) => isMboxMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isMediaZipMember(m.name));
          setFileProgress(`Read ${extracted.length} history file${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files unread.`);
          showMedia(extracted.map((name, i) => ({ name, text: texts[i] })));
          return;
        }
        // LinkedIn export zip: extract only allowlisted own-profile career
        // CSVs; connections/messages/contact files are skipped unread.
        if (members.some((m) => isLinkedInZipMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isLinkedInZipMember(m.name));
          setFileProgress(`Read ${extracted.length} LinkedIn profile file${extracted.length === 1 ? '' : 's'} (${extracted.map((n) => n.split('/').pop()).join(', ')}); skipped ${skippedMembers} other files — connections, messages, and contact info were never read.`);
          showLinkedin(extracted.map((name, i) => ({ name, text: texts[i] })));
          return;
        }
        const mailboxMembers = members.filter((m) => isMboxMember(m.name));
        if (mailboxMembers.length > 0) {
          const streams = [];
          for (const member of mailboxMembers) {
            streams.push({ name: member.name.split('/').pop() ?? member.name, stream: await streamZipMember(file, member) });
          }
          await streamMailbox(streams);
          return;
        }
        // Calendar export zip (Google Takeout Calendar): read only .ics
        // members; everything else is skipped unread.
        if (members.some((m) => isCalendarZipMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isCalendarZipMember(m.name));
          const { entries: stories, events, skippedCancelled } = parseCalendarHistory(extracted.map((name, i) => ({ name, text: texts[i] })));
          setFileProgress(`Read ${extracted.length} calendar file${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files unread.`);
          showSlice('calendar', 'calendar events', events.length, `Attendee names/emails, meeting links, and passcodes were dropped${skippedCancelled > 0 ? `, and ${skippedCancelled} cancelled event${skippedCancelled === 1 ? '' : 's'} skipped` : ''}.`, stories, 'No dated events found in that calendar export — cancelled events, attendee details, and meeting links are always dropped, and the file never leaves your browser. Honest note: this importer is new and not yet tested against a real Google/Apple export; if your preview is empty or wrong, nothing was imported.');
          return;
        }
        // Photos export zip (Google Takeout): read only metadata .json
        // sidecars — image/video members are skipped without being read.
        if (looksLikePhotosZip(members.map((m) => m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isPhotosMetadataMember(m.name));
          const { entries: stories, photos } = parsePhotosMetadata(extracted.map((name, i) => ({ name, text: texts[i] })));
          setFileProgress(`Read ${extracted.length} photo metadata file${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files (media included) unread.`);
          showSlice('photos', 'photos', photos.length, 'Metadata only — no image was read, no face recognition, people labels and precise coordinates dropped.', stories, 'No dated photo metadata found in that export — only metadata .json sidecars are read, images are never touched, and the file never leaves your browser. Honest note: this importer is new and not yet tested against a real Apple/Google export; if your preview is empty or wrong, nothing was imported.');
          return;
        }
        // Notes/Docs export zip (Notion / Obsidian / Apple Notes / Google
        // Docs): read only .md/.txt/.html members; attachments and app
        // config are skipped unread. A plain Markdown zip stays with Mem.
        if (looksLikeNotesZip(members.map((m) => m.name)) && !members.some((m) => isConversationsMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isNotesZipMember(m.name));
          const { entries: stories, notes, dated } = parseNotesDocs(extracted.map((name, i) => ({ name, text: texts[i] })));
          setFileProgress(`Read ${extracted.length} note/doc file${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files unread.`);
          showSlice('notes', 'notes/docs', notes, `${dated} dated, ${notes - dated} undated (kept undated — nothing invented); scripts and secret-shaped lines dropped.`, stories, 'No readable notes/docs found in that export — drop the .zip from Apple Notes, Notion, Obsidian, or Google Docs as-is; the file never leaves your browser. Honest note: this importer is new and not yet tested against real exports from those apps; if your preview is empty or wrong, nothing was imported.');
          return;
        }
        // Mem / Markdown-notes export zip: one .md note per file. Extract
        // only the notes; anything else in the archive is skipped unread.
        // A ChatGPT zip (conversations*.json present) keeps its own path.
        if (members.some((m) => isMemMarkdownMember(m.name)) && !members.some((m) => isConversationsMember(m.name))) {
          const { texts, extracted, skippedMembers } = await extractZipMembers(file, (m) => isMemMarkdownMember(m.name));
          setFileProgress(`Read ${extracted.length} Markdown note${extracted.length === 1 ? '' : 's'}; skipped ${skippedMembers} other files unread.`);
          showMem(extracted.map((name, i) => ({ name, text: texts[i] })));
          return;
        }
        const { texts, skippedMembers, totalMembers } = await extractConversationsFromZip(file, (progress) => {
          setFileProgress(progress.phase === 'directory'
            ? `Found ${progress.total} files in the zip — reading only conversations, skipping media…`
            : `Reading ${progress.member} (${progress.done + 1} of ${progress.total} conversation files)…`);
        });
        setFileProgress(`Read ${texts.length} conversation file${texts.length === 1 ? '' : 's'}; skipped ${skippedMembers} of ${totalMembers} files (media etc.) without reading them.`);
        // Claude and ChatGPT exports both ship conversations.json — sniff
        // the content (chat_messages/sender vs mapping/create_time).
        if (texts.some((t) => looksLikeClaudeExport(t))) showClaude(texts, skippedMembers);
        else showChatGpt(texts, skippedMembers);
        return;
      }
      if (/\.mbox$/i.test(file.name)) {
        await streamMailbox([{ name: file.name, stream: file.stream() }]);
        return;
      }
      const text = await file.text();
      if (isHealthFile(file.name, text)) { showHealth(file.name, text); return; }
      if (isMessagesFile(file.name, text)) { showMessages([{ name: file.name, text }]); return; }
      if (isMediaFile(file.name, text)) { showMedia([{ name: file.name, text }]); return; }
      if (isTravelFile(file.name, text)) { showTravel([{ name: file.name, text }]); return; }
      if (isCalendarFile(file.name, text)) {
        const { entries: stories, events, skippedCancelled } = parseCalendarHistory([{ name: file.name, text }]);
        showSlice('calendar', 'calendar events', events.length, `Attendee names/emails, meeting links, and passcodes were dropped${skippedCancelled > 0 ? `, and ${skippedCancelled} cancelled event${skippedCancelled === 1 ? '' : 's'} skipped` : ''}.`, stories, 'No dated events found in that .ics file — cancelled events, attendee details, and meeting links are always dropped, and the file never leaves your browser.');
        return;
      }
      if (isPhotosMetadataFile(file.name, text)) {
        const { entries: stories, photos } = parsePhotosMetadata([{ name: file.name, text }]);
        showSlice('photos', 'photos', photos.length, 'Metadata only — no image was read, no face recognition, people labels and precise coordinates dropped.', stories, 'No dated photo metadata found in that file — only metadata JSON is read and it never leaves your browser.');
        return;
      }
      if (looksLikeGithubExport(file.name, text)) {
        const { entries: stories, items, droppedSecrets } = parseGithubHistory(text);
        showSlice('github', 'GitHub items', items.length, `Repo/commit/PR metadata only — no code, and no token is ever accepted or stored${droppedSecrets > 0 ? ` (${droppedSecrets} secret-shaped item${droppedSecrets === 1 ? '' : 's'} dropped)` : ''}.`, stories, 'No repos/commits/PRs found in that GitHub export — paste a repo list or drop the account-export JSON; never paste a token.');
        return;
      }
      if (isNotesFile(file.name) && (!/\.txt$/i.test(file.name) || /note|notion|obsidian|journal/i.test(file.name))) {
        const { entries: stories, notes, dated } = parseNotesDocs([{ name: file.name, text }]);
        showSlice('notes', 'notes/docs', notes, `${dated} dated, ${notes - dated} undated (kept undated — nothing invented); scripts and secret-shaped lines dropped.`, stories, 'No readable note/doc found in that file — .md, .txt, and .html exports work; the file never leaves your browser.');
        return;
      }
      if (/\.(md|markdown)$/i.test(file.name) && (/^---\r?\n/.test(text) || /^\s*#\s+/.test(text))) {
        showMem([{ name: file.name, text }]);
        return;
      }
      if (isLinkedInFile(file.name, text)) {
        showLinkedin([{ name: file.name, text }]);
        return;
      }
      const filePlatform = eventPlatformForFile(file.name, text);
      if (filePlatform) {
        showEvents(text, filePlatform);
        return;
      }
      if (isClaudeFileName(file.name) || looksLikeClaudeExport(text)) {
        showClaude([text], 0);
        return;
      }
      if (isChatGptFileName(file.name) || isChatGptFile(file.name, text)) {
        showChatGpt([text], 0);
        return;
      }
      if (isMapsTimelineFile(file.name, text)) {
        const { visits, entries: stories } = parseMapsTimeline(text);
        setMapsCount(visits.length);
        setMapsEntries(stories); setOwnEntries(null);
        setLinkedinEntries(null);
        setMemEntries(null);
      setEventEntries(null);
        setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
        setEmailEntries(null);
        setSocialEntries(null);
        setChatgptEntries(null);
      setClaudeEntries(null);
        setRaw('');
        if (stories.length === 0) setError('No named places found in that Timeline file — Home visits and coordinates are always dropped, and the file never leaves your browser.');
        return;
      }
      if (isOwnContentFile(file.name, text)) {
        showOwn([{ name: file.name, text }]);
        return;
      }
      if (isSocialFile(file.name, text)) {
        const { platform, posts, entries: stories } = parseSocialHistory(file.name, text);
        setSocialPlatform(platform);
        setSocialCount(posts.length);
        setSocialEntries(stories); setOwnEntries(null);
        setMapsEntries(null);
        setLinkedinEntries(null);
        setMemEntries(null);
      setEventEntries(null);
        setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
        setEmailEntries(null);
        setChatgptEntries(null);
      setClaudeEntries(null);
        setRaw('');
        if (stories.length === 0) setError('No dated posts found in that social export — your own posts only are read, DMs and locations are dropped, and the file never leaves your browser.');
        return;
      }
      if (isEmailFile(file.name, text)) {
        const { headers, entries: stories } = parseEmailHistory(text, 'import:email');
        showEmail(headers.length, stories);
        return;
      }
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setRaw(text);
    } catch (err) {
      setFileProgress(null);
      setError(err instanceof Error ? err.message : 'Could not read that file. Try pasting its contents instead.');
    }
  };

  const runImport = async (entriesToImport = entries) => {
    if (entriesToImport.length === 0) return;
    setImporting(true);
    setError(null);
    setResult(null);
    const totals: ImportCounts = { created: 0, merged: 0, failed: 0, total: 0 };
    try {
      const chunks = chunkImportEntries(entriesToImport);
      for (const [index, chunk] of chunks.entries()) {
        setImportProgress(`Importing chunk ${index + 1} of ${chunks.length} (${chunk.length} entries)…`);
        const data = await fetchJson<ImportResponse>('/api/import/lore', {
          method: 'POST',
          body: JSON.stringify({ entries: chunk }),
        }, { timeoutMs: 120_000 });
        totals.created += data.counts.created;
        totals.merged += data.counts.merged;
        totals.failed += data.counts.failed;
        totals.total += data.counts.total;
        setResult({ ...totals });
      }
      trackActivation('activation_import_completed', { entryCount: totals.total, createdCount: totals.created, mergedCount: totals.merged, failedCount: totals.failed });
      setRaw('');
      setEmailEntries(null);
      setSocialEntries(null);
      setMapsEntries(null);
      setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
      setSliceEntries(null);
      setChatgptEntries(null);
      setClaudeEntries(null);
      setEventRaw('');
      setEventMine(false);
      setOwnEntries(null);
      setPlaylistRaw('');
      setPlaylistsMine(false);
      setGithubRaw('');
      setFileProgress(null);
    } catch (err) {
      trackActivation('activation_import_failed', { entryCount: entriesToImport.length });
      setError(
        err instanceof Error
          ? err.message
          : 'Import failed partway — entries already imported stay imported; re-running is safe (duplicates merge).',
      );
      if (totals.total > 0) setResult({ ...totals });
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const sliceSections: Array<{
    source: SliceSource;
    icon: typeof CalendarDays;
    title: string;
    border: string;
    bg: string;
    iconClass: string;
    linkClass: string;
    body: string;
    steps: string[];
    promptLabel: string;
  }> = [
    {
      source: 'calendar',
      icon: CalendarDays,
      title: 'Your calendar is your life history',
      border: 'border-cyan-400/30',
      bg: 'bg-cyan-400/[0.06]',
      iconClass: 'text-cyan-300',
      linkClass: 'text-cyan-300',
      body: 'First days, trips, appointments, seasons of work — already dated. Drop a Google Calendar or Apple Calendar .ics export and events cluster by month into dated stories, parsed right in your browser with import:calendar provenance. Attendee names and emails, meeting links, dial-ins, and passcodes never become lore; cancelled events are skipped and recurring events file once with the recurrence named.',
      steps: [
        'Export: Google Calendar Settings → Import & export → Export, or Apple Calendar File → Export. No password is ever typed into LoreBook.',
        'Drop the .ics file (or the Takeout .zip as-is) here or choose a file below.',
        'Review the dated stories by month, then Import. Duplicates merge; the review queue guards canon.',
      ],
      promptLabel: 'Copy Calendar agent prompt',
    },
    {
      source: 'photos',
      icon: Images,
      title: 'Your photos know the dates — metadata only',
      border: 'border-fuchsia-400/30',
      bg: 'bg-fuchsia-400/[0.06]',
      iconClass: 'text-fuchsia-300',
      linkClass: 'text-fuchsia-300',
      body: 'Your photo library is a dated record of your life, and LoreBook only needs the metadata. Drop a Google Takeout (Google Photos) or Apple export .zip as-is: only the metadata .json sidecars are read in your browser — image files are never read or uploaded. No face recognition, ever: people labels are dropped, and precise coordinates are dropped too. Photos cluster by month with import:photos provenance.',
      steps: [
        'Export: Google Takeout → Google Photos, or an Apple privacy export. No password is ever typed into LoreBook.',
        'Drop the whole export .zip here as-is (media is skipped unread) or choose a metadata .json file below.',
        'Review the photos-by-month stories, then Import. Duplicates merge; the review queue guards canon.',
      ],
      promptLabel: 'Copy Photos metadata agent prompt',
    },
    {
      source: 'notes',
      icon: NotebookText,
      title: 'Your notes and docs are chapters',
      border: 'border-lime-400/30',
      bg: 'bg-lime-400/[0.06]',
      iconClass: 'text-lime-300',
      linkClass: 'text-lime-300',
      body: 'Apple Notes, Notion, Obsidian, Google Docs — years of thinking, already written. Drop the export .zip as-is and each Markdown, text, or HTML note becomes a dated story with import:notes provenance: titles and note dates preserved, undated notes stay undated, nothing invented. Attachments and app config are skipped unread; scripts and secret-shaped lines are dropped.',
      steps: [
        'Export: Apple Notes export, Notion Settings → Export all workspace content, your Obsidian vault folder zipped, or Google Takeout (Drive/Docs). No password is ever typed into LoreBook.',
        'Drop the export .zip here as-is, or choose a single .md / .txt / .html note below. (A plain Markdown-notes zip routes to the Mem importer above — same note-per-file shape.)',
        'Review the dated stories, then Import. Duplicates merge; the review queue guards canon.',
      ],
      promptLabel: 'Copy Notes/Docs agent prompt',
    },
    {
      source: 'github',
      icon: GitBranch,
      title: 'Your GitHub is your maker history',
      border: 'border-zinc-400/30',
      bg: 'bg-zinc-400/[0.06]',
      iconClass: 'text-zinc-200',
      linkClass: 'text-zinc-200',
      body: 'Repos you started, commits you shipped, PRs you merged — a dated record of what you built. Paste a repo/commit list below or drop your GitHub account-export JSON, and it becomes dated stories with import:github provenance, parsed right in your browser. Metadata only, never code — and no token, ever: LoreBook never asks for, accepts, or stores a GitHub token.',
      steps: [
        'Export: GitHub Settings → Account → Export account data, or just paste your repo links / owner/repo lines / git log lines below. Never paste a token.',
        'Drop the export .json here, choose a file below, or paste and tap Preview.',
        'Review the dated stories, then Import. Duplicates merge; the review queue guards canon.',
      ],
      promptLabel: 'Copy GitHub agent prompt',
    },
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-6 text-white">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-amber-300/90">
          <Import className="h-5 w-5" />
          <span className="text-xs font-semibold uppercase tracking-[0.14em]">Import your lore</span>
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">Bring your lore with you</h2>
        <p className="text-sm leading-relaxed text-white/60">
          Bring your lore from another AI or your notes and paste it here — one memory or life
          event per paragraph works best. A JSON array works too, and so does uploading a .txt,
          .md, or .json file. LoreBook files each entry into your life graph with its source
          recorded; anything it already knows merges instead of duplicating.
        </p>
      </header>



      <section aria-label="Import Spotify playlist chapters" className="space-y-4 rounded-2xl border border-green-400/40 bg-green-400/[0.07] p-5">
        <div className="flex items-center gap-2"><Music2 className="h-5 w-5 text-green-300" /><h3 className="text-lg font-semibold">Your playlists are chapters</h3></div>
        <p className="text-sm text-white/65">Made a playlist for every era — a year, a city, a job, a person? Each playlist <em>you created</em> is a dated chapter of your life. Three fast ways in; all of them preview your chapters in chronological order, import only what you approve, and merge duplicates. Followed and Spotify editorial playlists always stay out — only your own chapters become lore.</p>
        <div className="rounded-xl border border-green-400/30 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-green-300" /> 1 · Fastest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI. It lists only playlists you created (you log in yourself if it uses a browser — never share your Spotify password), reads public playlist titles/descriptions/date ranges where they are public, previews your eras with you, and imports the approved chapters via LoreBook MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={() => void copyPlaylistPrompt()}><Copy className="h-4 w-4" />{copiedPlaylists ? 'Copied ✓' : 'Copy playlist chapters agent prompt'}</Button>
        </div>
        <p className="text-sm font-medium text-white/80">2 · Paste your playlist links</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>In Spotify, open a playlist you made → Share → Copy link. Repeat for each era.</li>
          <li>Paste one link per line below. Add the title and date range when you know them — check the playlist description, it often has the dates: <span className="text-green-200/90">2019–2021 | Night drives | https://open.spotify.com/playlist/…</span></li>
          <li>Preview your chapters in order, tick that you created them, then Import.</li>
        </ol>
        <label htmlFor="import-playlist-chapters" className="block text-sm font-medium text-white/80">Your playlist links, one per line</label>
        <textarea
          id="import-playlist-chapters"
          value={playlistRaw}
          onChange={(event) => { setPlaylistRaw(event.target.value); setResult(null); }}
          rows={5}
          placeholder={'2019–2021 | Night drives | https://open.spotify.com/playlist/…\n2023 | Blue Screen | https://open.spotify.com/playlist/…'}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-green-400/50 focus:outline-none"
        />
        {playlistPreview && playlistPreview.chapters.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 px-4 py-3">
            <p className="text-xs text-white/60">
              {playlistPreview.chapters.length} {playlistPreview.chapters.length === 1 ? 'chapter' : 'chapters'} previewed in chronological order
              {playlistPreview.duplicateCount > 0 ? `; ${playlistPreview.duplicateCount} duplicate ${playlistPreview.duplicateCount === 1 ? 'link' : 'links'} merged` : ''}.
              Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-48 space-y-1 overflow-auto text-xs text-white/60">
              {playlistPreview.chapters.map((chapter) => (
                <li key={chapter.id}>
                  <span className="text-green-200/90">{chapter.rangeLabel}</span> — {chapter.title}{' '}
                  <a className="text-white/40 underline" href={chapter.url} target="_blank" rel="noreferrer">playlist</a>
                  {!chapter.start && <span className="text-white/40"> (add a year or range to date this chapter)</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {playlistPreview && playlistPreview.rejected.length > 0 && (
          <ul className="space-y-1 text-xs text-red-300/90">
            {playlistPreview.rejected.map((rejected, index) => (
              <li key={`${index}-${rejected.line}`}>Skipped “{rejected.line}” — {rejected.reason}</li>
            ))}
          </ul>
        )}
        <label className="flex items-start gap-2 text-sm text-white/75">
          <input
            type="checkbox"
            checked={playlistsMine}
            onChange={(event) => setPlaylistsMine(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-green-400"
          />
          <span>I created these playlists. They are my own chapters — not playlists I follow and not Spotify editorial playlists.</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void runImport(playlistEntries)}
            disabled={importing || playlistEntries.length === 0}
            className="gap-2"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Music2 className="h-4 w-4" />}
            {importing
              ? 'Importing…'
              : playlistPreview && playlistPreview.chapters.length > 0 && !playlistsMine
                ? 'Tick “I created these” to import'
                : playlistEntries.length > 0
                  ? `Import ${playlistEntries.length} ${playlistEntries.length === 1 ? 'chapter' : 'chapters'}`
                  : 'Import chapters'}
          </Button>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="text-sm font-medium">3 · Manual, one chapter at a time</p>
          <p className="mt-1 text-xs text-white/55">No links handy? Type each era yourself in the box above as you remember it (date range, title, link), or attach a playlist to an existing era/story from its card in Life Eras / Story Chapters. One honest chapter beats a guessed timeline — you can always add more later, and duplicates merge.</p>
        </div>
      </section>

      <section aria-label="Import ChatGPT history" className="space-y-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><MessageSquare className="h-5 w-5 text-emerald-300" /><h3 className="text-lg font-semibold">Your ChatGPT history is your life history</h3></div>
        <p className="text-sm text-white/65">Fast, easy, private — even if the export is gigabytes: drop the whole .zip as-is and only the conversations files are read, right in your browser. Images and other media are skipped without being read, only your own messages become lore, and codes/secrets are dropped. Preview every story before importing.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: in ChatGPT, Settings → Data controls → Export data, then download the .zip from the email it sends you.</li>
          <li>Drop the huge .zip here{dragging ? ' — release to preview!' : ''} (no need to unzip) or <button type="button" className="text-emerald-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button> — a conversations.json works too.</li>
          <li>Review the dated stories by year below, then Import. Duplicates merge; review queue guards canon.</li>
        </ol>
        {fileProgress && <p aria-live="polite" className="flex items-center gap-2 text-xs text-emerald-200/90"><Loader2 className="h-3.5 w-3.5 animate-spin" />{fileProgress}</p>}
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-emerald-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI once, paste this prompt, and your agent guides the export and imports approved stories via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyChatgptPrompt()}><Copy className="h-4 w-4" />{copiedChatgpt ? 'Copied ✓' : 'Copy ChatGPT agent prompt'}</Button>
        </div>
      </section>


      <section aria-label="Import Claude history" className="space-y-4 rounded-2xl border border-orange-400/30 bg-orange-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><MessageSquare className="h-5 w-5 text-orange-300" /><h3 className="text-lg font-semibold">Your Claude history is your life history too</h3></div>
        <p className="text-sm text-white/65">Same pattern as ChatGPT: drop the whole export .zip as-is and only conversations.json is read, right in your browser — projects, users, and media are skipped without being read. Only your own (human) messages become lore; assistant replies, codes, and secrets are dropped. Preview every dated story before importing, with <strong className="text-white/85">import:claude</strong> provenance.</p>
        <p className="rounded-xl border border-orange-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-orange-100/90"><strong>Honest note:</strong> this importer is new and not yet tested against a real Claude export — it is built from the documented export format and synthetic fixtures. Check the preview carefully; if it is empty or looks wrong, do not import — nothing is filed until you approve the preview.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: in Claude, Settings → Privacy → Export data, then download the .zip it sends you. No password is ever typed into LoreBook.</li>
          <li>Drop the .zip here{dragging ? ' — release to preview!' : ''} (no need to unzip) or <button type="button" className="text-orange-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button> — a conversations.json works too.</li>
          <li>Review the dated stories by year below, then Import. Duplicates merge; review queue guards canon.</li>
        </ol>
        {fileProgress && <p aria-live="polite" className="flex items-center gap-2 text-xs text-orange-200/90"><Loader2 className="h-3.5 w-3.5 animate-spin" />{fileProgress}</p>}
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-orange-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI once, paste this prompt, and your agent guides the export and imports approved stories via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyClaudePrompt()}><Copy className="h-4 w-4" />{copiedClaude ? 'Copied ✓' : 'Copy Claude agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import email history" className="space-y-4 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Mail className="h-5 w-5 text-amber-300" /><h3 className="text-lg font-semibold">Your inbox is your life history</h3></div>
        <p className="text-sm text-white/65"><strong className="text-white/85">Big file? That is normal — do not unzip, split, or shrink it.</strong> Drop the whole export here exactly as you downloaded it, even if it is several gigabytes.</p>
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white/70">
          <p><strong className="text-white/85">What LoreBook does:</strong> it reads your file slowly, piece by piece, right in this browser tab — like flipping through an inbox without loading it all at once. It only looks at who sent each email, when, and the subject line, then groups those into dated stories by year (school, work, travel, purchases…).</p>
          <p><strong className="text-white/85">Why:</strong> your inbox already knows when you joined things, started jobs, traveled, and moved through life. Those dates fill in your timeline and eras automatically.</p>
          <p><strong className="text-white/85">Privacy:</strong> the file never leaves your computer and is never uploaded. Email bodies and attachments are not opened or read. Verification codes and password resets are thrown away. Nothing is saved until you review the preview stories below and tap Import.</p>
        </div>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export your mail: <a className="text-amber-300 underline" href="https://takeout.google.com/settings/takeout/custom/mail" target="_blank" rel="noreferrer">Gmail — Google Takeout (Mail only)</a>, or Yahoo via Thunderbird/Apple Mail (.mbox). No password is ever typed into LoreBook.</li>
          <li>Drop the downloaded .zip (or .mbox/.eml) here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-amber-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>. Leave it zipped — LoreBook handles the size.</li>
          <li>Wait while it scans — a few gigabytes can take a few minutes. Keep this tab open; progress shows below.</li>
          <li>Review the dated stories, then tap Import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        {fileProgress && <p aria-live="polite" className="flex items-center gap-2 text-xs text-amber-200/90"><Loader2 className="h-3.5 w-3.5 animate-spin" />{fileProgress}</p>}
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-amber-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI once, paste this prompt, and your agent guides the export and imports approved stories via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyAgentPrompt()}><Copy className="h-4 w-4" />{copied ? 'Copied ✓' : 'Copy agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import Google Maps Timeline places" className="space-y-4 rounded-2xl border border-sky-400/30 bg-sky-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><MapPin className="h-5 w-5 text-sky-300" /><h3 className="text-lg font-semibold">Places belong to eras too</h3></div>
        <p className="text-sm text-white/65">Your Google Maps Timeline knows where each era happened. Drop the export file and LoreBook attaches the places to your years — parsed right in your browser, no Google sign-in, no live tracking. <strong className="text-white/85">No precise home, ever:</strong> Home visits are dropped, coordinates are never read into lore, and addresses are generalized to city/region before preview.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: <a className="text-sky-300 underline" href="https://takeout.google.com/settings/takeout/custom/location_history" target="_blank" rel="noreferrer">Google Takeout — Location History</a>, or export Timeline from Google Maps on your phone (Timeline.json).</li>
          <li>Drop the Timeline .json here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-sky-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>. The raw file never leaves your browser.</li>
          <li>Review the places-by-era stories below, then Import. Duplicates merge; review queue guards canon.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-sky-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, drops Home/coordinates, previews places by era, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyMapsPrompt()}><Copy className="h-4 w-4" />{copiedMaps ? 'Copied ✓' : 'Copy Maps Timeline agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import social history" className="space-y-4 rounded-2xl border border-violet-400/30 bg-violet-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Camera className="h-5 w-5 text-violet-300" /><h3 className="text-lg font-semibold">Your socials are your life history too</h3></div>
        <p className="text-sm text-white/65">Fast, easy, private: your own posts only — no DMs, no other people's private content, no precise locations, no password. Preview every story before importing; duplicates merge and the review queue guards canon.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Fastest: let your connected AI audit Instagram / Facebook / Threads / X read-only (prompt below) — no export wait.</li>
          <li>Or export: <a className="text-violet-300 underline" href="https://accountscenter.meta.com/info_and_permissions/dyi/" target="_blank" rel="noreferrer">Instagram/Facebook/Threads — Download your information</a> or your X archive, then drop the posts .json here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-violet-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>.</li>
          <li>Review the dated stories below, then Import. Stale or public profile info gets flagged, not imported as fact.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-violet-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI and socials once, paste this prompt, and your agent audits read-only, previews stories with you, and imports approved ones via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copySocialPrompt()}><Copy className="h-4 w-4" />{copiedSocial ? 'Copied ✓' : 'Copy social agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import LinkedIn career history" className="space-y-4 rounded-2xl border border-blue-400/30 bg-blue-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Briefcase className="h-5 w-5 text-blue-300" /><h3 className="text-lg font-semibold">Your LinkedIn is your career history</h3></div>
        <p className="text-sm text-white/65">Jobs, education, projects, certifications, and skills — already dated, already in order. Drop your LinkedIn export and LoreBook turns your own profile into dated career stories that land in the right years and eras, parsed right in your browser. <strong className="text-white/85">Your profile only:</strong> connections, messages, invitations, recommendations about other people, email addresses, phone numbers, street address, and birth date are never read.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: in LinkedIn, Settings &amp; Privacy → Data privacy → Get a copy of your data, then download the .zip it emails you. No password is ever typed into LoreBook.</li>
          <li>Drop the whole export .zip here{dragging ? ' — release to preview!' : ''} as-is (no need to unzip) or <button type="button" className="text-blue-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button> — a single Positions.csv / Education.csv works too.</li>
          <li>Review the dated career stories below, then Import. Duplicates merge; the review queue guards canon, and stale profile info can be corrected instead of becoming fact.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-blue-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, previews your career stories, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyLinkedinPrompt()}><Copy className="h-4 w-4" />{copiedLinkedin ? 'Copied ✓' : 'Copy LinkedIn agent prompt'}</Button>
        </div>
      </section>


      <section aria-label="Import health history" className="space-y-4 rounded-2xl border border-red-400/30 bg-red-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><HeartPulse className="h-5 w-5 text-red-300" /><h3 className="text-lg font-semibold">Your health eras, in aggregate only</h3></div>
        <p className="text-sm text-white/65">Apple Health and Health Connect know which years you were running, lifting, or just moving. Drop the export and LoreBook files <strong className="text-white/85">one aggregate story per year</strong> — workout counts by broad activity and days with recorded activity, parsed right in your browser. <strong className="text-white/85">No raw sensitive detail, ever:</strong> weight, heart rate, blood pressure, glucose, sleep duration, menstrual/sexual-health, labs, and medication are ignored and never become lore.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: Apple Health → your profile photo → Export All Health Data (export.zip), or Health Connect → Settings → Export data. No password is ever typed into LoreBook.</li>
          <li>Drop the export .zip / export.xml / Health Connect .json here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-red-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>.</li>
          <li>Review the aggregate era stories below, then Import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        <p className="rounded-xl border border-red-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-red-100/90"><strong>Honest note:</strong> this importer is new and not yet tested against a real Apple Health / Health Connect export — check the preview carefully; nothing is filed until you approve it.</p>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-red-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, keeps it aggregate-only, previews eras, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyHealthPrompt()}><Copy className="h-4 w-4" />{copiedHealth ? 'Copied ✓' : 'Copy health agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import messages history" className="space-y-4 rounded-2xl border border-teal-400/30 bg-teal-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><MessagesSquare className="h-5 w-5 text-teal-300" /><h3 className="text-lg font-semibold">Your own messages are your voice, by era</h3></div>
        <p className="text-sm text-white/65">WhatsApp, Discord, Messenger, and iMessage exports hold years of your own words. LoreBook clusters <strong className="text-white/85">only your messages</strong> by year and theme, parsed right in your browser. Other people&apos;s messages are never quoted and their names never appear in lore; codes, passwords, card numbers, and addresses drop the whole message.</p>
        <label htmlFor="import-messages-own-name" className="block text-sm font-medium text-white/80">Your name/handle exactly as it appears in the export</label>
        <input id="import-messages-own-name" value={messagesOwnName} onChange={(event)=>setMessagesOwnName(event.target.value)} placeholder="e.g. Sam Sample (comma-separate aliases)" className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-teal-400/50 focus:outline-none" />
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: WhatsApp chat → Export chat (.txt/.zip); Discord Settings → Data &amp; Privacy → Request data; Messenger → Download Your Information; or an iMessage export file. No password is ever typed into LoreBook.</li>
          <li>Type your name above first, then drop the export file here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-teal-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>. Discord&apos;s data package needs no name — it only contains your messages.</li>
          <li>Review the dated stories below, then Import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        <p className="rounded-xl border border-teal-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-teal-100/90"><strong>Honest note:</strong> new importer, not yet tested against real exports from each platform — check the preview carefully; nothing is filed until you approve it.</p>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-teal-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, keeps it own-messages-only, previews stories, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyMessagesPrompt()}><Copy className="h-4 w-4" />{copiedMessages ? 'Copied ✓' : 'Copy messages agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import YouTube and music history" className="space-y-4 rounded-2xl border border-fuchsia-400/30 bg-fuchsia-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Clapperboard className="h-5 w-5 text-fuchsia-300" /><h3 className="text-lg font-semibold">What you watched and heard is a taste chapter</h3></div>
        <p className="text-sm text-white/65">YouTube watch history, Apple Music, Last.fm, SoundCloud, and Bandcamp exports cluster by year into taste chapters naming the channels and artists that defined each year — parsed right in your browser. YouTube <strong className="text-white/85">search history is never imported</strong>, and Bandcamp prices/payment details are never read.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: Google Takeout → YouTube (watch-history.json/.html), or your Apple Music / Last.fm / SoundCloud / Bandcamp data export (.csv/.json, iTunes Library.xml). No password is ever typed into LoreBook.</li>
          <li>Drop the history file here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-fuchsia-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>.</li>
          <li>Review the taste chapters below, then Import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        <p className="rounded-xl border border-fuchsia-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-fuchsia-100/90"><strong>Honest note:</strong> new importer, not yet tested against real exports from each service — check the preview carefully; nothing is filed until you approve it.</p>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-fuchsia-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, previews taste chapters, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyMediaPrompt()}><Copy className="h-4 w-4" />{copiedMedia ? 'Copied ✓' : 'Copy YouTube/music agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import travel history" className="space-y-4 rounded-2xl border border-cyan-400/30 bg-cyan-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Plane className="h-5 w-5 text-cyan-300" /><h3 className="text-lg font-semibold">Trips are chapters too</h3></div>
        <p className="text-sm text-white/65">Paste a TripIt, Airbnb, or airline receipt — or drop the export file — and each trip becomes a dated chapter: destination and dates only, parsed right in your browser. <strong className="text-white/85">Never lore:</strong> confirmation codes, ticket numbers, seats, prices, payment/card data, passenger or host names, exact street addresses. Future trips file as planned, never attended.</p>
        <label htmlFor="import-travel-paste" className="block text-sm font-medium text-white/80">Paste a receipt or itinerary</label>
        <textarea id="import-travel-paste" value={travelRaw} onChange={(event)=>setTravelRaw(event.target.value)} rows={5} placeholder={'Airbnb reservation confirmed in Austin, Texas\nCheck-in: Mar 4, 2024\nCheck-out: Mar 9, 2024'} className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-cyan-400/50 focus:outline-none" />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" disabled={!travelRaw.trim()} onClick={()=>{ setError(null); const result = parseTravelHistory([{ name: 'pasted-receipt.txt', text: travelRaw }]); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setMemEntries(null); setLinkedinEntries(null); setMapsEntries(null); setClaudeEntries(null); setChatgptEntries(null); setSocialEntries(null); setEmailEntries(null); setOwnEntries(null); setTravelEntries(result.entries); setTravelSummary(`${result.trips} trip ${result.trips === 1 ? 'chapter' : 'chapters'} previewed (${result.provenance})${result.planned > 0 ? `, including ${result.planned} planned (not yet taken)` : ''}. Codes, prices, payment, and exact addresses were never read.`); trackActivation('activation_import_preview_ready', { source: 'travel', entryCount: result.entries.length, noteCount: result.trips }); if (result.entries.length === 0) setError('No dated trips found in that paste — include a destination and dates. Nothing was imported.'); }}>Preview trip chapters</Button> setEventEntries(null);
          <span className="text-xs text-white/50">or drop a TripIt/Airbnb/airline export file here{dragging ? ' — release to preview!' : ''}, or <button type="button" className="text-cyan-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button></span>
        </div>
        <p className="rounded-xl border border-cyan-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-cyan-100/90"><strong>Honest note:</strong> receipt formats vary and this importer is not yet tested against real receipts from every provider — check the preview, drop anything cancelled, and import only what you approve.</p>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-cyan-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — you paste receipts yourself, it previews trip chapters, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyTravelPrompt()}><Copy className="h-4 w-4" />{copiedTravel ? 'Copied ✓' : 'Copy travel agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import Mem markdown notes" className="space-y-4 rounded-2xl border border-rose-400/30 bg-rose-400/[0.06] p-5">
        <div className="flex items-center gap-2"><FileText className="h-5 w-5 text-rose-300" /><h3 className="text-lg font-semibold">Coming from Mem? Rescue your notes before January 15, 2027</h3></div>
        <p className="text-sm text-white/65">Mem shuts down January 15, 2027, and its export is Markdown notes — the notes leave, the learned layer does not. Export your notes from Mem while you still can, then drop the .zip of .md files (or a single note) below as-is. Each note becomes a dated story with <strong className="text-white/85">import:mem</strong> provenance — titles and note dates preserved, undated notes stay undated, nothing invented — parsed right in your browser and previewed before anything is filed. No password is ever typed into LoreBook.</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-white/65">
          <li>Export: in Mem, export/download your notes as Markdown before January 15, 2027.</li>
          <li>Drop the whole .zip below — do not unzip it first; non-note files are skipped unread.</li>
          <li>Review the dated stories, then import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        <div className="rounded-xl border border-rose-400/25 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-rose-300" /> Or let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI. It guides your Mem export, previews the dated stories with you, and imports only what you approve.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyMemPrompt()}><Copy className="h-4 w-4" />{copiedMem ? 'Copied ✓' : 'Copy Mem rescue agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import event platform history" className="space-y-4 rounded-2xl border border-cyan-400/30 bg-cyan-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Ticket className="h-5 w-5 text-cyan-300" /><h3 className="text-lg font-semibold">Your shows and events are chapters too</h3></div>
        <p className="text-sm text-white/65">Concerts, meetups, parties, games — every event you went to is a dated chapter with a venue, a city, and an era. Pick the platform; LoreBook guides the sign-in, previews your past events and upcoming tickets/RSVPs, dedupes them, and files only what you approve. Order numbers, barcodes, seat/row, prices, payment details, guest lists, and other people's emails are always dropped. Lifecycle: discovered → planned/option → RSVP/ticketed → attended/skipped/missed — multiple same-day events are kept, and only attended-confirmed past events become stories.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Event platform">
          {EVENT_PLATFORMS.map((platform) => (
            <button
              key={platform.id}
              type="button"
              aria-pressed={eventPlatformId === platform.id}
              onClick={() => { setEventPlatformId(platform.id); setCopiedEvents(false); }}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${eventPlatformId === platform.id ? 'border-cyan-300/70 bg-cyan-400/20 text-cyan-100' : 'border-white/15 bg-white/[0.03] text-white/65 hover:bg-white/10'}`}
            >
              {platform.label}
            </button>
          ))}
        </div>
        <div className="rounded-xl border border-cyan-400/30 bg-black/20 p-3">
          <p className="text-sm font-medium">1 · Sign in yourself — credentials are never lore</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-white/60">
            <li>Open <a className="text-cyan-300 underline" href={selectedPlatform.signInUrl} target="_blank" rel="noreferrer">{selectedPlatform.signInLabel}</a> and sign in to <em>your own</em> {selectedPlatform.label} account yourself. Never type that password or any token into LoreBook or give it to an AI — LoreBook never asks for, stores, or files credentials.</li>
            <li>{selectedPlatform.pullNote} Any session lives only in that browser session and is never saved to your lore.</li>
            <li>Preview past + upcoming below, then import only what you approve, with <strong className="text-white/85">{selectedPlatform.source}</strong> provenance. Duplicates dedupe and merge; the review queue guards canon.</li>
          </ol>
          <p className="mt-2 text-xs leading-relaxed text-cyan-100/80"><strong>Honest API limits:</strong> {selectedPlatform.apiNote} If automated reading is blocked, use the manual fallback below; it always works.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyEventPrompt()}><Copy className="h-4 w-4" />{copiedEvents ? 'Copied ✓' : `Copy ${selectedPlatform.label} agent prompt`}</Button>
            <Button variant="outline" className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyPlanningPrompt()}><Sparkles className="h-4 w-4" />{copiedPlanning ? 'Copied ✓' : 'Copy Muse planning-loop prompt'}</Button>
          </div>
          <p className="mt-1 text-xs text-white/50">Planning loop: your AI crawls all platforms + Instagram flyers + Facebook Events, verifies date/venue/price/source, applies your rules (example in the prompt: goth/robotics, in-person only, no UCI, no ska — edit to yours), and only files attended-confirmed events as stories.</p>
        </div>
        <div className="rounded-xl border border-cyan-400/30 bg-black/20 p-3">
          <p className="text-sm font-medium">Event flyer? Attach it — OCR first, preview before filing</p>
          <p className="mt-1 text-xs leading-relaxed text-white/60">Easy setup: attach/share the flyer image, copy the one-click connect prompt, and your connected AI OCRs + verifies it. Sources: Instagram flyers, Facebook Events, venue/promoter posts. Provenance import:instagram-flyer / import:facebook-events. Honest limits: Instagram Business Discovery is a prototype, Facebook Events is DYI export only, Firecrawl is public-pages-only, and there is no logged-in scraping product — you sign in yourself, session only.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="cursor-pointer rounded-md border border-white/15 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10">
              Attach flyer image
              <input type="file" accept="image/*" className="hidden" onChange={(e) => onFlyerFile(e.target.files?.[0])} />
            </label>
            <Button variant="outline" className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyFlyerPrompt()}><Sparkles className="h-4 w-4" />{copiedFlyer ? 'Copied ✓' : 'One-click connect: copy flyer OCR prompt'}</Button>
            {flyerName && <span className="text-xs text-cyan-100/80">{flyerName} attached — send it with the prompt to your AI; nothing is uploaded or filed from here.</span>}
          </div>
          {flyerPreview && <img src={flyerPreview} alt="Attached event flyer preview" className="mt-2 max-h-48 rounded-lg border border-white/10 object-contain" />}
        </div>
        <p className="text-sm font-medium text-white/80">2 · Manual fallback: paste your event list</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-white/65">
          <li>Select your past + upcoming list in {selectedPlatform.label} and copy it.</li>
          <li>Paste it below — one event per line works best: <span className="text-cyan-200/90">2025-06-14 | Artist — Venue, City, ST</span>. A saved .csv / .json / .txt list can also be dropped here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-cyan-300 underline" onClick={()=>fileInputRef.current?.click()}>chosen as a file</button>; it is parsed in your browser and never uploaded raw.</li>
          <li>Review the preview — past events become chapters, upcoming become plans — then import.</li>
        </ol>
        <label htmlFor="import-event-platform-events" className="block text-sm font-medium text-white/80">Your {selectedPlatform.label} past + upcoming events, one per line</label>
        <textarea
          id="import-event-platform-events"
          value={eventRaw}
          onChange={(event) => { setEventRaw(event.target.value); setResult(null); }}
          rows={5}
          placeholder={'2025-06-14 | Artist Name — Venue, City, ST\n2027-03-20 | Upcoming Show — Stadium, City, ST'}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-cyan-400/50 focus:outline-none"
        />
        {eventPreview && eventPreview.events.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 px-4 py-3">
            <p className="text-xs text-white/60">
              {eventPreview.pastCount} past + {eventPreview.upcomingCount} upcoming
              {eventPreview.duplicateCount > 0 ? `; ${eventPreview.duplicateCount} duplicate${eventPreview.duplicateCount === 1 ? '' : 's'} deduped` : ''}{eventPreview.excludedCount > 0 ? `; ${eventPreview.excludedCount} excluded (discovered/option/skipped/missed or past RSVP without attended confirmation — never filed as attended)` : ''}.
              Order numbers, barcodes, prices, and seats were dropped. Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-48 space-y-1 overflow-auto text-xs text-white/60">
              {eventPreview.events.map((event) => (
                <li key={`${event.date}-${event.name}-${event.venue ?? ''}`}>
                  <span className="text-cyan-200/90">{event.date}</span> — {event.name}
                  {event.group ? ` (${event.group})` : ''}
                  {event.venue ? ` at ${event.venue}` : ''}{event.city ? `, ${event.city}` : ''}{event.state ? `, ${event.state}` : ''}
                  <span className="text-white/40"> ({event.when})</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {eventPreview && eventPreview.rejected.length > 0 && (
          <ul className="space-y-1 text-xs text-red-300/90">
            {eventPreview.rejected.map((rejected, index) => (
              <li key={`${index}-${rejected.line}`}>Skipped “{rejected.line}” — {rejected.reason}</li>
            ))}
          </ul>
        )}
        <label className="flex items-start gap-2 text-sm text-white/75">
          <input
            type="checkbox"
            checked={eventMine}
            onChange={(event) => setEventMine(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-400"
          />
          <span>These are my own {selectedPlatform.label} events from my own account.</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void runImport(eventPasteEntries)}
            disabled={importing || eventPasteEntries.length === 0}
            className="gap-2"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ticket className="h-4 w-4" />}
            {importing
              ? 'Importing…'
              : eventPreview && eventPreview.events.length > 0 && !eventMine
                ? 'Tick “my own events” to import'
                : eventPasteEntries.length > 0
                  ? `Import ${eventPasteEntries.length} ${eventPasteEntries.length === 1 ? 'event' : 'events'}`
                  : 'Import events'}
          </Button>
        </div>
      </section>

      <section aria-label="Import your own X TikTok YouTube content" className="space-y-4 rounded-2xl border border-cyan-400/30 bg-cyan-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Video className="h-5 w-5 text-cyan-300" /><h3 className="text-lg font-semibold">What you made is your voice</h3></div>
        <p className="text-sm text-white/65">Your own X posts and threads, your own TikTok videos and captions, and your own YouTube uploads (titles, descriptions, dates, captions/transcripts where your export has them) become dated stories with <strong className="text-white/85">import:x</strong>, <strong className="text-white/85">import:tiktok</strong>, and <strong className="text-white/85">import:youtube-own</strong> provenance — parsed right in your browser and previewed by year/theme before anything is filed. <strong className="text-white/85">Own content only:</strong> no DMs, no followers/following, no likers, no comments by others, no saved/liked content, no watch history, no precise locations (named places only), no codes or secrets.</p>
        <div className="rounded-xl border border-cyan-400/30 bg-black/20 px-3 py-2 text-xs leading-relaxed text-cyan-100/90">
          <p><strong>Digital-self rules, plainly:</strong> importing here is lore storage only — it does <strong>not</strong> grant training or replication consent. Training a digital self is <strong>not live today</strong>; this is corpus collection plus a consent foundation. If it is ever offered, it will require explicit per-source opt-in (default OFF, separate from storage), be revocable, deletion/exclusion will remove items from future training, every item keeps its provenance, generated output will be labeled AI-generated (never impersonating you), your corpus will never be sold, and you can export it anytime.</p>
          <p className="mt-1"><strong>Honest note:</strong> this importer is new and not yet tested against real X/TikTok/YouTube exports — check the preview carefully; nothing is filed until you approve it.</p>
        </div>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export your own data: X Settings → Download an archive of your data; TikTok Settings → Download your data; YouTube via <a className="text-cyan-300 underline" href="https://takeout.google.com/settings/takeout/custom/youtube" target="_blank" rel="noreferrer">Google Takeout (YouTube)</a>. No password is ever typed into LoreBook.</li>
          <li>Drop the export .zip here{dragging ? ' — release to preview!' : ''} as-is (no need to unzip) or <button type="button" className="text-cyan-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button> — tweets.js, a TikTok data .json, a YouTube videos.csv, or a captions .srt/.vtt works too. Only own-content files inside the zip are read; the rest are skipped unread.</li>
          <li>Review the dated stories by year below, then Import. Duplicates merge; the review queue guards canon.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-cyan-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the exports, previews your own-content stories, and imports only what you approve via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyOwnPrompt()}><Copy className="h-4 w-4" />{copiedOwn ? 'Copied ✓' : 'Copy own-content agent prompt'}</Button>
        </div>
      </section>
      {sliceSections.map((section) => (
        <section key={section.source} aria-label={`Import ${section.title}`} className={`space-y-4 rounded-2xl border ${section.border} ${section.bg} p-5`}
          onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
          onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
          <div className="flex items-center gap-2"><section.icon className={`h-5 w-5 ${section.iconClass}`} /><h3 className="text-lg font-semibold">{section.title}</h3></div>
          <p className="text-sm text-white/65">{section.body}</p>
          <p className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs leading-relaxed text-white/70"><strong>Honest note:</strong> this importer is new and not yet tested against a real export — it is built from the documented format and synthetic fixtures. Check the preview carefully; if it is empty or looks wrong, do not import — nothing is filed until you approve the preview.</p>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
            {section.steps.map((step, index) => (
              <li key={index}>{step}{index === 1 && dragging ? ' — release to preview!' : ''}</li>
            ))}
          </ol>
          {section.source === 'github' && (
            <div className="space-y-2">
              <label htmlFor="import-github-paste" className="block text-sm font-medium text-white/80">Paste repo links, owner/repo lines, or git log lines</label>
              <textarea
                id="import-github-paste"
                value={githubRaw}
                onChange={(event) => { setGithubRaw(event.target.value); setResult(null); }}
                rows={4}
                placeholder={'you/your-repo | What it is | 2024-01-15\nhttps://github.com/you/another-repo'}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-zinc-400/50 focus:outline-none"
              />
              <Button
                variant="outline"
                className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10"
                disabled={!githubRaw.trim()}
                onClick={() => {
                  const { entries: stories, items, droppedSecrets } = parseGithubHistory(githubRaw);
                  setError(null);
                  showSlice('github', 'GitHub items', items.length, `Repo/commit/PR metadata only — no code, and no token is ever accepted or stored${droppedSecrets > 0 ? ` (${droppedSecrets} secret-shaped item${droppedSecrets === 1 ? '' : 's'} dropped)` : ''}.`, stories, 'No repos/commits/PRs found in that paste — one repo link, owner/repo line, or git log line per line works; never paste a token.');
                }}
              >
                <GitBranch className="h-4 w-4" /> Preview GitHub stories
              </Button>
            </div>
          )}
          <div className="rounded-xl border border-white/10 bg-black/20 p-3">
            <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className={`h-4 w-4 ${section.iconClass}`} /> Easiest: let your AI do it</p>
            <p className="mt-1 text-xs text-white/55">Copy this prompt into your connected AI — it guides the export, previews the dated stories with you, and imports only what you approve via MCP.</p>
            <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copySlicePrompt(section.source)}><Copy className="h-4 w-4" />{copiedSlice === section.source ? 'Copied ✓' : section.promptLabel}</Button>
          </div>
        </section>
      ))}

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      {result && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Imported {result.created} {result.created === 1 ? 'entry' : 'entries'}
            {result.merged > 0 && <>, merged {result.merged} already known</>}
            {result.failed > 0 && <>, {result.failed} could not be imported</>}. New lore is
            being woven into your graph now — give it a few minutes to appear everywhere.
          </p>
        </div>
      )}

      <section className="space-y-3">
        <label htmlFor="import-lore-text" className="text-sm font-medium text-white/80">
          Your lore
        </label>
        <textarea
          id="import-lore-text"
          value={raw}
          onChange={(event) => {
            setRaw(event.target.value);
            setChatgptEntries(null);
      setClaudeEntries(null);
            setEmailEntries(null);
            setSocialEntries(null);
            setMapsEntries(null);
            setLinkedinEntries(null);
      setMemEntries(null);
      setEventEntries(null);
      setMemEntries(null); setHealthEntries(null); setMessagesEntries(null); setMediaEntries(null); setTravelEntries(null); setEventEntries(null);
            setOwnEntries(null);
      setSliceEntries(null);
            setResult(null);
          }}
          rows={12}
          placeholder={
            'I started my new job this spring and met my teammate on the first day…\n\nWe adopted a cat last summer and named her Memo…'
          }
          className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-amber-400/50 focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void runImport()}
            disabled={importing || entries.length === 0}
            className="gap-2"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Import className="h-4 w-4" />}
            {importing
              ? 'Importing…'
              : entries.length > 0
                ? `Import ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`
                : 'Import'}
          </Button>
          <Button
            variant="outline"
            className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
          >
            <FileUp className="h-4 w-4 text-amber-300" />
            Upload .zip / .json / .csv / .txt / .md / .mbox / .ics / .xml / .html
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.txt,.md,.json,.csv,.mbox,.eml,.ics,.js,.srt,.vtt,.xml,.html,.htm,application/zip,text/plain,text/markdown,application/json,text/csv,text/calendar,text/xml,text/html"
            className="hidden"
            aria-label="Upload a lore file"
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
        </div>

        {importProgress && <p aria-live="polite" className="text-xs text-white/60">{importProgress}</p>}
        {parsed && !parsed.ok && <p className="text-xs text-red-300/90">{parsed.error}</p>}
        {parsed?.ok && (
          <p className="text-xs text-white/45">
            {entries.length} {entries.length === 1 ? 'entry' : 'entries'} detected
            {parsed.format === 'json' ? ' from JSON' : ', one per paragraph'}.
            {tooLongCount > 0 &&
              ` ${tooLongCount} ${tooLongCount === 1 ? 'entry is' : 'entries are'} over the ${MAX_IMPORT_ENTRY_CHARS.toLocaleString()}-character limit and will be skipped — split ${tooLongCount === 1 ? 'it' : 'them'} into smaller memories.`}
          </p>
        )}
        {chatgptEntries && chatgptEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your ChatGPT history is your life history: {chatgptCount} conversations became {chatgptEntries.length} dated
              stories below{chatgptSkipped > 0 ? `, and ${chatgptSkipped} media/other files in the zip were skipped unread` : ''}.
              Only your own messages were read — codes, secrets, and assistant replies were dropped, and the
              export never left your browser. Review, then import; the review queue guards canon.
            </p>
            <ul className="flex flex-wrap gap-2 text-xs text-white/60">
              {chatgptYears.map((y) => (
                <li key={y.year} className="rounded-full border border-emerald-400/30 bg-emerald-400/[0.08] px-2.5 py-1">
                  {y.year}: {y.conversations} chats → {y.stories} {y.stories === 1 ? 'story' : 'stories'}
                </li>
              ))}
            </ul>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {chatgptEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        {claudeEntries && claudeEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your Claude history is your life history too: {claudeCount} conversations became {claudeEntries.length} dated
              stories below{claudeSkipped > 0 ? `, and ${claudeSkipped} other files in the zip were skipped unread` : ''}.
              Only your own (human) messages were read — codes, secrets, and assistant replies were dropped, and the
              export never left your browser. This importer is not yet tested against a real Claude export, so
              review carefully, then import; the review queue guards canon.
            </p>
            <ul className="flex flex-wrap gap-2 text-xs text-white/60">
              {claudeYears.map((y) => (
                <li key={y.year} className="rounded-full border border-orange-400/30 bg-orange-400/[0.08] px-2.5 py-1">
                  {y.year}: {y.conversations} chats → {y.stories} {y.stories === 1 ? 'story' : 'stories'}
                </li>
              ))}
            </ul>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {claudeEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        {emailEntries && emailEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your inbox is your life history: {emailCount} messages became {emailEntries.length} dated
              stories below. Headers only — bodies never left your browser, codes and password resets
              were dropped. Review, then import. Yahoo/Gmail: export a mailbox (.mbox) from Thunderbird,
              Apple Mail, or Google Takeout and drop it here — no password needed.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {emailEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}

        {sliceEntries && sliceEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              {sliceCount} {sliceLabel} became {sliceEntries.length} dated
              {sliceEntries.length === 1 ? ' story' : ' stories'} below with import:{sliceSource} provenance. {sliceDetail}
              {' '}Parsed in your browser — the export never left it, and this importer is not yet tested
              against a real export, so review carefully, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {sliceEntries.map((e) => (
                <li key={`${e.occurredAt ?? 'undated'}-${e.text}`}>{e.occurredAt ?? 'undated'} — {e.text.split('\n')[0]}</li>
              ))}
            </ul>
          </div>
        )}
        {memEntries && memEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your Mem notes are chapters too: {memCount} note{memCount === 1 ? '' : 's'} became {memEntries.length} dated
              {memEntries.length === 1 ? ' story' : ' stories'} below, titles and note dates preserved, undated notes left
              undated. Parsed in your browser — the export never left it. Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {memEntries.map((e) => (
                <li key={`${e.occurredAt ?? 'undated'}-${e.text}`}>{e.occurredAt ?? 'undated'} — {e.text.split('\n')[0]}</li>
              ))}
            </ul>
          </div>
        )}

        {eventEntries && eventEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your events are chapters too ({selectedPlatform.label}): {eventPast} past + {eventUpcoming} upcoming
              {eventDuplicates > 0 ? `, ${eventDuplicates} duplicate${eventDuplicates === 1 ? '' : 's'} deduped` : ''} became {eventEntries.length} dated
              {eventEntries.length === 1 ? ' story' : ' stories'} below. Order numbers, barcodes, prices, and seats were
              dropped in your browser — review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {eventEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        {linkedinEntries && linkedinEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your LinkedIn is your career history: {linkedinCount} profile items
              {linkedinSections.length > 0 ? ` (${linkedinSections.join(', ')})` : ''} became {linkedinEntries.length} dated
              career {linkedinEntries.length === 1 ? 'story' : 'stories'} below. Your own profile only —
              connections, messages, and contact info were never read, and the export never left your
              browser. Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {linkedinEntries.map((e) => (
                <li key={`${e.occurredAt ?? 'undated'}-${e.text}`}>{e.occurredAt ?? 'profile'} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        {mapsEntries && mapsEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Places by era: {mapsCount} place visits became {mapsEntries.length} dated era
              {mapsEntries.length === 1 ? ' story' : ' stories'} below. Home visits, coordinates,
              and precise addresses were dropped in your browser — review, then import; the
              review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {mapsEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        {ownEntries && ownEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              What you made is your voice: {ownCount} own items became {ownEntries.length} dated
              stories below. Own content only — DMs, followers, likers, comments by others, watch
              history, precise locations, codes and secrets were dropped, and the export never left
              your browser. Importing is lore storage only, not training consent. Review, then
              import; the review queue guards canon.
            </p>
            <ul className="flex flex-wrap gap-2 text-xs text-white/60">
              {ownYears.map((y) => (
                <li key={`${y.year}-${y.platform}`} className="rounded-full border border-cyan-400/30 bg-cyan-400/[0.08] px-2.5 py-1">
                  {y.year} {y.platform}: {y.items} {y.items === 1 ? 'item' : 'items'}
                </li>
              ))}
            </ul>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {ownEntries.map((e) => (
                <li key={`${e.source}-${e.occurredAt ?? 'undated'}-${e.text}`}>{e.occurredAt ?? 'undated'} [{e.source}] — {e.text}</li>
              ))}
            </ul>
          </div>
        )}

        {healthEntries && healthEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">Health eras, aggregate only: {healthSummary} Review, then import; the review queue guards canon.</p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {healthEntries.map((e) => (<li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>))}
            </ul>
          </div>
        )}
        {messagesEntries && messagesEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">Your own messages only: {messagesSummary} Review, then import; the review queue guards canon.</p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {messagesEntries.map((e) => (<li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>))}
            </ul>
          </div>
        )}
        {mediaEntries && mediaEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">Taste chapters: {mediaSummary} Review, then import; the review queue guards canon.</p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {mediaEntries.map((e) => (<li key={`${e.occurredAt ?? 'undated'}-${e.text}`}>{e.occurredAt ?? 'undated'} — {e.text}</li>))}
            </ul>
          </div>
        )}
        {travelEntries && travelEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">Trip chapters: {travelSummary} Review, then import; the review queue guards canon.</p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {travelEntries.map((e) => (<li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>))}
            </ul>
          </div>
        )}
        {socialEntries && socialEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your socials are your life history: {socialCount} {socialPlatform} posts became {socialEntries.length} dated
              stories below. Own posts only — DMs, locations, codes and secrets were dropped, and the
              export never left your browser. Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {socialEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-white/45">
          Tip: ask your other AI to list everything it remembers about you, then paste the list
          here. Connected agents can also transfer lore for you in bulk when you ask them.
        </p>
      </section>
    </div>
  );
}

export default ImportLorePanel;
