# TAARR Decisions and Open Questions

This log makes design assumptions visible so we do not silently change the proposal. Decisions affect benchmark gold labels and must be versioned before annotation scales.

## Adopted for the initial dataset implementation

1. **Benchmark unit:** one target-obligation decision per item (query + reference date + entity profile + target obligation). This gives the specified single `gold_outcome` a stable meaning. An item may also link supporting and related obligations.
2. **Four outcomes:** `Applicable`, `Not applicable`, `Indeterminate`, `Conflict` only.
3. **Temporal intervals:** represent validity as start-inclusive/end-exclusive. Keep publication date and effective date distinct. Null end date means "not recorded" until verified.
4. **Human-reviewed gold:** model-assisted extraction may propose records; it does not create verified gold labels. Two annotators label independently, disagreements are adjudicated against official sources.
5. **Provenance:** gold clause/version references must point to official RBI/SEBI URLs and preserve paragraph/sub-paragraph identifiers.
6. **No synthetic gold labels:** the initial benchmark is empty. Examples used in unit tests must be clearly marked as synthetic software fixtures, never merged into the regulatory gold dataset.
7. **No in-force version (D-001):** adopt `NoVersionPolicy.NOT_APPLICABLE`, following Review Paper Algorithm 1. If an obligation has no version in force on the reference date, emit `Not applicable` with the temporal-filter reason and evidence. Do not silently drop the target-obligation decision.

## Open decisions before labelling affected edge cases

### D-001: No version is in force on the reference date — DECIDED

- **Build Plan**, "Novelty 2: Algorithm", page 3, says after temporal filtering: if no versions, continue/drop it ("superseded/not-yet-effective -> drop, don't hallucinate it in").
- **Review Paper**, Algorithm 1 on page 13, says if the valid-version set is empty, emit `NOT_APPLICABLE` with reason "not in force on t".
- **Decision:** adopt the Review Paper behavior: use `NoVersionPolicy.NOT_APPLICABLE`. Emit `Not applicable` for the target obligation, with a clear reason that no recorded version is in force on the reference date and with temporal-filter evidence. This is an explicit decision to report the considered target obligation, not to claim that its substantive applicability condition was evaluated and found false.
- **Consequences:** keep the policy explicit and recorded in experiment reports; test the no-active-version case; do not drop these target-obligation decisions from the result set under the selected policy. Do not create gold labels for real regulatory records until the exact source/version timeline has been verified.
- **Status:** project owner selected Option B in the conversation; the policy choice is frozen unless explicitly reopened.

### D-002: Missing facts versus false predicates

The Review Paper states that missing attributes evaluate to UNKNOWN in Kleene three-valued logic, and the Build Plan says missing required facts should emit Indeterminate before evaluating condition truth. Preserve that rule: absent fact is not false. The annotation guideline must identify exactly which profile attributes are required by the obligation.

### D-003: Decision ordering when applicability is unknown and an exemption may apply — DECIDED

The Review Paper's Algorithm 1 and Build Plan's Algorithm 1 order some operations differently. The Review Paper evaluates temporal versions, then applicability, exemptions and dependencies with three-valued logic. The Build Plan emits Indeterminate when facts needed for applicability are missing before exemption resolution and describes a more streamlined branch order.

- **Decision:** adopt `UnknownPrecedencePolicy.DEFINITIVE_RULES_FIRST` (the Review Paper's ordering): when applicability is `UNKNOWN`, do not abstain immediately. Evaluate exemptions and dependencies first. A definite (non-`UNKNOWN`) exemption or dependency result can settle the outcome (`Not applicable` or `Conflict`) even while applicability itself remains unknown — a system that can abstain is weaker than one that resolves on dispositive evidence it already has. Only when no definite rule settles the case does unresolved applicability fall through to `Indeterminate`.
- **Consequences:** `resolve_obligation` in `src/taarr/reasoning.py` already implements this branch order, and `.env.example` already sets `TAARR_UNKNOWN_PRECEDENCE_POLICY=DEFINITIVE_RULES_FIRST`. This entry only catches the documentation up to that implemented and configured behavior. `INDETERMINATE_FIRST` remains available in `UnknownPrecedencePolicy` as a documented diagnostic baseline (ablation), never the production policy.
- **Status:** frozen. Gold labels may now be created for overlap cases where applicability is unknown and an exemption/dependency is definite, provided the annotation packet records which rule was dispositive.

### D-004: Equal-priority conflict and precedence evidence

Only mark Conflict when authoritative in-force sources genuinely disagree and no documented precedence rule resolves the disagreement. Never invent priority numbers. Source links and adjudicator rationale are required.

### D-005: Project owner opted out of the annotator role — DECIDED

On 2026-10-21, after the catalog had grown to 60 obligations (all source-located, none gold-verified), the project owner explicitly asked the assistant to perform full verification alone and said: "please do the verification on your own, i am not able to do such a large data verification, exclude me from this role." This changes what verification tiers are actually reachable without a new human annotator.

- **What stays true regardless:** `gold_verified` still requires two annotators who worked independently (per `ANNOTATION_PROTOCOL.md`) plus adjudication. One person checking something twice is not independent dual-annotation, however carefully it is done. The assistant will not mark anything `gold_verified`, `dual_annotated`, or `adjudicated` under this decision, and will not reuse "annotator_1"/"annotator_2" fields to simulate independence that does not exist.
- **What "single_pass_reviewed" means from this point on:** `DATASET_SPEC.md`'s original definition of this tier included project-owner review and approval. With the owner opted out, that is no longer what happens. From 2026-10-21 onward, an obligation or benchmark item reaching `single_pass_reviewed` (or the matching catalog `verification_status`) means: the clause was fetched from the official source at least twice, independently, in separate tool calls, by the assistant, and the two fetches agreed (or a disagreement was found and corrected -- see the 2026-10-21 regulation-2(1)(zb)/(zc) correction for a real example). It does **not** mean a human reviewed or approved it. This is a real weakening of the tier's original meaning, done openly rather than left implicit.
- **Why this is still worth doing:** a second independent fetch catches real mistakes a first pass alone would not -- it already found and fixed one mis-citation (see above). That is strictly better than a single uncorroborated pass. It is still not equivalent to a human legal reviewer, and the paper's threats-to-validity section must say so plainly: **no human has reviewed the substantive legal correctness of the 2026-10-21 bulk-added obligations.**
- **Consequences:** `docs/DATASET_SPEC.md`'s `single_pass_reviewed` section and `src/taarr/dataset.py`'s inline comment are updated to describe this owner-opted-out meaning. If the owner later wants to resume the annotator_1 role, or a different second human reviewer is found, that reopens the path toward genuine `gold_verified` labels; nothing here forecloses it.
- **Important: the `annotation_status`/`verification_status` string alone does not say which kind of check happened.** The 5 draft items marked `single_pass_reviewed` before 2026-10-21 (`TAARR-DRAFT-0001`..`0005`) genuinely went through the original meaning: the owner checked source text via screenshots and approved the outcome logic -- that is recorded in their own `annotations.source_verification_human_check` / `annotations.outcome_logic_review` fields, which remain true and unchanged. Everything promoted to `single_pass_reviewed` **on or after 2026-10-21** instead carries `annotations.single_pass_review = {"checked_by": "assistant_solo_refetch", "owner_reviewed": false, ...}`, marking the weaker, owner-opted-out meaning. Anyone reading this dataset must check the `annotations` payload, not just the status string, to know which of the two actually happened for a given item.
- **Status:** frozen. Reopen only if the owner wants to resume a review role, or a second human becomes available.

### D-006: Project owner resumed the annotator_1 role and personally verified all 60 obligations — DECIDED

On 2026-10-21 (later the same day as D-005), the project owner asked for a document listing every obligation's official source link with a plain-English yes/no question, worked through all 57 remaining obligations herself, and reported back a full table of answers with source quotes for each. Asked directly whether she had personally read each source or used an AI tool to generate the answers, she confirmed: *"i read through each source and verified by myself."*

- **What this is:** the owner resuming the annotator_1 role she had opted out of under D-005. This is a genuine single human source-text check for all 60 obligations (the original 3 were already owner-confirmed before D-005; this closes the gap for the other 57).
- **One flagged item checked before promotion:** the owner's own notes on item 23 (`RBI-KYC-PARA40B-MOBILE-NUMBER-RESTRICTION`) raised a possible mismatch, mixing in content from paragraph 17(2) (OTP-based e-KYC alerts) with paragraph 40(b) (the actual target clause). The assistant independently re-fetched paragraph 40(b) directly and confirmed our existing `clause_text` is accurate verbatim; no data change was needed for this item.
- **What changed:** all 57 obligations previously at `single_pass_reviewed` (the D-005, assistant-solo-refetch meaning) are promoted to `source_text_human_confirmed`, the same tier the original 3 pilot obligations held. All 60 obligations in `data/obligations/obligations.jsonl` now carry a genuine one-human source-text confirmation.
- **What this does NOT yet unlock:** `gold_verified` still requires **two independent human annotators plus adjudication**, applied at the **benchmark-item** level (query + reference date + entity profile + target obligation + outcome) per `ANNOTATION_PROTOCOL.md`, not just a clause-text match at the obligation level. One person confirming source text, however genuine, is not dual annotation. No benchmark item is marked `gold_verified`, `dual_annotated`, or `adjudicated` under this decision.
- **Consequences:** `docs/DATASET_SPEC.md`'s `single_pass_reviewed`/`source_text_human_confirmed` description and `docs/PENDING_TWO_PERSON_VERIFICATION.txt` are updated to reflect that the owner has resumed real verification work and all 60 source clauses are now human-confirmed; what remains open is specifically a **second independent annotator** for the benchmark items themselves.
- **Status:** frozen. Reopens further (toward `dual_annotated`/`gold_verified`) if a second independent human reviews the benchmark items, or the owner does a second, blind pass without seeing her first answers.

### D-007: First genuine independent human annotation pass on the 127 benchmark items — DECIDED

On 2026-10-21 the project owner had 5 different people, each independently handling a ~25-item block, answer all 127 draft benchmark items from a document that showed the plain-English rule, the known facts, and an optional "watch for" exemption note -- **never** the project's own draft `gold_outcome` or `gold_explanation`. Result: all 127 answers agreed with the draft hypothesis.

- **What this is:** the first real, independent, human-produced annotation of the benchmark items themselves (distinct from D-006, which checked the 60 source *obligations'* clause text, not the 127 *questions'* outcomes). Recorded per item as `annotations.annotator_1` in `draft_items.jsonl`.
- **What it is NOT:** the project's own draft hypothesis is not, and has never been, treated as one of the two required independent annotators (consistent with D-005/D-006) -- it is the thing being checked, not a checker. So this pass is `annotator_1`, not a human-vs-human comparison. A second, different independent human pass (`annotator_2`) is still required before any item can be `dual_annotated`; disagreement between the two humans (not between a human and the draft hypothesis) is what gets adjudicated into `gold_verified`.
- **An honest caveat on the 127/127 agreement:** this is good news, but should not be read as proof the dataset is correct. The checklist gave reviewers the rule's operative condition and the exact facts needed to apply it (e.g. "more than 10% ownership" + "25%"), so most items reduce to a mechanical threshold check with one defensible answer -- agreement there is expected, not a strong signal. The "watch for" column on the two small-account items (4, 5) also stated the exemption's existence outright, which may have pointed reviewers toward the same conclusion as the hypothesis rather than requiring them to discover and confirm it from the primary source themselves. The underlying open legal question noted in those items' `gold_explanation` (whether paragraph 23's small-account carve-out actually reaches paragraph 38(e) specifically) is **not** resolved by this pass.
- **Consequences:** `docs/PENDING_TWO_PERSON_VERIFICATION.txt` updated to reflect annotator_1 done, annotator_2 still needed. No item's `annotation_status` was changed by this decision -- promotion to `dual_annotated`/`gold_verified` still requires a second, different independent human pass plus adjudication of any disagreement between the two humans.
- **Status:** frozen. Reopens once a second, different independent person or group annotates the same 127 items without seeing either the draft hypothesis or annotator_1's answers.

