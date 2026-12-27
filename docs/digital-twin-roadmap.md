# Digital Twin — Future Roadmap & Consent Model

> Vision (Abel, Dec 26 2026): collect lore → weave chapters → print
> biography → carry self into AI; eventually a digital twin —
> photo-realistic, from photos, videos, face scans, body scans, and voice
> recordings — **consent-first**.

## Status: this does not exist today

There is **no digital twin in LoreBook today**: no photo-realistic avatar,
no voice clone, no face or body scanning, no twin chat. Nothing a user
uploads or writes today is used to train a twin. This document is the
roadmap and the consent model any future twin must satisfy before it
ships. All public copy must stay in the future tense ("could", "would",
"roadmap") until a twin actually exists and passes these gates.

What exists today is the substrate a twin would draw on, under the user's
control: collected lore, woven chapters/eras, biography outputs
([biography-outputs.md](biography-outputs.md)), and carrying that record
into connected AIs.

## Roadmap (phased, each phase gated on consent)

1. **Now — record, not replica.** Lore, chapters, biography outputs,
   carry-into-AI. No likeness or voice modeling.
2. **Capture vault (future).** Optional, explicit upload of twin source
   material (see capture types) into a private vault, stored unused until
   the user opts into a specific twin feature. Capture alone never implies
   training or generation consent.
3. **Private twin preview (future).** A twin only the user can interact
   with, generated only from vault material they opted in, clearly labeled
   as an AI twin in every surface. No sharing in this phase.
4. **Invited interaction (future).** Named people the user invites, under
   per-person scopes (below), with revocation that takes effect
   immediately.
5. **Legacy / inherited twin (future).** Only under estate rules the user
   set in advance (below). Default at death or incapacity is **locked**,
   not inherited, unless the user explicitly chose otherwise while able
   to consent.

No phase ships on a date promise. Each phase ships only when its consent,
revocation, deletion, and labeling behavior is implemented and testable.

## Capture types — separate opt-in each

Consent is per capture type and per use; bundling is not consent.

| Capture type | Examples | Notes |
| --- | --- | --- |
| Photos | Portraits, life photos | Likeness source; also identifies other people in frame — third parties are not consented by the user's opt-in |
| Video | Talking-head clips, life video | Motion + voice together; treated as both |
| Face scan | Structured face geometry | Biometric identifier; highest sensitivity tier |
| Body scan | Body geometry / measurements | Biometric-adjacent; highest sensitivity tier |
| Voice recordings | Read prompts, natural speech | Voice clone source; biometric identifier |

Rules:

- **No training without explicit opt-in.** Lore, photos, and media in
  LoreBook are never twin training data by default, by upload, or by
  terms-of-service change. Training/generation consent is a separate,
  explicit action naming the capture types and the feature.
- **Third parties:** material containing other identifiable people cannot
  be used to model those people. Their likeness/voice requires their own
  consent, which LoreBook does not collect through the user's account.
- **Minors:** no twin capture or modeling of anyone under 18, including
  the user's younger self from old media, without a separate legal review
  gate. Default is no.
- Capture quality checks must not become silent retention: rejected or
  unused captures are deletable and are deleted on request like the rest.

## Consent scopes

A consent grant is a record, not a toggle buried in settings. Each grant
names:

- **Capture types** covered (photo / video / face / body / voice).
- **Uses** covered, separately: store in vault · train/generate a twin ·
  let the twin speak in the user's voice · let the twin appear
  photo-realistically · let the twin answer from lore.
- **Audience** (below).
- **Expiry / review date.** Grants expire and must be renewed; silence is
  not renewal.
- **Revocation path**, shown at grant time, not discovered later.

## Who can interact

- **Private (default):** only the user. A twin is born private.
- **Invited:** named individuals, per-person scope (e.g. chat only, no
  voice; family legacy topics only). Invites are revocable per person,
  effective immediately, and the twin must not reveal that access was
  revoked or why.
- **Public:** never a default and never implied by publishing a biography
  or lorebook. A public twin would need its own explicit grant, rate
  limits, and abuse controls, and can be withdrawn to private at any time.
- No one — including LoreBook staff and connected AIs — interacts with a
  twin outside the audience the user granted. Connected-AI access to lore
  is not access to the twin.

## Anti-impersonation labeling

- Every twin surface, message, call, image, and export is labeled as an
  **AI digital twin**, persistently and in-band (not a dismissible
  banner): e.g. "AI twin of [name] — not [name]".
- The twin must never claim to be the person, never claim to be human,
  and must correct the record when an interactant treats it as the person.
- Generated media carries provenance metadata (and watermarking where the
  medium supports it) identifying it as twin-generated.
- The twin cannot sign, authorize, purchase, consent, or make commitments
  on the person's behalf, and must say so when asked.
- Twin output must not be usable to impersonate the person elsewhere:
  no clean voice/likeness exports for third-party tools under a standard
  grant.

## Revocation and deletion

- **Revoke a grant:** stops that use going forward immediately (audience
  access cut, generation halted). Revocation is one action, not a support
  ticket, and needs no justification.
- **Delete capture material:** removes vault originals and derived
  training artifacts for that capture type.
- **Delete the twin:** removes the model/adapters, generated media held by
  LoreBook, and interaction logs beyond what law requires retaining, with
  a deletion receipt naming what was deleted and any legal-hold exception.
- Deletion is honest about limits: media an invited person already
  downloaded outside LoreBook cannot be recalled; the UI must say this
  before sharing is enabled, not after deletion is requested.
- Account deletion deletes vault and twin by default; keeping a twin after
  account deletion requires the estate path below, chosen in advance.

## Estate and inheritance rules

- **Default: locked.** On verified death or incapacity, the twin locks:
  no interaction, no generation, no new grants — unless the user set
  different rules while able to consent.
- **User-set legacy rules (in advance only):** who may interact after
  death (named people), on what topics/scopes, for how long, and when the
  twin must be deleted. Rules are set and changed only by the user while
  alive and capable; family cannot expand them afterward.
- **No posthumous consent creation.** Nobody can grant new capture,
  training, audience, or public scope for a person who can no longer
  consent. An executor can narrow or delete, never widen.
- **Inherited ≠ owned likeness.** Inheriting interaction rights does not
  transfer the person's likeness/voice rights or permit commercial use,
  endorsement, or new media beyond the user's stated scopes.
- **Sunset:** legacy twins carry a deletion date set by the user; without
  one, the default proposed at setup is deletion after a fixed period the
  user confirms explicitly.
- These are product rules, not legal advice; estate features need
  jurisdiction-specific legal review before shipping.

## Copy rules (landing / app / docs)

- Future tense only: "could", "would", "roadmap", "one day". Never
  "create your digital twin", never a twin demo presented as real, never
  photo-realistic/voice claims about today's product.
- Always pair the vision with the consent stance: consent-first, private
  by default, no training without explicit opt-in.
- The biography arc copy stays honest in parallel: "print" is a PDF to
  print or keep, not a shipped physical book (see
  [biography-outputs.md](biography-outputs.md)).
