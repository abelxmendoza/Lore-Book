# 👻 Hivemind for all users + steal-list features

## Hivemind (opt-in, scoped, revocable, audited)
- Available to every signed-in user who explicitly opts in: `PUT /api/hivemind/consent {optIn:true}`; check with `GET /api/hivemind/consent`. Default off; never-asked = off.
- Consent is server-set `app_metadata.hivemind_opt_in`; revoking (`optIn:false`) overrides any grant and stops REST + `hivemind_*` MCP tools immediately. Connected AIs keep only what they already read — stated plainly, not hidden.
- Scopes: `hivemind:read` / `hivemind:write` per connected AI, separate from lore scopes. Disconnect/revoke per AI in Connected Apps.
- Audit: every hivemind MCP call (ok/denied/error) is audit-logged with tool + key names only, never checkpoint/memory text. Consent changes log user + time, no content.
- No cross-user leakage: every hivemind query filters `user_id`; RLS policies are own-rows-only; hivemind is shared only among one user's own connected AIs, never across users.
- Honest limit: no in-app toggle UI yet — consent is API + agent prompt today; UI toggle is building, not claimed live.

## Steal list — honest status
| Feature | Status |
|---|---|
| Approval-first typed memory units (fact/event/person/place/preference/decision/milestone) | Built (helpers + tests; MRQ is the approval surface) |
| Selective recall (approved only, sensitive gated, type/tag/date filters) | Built (helpers + tests) |
| Installer steps per AI (Claude/ChatGPT/Gemini/Muse) | Built (guide/agent-setup) |
| Recall benchmark (precision/recall) | Built (helper + test; no public benchmark claim) |
| Mem rescue importer | Built, real sample untested, deadline 2027-01-15 |
| Paywall capture after magic moment | Planned — founding price proposed, no checkout wired; export/delete/disconnect/revoke never paywalled |
| Export databases (Markdown/PDF/JSON/CSV/SQLite-ready) | Built export; SQLite file itself planned |
| Wrapped: eras/photos/memories year recap | Built counts helper; photos only if user imported them, no invented memories |