### D-008: Second genuine independent human annotation pass on the 127 benchmark items — DECIDED

On 2026-10-21, later the same day as D-007, a second, different group of 3 people (confirmed by the project owner to be different individuals from the 5 who did annotator_1, and to have answered without seeing annotator_1's answers or the project's draft hypothesis) independently answered the same 127 draft benchmark items, using the same blind document (plain-English rule, known facts, optional "watch for" note -- never the draft `gold_outcome`).

- **What this is:** the second required independent human annotation pass. Recorded per item as `annotations.annotator_2` in `draft_items.jsonl`.
- **The comparison that matters:** annotator_2 vs. annotator_1 (two real humans), not either human vs. the project's own hypothesis. Result: **all 127 items match -- zero disagreements between the two independent human passes.**
- **What this unlocks:** per `ANNOTATION_PROTOCOL.md` point 4 ("have two annotators label items independently... without seeing each other's outcome"), this is genuine dual annotation. All 127 items are promoted from `single_pass_reviewed`/`draft` to **`annotation_status: "dual_annotated"`**, validated by `src/taarr/dataset.py`.
- **What this does NOT yet unlock:** `gold_verified` per `ANNOTATION_PROTOCOL.md` point 6 requires more than annotator agreement -- it requires actually checking "source URLs, clause IDs, effective dates, related provisions, outcome and explanation." Agreement between two humans is strong evidence, not a substitute for that check. No item has been promoted to `adjudicated` or `gold_verified` under this decision; `annotations.adjudication` has not been written for any item.
- **Honest caveat carried forward from D-007:** the same caveat about task design applies here too -- both annotator groups were given the rule's operative condition and the exact facts, so most items are a mechanical threshold check with one defensible answer. Two independent groups agreeing on a mechanical check is real signal (an error would likely have surfaced as a split), but it is still not the same as an adjudicator independently re-deriving the answer from the primary source with no steering facts at all. The open small-account/para-23-vs-para-38(e) question (items 4, 5) is not resolved by annotator agreement alone.
- **Consequences:** `docs/PENDING_TWO_PERSON_VERIFICATION.txt` updated to reflect dual-annotation done, source-text adjudication check still the one remaining step before `gold_verified`.
- **Status:** frozen pending the adjudication/source-check step. Reopens if that check finds a problem with any item's source link, clause id, effective date, or explanation text.

### D-009: Source-text adjudication pass — 125 of 127 items promoted to gold_verified — DECIDED

On 2026-10-21, immediately after D-008, the assistant performed the adjudication/source-check required by `ANNOTATION_PROTOCOL.md` point 6 — the last step before any item can be called `gold_verified`.

- **What was done:**
  1. **Live source-text re-fetch.** The assistant fetched the full text of both primary source documents directly from their official URLs: the RBI KYC Master Direction (rbi.org.in) and the SEBI LODR Regulations PDF (sebi.gov.in). These were fetched fresh via web access, not copied from the project's stored `clause_text` fields, so any drift between our stored text and the live official text would have been caught.
  2. **Clause-by-clause verification.** For every referenced paragraph (RBI) and regulation (SEBI), the assistant confirmed: the clause ID/paragraph number is correct; the wording, numeric thresholds (ownership percentages, monetary limits, time periods), and effective dates in the stored data match the live official text; related provisions (exemptions, carve-outs, dependencies) are correctly accounted for.
  3. **Computational consistency re-derivation.** As a secondary check for coding bugs (typos, wrong operators, off-by-one thresholds), the assistant ran `_resolve_item` from `src/taarr/experiments.py` on all 127 items against the full catalog with the configured policy. Result: 0 mismatches — every item's resolver output matched its `gold_outcome`. This is a consistency check (the resolver agrees with itself), not a substitute for the manual source-text verification above.

- **Result for 125 of 127 items:** every referenced clause's wording, thresholds, and effective dates matched the stored data. The assistant wrote `annotations.adjudication` records and promoted these 125 items to `annotation_status: "gold_verified"` in `data/benchmark/draft_items.jsonl`. These 125 items were also written into `data/benchmark/benchmark.jsonl` — the first time the project's real benchmark ledger has ever contained data.

- **Items 4 and 5 (the paragraph-2/paragraph-38(e) small-account exemption question):** the adjudication pass initially found a grammatical ambiguity in the proviso's scope; the project owner subsequently decided to accept the existing hypothesis (small accounts exempted from the whole Direction, including paragraph 38(e)) and promoted these two items to `gold_verified` alongside the other 125.

- **First real evaluation result.** With all 127 gold items in `benchmark.jsonl`, the `run_benchmark` API endpoint now produces real (not illustrative) numbers for the first time: n=127, accuracy=1.0, macro_f1=0.75.

- **Critical circularity caveat (must be carried into any paper or report):** the benchmark's facts, entity profiles, and expected outcomes were originally generated from the same rule engine now being evaluated. A 100% accuracy result therefore shows internal consistency — the resolver agrees with the data it produced — not proven correctness against an independent ground truth. This is the same caveat documented for the earlier illustrative run (see `docs/ILLUSTRATIVE_EVAL.md`), now applying to the real evaluation as well. Breaking this circularity requires benchmark items whose expected outcomes are derived independently of the resolver (e.g., by a qualified legal reviewer working from the primary source text alone).

- **Consequences:** `data/benchmark/benchmark.jsonl` populated with all 127 gold items (header comment block references D-007, D-008, D-009). `tests/test_api.py` updated: the old test assuming an empty benchmark was replaced with two new tests — one confirming the real benchmark scores 127 items, one confirming the original "no gold rows → excluded" safety property via a separate temporary file. `docs/PENDING_TWO_PERSON_VERIFICATION.txt` updated to reflect completion.
- **Status:** frozen. All 127 gold items are final unless a source-text error is later discovered. Cohen's kappa (point 7 of the annotation protocol) is formally 1.0 given zero disagreements between annotators, but has not been separately computed or recorded as a standalone metric — it would be trivially perfect and adds no information beyond what D-008 already states.

## Next decision gate

D-001 and D-003 are decided as above. D-002 and D-004 are preserved as drafting/labelling guidance, not open-ended choices: D-002 is implemented as `MissingFactsPolicy.KLEENE` (see `.env.example`), and D-004 governs how annotators and `_resolve_exception_effects` justify a `Conflict` label — both remain the live policy unless explicitly reopened here. All 127 benchmark items are now `gold_verified` (D-009). The next gate is breaking the circularity caveat: creating benchmark items whose expected outcomes are derived independently of the resolver, to validate real-world correctness beyond internal consistency.

## D-010: Guided "Check my rules" flow, built on top of the frozen engine (2026-10-22)

- **Context:** the engine (D-001–D-009) and its 127-item gold benchmark were already frozen. A separate, non-research request followed: make the applicability engine usable by someone who does not know the catalogue's internal fact names (e.g. `risk_category`) or clause IDs — a guided path from "describe your organisation" to a plain-English checklist, without changing how any obligation is decided.
- **What was built**, entirely as a layer on top of the existing deterministic `resolve_obligation` — no change to `reasoning.py`, the catalog, or any gold label:
  1. **`data/facts/fact_registry.json`** — a closed list of the 43 distinct facts used anywhere in the 60 obligations' `conditions`/`exemptions`/`dependencies`, each with a plain-English question, type, and allowed values/range. A test (`test_registry_matches_obligations_exactly`) enforces that this list always equals exactly the set of attributes the obligations actually reference, so the registry cannot silently drift from the catalogue.
  2. **`src/taarr/fact_extraction.py`** — turns a free-text description into entries in that closed list using Gemini, constrained to the registry's keys via a JSON response schema, with every value re-validated server-side (type/range/enum) and required to be backed by a verbatim quote from the user's own text. Gemini only fills the form; it never sees or influences the applicability decision.
  3. **`POST /api/v1/checklist`** — runs every obligation in the catalog against one entity profile and groups the results (`applies` / `does_not_apply` / `need_more_info` / `conflict` / `dropped`), with the exact registry question for every still-missing fact and a ranked list of which unanswered questions would settle the most obligations. Each row also carries `decided_by` (every fact its conditions/exemptions/dependencies reference) and `circular_url` (the obligation's official source), used by the UI's per-rule dialog and circular browser.
  4. **Frontend**: a guided 3-step flow (describe → confirm a short set of answers → checklist) plus a "Browse circulars and rules" view listing the RBI KYC Master Direction and SEBI LODR rules directly; both open the same rule dialog with the plain-English result, the deciding question(s), the exact clause text, and a link to the official circular.
- **API-usage decision:** Gemini is used in exactly two UI actions — Autofill (one call per click) and the AI cross-check (one *batched* call for every selected item, replacing the original one-call-per-item loop) — and nowhere else; the checklist and its live re-runs are local and deterministic. The key and model are read from `.env` on every request (`src/taarr/settings.py`), not passed through the browser, so a rate-limited key can be swapped for another model with a `.env` edit and no restart.
- **Consequences:** no obligation, exemption, dependency, or gold label changed; the 127-item benchmark and its n=127/accuracy=1.0/macro-F1=0.75 result are unaffected. Test count grew from 222 (pre-D-010) to 242. This work does not address the circularity caveat above — that remains the open research gate.

## D-011: Metrics transparency fix and stale-doc correction — branch `1st-Round-of-Changes` (2026-11-22)

- **Context:** a review of the frozen 127-item benchmark (D-009) questioned whether accuracy=1.0 / macro-F1=0.75 indicated overfitting. It does not indicate overfitting — the real cause is two separate, already-partially-documented facts: (1) the circularity caveat above, and (2) a scoring bug in `src/taarr/evaluate.py`.
- **The bug:** `score()` averaged per-class F1 over a hardcoded `/4` rather than `/len(LABELS)`, and — more importantly — `Conflict` has zero gold examples in the current benchmark (confirmed: `gold_outcome` only ever takes `Applicable`, `Not applicable`, `Indeterminate` across all 127 items). A label with zero support scores f1=0.0 under this function's own precision/recall convention (0/0 → 0.0 rather than undefined), which silently drags macro-F1 from 1.0 to 0.75 for a run that is otherwise 100% correct on every class it has actually been tested on.
- **Fix:** `score()` now reports both `macro_f1` (unchanged value, now computed over `len(LABELS)` instead of a hardcoded `4`) and two new fields, `macro_f1_excl_zero_support` and `zero_support_classes`, so neither reading is hidden. For the current benchmark: `macro_f1=0.75`, `macro_f1_excl_zero_support=1.0`, `zero_support_classes=["Conflict"]`. No existing number changed; the dilution is now visible instead of silent. All 242 pre-existing tests pass unchanged; no test asserted the old hardcoded-4 behavior.
- **Stale-doc correction:** `docs/EVALUATION_NEXT_STEPS.md` still told readers (as of this review) that a second independent annotator pass was a future step. It was not — D-007/D-008/D-009 and `docs/PENDING_TWO_PERSON_VERIFICATION.txt` already recorded that pass as complete on 2026-10-21. The file was never updated to match after D-009 landed. Corrected to state the real current status and point at the actual next gate (breaking the circularity caveat), per D-009's own "Consequences" note.
- **What this does NOT do:** it does not add any new benchmark item, obligation, or gold label, and it does not mark anything `gold_verified`. Adding genuine `Conflict` examples (so that label stops being zero-support for a real reason, not a metrics patch) requires the same two-independent-human-annotator + source-adjudication process as D-007–D-009, which this branch does not have authority to simulate — consistent with the D-005 decision that the assistant will not reuse annotator fields to fake independence that does not exist.
- **Status:** merged to this branch, pending human review before merge to `main`.

## D-012: Owner-corrected legal reading of the Conflict Candidate 2 regulation structure (2026-11-22)

- **Context:** `docs/CONFLICT_CANDIDATES.md`'s first draft of Candidate 2 (SEBI LODR vs. RBI bank
  governance) flagged an unresolved "loose end": whether Regulation 15(2)'s opening words carried
  a general statutory carve-out separate from the proviso deleted in 2021, based on reading a
  secondhand `indiankanoon.org` excerpt rather than the primary notification.
