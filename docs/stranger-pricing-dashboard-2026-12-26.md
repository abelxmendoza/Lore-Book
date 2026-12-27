# LoreBook — Stranger Test, Founding Pricing/Caps, Dashboard Checklist

**Date:** December 26, 2026
**Status:** Proposal + ready-to-run script. Nothing here authorizes outreach,
charges, directory submission, or a merge. Abel approves each of those separately.
**Sources:** `lorebook-startup-plan-2026-12-26.md`,
`directory-listing-pack-2026-12-26.md` §5, `gtm/pricing-note.md` (Dec 18),
live upgrade copy in repo (`apps/web/src/pages/upgrade.tsx`: Pro $20/month,
7-day trial, Stripe). Competitor prices are Dec 26 research, re-verify before
publishing any of them.

**Plain-English summary:** LoreBook has ~15 users, no known revenue, and a
modeled — not real — stranger test. Three things unblock charging strangers:
(1) a timed fresh-account run proving a stranger reaches "it knows my
chapters" fast, (2) a founding price with caps that cannot lose money on
heavy users, reconciled against the $20/month already on the upgrade page,
and (3) a dashboard pass confirming Supabase/Railway/Vercel/Stripe/Claude are
healthy, capped, and honest before anyone is invited.

---

## 1. Stranger test script (ready to run)

### 1.1 Rules of the run

- **Who runs it:** Abel or parent agent in a live browser. A generic subagent
  cannot sign in or drive a browser; lorebookai.com also 403'd the text
  fetcher on Dec 26. Do not report this test as passed from code reading.
- **Account:** fresh synthetic email, fresh browser profile, logged out of
  Abel's accounts everywhere. Synthetic data only in Run A. Never Abel's real
  graph, never a real person's export without that volunteer's explicit OK
  (Run B only, §1.5).
- **Evidence:** screen-record or screenshot every numbered step; note wall
  time at each phase boundary. File results as pass/fail per step with
  timestamps — modeled/expected results do not count.
- **Abort conditions:** any Abel-lore leakage into the synthetic account,
  a charge prompt before the magic moment, or a destructive action hitting
  anything but the test account. Stop, screenshot, report; do not improvise
  fixes mid-run.
- **Fix discipline:** only the top 5 blockers from the run enter the fix
  sprint (per startup plan). Everything else is logged, not fixed same-day.

### 1.2 Fixture to prepare before starting (15 min, once)

Create a small synthetic ChatGPT-style export zip (or Gmail headers sample)
with a known ground truth, so answers can be graded, not vibes-checked:

- 3 eras with distinct names/dates (e.g. school years, first job, a move),
  4–6 stories per era, occurred-at dates spread across years — none dated
  "today," so import-day dating bugs are visible.
- 5 named people, 2 recurring, 1 with a social handle to attach.
- 1 story containing a fake secret-looking string (e.g. `sk-test-0000`) to
  verify importer secret-drop behavior; note whether it is dropped, flagged,
  or stored.
- A one-page ground-truth sheet: expected eras in order, expected people,
  expected date per story. The tester grades against this sheet only.

Keep the fixture in the repo/workspace for regression runs; label it
synthetic in the filename.

### 1.3 Timed script — Run A (synthetic)

Target: **≤20 active minutes** signup → first verified AI read; record actuals
even if over. "Active" excludes export-generation waiting on third parties.

| # | Step | Pass looks like | Record |
|---|---|---|---|
| 0 | Open https://lorebookai.com logged out | Wisp section renders, trailer plays with poster, trust copy present, pricing/upgrade reachable, no console errors. Hard-refresh once; note what a true first visit showed | Screenshot, bundle behavior |
| 1 | Sign up with synthetic email | Confirmation arrives; golden-path onboarding starts (start export first → connect AI while waiting); zero Abel-lore leakage | Time to inbox, time to onboarding |
| 2 | Drop fixture zip | Preview shows counts/dates + dropped-content note before anything is stored; confirm import; weaving completes | Preview screenshot vs ground truth |
| 3 | Inspect eras/timeline/people | Eras match ground truth in order; stories show occurred-at dates, not import day; people deduped sensibly | Date errors listed by story |
| 4 | Connect one AI (Claude custom connector, MCP endpoint), read-only first | Consent screen shows scopes in plain language; approve read-only | Consent screenshot |
| 5 | Ask verbatim: **"What chapters of my life do you know?"** | Answer comes from `get_eras`, matches synthetic eras in order, no invented eras | Full answer pasted to results file |
| 6 | Ask one search question only the fixture can answer | Correct story/people returned with provenance/date | Q + A verbatim |
| 7 | Try a write from the read-only connection | Impossible: write tool absent or denied + audit-logged | Screenshot/log line |
| 8 | Reconnect with write scopes; `ingest_story` one synthetic event | Appears in UI with provenance and in "Who touched your lore" audit log | Audit screenshot |
| 9 | Attach the fixture handle to its person | Handle shows on character; invalid/wrong-host handle rejected if tried | Pass/fail + error wording |
| 10 | Export from UI; download and open the file | Inventory which of stories/entities/relationships/eras/handles/audit/provenance are present vs absent — claim only what's in the file | File inventory list |
| 11 | Disconnect the AI (Settings → Integrations); immediately retry an MCP read | Read fails. Screenshot the failure | Failure evidence |
| 12 | Delete one synthetic story | Search/timeline/eras no longer return it | Before/after |
| 13 | Pricing/upgrade page vs Stripe checkout (test mode or stop before paying) | Numbers match §2 exactly; cancel wording says cancel ≠ delete account. **Do not complete a charge without Abel's explicit approval** | Price screenshots |
| 14 | Mobile-width pass: landing, onboarding, connect | No overflow, tap targets usable, consent readable | Screenshots |
| 15 | Delete the test account | Sign-in dead, MCP access dead; UI wording matches actual result; backup/log retention stated honestly | Exact wording vs result |

