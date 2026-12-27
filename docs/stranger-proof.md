# 👻 Stranger proof — fixture import

Synthetic fixture (Alex Example) preview: secrets dropped before preview/storage,
eras sorted by occurred date (not import day), every chapter carries
`import:fixture` provenance, chapters answer cites era + year + provenance.
Connect read-only (`memory:read`) can read chapters; write is denied without
`memory:write`. Signed-in browser proof still required for a live pass claim;
this module + tests cover the deterministic failures.