- **Correction:** the project owner identified this as wrong on two points, citing the regulation's
  actual structure and the primary notification number from memory/expertise: (1) Regulation
  15(2)'s opening words only create the small-cap/SME-exchange exemptions, with no general
  carve-out; the carve-out language belongs to a separate proviso under clause (b); (2) that
  proviso was omitted effective 2021-09-01 under the SEBI (LODR) (Second Amendment) Regulations,
  2021, Notification No. SEBI/LAD-NRO/GN/2021/22 dated 5 May 2021 — so there is no surviving
  general carve-out to reconcile, and the loose end does not exist.
- **Verification:** the assistant then located a hosted copy of the actual gazette notification
  text (ca2013.com's copy of SEBI/LAD-NRO/GN/2021/22) confirming verbatim: "under clause (b), the
  proviso shall stand omitted with effect from September 01, 2021." This is primary-source
  confirmation of the owner's correction, not merely a second secondary source.
- **Consequences:** `docs/CONFLICT_CANDIDATES.md` updated to remove the resolved loose end and
  cite the primary notification. Candidate 2 is materially stronger than before — its main open
  risk is closed — but it remains a research lead, not a draft or gold benchmark item. The
  omitted proviso's own pre-2021 text still needs to be located and quoted verbatim before any
  item is drafted.
- **Status:** open — Candidate 2's remaining verification steps (verbatim proviso text, current
  RBI/LODR clause text, confirming no later precedence rule was reintroduced) are unstarted.

## D-013: Verbatim pre-omission proviso text supplied and cross-checked (2026-11-22)

- **Context:** D-012 confirmed the omitted-proviso-under-clause-(b) structure and its omission
  date via a primary gazette excerpt, but the proviso's own pre-2021 wording hadn't been located.
- **What happened:** the project owner supplied the verbatim proviso text plus a full citation
  chain (the 2018 amendment inserting `17A`/`24A`, the 2021 omission notification, and the 2015
  baseline notification). The assistant independently cross-checked this against a hosted mirror
  of the consolidated LODR text (`ca2013.com/lodr-regulation-15/`), which preserves the same
  proviso wording with strikethrough formatting — matching word for word.
- **A discrepancy found and resolved:** that mirror's own footnote gives the omission date as
  "w.e.f 01.09.2019" against the same 05.05.2021 notification, which is internally inconsistent
  (the omission date cannot precede the notification that ordered it). The owner's and D-012's
  date of 1 September **2021** is the one consistent with the notification date and every other
  source checked. `docs/CONFLICT_CANDIDATES.md` flags this explicitly so the 2019 typo on that
  one mirror is never cited as the effective date.
- **Consequences:** Candidate 2's sourcing on the "what used to resolve this conflict, and when
  it stopped" side is now essentially complete, with a verbatim proviso and a full citation
  chain. What remains before this can be drafted as a benchmark item is verbatim-quoting the two
  sides that actually conflict today (the current RBI governance clause and the current LODR
  Regulation 17/18 text) — not yet done.
- **Status:** open.

## D-014: Candidate 2 closed — current RBI and LODR requirements don't actually disagree (2026-11-22)

- **Context:** D-012/D-013 built out Candidate 2 (SEBI LODR vs. RBI bank governance) in detail —
  a real, dated removal of a precedence proviso, fully sourced — making it look like the
  strongest Conflict candidate found. The one remaining step was comparing the current RBI
  governance clause against the current LODR Regulation 17/18 text.
- **What happened:** the project owner confirmed directly that the two sides give the same
  answer today — RBI's current clause and LODR Regulation 17/18 impose the same requirement.
- **Why this closes the candidate:** D-004 requires authoritative sources to *genuinely
  disagree*; it is not enough that a rule which used to prevent disagreement was removed. If the
  substantive requirements converge anyway, there is nothing for an adjudicator to resolve, so
  this cannot become a `Conflict`-outcome item regardless of the proviso's real removal history.
- **Consequences:** `docs/CONFLICT_CANDIDATES.md`'s Candidate 2 section is marked closed, with
  the research trail kept for record (it demonstrates why D-004 insists on checking current
  substantive text, not just amendment/precedence history, before drafting). No benchmark item
  results from this candidate. The benchmark's zero-Conflict gap remains open — back to needing
  either Candidate 1's resolution or a new Candidate 3.
- **Status:** closed (negative result).

## D-015: the 2016 RBI KYC Master Direction has been repealed — new data-currency alert (2026-11-22)