### 1.4 Score sheet (fill during run, file with evidence)

```
Run date/time (PT):            Tester:
Phase times: signup ___  preview ___  weaving ___  connect ___  chapters answer ___
Total active minutes to first verified AI read: ___
Steps passed: __/16   Blockers (numbered, worst first):
1. 2. 3. 4. 5.
Abel-lore leakage: none / describe
Export inventory present:        absent:
Disconnect revocation proven: yes/no    Delete proven: yes/no
Verdict: PASS (stranger-ready) / FAIL (fix top 5, re-run)
```

**Pass bar:** steps 0–12 and 15 pass, chapters answer correct, no leakage,
total active time recorded (≤20 min is the goal, not a fudge factor — an
honest 35 with named friction beats a claimed 15).

### 1.5 Run B (only after Run A passes)

One volunteer with a real export (ChatGPT/Gmail/Spotify), concierge-style,
same script and score sheet, volunteer keeps their account. This is the
first real-data proof; recruiting that volunteer is outreach and needs
Abel's separate go — not authorized by this doc.

---

## 2. Pricing / caps proposal

### 2.1 The offer

| Tier | Price | Who | Caps (visible before purchase) |
|---|---|---|---|
| **Free — Lorekeeper Starter** | $0 | Anyone | 1 connected AI (read + write), **30 ingestions/mo**, 1 import preview + small import, basic eras, export/delete/disconnect always free |
| **Founding Lorekeeper** | **$79/yr** (≈$6.58/mo) **or $10/mo** | **First 100 paying users only**, price locked while continuously subscribed | **5 connected AIs**, **500 ingestions/mo**, bulk importers, canonical eras, handles, audit log, priority support |
| Pro (after founding closes) | $99–119/yr or $15/mo (startup-plan range; finalize from cost data) | Everyone after #100 | Higher ingestion/AI caps, advanced review/truth tools |

Definitions that must be on the pricing page, in plain words:

- **Ingestion** = one story woven in, however it arrives: journal entry,
  agent `ingest_story`, or one imported item. Reads/searches/chapters asks
  are not ingestions and stay generous — reads are cheap, writes are metered.
- **Cap behavior:** hitting the cap pauses new weaving/imports until next
  cycle or an overage pack; it never deletes lore, never blocks export,
  delete, disconnect, or reading your own lore. No surprise bills.
- **Overage (later, not at founding launch):** e.g. $5 / 500 ingestions,
  opt-in only. Ship founding without overage; add it when someone actually
  hits 500 and asks.
- **Founding lock:** $79/yr or $10/mo for as long as the subscription stays
  active; cancel and rejoin later = then-current price. Not a lifetime deal,
  not unlimited AI — the Mem/Rosebud lesson is flat price + background AI
  burn. No lifetime tier.
- **Paywall moment:** after magic, not before. Free reaches import preview →
  eras → 1 AI → chapters answer. Founding unlocks more AIs, bulk imports,
  ongoing weaving volume. Export/delete/disconnect are never paywalled —
  charge for weaving/sync/volume/support, never for getting your life back.
- **Refund/cancel:** cancel anytime in Stripe portal; cancel ≠ delete
  account/lore; refund policy stated before checkout (propose: full refund
  within 14 days of first charge, Abel to confirm).

### 2.2 Reconciling the live $20/month

The upgrade page today says **Pro $20/month, 7-day free trial, card up front**
(repo copy, Dec 26). That conflicts with founding $79/yr / $10/mo in three
ways: price (2× the founding monthly), framing ($20/mo is Letta-Pro/developer
territory; proven consumer AI-journal willingness is $12.99–14.99/mo —
Rosebud/Mindsera, Dec 26 research), and sequence (charging $20 before the
stranger test passes is friction before magic).

