# Chatbot lore import

LoreBook's account import accepts user-selected conversation exports and turns them into chronological, reviewable memory proposals. It never syncs a chatbot account in the background.

## Sources and formats

- **ChatGPT:** OpenAI conversation export ZIP or `conversations.json`; reviewed LoreBook Memory Handoff files remain supported.
- **Claude:** JSON conversations with `chat_messages`, `messages`, or `turns`, using `human`/`user` and `assistant` roles and ISO timestamps.
- **Muse:** JSON using the common `conversations`, `chats`, `threads`, `sessions`, `messages`, or `turns` shapes.
- **Other chatbots:** the same common JSON shapes, or Markdown/text with explicit `User:` and `Assistant:` speaker labels.

Provider adapters normalize into one conversation/message model. Original message timestamps stay attached to the evidence so review and timeline views can sort memories by when the conversation happened instead of when the import ran. Conversation records are presented in chronological order.

## Trust and privacy rules

- Only user/human messages can propose autobiographical lore. Assistant messages are retained as conversation context for parsing but are excluded from memory authority.
- Every claim enters Memory Review with source provider, file, conversation, message ID, and source timestamp provenance.
- Sensitive claims are excluded by default. The user must opt in before they are proposed.
- A transcript without recognized speaker labels is rejected instead of being treated as user-authored.
- The user initiates each upload, chooses the conversations/date range, can remove the uploaded source after import, and approves or rejects proposed lore in Memory Review.
- The importer resumes in bounded batches and fingerprints evidence so retries do not create duplicate claims.

## Extending a provider

Add only a parser adapter that maps a documented source schema to the shared conversation/message types. Preserve source timestamps and stable IDs when supplied. Add fixtures for role mapping, chronology, malformed or unlabeled input, deduplication, and assistant exclusion. Provider-specific UI copy must not imply an official export format until that format has been confirmed.