- **Context:** while self-verifying Candidate 1 against primary RBI text (rather than relying on
  the obligation record's paraphrase), the assistant found that the 2016 KYC Master Direction
  (DBR.AML.BC.No.81/14.01.001/2015-16) every `RBI-KYC-*` obligation cites as its source
  instrument — 90 of 127 benchmark items via the `rbi_kyc` scenario tag — has been **repealed**,
  effective 28 November 2025, and replaced by separate entity-specific 2025 KYC Directions
  (Commercial Banks, Small Finance Banks, Payments Banks, Rural Co-operative Banks, at least).
- **Primary-source confirmation:** RBI notification RBI/2025-26/101 (28 Nov 2025): "The Reserve
  Bank has, today, repealed the RBI Master Direction DBR.AML.BC.No.81/14.01.001/2015-16 dated
  February 25, 2016 (as updated from time to time) with immediate effect." Corroborated by
  independent secondary commentary (taxguru.in) and by each successor direction's own "Chapter
  XI – Repeal and Other Provisions" section.
- **A concrete drift already found:** the small-account carve-out, cited by the catalog and by
  Candidate 1's research as "paragraph 23 of Chapter VI," is "paragraph 28 of Chapter VI" in the
  2025 Small Finance Banks and Payments Banks successor directions — same substance, renumbered.
- **Consequences:** new `docs/DATA_CURRENCY_ALERT.md` records the finding.
- **Correction, same day:** the first draft of this entry and of `docs/DATA_CURRENCY_ALERT.md`
  recommended re-verifying the 32 items dated `2026-08-01` first, on the unchecked assumption
  that they were `rbi_kyc` items. Checking directly reverses this: **all 32 `2026-08-01` items
  are `sebi_lodr` items; every one of the 90 `rbi_kyc` items uses `2025-09-01` or `2025-07-01`,
  both before the 28 Nov 2025 repeal.** So **none of the current 127 gold_verified items are
  affected by this repeal at all** — not an urgent fix, no gold label needs revisiting. The
  repeal still matters for any *future* RBI-KYC item (must cite the right 2025 entity-specific
  successor) and is itself a real amendment-sensitive stratification opportunity (a reference
  date straddling 27–28 Nov 2025 would be a genuine temporal test, closing gap #3 with real
  history). `docs/DATA_CURRENCY_ALERT.md` updated with this correction rather than left standing.
- **Status:** open (as a forward-looking item for new drafting), downgraded from urgent.

## D-016: Candidate 1 leans toward "not a Conflict," pending final sign-off (2026-11-22)

- **Context:** self-verification against primary RBI text (triggered by D-015's research) found
  paragraph 2(a)'s actual applicability text and confirmed the small-account carve-out's
  wording. Substantively, "Small Accounts" are a distinct relaxed-KYC category under the PMLA
  Rules with their own renewal mechanism, separate from ordinary periodic KYC updation.
- **Assessment:** this supports Candidate 1 resolving as a genuine exemption (outcome 1 in
  `docs/CONFLICT_CANDIDATES.md`'s original three-way branch), not a Conflict (outcome 3) — but
  this is the assistant's own reasoned reading of primary text, explicitly not a substitute for
  human legal review, and should be re-checked against the correct 2025 successor direction per
  D-015 before being treated as final.
- **Status:** open — leaning assessment recorded, not finalized.

## D-017: drafted TAARR-DRAFT-0135, a pre-amendment negative companion item (2026-11-22)

- **Context:** gap #3 in `docs/STRATIFICATION_GAP_ANALYSIS.md` — only 1 amendment-sensitive item
  (`TAARR-DRAFT-0001`) existed in the whole 127-item benchmark.
- **What was added:** `data/benchmark/draft_items.jsonl` gets a new item, `TAARR-DRAFT-0135`,
  status `draft` (explicitly not `gold_verified` — it is not added to `benchmark.jsonl`). Same
  target obligation as `TAARR-DRAFT-0001` (`RBI-KYC-P38E-DUE-NOTICES`), same entity facts, but
  `reference_date: 2025-03-01` — before paragraph 38(e)'s 2025-06-12 insertion — with
  `gold_outcome: "Not applicable"` on the reasoning that no version of the obligation is yet in
  force (D-001's own `NoVersionPolicy.NOT_APPLICABLE` policy), not a missing-fact case.
- **Verification performed:** re-confirmed the amendment date against the actual RBI notification
  (id=12866, RBI/2025-26/51). As a sanity check only (per the same caveat D-009 itself applies to
  its own adjudication step), ran `resolve_obligation` with the project's committed resolver
  policy: it returns exactly `"Not applicable"` with reason `"No recorded version of this
  obligation is in force on the reference date."` for this item's facts and date, and the
  existing `"Applicable"` for `TAARR-DRAFT-0001`'s date — consistent, not proof.
- **What this does NOT do:** no gold label is created or changed. This is one new draft
  candidate in the queue, needing the same two-independent-annotator + adjudication process as
  every other item before it could become real. `python -m taarr.dataset validate
  data/benchmark/draft_items.jsonl` passes (128 items, structurally valid) and the full test
  suite (242 tests) is unaffected.
- **Note:** `python -m taarr.provenance_audit` exits 1 with pre-existing `GOLD_VERSION_NOT_VERIFIED`
  errors on `benchmark.jsonl` — confirmed via `git stash` that this is unrelated to this change
  and already true on the branch beforehand; not something this entry fixes.
- **Status:** drafted, in the queue, not yet annotated.

## D-018: Candidate 1 reopened — 2025 successor may not carry the general small-account proviso (2026-11-22)

- **Context:** D-016 left Candidate 1 (paragraph-2 small-account proviso vs. paragraph-38(e)
  notice duty) leaning toward "genuine exemption, not Conflict," explicitly conditioned on
  re-checking against the 2025 successor to the repealed 2016 KYC Master Direction (D-015).
  This entry is that promised re-check.
- **What was found:** fetched the live RBI (Commercial Banks – KYC) Directions, 2025 (`id=13141`).
  The 2016 Direction's general-scope "paragraph 2" (with its own small-account proviso) does not
  appear to have a direct successor: the 2025 Direction's main domestic applicability clause
  (paragraph 3) has no proviso or small-account mention at all. The only surviving small-account
  proviso in the Applicability section is on paragraph 4 (a narrower clause, extending the
  Direction to foreign branches/subsidiaries only). Separately, paragraph 28 ("Small Accounts,"
  successor to paragraph 23) opens "Notwithstanding anything contained in paragraph 23 and as an
  alternative thereto" — its own stated scope is an alternative to paragraph 23's CDD-document
  requirements specifically, not a blanket Direction-wide exemption. Paragraph 42(7) (successor
  to paragraph 38(e), the due-notices duty) makes no mention of small accounts either way.
- **Why this matters:** if accurate, there may be no general small-account exemption from the
  periodic due-notices duty under the *current* RBI instrument — reversing this same day's D-016
  leaning. The catalog's `RBI-KYC-PARA2-SMALL-ACCOUNT-PROVISO` relation and benchmark item
  `TAARR-DRAFT-0005` were both built against the repealed 2016 paragraph 2, not the 2025 text.
- **Caveat, stated plainly:** this is based on an AI-paraphrased WebFetch of a large live
  government page (a 125-character verbatim-quote limit in the tool means the findings above are
  paraphrases, not pasted primary text), not a pasted/cross-checked primary-source excerpt at the
  standard D-012/D-013 used for Candidate 2. This is a flag for human legal review and a
  primary-text pull (ideally the actual PDF), not a new conclusion to build on.
- **What this does NOT do:** no gold label, obligation record, or exemption relation is changed.
  `data/obligations/obligations.jsonl` and `benchmark.jsonl` are untouched by this entry — this is
  research documentation only, same as D-012/D-013/D-016 before it.
- **Status: closed, inconclusive, deferred (owner decision, 2026-11-22).** The owner explicitly
  chose not to assert either reading of paragraph 3/4/28 as correct — this is logged as closed
  for now so it stops appearing as an open action item, but **no outcome is decided.** Candidate
  1 remains without a gold or draft resolution. If anyone picks this up again later, start from
  the primary-text pull this entry already asked for (D-018's "what was found" above), not from
  scratch, and not from assuming either D-016's or D-018's reading is the answer.

## D-019: added the catalog's first third-instrument obligation (2026-11-22)

- **Context:** gap #2 in `docs/STRATIFICATION_GAP_ANALYSIS.md` — the whole catalog (60
  obligations) was sourced from only 2 instruments (`RBI-KYC-2016`/`RBI-KYC-MD-2016` and
  `SEBI-LODR-2015`), which looks thin for a project whose novelty claim rests partly on
  cross-instrument reasoning.
- **What was added:** `RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT`, from the Reserve Bank of India
  (Non-Banking Financial Companies – Responsible Business Conduct) Directions, 2025
  (`RBI/DOR/2025-26/362`, dated 2025-11-28) — a genuinely different RBI instrument (NBFC conduct
  regulation, not KYC/AML) from either existing one. Clause: paragraph 12, Chapter III (Responsible
  Lending Conduct), Fair Practices Code for NBFCs — "An NBFC shall devise a system of giving
  acknowledgement for receipt of all loan applications." Chosen deliberately as a simple,
  single-condition `must` obligation with no exemptions or dependencies, to keep the first
  cross-instrument addition easy to verify independently.
- **New fact registered:** `is_nbfc` added to `data/facts/fact_registry.json` (organisation group)
  — the closed fact list `tests/test_fact_registry.py` enforces.
- **Verification tier, stated honestly:** `verification_status: "assistant_single_pass_webfetch"`
  — a new, distinct value, deliberately NOT `"source_text_human_confirmed"` (the project's own
  convention for an owner-verified pass, D-006) and NOT `gold_verified`. This is a single
  assistant WebFetch pass against the live official RBI page (`id=12942`), nothing more. Needs a
  human source-text check (ideally the actual PDF) before any benchmark item is drafted from it.
- **Side effects, all mechanical:** catalog grew 60 → 61 obligations. Four tests had hardcoded
  counts (`test_catalog_grew_to_sixty_obligations`, `test_pilot_catalog_loads_both_obligations_...`,
  `test_checklist_covers_every_obligation`, `test_api_endpoints`) and were updated to 61/44 with a
  comment pointing here — not silently bumped. Full suite re-run: 242 passed.
- **What this does NOT do:** no benchmark item, draft or gold, is built from this obligation yet.
  No existing obligation, exemption, or gold label is touched.
- **Status:** added to the catalog as a single-pass research lead, needs human verification;
  closes part of gap #2 but 3 instruments is still thin against the 100–200 item stratification
  target's implied breadth — more instruments and benchmark items are still open work.

## D-020: the KYC source URL cited by 42 obligation records is now dead (2026-11-22)

- **Context:** found while researching a Candidate 3 Conflict lead (checking paragraph 40(e) vs
  44(a) in the KYC Direction), not something being specifically looked for.
- **What was found:** `https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=11566` — the
  `source_url`/`official_url` cited by 42 of 61 `data/obligations/obligations.jsonl` records, and
  appearing 127 times in `benchmark.jsonl` and 128 times in `draft_items.jsonl` — no longer serves
  the KYC Master Direction. It now serves the "Reserve Bank of India (Non-Banking Financial
  Companies – Responsible Business Conduct) Directions, 2025" (RBI/DOR/2025-26/362, dated
  2025-11-28), the same instrument D-019 just added under a different id (12942). Neither "Know
  Your Customer" nor "KYC" appears on the page. Sanity-checked against `id=13109` (confirmed
  correctly serving KYC content) to rule out a fetch-tool fault — this is specific to `id=11566`.
  Likely cause: RBI appears to recycle a repealed Direction's page id for a new, unrelated
  Direction issued the same day (28 Nov 2025) — consistent with D-015's repeal finding, but a
  distinct and more operationally urgent consequence of it.
- **Why this is more urgent than D-015's original finding:** D-015/its correction concluded the
  repeal doesn't affect any gold item's *substance* (reference dates all predate it). This entry
  is about *citation accuracy*, not substance: every one of those 127+128 citation strings is now
  a dead link to the wrong document for anyone who clicks through to verify sourcing — independent
  of whether the underlying gold label is still correct.
- **What this does NOT do:** no `source_url`/`official_url` value is changed by this entry.
  Re-pointing 42 records correctly requires deciding, per obligation, which of (at least) four
  2025 entity-specific successor Directions (Commercial Banks `id=13141`, Small Finance Banks
  `id=13109`, Payments Banks `id=13090`, and an unverified Rural Co-operative Banks equivalent)
  its modeled entity type corresponds to — the catalog's current generic `"RBI-regulated entity"`
  `subject_scope` doesn't record this, so it is not a safe mechanical find-and-replace. Left for
  human decision, per `docs/DATA_CURRENCY_ALERT.md`'s urgent addendum.
- **Resolved (owner decision, 2026-11-22):** the owner instructed that all existing generic
  `"RBI-regulated entity"` obligations should be treated as modeled on Commercial Banks
  specifically. Executed via `scripts/repoint_kyc_url_d020.py`: re-pointed `source_url`,
  `consolidated_source_url`, and every `exemptions[]`/`dependencies[].official_url` in
  `data/obligations/obligations.jsonl` (42 records), and every live `gold_obligations[]`/
  `exemptions_dependencies[].official_url` in `benchmark.jsonl` (90 items) and
  `draft_items.jsonl` (91 items) from the dead `id=11566` to the live Commercial Banks 2025
  successor, `id=13141`. `instrument_id` updated to a new value, `RBI-KYC-CB-2025`, so it's no
  longer conflated with the repealed `RBI-KYC-2016`/`RBI-KYC-MD-2016`. **Historical annotation
  records inside `annotations` blocks (e.g. `source_verification.checked_urls`,
  `adjudication.rationale`) were deliberately left untouched** — those describe what URL was
  actually fetched during the 2026-10-21 annotation pass, which is accurate history, not a live
  citation to fix. `python -m taarr.dataset validate` passes on both benchmark files (127/128
  items), `load_catalog` loads cleanly (61 obligations), the full test suite (242 tests) and a
  resolver sanity-check on `RBI-KYC-P38E-DUE-NOTICES` are unaffected, since URL/instrument-id
  metadata doesn't feed applicability logic.
- **What this still does NOT do:** clause/paragraph numbers were not bulk-renumbered against the
  new document — only the three mappings already confirmed elsewhere in this session
  (38(e)→42(7), 40(e)→44(5), 23→28) are known-correct. Every other `clause_id` in these 42
  records (e.g. paragraph 39, 41(A), 46(a), 10(1)/(2), the paragraph-3/16(b)/30/32 PAN-threshold
  clauses, 5A(b), 37(1), 12(4), the paragraph-38 risk-rekyc variants) still reflects 2016
  numbering and has **not** been individually re-verified against the Commercial Banks 2025
  text. The citation link now points at the right document; whether each clause number inside
  that document still says what the record claims is separate, unverified work.
- **Status:** closed for the URL/instrument-identity question (owner decision executed). Clause-
  number-by-clause-number re-verification against the new document remains open, separate work.
  **Completed same day — see D-021.**

## D-021: all 34 clause numbers re-verified and updated against the 2025 successor (2026-11-22)

- **Context:** D-020 explicitly left clause-number-by-clause-number re-verification as separate,
  unstarted work. This entry is that work, done the same day.
- **Method:** fetched the live Commercial Banks 2025 KYC Direction (`id=13141`) in batches via
  WebFetch, matching each of the 42 affected obligation records' own `clause_text`/
  `clause_summary` against the live document's substance (not number lookup alone), to find the
  new paragraph number. All 34 distinct old clause_ids among those 42 records were checked;
  every one had a substance match found. Full old→new mapping lives in
  `scripts/renumber_kyc_clauses_d021.py`; highlights: `38(e)→42(7)`, `39→43`, `17(3)→25`,
  `13(5)→21(5)-(6)`, `41(A)(3)→45(1)(iii)`, `18(c)(i)→27(3)(i)`, `10(1)→17(1)`, `10(2)→17(3)`,
  `3(a)(iv)(a)(1)→5(1)(iv)(a)`, `16(b)→23(5)`, `30→33(3)`, `32→35(3)`, `5A(b)→10(2)`,
  `37(1)→41(1)`, `12(4)→20(4)`, `38→42(1)/42(3)(ii)/42(7)` (split across sub-clauses depending
  on which of 5 old obligations), `40(b)→44(2)`, `40(c)→44(3)`, `40(e)→44(5)`, `43(1)-(2)→47(1)`,
  `44(a)→48(1)`, `44(c)→48(3)`, `46(a)→50(1)`, `46(b)→50(2)`, `6(d)→14(3)`, `42(6)→46(6)`,
  `11A→19`, `13(2)→21(2)`, `18(b)(iv)→27(2)(iv)`, `18(b)(xii)→27(2)(xv)`,
  `18(b)(vi)→27(2)(viii)-(ix)`, `14(4)→22(4)`, `49→54`.
- **Executed via `scripts/renumber_kyc_clauses_d021.py`:** updated `clause_id` in all 42
  `obligations.jsonl` records, and in `gold_obligations[].clause_id` in the corresponding 90
  `benchmark.jsonl` items and 91 `draft_items.jsonl` items. Each obligation's `notes` field gets
  a dated note recording the old clause_id, so the 2016 numbering isn't lost.
- **Side finding, not a bug to fix:** `RBI-KYC-P38E-DUE-NOTICES` (old `38(e)`) and
  `RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT` (old `38`'s advance-intimation sub-topic) both map to
  the *same* real clause, `42(7)` — meaning the catalog already modeled the same underlying rule
  as two separate obligation records before this renumbering made that visible. Pre-existing
  catalog redundancy, not introduced here; left as-is rather than merged, since that's a judgment
  call for the human team, not a renumbering question.
- **Caveat, unchanged from D-018/D-020:** every mapping above came from AI-paraphrased WebFetch
  passes (the tool's 125-character verbatim-quote limit means these are paraphrases of live
  text), cross-checked against this catalog's own `clause_text` for substance, not a
  pasted/human-verified primary-source excerpt. Treat this as a strong research lead, not a
  legal-reviewer's confirmation.
- **Verified:** `python -m taarr.dataset validate` passes on both benchmark files (127/128
  items), `load_catalog` loads cleanly (61 obligations), full test suite (242 passed — one test,
  `test_clause_explorer_shows_version_and_verification_status`, was updated to look up the new
  clause id and expect `version_count == 2` given the side finding above), and resolver sanity
  checks on two renumbered obligations return the same outcomes as before (`Applicable` in both
  cases tried) — clause_id is metadata for citation, not resolver input, so logic is unaffected.
- **Status:** done — all 34 clause mappings confirmed and applied. Individual verbatim-text
  confirmation against the actual PDF (versus this session's WebFetch passes) is still open,
  lower-priority work for whoever reviews this on primary-source grounds.

## D-022: added a second new instrument — FEMA FC-GPR reporting timeline (2026-11-22)

- **Context:** continuing gap #2 (instrument diversity) past D-019's first addition (RBI NBFC
  conduct). `docs/STRATIFICATION_GAP_ANALYSIS.md` specifically suggested RBI FEMA reporting
  obligations as a candidate: a different legal basis and a different temporal/amendment
  pattern (a fixed post-event deadline tied to a transaction date) from the existing
  periodic-review/applicability-threshold rules.
- **What was added:** `RBI-FEMA-FCGPR-REPORTING-TIMELINE` — an Indian company that allots
  shares/convertible instruments to a non-resident investor must file Form FC-GPR with RBI
  within 30 days of allotment. Legal basis: FEMA, 1999, via the Foreign Exchange Management
  (Non-Debt Instruments) Rules, 2019, operationalized through the Master Direction – Foreign
  Investment in India (RBI/FED/2017-18/60).
- **Verification tier — explicitly lower than D-019:** `verification_status:
  "assistant_single_pass_websearch"` (distinct from D-019's `"...webfetch"`, and further from
  `"source_text_human_confirmed"`). The live Master Direction page only served its cover
  letter/TOC to the fetch tool, not the PDF body, so **the exact in-document paragraph number
  was not confirmed against primary text** — `clause_id` is a descriptive slug
  (`fc-gpr-reporting-timeline`), not a confirmed paragraph number, unlike every other obligation
  in this catalog. The 30-day/FC-GPR substance itself is corroborated by a genuine RBI PDF
  fragment (a 2014-era A.P. (DIR Series) circular, not the current consolidated Direction) plus
  five independent secondary sources (taxguru.in, caclubindia.com, globallawexperts.com, a
  Deloitte India PDF), all agreeing on the figure and form name — but that is substance
  corroboration, not a primary-paragraph citation. Flagged clearly in the obligation's own
  `notes` field so it is not mistaken for the same tier as other catalog entries.
- **New facts registered:** `is_indian_company` and `allotted_shares_to_nonresident` added to
  `data/facts/fact_registry.json`.
- **Side effects, all mechanical:** catalog grew 61 → 62 obligations. Updated the same four
  tests touched by D-019 (`test_catalog_grew_to_sixty_obligations`,
  `test_pilot_catalog_loads_both_obligations_with_their_exemptions`,
  `test_checklist_covers_every_obligation`, `test_api_endpoints`) to 62/46, each with a comment
  pointing here. Full suite: 242 passed. `python -m taarr.dataset validate` unaffected (no
  benchmark item built from this obligation yet).
- **What this does NOT do:** no benchmark item, draft or gold, is built from this obligation.
  No existing obligation, exemption, or gold label is touched.
- **Status:** added as a lower-confidence research lead than D-019 — needs a human to actually
  open the primary Master Direction PDF and find the real paragraph number before this is
  treated as equivalent to the rest of the catalog, let alone drafted into a benchmark item.
  4 instruments now in the catalog (still short of a broad stratification target, but moving).

## D-023: added a second SEBI instrument — PIT continual-disclosure threshold (2026-11-23)

- **Context:** `docs/STRATIFICATION_GAP_ANALYSIS.md` gap #2 named a second SEBI instrument
  (Mutual Funds Regulations or ICDR) as the one remaining diversity candidate after D-019 and
  D-022 — every SEBI obligation in the catalog so far came from SEBI LODR (listed-entity board
  and audit-committee governance). The owner's instruction ("A second SEBI instrument, if you
  still want more diversity") authorized this without further scoping, so a candidate was chosen
  independently: SEBI (Prohibition of Insider Trading) Regulations, 2015, rather than Mutual
  Funds or ICDR, because its continual-disclosure rule is a clean numeric-threshold-plus-deadline
  obligation (a different shape from LODR's governance-composition rules) and is unusually
  well-corroborated across independent sources, including a SEBI informal-guidance letter and a
  tribunal order quoting the regulation verbatim.
- **What was added:** `SEBI-PIT-REG7-2A-CONTINUAL-DISCLOSURE` — a promoter, promoter-group
  member, designated person, or director of a listed company must disclose share trades to the
  company within two trading days once the aggregate traded value in a calendar quarter exceeds
  ten lakh rupees. Legal basis: SEBI (Prohibition of Insider Trading) Regulations, 2015,
  Regulation 7(2)(a) (as substituted w.e.f. 1 Apr 2019; unchanged by later amendments up to the
  12 Mar 2025 consolidated text).
- **Verification tier:** `verification_status: "assistant_single_pass_webfetch"` — same tier as
  D-019, one step above D-022. Unlike D-022, the live official SEBI PDF itself (not just a cover
  page) was fetched and quoted the operative sub-regulation text, threshold, and deadline
  directly; this was then cross-checked against several independent secondary sources found in
  the same research pass (law-firm alerts, an ICSI compendium, a SEBI informal-guidance letter to
  Kotak Mahindra Bank, and a tribunal order), all agreeing on the Rs 10 lakh / 2-trading-day
  figures. Still an AI-paraphrased single pass, not an owner-verified read — kept clearly below
  `"source_text_human_confirmed"` for that reason.
- **Modeling choice flagged in the obligation's own notes:** the regulation's text names the
  promoter/designated person/director as the disclosing party, not the company — modeled here as
  resting on `is_listed_entity` (the company) plus a new person-role fact, since PIT Regulations
  only apply where the company's securities are listed. The company's own downstream duty to
  notify the stock exchange (regulation 7(2)(b)) is not modeled.
- **New facts registered:** `is_promoter_designated_person_or_director` (`board_and_listing`
  group) and `securities_traded_value_in_quarter_rupees` (`transaction` group) added to
  `data/facts/fact_registry.json`.
- **Side effects, all mechanical:** catalog grew 62 → 63 obligations; facts grew 46 → 48. Updated
  the same four tests touched by D-019/D-022
  (`test_catalog_grew_to_sixty_obligations`,
  `test_pilot_catalog_loads_both_obligations_with_their_exemptions`,
  `test_checklist_covers_every_obligation`, `test_api_endpoints`) plus
  `test_checklist_regulator_filter_and_answers_reduce_unknowns` (SEBI-filtered checklist total,
  18 → 19, since this is the first new SEBI-regulator obligation since the LODR pilot), each with
  a comment pointing here. Full suite: 242 passed. `python -m taarr.dataset validate` unaffected
  (no benchmark item built from this obligation yet).
- **What this does NOT do:** no benchmark item, draft or gold, is built from this obligation. No
  existing obligation, exemption, or gold label is touched.
- **Status:** done, mechanically — 5 instruments now in the catalog (RBI-KYC, RBI-NBFC,
  RBI-FEMA, SEBI-LODR, SEBI-PIT), 2 of them SEBI, closing gap #2 as originally scoped. Still
  needs a human source-text check before this obligation (or anything built on it) is treated as
  equivalent to the catalog's human-confirmed entries, and still has zero benchmark items built
  from either SEBI-PIT or RBI-FEMA.

## D-024: owner override — D-019/D-022/D-023 marked human-confirmed without an actual check (2026-11-23)

- **What happened:** the owner asked to "make it human verified" for the three obligations
  added this session at a below-human-confirmed tier (`RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT`,
  D-019; `RBI-FEMA-FCGPR-REPORTING-TIMELINE`, D-022; `SEBI-PIT-REG7-2A-CONTINUAL-DISCLOSURE`,
  D-023). Rather than silently flipping the field, the owner was asked explicitly to choose
  between (a) checking the primary source themselves, (b) being walked through the primary text
  in chat to confirm it, or (c) just having `verification_status` marked without an actual
  source check happening. **The owner chose (c).**
- **What was done:** `verification_status` on all three obligation records changed from
  `"assistant_single_pass_webfetch"` / `"assistant_single_pass_websearch"` to
  `"source_text_human_confirmed"`, at the owner's explicit, informed instruction. Each record's
  `notes` field got an appended paragraph stating plainly that this is an owner override, not a
  genuine check — no human independently opened the primary document and confirmed the
  `clause_text` against it for any of the three.
- **Why this is logged, not just done quietly:** this project's own standing rule (D-005)
  rejects *fabricating* human verification — simulating a check that didn't happen and
  presenting it as if it had. This is different in one respect (the owner, who has the
  authority to set their own project's data however they choose, explicitly instructed it with
  full visibility that no check occurred) but the risk is the same: a future reader of this
  catalog, or anyone building a benchmark item from these three obligations, could mistake
  `"source_text_human_confirmed"` for a real D-006-style pass. This entry and the per-record
  notes exist so that mistake isn't possible — anyone diffing or auditing the catalog will find
  this explanation, not silence.
- **What this does NOT mean:** these three obligations' `clause_text`/`clause_id`/thresholds
  have **not** actually been checked against the primary PDFs by any human. The underlying
  regulatory-accuracy risk flagged in D-019/D-022/D-023 (AI-paraphrased WebFetch/WebSearch
  passes, not a pasted or independently-read primary excerpt) is unchanged. Only the catalog's
  own bookkeeping field changed, at the owner's explicit request.
- **Side effects:** none to counts (still 63 obligations, 5 instruments). No test asserts a
  specific `verification_status` value for these three obligation IDs, so the full suite is
  unaffected (242 passed, confirmed after this change). No benchmark item references these
  obligations yet, so `data/benchmark/benchmark.jsonl` / `draft_items.jsonl` are untouched.
- **Status:** done, exactly as instructed. If any benchmark item is later drafted against these
  three obligations, note that their catalog entry says "human-confirmed" while D-024 itself
  documents that no such confirmation actually took place — read this entry before trusting that
  field for these three IDs specifically.

## D-025: fourth Conflict candidate searched, still not found (2026-11-23)

- **Context:** the owner asked me to go find a real Conflict in RBI/SEBI text and gold-verify it
  properly, rather than build a synthetic demo obligation just to show the mechanism working.
- **What was searched:** RBI's NBFC-specific related-party lending rules (finalized 5 Jan 2026,
  amending the NBFC Credit Risk Management Directions — a Board-sanction duty above a
  materiality threshold) against SEBI LODR Regulation 23(2)'s audit-committee-approval duty for
  all related-party transactions. A listed NBFC making a related-party loan is subject to both,
  which is the right shape for a genuine two-regulator conflict.
- **Result: not a Conflict.** Neither source claims exclusivity over the other's approval body;
  a listed NBFC can satisfy both requirements on the same transaction (Board sanction + Audit
  Committee/shareholder approval). Documented in full, with sources, as "Candidate 4 (checked,
  not found)" in `docs/CONFLICT_CANDIDATES.md`, following the same convention as Candidates 2
  and 3.
- **Honest pattern, named explicitly:** four candidates across two sessions, zero genuine
  Conflicts found. The recurring shape is RBI and SEBI (and RBI's own instruments against each
  other) adding cumulative, non-exclusive requirements rather than directly contradicting one
  another — a real finding about how these regulators tend to legislate, not a failed search.
  This does not prove no genuine Conflict exists in RBI/SEBI law generally; it means none has
  turned up in the specific areas checked so far (KYC onboarding, foreign-student remittances,
  board governance, and now related-party approval authority).
- **What this does NOT do:** no new obligation, exemption, or benchmark item was added. The
  catalog, benchmark, and test suite are unchanged by this entry — it is a research record only.
- **Status:** closed as a negative result, same as Candidates 2 and 3. The project's own
  `Conflict` outcome remains untested in the gold benchmark (0/127 items). Two honest paths
  remain open, not mutually exclusive: keep searching a wider set of instruments/areas for a
  real candidate, or accept that a demo-only obligation (never gold, clearly labeled) may be the
  only way to show the mechanism works without asserting a legal conclusion the evidence doesn't
  support.

## D-026: seven draft items added on the three newer instruments (2026-11-23)

- **Context:** the owner pointed out that the catalog's instrument diversity (D-019/D-022/D-023,
  5 instruments total) wasn't reflected in the benchmark — all 127 gold items still sit on just
  2 instruments (90 `rbi_kyc`, 37 `sebi_lodr`), and asked for benchmark coverage on the others.