Proposal, in order:

1. **Do not sell $20/mo to strangers.** Before any public pricing push,
   replace upgrade copy with Free + Founding ($79/yr / $10/mo, first 100,
   caps listed). Until then the page is effectively unpriced marketing —
   fine while invite-only, wrong the day a directory listing goes live.
2. **Grandfather anyone already on the $20 trial/plan** (check Stripe first —
   §3.4; known paying users = none as of Dec 26): offer founding price
   automatically, never raise anyone silently. If the count is zero, this is
   a one-line check, not a migration.
3. **Keep the $20 Stripe price object, archived/inactive — don't delete it.**
   It becomes the future heavy/Pro-plus anchor if agent-write volume ever
   justifies a $20 tier with much higher caps. Deleting price history only
   creates reconciliation pain.
4. **Trial:** keep a trial only if it starts after activation (import +
   connect done); a card-up-front trial on an empty graph measures signup
   friction, not value. Propose: no card to start Free; founding checkout
   after magic; 14-day refund instead of 7-day trial. Abel decides.

### 2.3 Margins — honest model, assumptions labeled

Knowns: Railway Hobby is $5/mo (Dec 25 memory; verify §3.2). Unknowns that
must be measured before locking caps: **extraction cost per ingestion** and
current Supabase/Vercel plan costs. Model below is sensitivity math, not a
claim — replace the bracketed assumptions with dashboard numbers (§3).

Stripe fees (US, 2.9% + $0.30): $79 annual → fee $2.59, **net $76.41/yr
($6.37/mo)**. $10 monthly → fee $0.59, **net $9.41/mo**. Annual is worth
pushing: cash up front, one fee, less churn noise.

Variable cost per founding user at full 500-ingestion cap:

| Extraction cost / ingestion | 500/mo cost | vs $6.37/mo net (annual) | vs $9.41/mo net (monthly) |
|---|---|---|---|
| $0.005 (cheap model, short stories) | $2.50 | +$3.87 before infra/support | +$6.91 |
| $0.02 | $10.00 | **−$3.63 — loses money** | −$0.59 — loses money |
| $0.05 (long imports, rich extraction) | $25.00 | **−$18.63** | −$15.59 |

Read: **the cap is only safe if measured cost/ingestion is ≲$0.01**, or the
cap drops. Decision rule before launch: measure real cost/story in
production over Abel's own imports + Run A/B; set founding cap so that
`cap × cost ≤ ~$3/mo` (≈half of annual net, leaving room for infra/support).
Examples: at $0.02 → cap 150/mo; at $0.005 → cap 500/mo is fine. Most users
won't hit the cap monthly — bulk import is a one-time spike — so also add a
**one-time founding import allowance** (e.g. first bulk import up to N items
included, N set from the same math) instead of raising the monthly cap for
everyone. Free tier at 30/mo: worst case $0.60/user/mo at $0.02 — acceptable
acquisition cost only with abuse rate-limits (§3) and no background jobs.

Fixed-cost floor (verify in §3, brackets are placeholders): Railway Hobby
$5/mo + Supabase [plan?] + Vercel [plan?] + domain/email [?]. At 100 founding
annual users: gross $7,900/yr, net after Stripe ≈ $7,641/yr — covers a
$50–150/mo infra floor many times over *if* variable cost is capped per
above. At 10 founding users (~$764/yr net) it roughly covers Hobby-tier
infra and nothing else — that's the honest "first cohort" expectation.
Support time is the unpriced cost; priority support for 100 founders must
mean a real response-time promise Abel can keep alongside AnySignal hours.

### 2.4 Enforcement checklist (build/verify before first charge)

- [ ] Founding seat counter: hard stop at 100 paid founding subscriptions;
      seat frees only on refund/chargeback, not on cancel-and-rejoin games.
- [ ] Ingestion meter counts all paths (journal, agent write, each import
      type) against one monthly counter; user can see usage + reset date.
- [ ] Cap-hit UX: pause + explain + upgrade/overage path; reads/export/
      delete/disconnect unaffected. Test with a capped test account.
- [ ] Stripe products/prices match page copy to the cent ($79/yr, $10/mo);
      webhook updates plan state; failed payment → grace period → downgrade
      to Free caps, lore untouched.
