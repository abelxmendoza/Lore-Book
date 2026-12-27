# Digital-self corpus rules

Status: **corpus collection + consent foundation only.** Training or
replicating a digital self is **not live today**. Nothing in this
document promises a trained model, a replica, or a launch date. It
records the rules that must already hold before any of that could be
offered, so collection today never quietly becomes consent tomorrow.

## What the corpus is

Content the user themselves created, imported with per-item provenance,
for example:

- X: own tweets/posts/threads (`import:x`)
- TikTok: own videos/captions (`import:tiktok`)
- YouTube: own channel videos — titles, descriptions, dates, and
  captions/transcripts where the export carries them
  (`import:youtube-own`)

Other importers carry their own provenance tags. Watch/listen history
is a different source from own-channel content and is governed as its
own source, not folded into own content.

## Own content only

The corpus never includes:

- direct messages, or other people's private content
- followers/following lists, likers, subscribers
- comments by other people
- saved/liked-by-others content, retweets/reposts of others
- precise locations or coordinates (named places only)
- codes, passwords, API keys, or other secrets

Importers enforce this by allowlisting export files/sections and
dropping secret-shaped text; anything outside the allowlist is skipped
unread, in the user's browser, before preview.

## Consent: storage is not training consent

1. **Importing is lore storage only.** Filing own content into
   LoreBook grants no training or replication rights.
2. **Training/replication requires explicit per-source opt-in.**
   Consent is asked separately for each source (e.g. X separately from
   TikTok separately from YouTube), never bundled into import, signup,
   or a terms update.
3. **Default is OFF.** No source is training-consented until the user
   turns it on themselves, knowing what it means.
4. **Revocable at any time.** Turning a source off stops its use in
   future training. Deleting an item (or an era, or a whole source)
   removes it from future training corpora.
5. **Exclusions are first-class.** The user can exclude individual
   items and whole eras from the corpus without deleting their lore.
6. **Provenance per item.** Every corpus item keeps its source tag and
   date, so consent, exclusion, and deletion can be applied per item,
   per era, and per source — and audited.
7. **No sale.** The corpus is never sold, and never used to train
   models for other users or third parties.
8. **Export anytime.** The user can export their corpus (items,
   dates, provenance, consent state) whenever they want; the corpus
   is theirs, not lock-in.

## Anti-impersonation labeling

Anything ever generated from a consented corpus must be labeled as
AI-generated and as a simulation of the user — never presented as the
user themselves, never used to impersonate them to third parties, and
never sent, posted, or signed as them without their explicit approval
of that specific output. A digital self speaks *for review by* its
owner, not *as* its owner by default.

## Honest limits

- Replication/training is not live; today this is collection, preview,
  provenance, and these rules.
- Deletion/revocation removes items from **future** training. If a
  model were ever trained, already-trained weights cannot be
  surgically un-trained per item — that limit must be stated plainly
  before any training consent is asked, not after.
- Export formats change. Importers built from documented shapes are
  labeled untested until verified against a real export, and
  preview-before-import is always the safety net: nothing is filed
  until the user approves the preview.
- This document is a product-rules foundation, not legal advice and
  not a substitute for the consent UI, deletion plumbing, and review
  that must exist before training is offered.