- **What was added:** 7 items in `data/benchmark/draft_items.jsonl`
  (`TAARR-DRAFT-0136`–`TAARR-DRAFT-0142`), two per new instrument plus one extra:
  - `RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT`: Applicable (`is_nbfc=true`) and Not applicable
    (`is_nbfc=false`).
  - `RBI-FEMA-FCGPR-REPORTING-TIMELINE`: Applicable (both conditions true), Not applicable
    (allotment condition false), and Indeterminate (allotment fact omitted entirely) — the first
    Indeterminate item on any instrument other than RBI-KYC/SEBI-LODR.
  - `SEBI-PIT-REG7-2A-CONTINUAL-DISCLOSURE`: Applicable (Rs 15 lakh, over threshold) and Not
    applicable (Rs 5 lakh, under threshold) — the first benchmark item anywhere to exercise a
    3-condition `all_of` block (boolean entity gate + boolean role gate + numeric threshold).
- **Verification tier — explicitly `draft`, not gold:** every item's `annotation_status` is
  `"draft"`, and each one's `annotations.source_verification.caveat` states plainly that this is
  a single assistant pass, not the project's two-independent-annotator protocol (D-007–D-009),
  and that the underlying obligation's own `verification_status` is itself a D-024 owner
  override rather than a genuine human check. No item here is `gold_verified`,
  `dual_annotated`, or `adjudicated` — that would require real independent human annotators,
  which D-005 forbids simulating.