- [ ] Tax handling decided (Stripe Tax on/off, stated at checkout).
- [ ] No "end-to-end encrypted" or other unverified claim anywhere in the
      purchase path (present in upgrade.tsx earlier Dec 26; PR #677 merged
      Dec 26 removing the false E2EE claim — verify live copy, don't assume).

---

## 3. Dashboard checklist — Supabase / Railway / Vercel / Stripe / Claude

How to use: Abel/parent in each dashboard, ~10 min per service. Record
plan, monthly cost, and the evidence line for each box; those numbers feed
§2.3. **Env var values are never copied into docs/chat — names only.**
No plan upgrades, charges, or submissions from this checklist without
Abel's explicit approval of that exact change.

### 3.1 Supabase

- [ ] Project/plan + monthly cost recorded; **Disk IO Budget** status —
      Dec 25 email said lorekeeper budget depleting, startup plan says
      mitigation done: confirm current graph, not either claim.
- [ ] Legacy DB password rotation: memory conflict (authorized Dec 24, "not
      done" vs startup plan "done") — verify which is true; production
      password untouched either way. Rotation itself = Abel-approved change.
- [ ] Auth: redirect URLs = lorebookai.com (+ localhost dev only), email
      confirmation + password reset templates sane, rate limits on.
- [ ] RLS enabled on user-data tables; spot-check one policy per table class;
      service-role key only in server env (Railway), never in Vercel client.
- [ ] Backups: plan's backup/PITR reality recorded; retention statement on
      trust page matches it word-for-word.
- [ ] Storage buckets + egress usage vs plan; largest tables identified
      (imports/audit growth = Disk IO driver).
- [ ] Logs: no lore content/secrets in logs; error rate last 7 days noted.

### 3.2 Railway

- [ ] Plan (Hobby $5/mo expected) + current usage/bill; **usage cap/alert
      set** so a runaway import can't silently burn money.
- [ ] Production service deploy source = GitHub main; health endpoint
      commit SHA matches latest merge; last deploy time recorded.
- [ ] Env var names inventory (names only): DB, Stripe, AI provider keys,
      OAuth — each present, none duplicated/stale; no secret in repo.
- [ ] Metrics: CPU/RAM/restarts last 7 days; crash loop = blocker for
      stranger test.
- [ ] Custom domain/API domain + TLS valid; CORS origins = lorebookai.com
      (+ named clients), not wildcard.

### 3.3 Vercel

- [ ] Project/plan + cost; production branch + domain lorebookai.com
      (apex + www behavior) recorded; latest production deployment commit
      matches main; trailer/Wisp bundle actually served (hard-refresh check
      from §1 step 0).
- [ ] Env vars: only public/client-safe keys in Vercel; preview deployments
      not pointing at production DB/Stripe live keys.
- [ ] Analytics: activation funnel events present (signup, import start/
      finish, connect, chapters ask) with **no lore content** in payloads.
- [ ] Spend/usage alerts on; build failures last 7 days noted.

### 3.4 Stripe

- [ ] Mode discipline: test vs live keys separated; which mode the live
      upgrade page checkout actually uses today.
- [ ] Existing products/prices inventoried: the $20/mo Pro price + trial
      config; **any real subscribers/trials?** (expected none — this decides
      whether §2.2 grandfathering is real or moot.)
- [ ] Webhook endpoint live + recent deliveries succeeding; customer portal
      (cancel/update card/invoices) enabled and worded cancel ≠ delete.
- [ ] Founding prices ($79/yr, $10/mo) created in **test mode first**;
      live creation only on Abel's go. Coupon/seat-cap mechanism chosen
      (§2.4) — Stripe alone won't enforce "first 100."
- [ ] Payout bank, tax settings (Stripe Tax decision), refund policy text,
      receipt emails, dispute alerts to an inbox Abel reads.
- [ ] Radar/fraud defaults on; no card data touches LoreBook servers.

### 3.5 Claude (connector + directory readiness — no submission)

- [ ] Abel's Claude plan tier confirmed (paid plan required to submit to
      Connectors Directory; submission itself is Abel's separate tap).
- [ ] Custom connector added with production MCP endpoint; **every tool
      called** at least once (read + write scopes); titles/hints correct;
      failures logged against directory-pack blockers (fetch memory-id,
      hivemind titles, destructiveHint).
- [ ] Seeded synthetic test account ready for reviewer handoff (password
      auth, no MFA/magic-link dependence, synthetic lore only — never
      Abel's graph); credentials stored for Abel, not in this doc.
- [ ] Directory draft fields (docs URL, privacy URL, support email, icon,
      slug `lorebook` is permanent) reviewed against verified claims only.
- [ ] **Do not submit** from this checklist. Same for ChatGPT/Meta/MCP
      registry doors in the directory pack.

### 3.6 Close-out

- [ ] One dated note filed with: plan+cost per service, Disk IO status,
      Stripe subscriber count, measured cost/ingestion, stranger-test
      verdict. That note replaces every bracketed assumption in §2.3.
- [ ] Decisions for Abel, in one list: refund window, trial vs no-trial,
      founding cap after cost measurement, support email, submit/no-submit
      per directory. Nothing proceeds on silence.

---

*Prepared Dec 26, 2026 as a staging doc. No outreach, charges, submissions,
or merges were performed in preparing it.*
