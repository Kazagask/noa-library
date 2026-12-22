# NOA-V5-AKASHA-001 FINAL candidate

Base: feature/noa-v5-akasha-001 at 394815442fb41f811340e32857cff37c2611f4eb.
This is a breaking candidate; no hosted deployment or campaign migration has been performed.

## Contract

* Keep persistent structured references (including fatherId/motherId and other
  existing V5 fields) and operations unchanged. Card projection adds a bounded
  `$ref` dictionary keyed by referenced business key; values are shallow
  summaries, not another authority. Read omitted references via
  state_read view:value path:/$ref, or one via /$ref/<escaped-key>. All
  continuations use the worldline revision. Writes cannot persist $ref.
* New Campaigns use the six V5 partitions; existing legacy lines are not
  converted implicitly. A V5 restart consumes the current shared template by
  expectedRevision, not a published version, and creates a new instance
  without a live setting binding. Setting and template edits are
  Campaign-scoped with CAS revisions. State reads never merge template defaults.
* V5 Action management uses saveAction, enableAction, disableAction and
  deleteAction. Save accepts config, optional program/asset content, and
  expectedRevision (0 for creation). Internal immutable snapshots are kept for
  historical receipts only. V5 legacy publication/activation operations reject.
  Existing unadapted Programs remain non-executable; no new effect engine.
* The ui_view surface=v5 returns a built-in MCP Apps descriptor independently
  of Action receipts or HTML assets. The existing three host implementations
  render the V5 panel and use the bridge for bounded reads and explicitly
  confirmed single-path operations. Admin worldline selection can use the same
  renderer; no GPT-generated UI is claimed as a mounted MCP App.
* V5 graph writes, legacy todo updates and derived chat-group sync are blocked.
  Episodes and historical data remain readable. Legacy physical storage and
  old tools needed by unmigrated worlds remain; no ECS or graph authority is
  introduced in V5.
* Migration activation is one scope CAS batch, increments revisions and updates
  state_hash, clears staged stale V5 records and refuses conflicting shared
  definitions. Source receipts and Action-last pointers are scoped before
  limiting; current settings/templates and campaign presentation can be
  transported. Legacy ambiguous versions are omitted rather than guessed.
  Internal historical records may remain physically present.

## Validation and release boundary

73/73 targeted tests passed (read/write, world, migration, direct actions,
creation, V4 worldline and MCP Apps regression); typecheck 0/0 in this environment.
Full suite: candidate 410 tests (380 pass, 27 fail, 3 skipped); exact base 406 tests (376 pass, 27 fail, 3 skipped). Failure names match. R1550 fixtures are absent in this workspace and QUERY-04 order fails on both. Hosted client verification is a distinct gate. This source
candidate is not a release authorization. Mobile device smoke and actual
ChatGPT MCP Apps mounting must be verified in INFRA-001 before production.