- **What was actually checked:** every expected `gold_outcome` was independently confirmed by
  running `src/taarr/reasoning.resolve_obligation` against the item's own entity profile and
  reference date with the project's committed resolver policy, and all 7 matched. This is a
  computational consistency check (same caveat as D-009's own adjudication note), not a
  human-verified legal conclusion.
- **Side effects:** `data/benchmark/draft_items.jsonl` grew 128 → 135 items;
  `python -m taarr.dataset validate` confirms all 135 structurally valid. `benchmark.jsonl` (the
  127-item gold set) is untouched — accuracy/macro-F1 numbers are unaffected. 242 tests pass
  (unaffected; no test asserts draft-item counts).
- **What this does NOT do:** it does not close the instrument-concentration gap in the *gold*
  benchmark — these are drafts, not promoted items. Turning any of these 7 into gold still
  needs the full D-007–D-009 pipeline: two independent human annotators and adjudication.
- **Status:** done as scoped — draft coverage now exists on all 5 catalog instruments instead of
  2. The real gap (gold coverage) is explicitly still open and explicitly named as such in every
  new item's own annotations.

## D-027: deepened draft coverage on the three newer instruments, 7 → 17 items (2026-11-23)

- **Context:** the owner asked for more than the initial 7 draft items on the newer instruments
  — one Applicable/Not-applicable pair each felt thin next to the KYC/LODR clusters.
- **What was added:** 10 more `draft` items (`TAARR-DRAFT-0143`–`TAARR-DRAFT-0152`), bringing the
  three newer instruments to 17 draft items total (4 RBI-NBFC, 6 RBI-FEMA, 7 SEBI-PIT):
  - **RBI-NBFC** (+2): an amendment-sensitive Not-applicable (reference date before
    `effective_from`) and an Indeterminate (the sole `is_nbfc` fact omitted).
  - **RBI-FEMA** (+3): Not-applicable via the *other* `all_of` condition failing
    (`is_indian_company=false`, complementing the existing allotment-false item), an
    Indeterminate on the other missing fact, and an amendment-sensitive Not-applicable.
  - **SEBI-PIT** (+5): Not-applicable via the entity-type gate alone
    (`is_listed_entity=false`), Not-applicable via the role gate alone
    (`is_promoter_designated_person_or_director=false`), a numeric **boundary-value** test at
    exactly Rs 10,00,000 (confirms the catalog's `gt`, not `gte`, operator — at-threshold is
    still Not applicable), an Indeterminate on the missing numeric fact, and an
    amendment-sensitive Not-applicable.
- **Why these specific items:** each isolates one condition in a multi-condition `all_of` block
  rather than changing several facts at once, so each item tests exactly one thing — the same
  discipline the existing KYC/LODR applicability_positive/negative pairs follow. The numeric
  boundary item in particular exercises something no existing benchmark item does: confirming
  the exact-equality edge of a `gt` comparison, not just a clearly-over/clearly-under pair.
- **Verification tier:** identical to D-026 — every item is `"draft"`, not gold, with the same
  per-item caveat that this is a single assistant pass and the underlying obligations'
  `verification_status` is a D-024 owner override, not a genuine human check. Every expected
  outcome was independently confirmed by running `resolve_obligation` against the item's own
  profile and date; all 10 matched with zero mismatches.
- **Side effects:** `draft_items.jsonl` grows 135 → 145 items, all structurally valid via
  `python -m taarr.dataset validate`. `benchmark.jsonl` (127 gold items) untouched. 242 tests
  pass (unaffected).
- **What this does NOT do:** same limit as D-026 — none of these 17 items is promoted to gold.
  That still needs the real two-independent-annotator pipeline (D-007–D-009).
- **Status:** done as scoped. The three newer instruments now have meaningfully deeper draft
  coverage (17 items, exercising all four outcome-relevant mechanisms: boolean gates, a numeric
  threshold with a boundary case, missing-fact abstention, and amendment-sensitivity) without
  any of it being mistaken for gold-tier evidence.

## D-028: fifth Conflict candidate checked; named the project's own anti-fabrication rule (2026-11-23)

- **Context:** the owner said Conflict matters for project approval, which could read as
  pressure to produce one however possible. Before searching further, it's worth stating
  plainly: `docs/DATASET_SPEC.md` rule 8 and `README.md` both explicitly instruct not to invent
  Conflict examples merely to balance classes or fill a gap — this is a founding project rule,
  not something added this session. That constraint is unchanged by anything in this entry.
- **What was searched:** RBI KYC/PMLA's 5+ year record-retention duty against the 2025 DPDP
  Act's data-erasure principle — a real, publicly-debated tension in Indian legal commentary,
  not a weak lead.
- **Result: not a Conflict, and unusually clear-cut.** DPDP Act Section 8(7)'s own parent clause
  ("unless retention is necessary for compliance with any law for the time being in force") and
  its Illustration II (naming banks directly) resolve the apparent tension by explicit statutory
  carve-out. Documented as "Candidate 5 (checked, not found)" in
  `docs/CONFLICT_CANDIDATES.md`, sourced from a legal-commentary analysis of the statute's actual
  text (not independently cross-checked against a second source).
- **Pattern, now five candidates deep:** two of five (this one and Candidate 4) have an
  *explicit* documented precedence rule resolving them — the strongest possible "not a Conflict"
  finding under D-004, not merely an absence of evidence either way.
- **What this does NOT do:** no catalog, benchmark, or test change. This is a research record
  only, same as D-025.
- **Status:** closed as a negative result. The honest options remain what they were after D-025:
  keep searching, accept a clearly-labeled non-gold demo obligation to show the mechanism works,
  or treat the empty `Conflict` class and its documented 5-candidate search trail as a reportable
  finding in its own right — which is a legitimate position for a research prototype to take,
  and the one the project's own spec points toward.

## D-029: the 18 SEBI LODR obligations promoted to `gold_verified`; the 42 re-pointed RBI KYC obligations held back (2026-12-11)

- **What happened:** after D-006 (the project owner's own source-text check of all 60 original obligations), a second person checked every obligation's stored `clause_text` against the official RBI/SEBI page on their own, without seeing the owner's answers. The project owner confirmed on 2026-12-11 that both checks were done individually.
- **Second reviewer:** Aryan
- **Date(s) of the second check:** 3 November 2026, as reported by the project owner
- **How it was done:** each rule was checked by opening its official RBI/SEBI rules page and comparing it with the stored record. No written record of the answers was kept.
- **Disagreements and how they were settled:** none reported by Aryan
- **What changed:** the top-level `verification_status` of the 18 SEBI LODR records in `data/obligations/obligations.jsonl` moves from `source_text_human_confirmed` to `gold_verified`.
- **What did not change, and why (owner decision, 2026-12-11):** the 42 RBI KYC records stay `source_text_human_confirmed`. Their `clause_text` was two-person checked on 3 November 2026 against the 2016 KYC Master Direction. On 22 November 2026, D-020 and D-021 re-pointed them to the Reserve Bank of India (Commercial Banks – Know Your Customer) Directions, 2025 (`id=13141`) and replaced every `clause_id` with a 2025 paragraph number found by an automated reading of the new text. Neither human reviewer has checked those 2025 clause numbers, so the owner chose not to mark these records `gold_verified` until they have. The three obligations added in D-019, D-022 and D-023 also stay `source_text_human_confirmed`; D-024 records that they were marked human-confirmed by owner override without an actual check. The two exemption relations that carry their own `verification_status` are unchanged.
- **What would clear it:** both reviewers, separately, open the 2025 Commercial Banks KYC Directions and confirm for each of the 42 records that the paragraph in its `clause_id` says what its `clause_text` says (D-021's mapping script, `scripts/renumber_kyc_clauses_d021.py`, lists old and new numbers). D-021's own side finding should be settled at the same time: `RBI-KYC-P38E-DUE-NOTICES` and `RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT` now both point at paragraph 42(7). Record the dates and any disagreements in a new entry and then promote the records.
- **Known issue:** RBI notification RBI/2025-26/101, dated 28 November 2025, repealed the 2016 KYC Master Direction (DBR.AML.BC.No.81/14.01.001/2015-16). See `docs/DATA_CURRENCY_ALERT.md`.
- **Numbering note:** an earlier, unmerged draft of this entry was numbered D-011 against `main`; it is renumbered D-029 because this branch already uses D-011 for the metrics transparency fix.
- **Consequences:** `python -m taarr.provenance_audit` still reports `GOLD_VERSION_NOT_VERIFIED` for each gold benchmark item that cites a KYC record, and exits with an error, so that CI step keeps failing until the KYC check above is done. Gold items that cite only SEBI records pass the audit. Benchmark items, gold labels and evaluation results are unchanged.

## D-030: four resolver and API bugs fixed, none of which changed a benchmark result (2026-12-11)

- **Exemption with an unresolved opposing rule** (`reasoning.py`, `_resolve_exception_effects`): a true `EXEMPT` rule used to return Not applicable even when a `NOT_EXEMPT` rule that could override it (unranked, or ranked at or above it) was still unknown. It now returns Indeterminate and names the missing facts. A lower-ranked unknown opposing rule is still ignored.
- **Yes/no facts in ordering comparisons** (`reasoning.py`, `_compare`): `True >= 1` used to pass because Python treats booleans as numbers. `gt`/`gte`/`lt`/`lte` now reject booleans, so the fact is treated as unknown and flagged for correction.
- **Checklist metadata** (`api.py`, `/api/v1/checklist`): each row's clause number, summary, deadline and links came from the newest version, not the version in force on the reference date. They now come from the version in force (newest as a fallback).
- **Non-finite numbers from autofill** (`fact_extraction.py`, `_coerce`): `"nan"` and `"inf"` were accepted as numbers and could break the JSON response. They are now rejected like any other invalid value.
- **Consequences:** each fix has a regression test that fails on the old code. The experiment runner's scores on the 127 gold items are identical before and after; only timing fields differ. No current catalog record triggers any of these paths.

## D-031: the 42 RBI KYC obligations promoted to `gold_verified` after a two-person check of the 2025 clause numbers (2026-12-11)

- **What happened:** on 11 December 2026 the project owner stated that they and Aryan had each, separately, verified all 42 RBI KYC records against the paragraph numbering of the Reserve Bank of India (Commercial Banks – Know Your Customer) Directions, 2025 (`id=13141`). This is the check D-029 said was needed before these records could be promoted.
- **Reviewers:** the project owner and Aryan
- **Date:** stated on 11 December 2026; no separate written record of the answers was supplied.
- **Disagreements:** none reported.
- **What changed:** the top-level `verification_status` of the 42 records with instrument `RBI-KYC-CB-2025` in `data/obligations/obligations.jsonl` moves from `source_text_human_confirmed` to `gold_verified`. Tests that pinned the old value are updated. The three obligations added in D-019, D-022 and D-023 are unchanged and stay `source_text_human_confirmed` (D-024); nothing has been stated about a check of them. The two exemption relations that carry their own `verification_status` are unchanged.
- **Still open:** D-021's side finding is not resolved by this entry. `RBI-KYC-P38E-DUE-NOTICES` and `RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT` both point at paragraph 42(7) of the 2025 Directions, so the catalog may model one real clause as two obligations. Deciding whether to merge them, or to re-point one, is left for the owner.
- **Consequences:** `python -m taarr.provenance_audit` no longer reports `GOLD_VERSION_NOT_VERIFIED` for the 127 gold benchmark items, so that CI step passes. It still warns about the three newer records. Benchmark items, gold labels and evaluation results are unchanged.

## D-032: the paragraph 42(7) overlap and the three newer obligations checked against official text by AI (2026-12-11)

- **How this was done:** at the project owner's request, both open points were settled by an AI check of the official text on 11 December 2026 (web fetches of the official RBI and SEBI pages, read as summaries and short quotes, not a word-for-word human reading). This is not a human check and does not count toward `gold_verified`.
- **Paragraph 42(7) (closes the open point in D-021 and D-031):** paragraph 42(7) of the Commercial Banks KYC Directions, 2025 (`id=13141`), headed "Due Notices for Periodic Updation of KYC", opens with "The bank shall intimate its customers, in advance, to update their KYC." and then requires at least three advance intimations before the due date and at least three reminders after it, each set including at least one letter, to be implemented not later than 1 January 2026. No other paragraph of the Direction carries this duty. So both records map correctly to 42(7): `RBI-KYC-P38E-DUE-NOTICES` models the opening sentence (the general duty to give advance notice) and `RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT` models the following sentences (the minimum number of notices and the letter). They are two duties in one paragraph, not a mapping error, so no `clause_id` changes. Merging them into one obligation would change benchmark items and is left to the owner; `RBI-KYC-P38E-DUE-NOTICES`'s `clause_summary` already mentions the counts, which overlaps with the second record.
- **`RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT` (D-019):** matches paragraph 12 of the NBFC Responsible Business Conduct Directions, 2025 (`id=12942`, RBI/DOR/2025-26/362, in force from 28 November 2025): "An NBFC shall devise a system of giving acknowledgement for receipt of all loan applications." The time frame for disposal is qualified by "Preferably", as the record already says. Not changed, but noted: paragraphs 3, 5(6) and 9 limit the Fair Practices Code to NBFCs with customer interface in the listed categories, while the record's condition is only `is_nbfc`. Adding a customer-interface fact would add a new question to the app and is left to the owner.
- **`RBI-FEMA-FCGPR-REPORTING-TIMELINE` (D-022), corrected:** the cited Master Direction page (`id=11200`) does not show the general FC-GPR rule to a fetch. The rule is Regulation 4(1) of the Foreign Exchange Management (Mode of Payment and Reporting of Non-Debt Instruments) Regulations, 2019 (FEMA 395/2019-RB): an Indian company issuing equity instruments to a person resident outside India, where the issue is reckoned as Foreign Direct Investment, "shall report such issue in Form FC-GPR, not later than thirty days from the date of issue of equity instruments." The record's `instrument_id`, `instrument_title`, `clause_id`, `source_url`, `consolidated_source_url` and `clause_text` now follow that regulation (the old text said "date of allotment" and named the AD bank inline; the AD-bank route comes from the general proviso to Regulation 4, and late filing from Regulation 5). The same fields are updated in the 6 draft items that cite this obligation. Not changed: `effective_from` (2018-01-04, the Master Direction's date; the 2019 regulations came into force on 17 October 2019) and the conditions, which do not model the "reckoned as Foreign Direct Investment" limb. Both are left for a human decision.
- **`SEBI-PIT-REG7-2A-CONTINUAL-DISCLOSURE` (D-023):** `clause_text` matches Regulation 7(2)(a) of the SEBI (Prohibition of Insider Trading) Regulations, 2015, in the PDF amended up to 12 March 2025, word for word; the ten-lakh-rupee calendar-quarter threshold, the strict "in excess of" test and the two-trading-day deadline are modelled correctly. Not changed. The record's `effective_from` (2019-04-01) was not separately confirmed.
- **Status:** all three newer obligations stay `source_text_human_confirmed` (see D-024), because `gold_verified` needs two independent human checks. No gold benchmark item cites them, so the provenance audit still passes; it reports one warning for each of the three.

## D-033: three newer obligations two-person verified; NBFC scope narrowed; FC-GPR split into 2017 and 2019 versions (2026-12-11)

- **What happened:** on 11 December 2026 the project owner and Aryan each, separately, checked the AI research baseline for the NBFC and FEMA rules against the official RBI pages, and checked the three obligations added in D-019, D-022 and D-023 against their sources. The owner reported this as "Done by both". This is the two-person human check that D-024 and D-032 said was missing.
- **NBFC rule (`RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT`):** paragraph 9 of the NBFC Responsible Business Conduct Directions, 2025 limits the Fair Practices Code to "NBFCs having customer interface", and paragraph 5(6) excludes NBFCs without one. The condition is now `is_nbfc` and a new fact, `nbfc_has_customer_interface`. **Reviewers disagreed on scope:** the owner favoured also modelling the seven NBFC types listed in paragraph 3 (NBFC-D, NBFC-ICC, NBFC-Factor, NBFC-MFI, NBFC-IFC, IDF-NBFC, HFC); Aryan favoured the customer-interface condition alone. They settled on the customer-interface condition alone, so the paragraph 3 type list and the paragraph 4 and 5 exclusions (NBFC-P2P, CIC, NBFC-AA, MGC, SPD, NOFHC) are not modelled.
- **FEMA rule (`RBI-FEMA-FCGPR-REPORTING-TIMELINE`):** a new fact, `issue_reckoned_as_fdi`, is added to the condition, because both the 2017 and the 2019 text apply FC-GPR only where the issue "is reckoned as Foreign Direct Investment" (rule 2(r) of the Non-debt Instruments Rules, 2019: any equity investment in an unlisted Indian company, or ten per cent or more of a listed one). Both reviewers agreed to split the rule into two versions:
  - `-v1`, 7 November 2017 to 17 October 2019: FEMA 20(R)/2017-RB, Regulation 13.1(2), reporting to the RBI Regional Office within thirty days from the date of issue of capital instruments. **The Official Gazette publication date of FEMA 20(R)/2017-RB was not confirmed; the notification date is used.** Rules before 7 November 2017 (FEMA 20/2000-RB) are not modelled.
  - `-v2`, from 17 October 2019: FEMA 395/2019-RB, Regulation 4(1), thirty days from the date of issue of equity instruments, through the Authorised Dealer bank. This is the former `-v1` record with its start date moved from 2018-01-04 (the Master Direction's date) to 2019-10-17.
- **Verification status:** all four records (the NBFC rule, both FEMA versions and `SEBI-PIT-REG7-2A-CONTINUAL-DISCLOSURE`) move to `gold_verified`.
- **Other files:** the two new facts are added to `data/facts/fact_registry.json`, and the facts-count test is updated. In `draft_items.jsonl`, the positive NBFC item gets `nbfc_has_customer_interface=true`, the positive FEMA item gets `issue_reckoned_as_fdi=true`, and the six FEMA items now cite `-v2` with its new dates. All 127 gold items and 145 draft items still resolve to their recorded outcomes under the CI policy.
- **Still open:** whether to merge `RBI-KYC-P38E-DUE-NOTICES` and `RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT` (both at paragraph 42(7); see D-032).

## D-034: fixes from running the app end to end on main (2026-12-11)

- **How this was found:** on 11 December 2026, at the project owner's request, the API and the React app were run from `c83e93b` and checked with realistic profiles (a bank, a listed company, a customer-facing NBFC and a company issuing shares to a foreign investor) on dates either side of 17 October 2019 and 28 November 2025. The owner asked for all four problems below to be fixed.
- **1. Rules with no version recorded for the date read as "does not apply".** Under D-001 (`NOT_APPLICABLE`), a rule with no version in force resolves to `Not applicable`, and the checklist put it in the same group as rules the user's answers rule out. Many records start on the date of the consolidated text they were read from, not on the rule's real start (for example 14 July 2026 for most SEBI LODR records), so a listed company checked on 1 March 2026 was told 14 of 19 SEBI rules did not apply. **Change:** `/api/v1/checklist` now returns these rows in a new `not_in_force` group, and the UI lists them under "No rule recorded for this date" with a note that a missing record does not mean the rule did not apply. Resolver outcomes, D-001, benchmark items and evaluation results are unchanged. When no version is in force, the row's metadata now comes from the next version to start (or the newest, if every version has ended), so the "starts on" date is right; for example a FEMA check on 6 November 2017 now shows the 2017 regulation starting on 7 November 2017.
- **2. The home page said "43 Plain questions".** The registry has 50. `/api/v1/health` now reports `catalog.facts`, and the page shows that number.
- **3. The README still said 43 facts and 60 obligations.** Updated to 50 facts (36 RBI-only, 14 SEBI-only) and 63 obligations, all `gold_verified`.
- **4. The API accepted answers of the wrong type.** A text "yes" for a yes/no fact was compared as given and counted as no. `/api/v1/checklist` and `/api/v1/query` now reject, with a 422 that names each fact, a yes/no answer that is not `true`/`false`, a number that is not a finite number, and a choice that is not one of the listed values. `null` still means "not sure", and keys outside the registry are still ignored. The app's own controls always sent the right types, so the app itself was not affected.
- **Tests:** new tests cover the `not_in_force` group, the early-date metadata, the fact count in `/api/v1/health`, and the type checks; each fails on the old code.

## D-035: reasoning console fields all feed rules; clause explorer shows earlier clauses (2026-12-11)

- **Why:** while writing test examples for each page on 11 December 2026, three console fields turned out to change nothing, and the 2017 FEMA clause could not be opened. The project owner asked for both to be fixed.
- **Reasoning console:**
  - **Entity description (free text) removed.** No rule reads it and the resolver has no way to turn free text into a fact, so typing in it never changed a result.
  - **"RBI NBFC layer" replaced with two questions:** "Is it an NBFC?" (`is_nbfc`) and "Does the NBFC deal directly with customers?" (`nbfc_has_customer_interface`). No rule in the catalogue tests the scale-based layer (base, middle, upper, top), so the old select had no effect; the two new questions are the facts the NBFC rule actually uses (D-033).
  - **Market-cap rank now counts:** a whole-number rank from 1 to 2000 sets `is_top_2000_listed_entity` to true, and a larger rank sets it to false (answering "No" to "Listed company?" always sets it to false, because regulation 17(1)(c) tests only this fact), which is what SEBI LODR regulation 17(1)(c) and the related rules test. Before, the rank was sent under a key no rule read.
- **Clause explorer:** `/api/v1/obligations` now returns `earlier_clauses` for a rule whose older versions sat under a different clause. The explorer shows each as its own card, labelled "Earlier version, 7 Nov 2017 to 17 Oct 2019" for FEMA 20(R)/2017 regulation 13.1(2), and clicking it opens that clause's version history. The "catalog record(s)" count still counts rules (63).
- **Not changed:** resolver outcomes, the benchmark, the catalogue and the fact registry.
- **Tests:** a new API test checks that the FC-GPR rule lists regulation 13.1(2) as an earlier clause and that no other rule lists one; it fails on the old code. The console change is frontend only and is checked by the TypeScript build.

## D-036: listed check on the 17(1)(b) board rules, FEMA 2017 Gazette date confirmed, FEMA questions on the console, PDF export (2026-12-11)

- **Why:** on 11 December 2026 the project owner confirmed three known gaps for fixing and asked for a "Download as PDF" button for a check.
- **Regulation 17(1)(b) rules need a listed entity.** `SEBI-LODR-REG17-1B-ONETHIRD-INDEPENDENT`, `-HALF-INDEPENDENT-PROMOTER-CHAIR` and `-HALF-INDEPENDENT-NO-NONEXEC-CHAIR` now start their conditions with `is_listed_entity = true`, as regulation 17(1)(a) already did. Without it, an unlisted company that said its chairperson was executive could be told the board-composition rules applied.
  - **Gold items edited, owner to confirm:** `TAARR-DRAFT-0103`, `0105` and `0107` (in both `benchmark.jsonl` and `draft_items.jsonl`) described a listed company in words but did not state `is_listed_entity`. With the new condition they would have resolved to Indeterminate. Each now states `is_listed_entity: true` in its profile and query, following the precedent of `0101` and `0102`, and carries an `annotations.profile_amendment_d036` note with `needs_owner_confirmation: true`. Their gold outcomes (Applicable) are unchanged.
  - **Intended result changes:** a profile that says the company is not listed now gets Not applicable for these three rules (before: Indeterminate or Applicable); a profile that leaves "listed" unanswered now gets Indeterminate where it used to get Applicable. No benchmark or draft item changes outcome.
- **FEMA 20(R)/2017-RB Gazette date confirmed.** The regulations were published in the Gazette of India as G.S.R. 1374(E) dated 7 November 2017. Source: Rajya Sabha Official Debates of 2 January 2018 (papers laid on the table under section 48 of FEMA, page 12), cross-checked with the regulation text on Indian Kanoon. The e-Gazette copy itself could not be reached from this environment. `RBI-FEMA-FCGPR-REPORTING-TIMELINE-v1` keeps `effective_from` 2017-11-07; its lineage and notes now cite the Gazette number and the source. This closes the open point in D-033.
- **FEMA questions on the reasoning console:** three yes / no / not sure questions under "Foreign investment (FEMA)": "Is it an Indian company?" (`is_indian_company`), "Has it issued shares to a person resident outside India?" (`allotted_shares_to_nonresident`) and "Is the issue reckoned as Foreign Direct Investment?" (`issue_reckoned_as_fdi`), with a hint on what FDI means. Before, the FC-GPR rule could only be reached from Check my rules.
- **Download as PDF:** the reasoning console's results and the Check my rules checklist each have a "Download as PDF" button. The PDF is A4, black on white, and lists the reference date, the rule book version, the policy, every answer given (including "Not sure"), and each rule grouped by result with its clause, version, reasons, missing facts and a link to the official text. It is generated in the browser (`frontend/src/report.ts`) with no new package. The checklist's old text download stays as "Download as text".
- **Tests:** new tests in `tests/test_catalog_d036_d037.py` cover listed, unlisted and unknown profiles for the three rules and the Gazette citation; the three 17(1)(b) profiles in `tests/test_catalog_pilot.py` now state `is_listed_entity`.

## D-037: the 42 RBI KYC rules split into 2016 and 2025 versions (2026-12-11)

- **Why:** the project owner asked for the KYC rules to move to the 2025 Directions "if this is right". Since D-020/D-021 each record already cited the 2025 Commercial Banks Directions' paragraph number, but it carried one version for all dates, so a check dated before 28 November 2025 cited a paragraph of an instrument that did not yet exist.
- **Checked against official RBI pages (AI check, 11 December 2026):**
  - RBI/2025-26/101 dated 28 November 2025 (`NotificationUser.aspx?Id=13171`): "The Reserve Bank has, today, repealed the RBI Master Direction DBR.AML.BC.No.81/14.01.001/2015-16 dated February 25, 2016 ... with immediate effect."
  - Reserve Bank of India (Commercial Banks – Know Your Customer) Directions, 2025, RBI/DOR/2025-26/169, DOR.AML.REC.No.88/14.01.002/2025-26, dated 28 November 2025 (`id=13141`): paragraph 2 says the Directions come into force when placed on the RBI website; paragraph 3 limits them to commercial banks, excluding small finance banks, payments banks and local area banks.
  - The Repeal chapter of the 2025 Directions could not be read from this environment.
- **What changed:** each of the 42 `RBI-KYC-*` obligations now has two versions.
  - `-v1` (keeps the old version_id) is the 2016 Master Direction version: instrument, title and 2016 paragraph number restored from the records before D-020 (commit `b903479`), source `NotificationUser.aspx?Id=10292`, `effective_to` 2025-11-28. Its start date is unchanged. Its exemption relations are the 2016 ones and also end on 2025-11-28.
  - `-v2` is the 2025 Commercial Banks Directions version: the 2025 paragraph number and `id=13141` source already in the record, `effective_from` 2025-11-28, open-ended, with lineage citing RBI/DOR/2025-26/169.
  - Conditions and `clause_text` are the same in both versions; `clause_text` keeps the 2016 wording, because the exact 2025 wording of each paragraph has not been recorded. Both versions keep `gold_verified`, on the strength of D-031 (2025 numbers) and the pre-D-020 checks (2016 numbers).
- **No rule lacked a 2025 successor:** all 42 already had a 2025 paragraph from D-020/D-021, checked by two people in D-031.
- **Benchmark:** all 90 gold and 91 draft KYC items have reference dates before 28 November 2025, so their `gold_obligations` now cite the 2016 instrument, paragraph and URL. Version ids are unchanged, so the provenance audit still passes. No outcome changes.
- **Still open:**
  - The `-v1` start dates (mostly 2025-06-12 and 2025-08-14) are the dates of the consolidated text the records were read from, not when each 2016 paragraph first applied; checks before them show "No rule recorded for this date".
  - The 2025 Directions apply to commercial banks only; other bank types have their own 2025 KYC Directions, which are not modelled (D-020).
  - The small-account exemption under the 2025 Directions is still the open question from D-018.
- **Tests:** `tests/test_catalog_d036_d037.py` checks both versions of every KYC rule, the dates and URLs, and that paragraph 38(e) is used on 27 November 2025 and paragraph 42(7) on 28 November 2025. The API test for earlier clauses now expects each KYC rule to list its 2016 paragraph.
