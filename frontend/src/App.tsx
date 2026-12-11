import { useEffect, useMemo, useState, type FormEvent } from "react";
import Checklist from "./Checklist";
import {
  getClause,
  getHealth,
  listFacts,
  listObligations,
  runBenchmark,
  runLlmCrossCheck,
  runQuery,
} from "./api";
import type {
  BenchmarkResponse,
  ClauseHistoryResponse,
  EvidenceRecord,
  FactDefinition,
  HealthResponse,
  LlmCrossCheckResponse,
  ObligationSummary,
  QueryResponse,
  Resolution,
} from "./types";
import { clauseLabel, firstVersion, missingFactsOf, plainOutcome, plainReason, type PlainTone } from "./plain";

type View = "checklist" | "query" | "clauses" | "benchmark" | "llm-crosscheck";
type TriState = "unknown" | "true" | "false";
const INITIAL_REFERENCE_DATE = "2025-07-01";

/** Starter questions for the console. The console finds rules by matching words, so these use the rules' own words. */
const EXAMPLE_QUESTIONS: Array<{ label: string; text: string }> = [
  { label: "KYC customer notice", text: "Does the RBI KYC customer notice obligation apply?" },
  { label: "NBFC loan application acknowledgement", text: "NBFC loan application acknowledgement" },
  { label: "Board composition, woman director", text: "board composition woman director" },
  { label: "FC-GPR reporting", text: "Form FC-GPR reporting of shares issued to a foreign investor" },
  { label: "Walk-in cash transaction", text: "walk-in customer cash transaction" },
];

/** Console fields that already have their own toggle; a card answer for one of these moves the toggle. */
const FORM_FACT_KEYS = ["is_rbi_regulated_entity", "is_nbfc", "nbfc_has_customer_interface", "is_listed_entity"] as const;

/** Top-2000 cut-off used by SEBI LODR regulation 17(1)(c) and the related rules. */
const TOP_LISTED_CUTOFF = 2000;

function triToFact(profile: Record<string, unknown>, key: string, value: TriState) {
  if (value !== "unknown") profile[key] = value === "true";
}

interface ClauseEntry {
  key: string;
  obligationId: string;
  clauseId: string | null;
  regulator: string | null;
  instrumentTitle: string;
  verificationStatus?: string | null;
  earlierLabel: string | null;
  searchText: string;
}

function formatShortDate(value?: string | null): string {
  if (!value) return "";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** One card per clause: the newest clause of each rule, plus any older clause the rule used to sit under. */
function toClauseEntries(obligations: ObligationSummary[]): ClauseEntry[] {
  const entries: ClauseEntry[] = [];
  for (const item of obligations) {
    const base = [item.obligation_id, item.regulator ?? "", item.clause_summary ?? ""];
    entries.push({
      key: `${item.obligation_id}|${item.clause_id ?? ""}`,
      obligationId: item.obligation_id,
      clauseId: item.clause_id ?? null,
      regulator: item.regulator ?? null,
      instrumentTitle: item.instrument_title ?? item.instrument_id ?? "",
      verificationStatus: item.verification_status,
      earlierLabel: null,
      searchText: [...base, item.instrument_title ?? "", item.instrument_id ?? "", item.clause_id ?? ""].join(" ").toLowerCase(),
    });
    for (const earlier of item.earlier_clauses ?? []) {
      const range = earlier.effective_to
        ? `${formatShortDate(earlier.effective_from)} to ${formatShortDate(earlier.effective_to)}`
        : `from ${formatShortDate(earlier.effective_from)}`;
      const label = `Earlier version, ${range}`;
      entries.push({
        key: `${item.obligation_id}|${earlier.clause_id}`,
        obligationId: item.obligation_id,
        clauseId: earlier.clause_id,
        regulator: item.regulator ?? null,
        instrumentTitle: earlier.instrument_title ?? earlier.instrument_id ?? "",
        verificationStatus: earlier.verification_status,
        earlierLabel: label,
        searchText: [...base, earlier.instrument_title ?? "", earlier.instrument_id ?? "", earlier.clause_id,
          earlier.effective_from ?? "", earlier.effective_to ?? "", label].join(" ").toLowerCase(),
      });
    }
  }
  return entries;
}

/**
 * Turn the console's answers into resolver facts. Every field here sets a fact
 * that at least one rule in the catalogue tests; nothing is sent that no rule reads.
 */
function toProfile(
  rbiRegulated: TriState,
  isNbfc: TriState,
  nbfcCustomerInterface: TriState,
  isListed: TriState,
  marketCapRank: string,
): Record<string, unknown> {
  const profile: Record<string, unknown> = {};
  triToFact(profile, "is_rbi_regulated_entity", rbiRegulated);
  triToFact(profile, "is_nbfc", isNbfc);
  triToFact(profile, "nbfc_has_customer_interface", nbfcCustomerInterface);
  triToFact(profile, "is_listed_entity", isListed);
  if (isListed === "false") {
    // An unlisted company cannot be a top-2000 listed company, whatever rank was typed.
    profile.is_top_2000_listed_entity = false;
  } else if (marketCapRank.trim()) {
    const rank = Number(marketCapRank);
    if (Number.isInteger(rank) && rank > 0) profile.is_top_2000_listed_entity = rank <= TOP_LISTED_CUTOFF;
  }
  return profile;
}

function shortVerification(value: string | null | undefined): string {
  if (!value) return "Verification not recorded";
  if (value === "gold_verified") return "Gold verified";
  return value.replaceAll("_", " ");
}

function OutcomeBadge({ result }: { result: Pick<Resolution, "outcome" | "version_id"> }) {
  const plain = plainOutcome(result);
  return (
    <span className={`outcome-badge ${plain.tone}`}>
      <span className="outcome-dot" aria-hidden="true" />
      {plain.label}
    </span>
  );
}

/** Yes / No / Not specified as one row of toggles; the value is the same TriState the select used to hold. */
function TriToggle({
  name,
  label,
  value,
  onChange,
}: {
  name: string;
  label: string;
  value: TriState;
  onChange: (value: TriState) => void;
}) {
  const options: Array<{ value: TriState; label: string }> = [
    { value: "unknown", label: "Not specified" },
    { value: "true", label: "Yes" },
    { value: "false", label: "No" },
  ];
  return (
    <fieldset className="tri-toggle">
      <legend className="field-label">{label}</legend>
      <div className="segmented">
        {options.map((option) => (
          <label key={option.value} className={value === option.value ? "segment active" : "segment"}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function evidenceLabel(kind: string | undefined): string {
  switch (kind) {
    case "clause_version": return "Clause version";
    case "condition": return "Condition";
    case "predicate": return "Predicate";
    case "exemption_rule": return "Exemption rule";
    case "dependency": return "Dependency";
    case "dependency_cycle": return "Dependency cycle";
    case "dependency_temporal_gap": return "Dependency gap";
    case "temporal_filter": return "Date filter";
    default: return kind ? kind.replaceAll("_", " ") : "Record";
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "not recorded";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function predicateText(item: Record<string, unknown>): string {
  const parts = [`${String(item.attribute)} ${String(item.operator)} ${formatValue(item.expected)}`];
  if ("actual" in item) parts.push(`supplied ${formatValue(item.actual)}`);
  else if ("actual_type" in item) parts.push(`supplied a ${String(item.actual_type)}`);
  else parts.push("not supplied");
  if (item.note) parts.push(String(item.note));
  return parts.join(" · ");
}

/** One readable line per evidence record; every field of the record is kept, in words. */
function evidenceDetail(item: EvidenceRecord): string {
  const record = item as Record<string, unknown>;
  switch (item.kind) {
    case "clause_version": {
      const parts = [String(item.clause_id ?? ""), `version ${String(item.version_id ?? "")}`];
      if (item.obligation_id) parts.push(`obligation ${item.obligation_id}`);
      parts.push(item.effective_from ? `in force from ${formatShortDate(item.effective_from)}` : "start not recorded");
      parts.push(item.effective_to ? `to ${formatShortDate(item.effective_to)}` : "no end date");
      parts.push(item.selected ? "selected" : "not selected");
      return parts.filter(Boolean).join(" · ");
    }
    case "condition":
      return `${String(record.operator)} of the conditions below`;
    case "predicate":
      return predicateText(record);
    case "exemption_rule": {
      const conditions = Array.isArray(record.condition)
        ? (record.condition as Record<string, unknown>[])
            .filter((node) => node.kind === "predicate")
            .map((node) => predicateText(node))
        : [];
      const parts = [String(item.relation_id ?? ""), String(item.clause_id ?? ""), `effect ${formatValue(record.effect)}`];
      if (record.priority !== null && record.priority !== undefined) parts.push(`priority ${formatValue(record.priority)}`);
      if (conditions.length) parts.push(`if ${conditions.join(" and ")}`);
      return parts.filter(Boolean).join(" · ");
    }
    case "dependency":
      return [String(item.relation_id ?? ""), `needs ${formatValue(record.target_obligation_id)}`, String(item.clause_id ?? ""),
        record.active ? "active" : "inactive"].filter(Boolean).join(" · ");
    case "dependency_cycle":
      return Array.isArray(record.path) ? (record.path as unknown[]).map(String).join(" → ") : "Cycle detected";
    case "temporal_filter":
      return String(record.message ?? "");
    case "dependency_temporal_gap":
      return "The dependency has no version in force on the reference date.";
    default:
      return Object.entries(record)
        .filter(([key]) => key !== "kind")
        .map(([key, value]) => `${key.replaceAll("_", " ")} ${formatValue(value)}`)
        .join(" · ");
  }
}

function evidenceValue(item: EvidenceRecord): { text: string; tone: string } | null {
  const record = item as Record<string, unknown>;
  const raw = item.kind === "exemption_rule" ? record.condition_value : record.value;
  if (item.kind === "clause_version") {
    const status = shortVerification(item.verification_status);
    return { text: status, tone: item.verification_status === "gold_verified" ? "applicable" : "indeterminate" };
  }
  if (typeof raw !== "string") return null;
  const tone = raw === "TRUE" ? "applicable" : raw === "FALSE" ? "not-applicable" : "indeterminate";
  return { text: raw, tone };
}

function EvidenceTable({ result }: { result: Resolution }) {
  const [showRaw, setShowRaw] = useState(false);
  const dependencies = result.dependencies ?? [];
  return (
    <section className="evidence-panel" aria-label="Evidence chain">
      <div className="evidence-head">
        <h3>Evidence chain <span>· {result.obligation_id}</span></h3>
        <span className="muted">
          {result.evidence.length} record(s) · {dependencies.length ? `${dependencies.length} dependenc${dependencies.length === 1 ? "y" : "ies"}` : "no dependencies"}
        </span>
      </div>
      <div className="table-scroll">
        <table className="data-table evidence-table">
          <thead>
            <tr><th scope="col">Step</th><th scope="col">Record</th><th scope="col">Detail</th><th scope="col">Value</th></tr>
          </thead>
          <tbody>
            {result.evidence.map((item, index) => {
              const value = evidenceValue(item);
              return (
                <tr key={index}>
                  <td className="muted-cell">{index + 1}</td>
                  <td className="strong-cell">{evidenceLabel(item.kind)}</td>
                  <td className="wrap-cell">
                    {evidenceDetail(item)}
                    {typeof item.source_url === "string" && (
                      <> · <a href={item.source_url} target="_blank" rel="noreferrer">source</a></>
                    )}
                  </td>
                  <td>{value && <span className={`value-pill ${value.tone}`}>{value.text}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {dependencies.length > 0 && (
        <div className="dependency-list">
          <strong>Dependencies</strong>
          {dependencies.map((dependency, index) => (
            <div key={`${dependency.obligation_id}-${index}`} className="dependency-row">
              <span>{dependency.obligation_id}</span>
              <OutcomeBadge result={dependency} />
              <span className="muted">{dependency.reason}</span>
            </div>
          ))}
        </div>
      )}
      <button className="text-button" type="button" onClick={() => setShowRaw(!showRaw)}>
        {showRaw ? "Hide raw record" : "Show raw record"}
      </button>
      {showRaw && (
        <pre className="evidence-json">{JSON.stringify({
          evidence: result.evidence,
          dependencies,
        }, null, 2)}</pre>
      )}
    </section>
  );
}

type AnswerValue = boolean | number | string;

/** One missing fact as a plain question: Yes / No, a list of choices, or a number box. */
function FactQuestion({
  fact,
  value,
  onAnswer,
  onClear,
  disabled,
}: {
  fact: FactDefinition;
  value?: AnswerValue;
  onAnswer: (value: AnswerValue) => void;
  onClear?: () => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(typeof value === "number" ? String(value) : "");
  const options: Array<{ label: string; value: AnswerValue }> =
    fact.type === "boolean"
      ? [{ label: "Yes", value: true }, { label: "No", value: false }]
      : fact.type === "enum"
        ? (fact.values ?? []).map((option) => ({ label: option, value: option }))
        : [];
  const parsed = Number(draft.trim());
  const numberOk = draft.trim() !== "" && Number.isFinite(parsed);
  return (
    <div className="fact-question">
      <p>{fact.question}</p>
      <div className="fact-question-controls">
        {fact.type === "number" ? (
          <div className="fact-number">
            <input
              type="number"
              inputMode="decimal"
              min={fact.min}
              max={fact.max}
              value={draft}
              aria-label={fact.question}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter uses the number here instead of sending the console form around it.
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (numberOk && !disabled) onAnswer(parsed);
              }}
              placeholder={fact.unit ? `In ${fact.unit}` : "Type a number"}
            />
            <button
              type="button"
              className="cl-chip"
              disabled={disabled || !numberOk}
              onClick={() => onAnswer(parsed)}
            >
              {value === undefined ? "Use this" : "Update"}
            </button>
          </div>
        ) : (
          <div className="cl-chips" role="group" aria-label={fact.question}>
            {options.map((option) => (
              <button
                key={String(option.value)}
                type="button"
                disabled={disabled}
                className={value === option.value ? "cl-chip active" : "cl-chip"}
                onClick={() => onAnswer(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {onClear && (
          <button type="button" className="text-button" onClick={onClear} disabled={disabled}>
            Forget
          </button>
        )}
      </div>
    </div>
  );
}

/** One rule's result: the plain answer first, everything technical behind Details. */
function ResultCard({
  result,
  catalogEntry,
  facts,
  onAnswer,
  updating,
}: {
  result: Resolution;
  catalogEntry?: ObligationSummary;
  facts: Map<string, FactDefinition>;
  onAnswer: (key: string, value: AnswerValue) => void;
  updating: boolean;
}) {
  const [open, setOpen] = useState(false);
  const plain = plainOutcome(result);
  const version = firstVersion(result.evidence);
  const clause = result.clause_id ?? (typeof version?.clause_id === "string" ? version.clause_id : null);
  const missing = result.outcome === "Indeterminate" ? missingFactsOf(result) : [];
  const questions = missing.map((key) => facts.get(key)).filter((fact): fact is FactDefinition => Boolean(fact));
  const sources = result.evidence.filter((item) => typeof item.source_url === "string");
  const unverified = result.evidence.some(
    (item) => item.verification_status && item.verification_status !== "gold_verified",
  );
  return (
    <article className={`result-card ${plain.tone}`}>
      <div className="result-card-head">
        <OutcomeBadge result={result} />
        <span className="result-card-ref">
          {[catalogEntry?.regulator, clauseLabel(clause)].filter(Boolean).join(" · ")}
        </span>
      </div>
      <p className="result-card-title">{catalogEntry?.clause_summary ?? result.obligation_id}</p>
      <p className="result-card-reason">{plainReason(result)}</p>
      {unverified && (
        <p className="result-card-caution">
          This rule's record hasn't been fully checked yet. Read the official source before relying on it.
        </p>
      )}
      {questions.length > 0 && (
        <div className="result-card-questions">
          {questions.map((fact) => (
            <FactQuestion
              key={fact.key}
              fact={fact}
              disabled={updating}
              onAnswer={(value) => onAnswer(fact.key, value)}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        className="text-button result-card-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide details" : "Details"}
      </button>
      {open && (
        <div className="result-card-details">
          <dl className="detail-list">
            <div><dt>Rule ID</dt><dd>{result.obligation_id}</dd></div>
            <div><dt>Version</dt><dd>{result.version_id ?? "None in force on this date"}</dd></div>
            <div><dt>Clause</dt><dd>{clause ?? "Not recorded"}</dd></div>
            <div><dt>Resolver outcome</dt><dd>{result.outcome ?? "Dropped by temporal policy"}</dd></div>
            <div><dt>Resolver reason</dt><dd>{result.reason}</dd></div>
            {missing.length > 0 && <div><dt>Missing facts</dt><dd>{missing.join(", ")}</dd></div>}
            {typeof result.retrieval_score === "number" && (
              <div><dt>Lexical match score</dt><dd>{result.retrieval_score}</dd></div>
            )}
            {sources.length > 0 && (
              <div>
                <dt>Source evidence</dt>
                <dd className="source-stack">
                  {sources.map((item, index) => (
                    <a key={`${String(item.source_url)}-${index}`} href={String(item.source_url)} target="_blank" rel="noreferrer">
                      {String(item.clause_id || item.version_id || "Open official source")} ↗
                    </a>
                  ))}
                </dd>
              </div>
            )}
          </dl>
          {unverified && (
            <span className="draft-warning">
              <strong>Source verification note:</strong> This record is not a gold-verified
              benchmark item. Confirm its amendment lineage and adjudication status before relying on it.
            </span>
          )}
          <EvidenceTable result={result} />
        </div>
      )}
    </article>
  );
}

function ResultCards({
  results,
  catalog,
  facts,
  onAnswer,
  updating,
}: {
  results: Resolution[];
  catalog: Map<string, ObligationSummary>;
  facts: Map<string, FactDefinition>;
  onAnswer: (key: string, value: AnswerValue) => void;
  updating: boolean;
}) {
  return (
    <div className={updating ? "result-cards updating" : "result-cards"} aria-busy={updating}>
      {results.map((result) => (
        <ResultCard
          key={result.obligation_id}
          result={result}
          catalogEntry={catalog.get(result.obligation_id)}
          facts={facts}
          onAnswer={onAnswer}
          updating={updating}
        />
      ))}
    </div>
  );
}

/** Counts per plain outcome, in a fixed order, leaving out outcomes with no results. */
function countPlainOutcomes(results: Resolution[]): Array<{ label: string; tone: PlainTone; count: number }> {
  const counts = new Map<string, { label: string; tone: PlainTone; count: number }>();
  for (const result of results) {
    const plain = plainOutcome(result);
    const entry = counts.get(plain.label) ?? { ...plain, count: 0 };
    entry.count += 1;
    counts.set(plain.label, entry);
  }
  const order: PlainTone[] = ["applicable", "indeterminate", "not-applicable", "conflict", "dropped"];
  return [...counts.values()].sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState<View>("checklist");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [obligations, setObligations] = useState<ObligationSummary[]>([]);
  const [query, setQuery] = useState("Does the RBI KYC customer notice obligation apply?");
  const [referenceDate, setReferenceDate] = useState(INITIAL_REFERENCE_DATE);
  const [rbiRegulated, setRbiRegulated] = useState<TriState>("true");
  const [isListed, setIsListed] = useState<TriState>("unknown");
  const [isNbfc, setIsNbfc] = useState<TriState>("unknown");
  const [nbfcCustomerInterface, setNbfcCustomerInterface] = useState<TriState>("unknown");
  const [marketCapRank, setMarketCapRank] = useState("");
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);
  const [selectedClause, setSelectedClause] = useState<ClauseHistoryResponse | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [clauseFilter, setClauseFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [crossCheckLimit, setCrossCheckLimit] = useState("10");
  const [crossCheckLoading, setCrossCheckLoading] = useState(false);
  const [crossCheckError, setCrossCheckError] = useState("");
  const [crossCheck, setCrossCheck] = useState<LlmCrossCheckResponse | null>(null);
  const [factDefs, setFactDefs] = useState<FactDefinition[]>([]);
  /** Answers given on result cards. They stay for the session, for every later question, until changed. */
  const [extraFacts, setExtraFacts] = useState<Record<string, AnswerValue>>({});
  const [lastRun, setLastRun] = useState<{ query: string; date: string } | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    let mounted = true;
    Promise.all([getHealth(), listObligations()])
      .then(([healthResponse, obligationsResponse]) => {
        if (!mounted) return;
        setHealth(healthResponse);
        setObligations(obligationsResponse.items);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setCatalogError(error instanceof Error ? error.message : "Could not reach TAARR API.");
      });
    listFacts()
      .then((response) => {
        if (mounted) setFactDefs(response.facts);
      })
      .catch(() => {
        // Without the fact list the cards still show results; they just can't ask the questions.
      });
    return () => {
      mounted = false;
    };
  }, []);

  const factMap = useMemo(() => new Map(factDefs.map((fact) => [fact.key, fact])), [factDefs]);
  const catalogMap = useMemo(() => new Map(obligations.map((item) => [item.obligation_id, item])), [obligations]);

  const clauseEntries = useMemo(() => toClauseEntries(obligations), [obligations]);
  const filteredObligations = useMemo(() => {
    const needle = clauseFilter.trim().toLowerCase();
    if (!needle) return clauseEntries;
    return clauseEntries.filter((entry) => entry.searchText.includes(needle));
  }, [clauseFilter, clauseEntries]);

  function buildProfile(
    form: { rbi: TriState; nbfc: TriState; nbfcCustomer: TriState; listed: TriState; rank: string },
    extra: Record<string, AnswerValue>,
  ): Record<string, unknown> {
    // The console's own fields win over a card answer for the same fact.
    return { ...extra, ...toProfile(form.rbi, form.nbfc, form.nbfcCustomer, form.listed, form.rank) };
  }

  function currentForm() {
    return { rbi: rbiRegulated, nbfc: isNbfc, nbfcCustomer: nbfcCustomerInterface, listed: isListed, rank: marketCapRank };
  }

  async function execute(run: { query: string; date: string }, profile: Record<string, unknown>, refresh: boolean) {
    if (refresh) {
      setUpdating(true);
    } else {
      setLoading(true);
      setQueryResult(null);
    }
    setPageError("");
    try {
      const result = await runQuery({ query: run.query, reference_date: run.date, entity_profile: profile });
      setQueryResult(result);
      setLastRun(run);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Query failed.");
    } finally {
      setLoading(false);
      setUpdating(false);
    }
  }

  async function handleQuery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await execute({ query, date: referenceDate }, buildProfile(currentForm(), extraFacts), false);
  }

  /** An answer from a result card (or a change to one): store it, then re-run the last question with it. */
  function answerFact(key: string, value: AnswerValue | undefined) {
    const form = currentForm();
    const extra = { ...extraFacts };
    const tri: TriState = value === undefined ? "unknown" : value ? "true" : "false";
    if ((FORM_FACT_KEYS as readonly string[]).includes(key)) {
      if (key === "is_rbi_regulated_entity") { form.rbi = tri; setRbiRegulated(tri); }
      if (key === "is_nbfc") { form.nbfc = tri; setIsNbfc(tri); }
      if (key === "nbfc_has_customer_interface") { form.nbfcCustomer = tri; setNbfcCustomerInterface(tri); }
      if (key === "is_listed_entity") { form.listed = tri; setIsListed(tri); }
    } else {
      if (value === undefined) delete extra[key];
      else extra[key] = value;
      setExtraFacts(extra);
    }
    if (lastRun) void execute(lastRun, buildProfile(form, extra), true);
  }

  async function openClause(clauseId: string) {
    setLoading(true);
    setPageError("");
    try {
      setSelectedClause(await getClause(clauseId));
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not open clause.");
    } finally {
      setLoading(false);
    }
  }

  async function handleBenchmark() {
    setLoading(true);
    setPageError("");
    try {
      setBenchmark(await runBenchmark());
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Benchmark run failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCrossCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCrossCheckLoading(true);
    setCrossCheckError("");
    try {
      const limit = Math.max(1, Math.min(127, Number(crossCheckLimit) || 10));
      setCrossCheck(await runLlmCrossCheck({ limit }));
    } catch (error) {
      setCrossCheckError(error instanceof Error ? error.message : "Cross-check run failed.");
    } finally {
      setCrossCheckLoading(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="TAARR home">
          <strong>TAARR</strong>
          <small>Regulatory reasoning</small>
        </a>
        <nav className="view-tabs" aria-label="TAARR workspaces">
          <button className={view === "checklist" ? "active" : ""} aria-current={view === "checklist" ? "page" : undefined} onClick={() => setView("checklist")}>
            Check my rules
          </button>
          <button className={view === "query" ? "active" : ""} aria-current={view === "query" ? "page" : undefined} onClick={() => setView("query")}>
            Reasoning console
          </button>
          <button className={view === "clauses" ? "active" : ""} aria-current={view === "clauses" ? "page" : undefined} onClick={() => setView("clauses")}>
            Clause explorer
          </button>
          <button className={view === "benchmark" ? "active" : ""} aria-current={view === "benchmark" ? "page" : undefined} onClick={() => setView("benchmark")}>
            Benchmark
          </button>
          <button className={view === "llm-crosscheck" ? "active" : ""} aria-current={view === "llm-crosscheck" ? "page" : undefined} onClick={() => setView("llm-crosscheck")}>
            AI cross-check
          </button>
        </nav>
        <div className="topbar-right">
          <span className="environment-pill"><span className="status-dot green" /> Research prototype</span>
        </div>
      </header>

      <main id="top" className="main-content">
        <section className="hero glass-soft">
          <div className="hero-copy">
            <p>
              <strong>Which rules apply to you? See why, with the source.</strong>{" "}
              Describe your organisation in your own words. TAARR checks every obligation in its
              catalogue for the date you pick and tells you what applies, what does not, and what it
              still needs to know, with the official clause behind each answer.
            </p>
          </div>
          <div className="hero-stats">
            <span className="eyebrow">RBI KYC · SEBI LODR · Plain English</span>
            <span>
              <strong>{health?.catalog.obligations ?? "—"}</strong> obligations loaded ·{" "}
              <strong>{health?.catalog.facts ?? "—"}</strong> plain questions ·{" "}
              <strong>4</strong> decision outcomes
            </span>
          </div>
        </section>

        {catalogError && (
          <div className="notice error-notice">
            <strong>API connection issue</strong>
            <p>{catalogError}</p>
            <span>Start the backend with <code>uvicorn taarr.api:app --reload</code> from the repository root.</span>
          </div>
        )}

        {health && !health.policy_configured && (
          <div className="notice policy-notice">
            <strong>Resolver policy needs an explicit decision</strong>
            <p>
              The Build Plan and Review Paper disagree on the no-in-force-version and missing-fact
              ordering cases. Query resolution is disabled until those policy variables are set in
              the backend <code>.env</code>; no default has been silently chosen.
            </p>
          </div>
        )}

        {pageError && (
          <div className="notice error-notice" role="alert">
            <strong>Action could not be completed</strong>
            <p>{pageError}</p>
          </div>
        )}

        {view === "checklist" && (
          <Checklist
            geminiConfigured={Boolean(health?.gemini_api_key_configured)}
            modelName={health?.gemini_model}
          />
        )}

        {view === "query" && (
          <section className="workspace">
            <div className="workspace-heading">
              <div>
                <div className="eyebrow">OBLIGATION RESOLUTION</div>
                <h2>Ask a regulatory question</h2>
                <p>Pick a date and say what you know about your organisation. TAARR finds the matching rules and says whether each one applies.</p>
              </div>
            </div>

            <div className="query-layout">
              <form className="query-form" onSubmit={handleQuery}>
                <label className="field-label" htmlFor="question">Your question</label>
                <textarea
                  id="question"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Which KYC obligation applies to this entity?"
                  rows={4}
                  required
                  maxLength={2000}
                />
                <div className="example-questions">
                  <span className="field-hint-inline">Try an example:</span>
                  {EXAMPLE_QUESTIONS.map((example) => (
                    <button
                      key={example.label}
                      type="button"
                      className={query === example.text ? "cl-chip active" : "cl-chip"}
                      onClick={() => setQuery(example.text)}
                    >
                      {example.label}
                    </button>
                  ))}
                </div>
                <p className="field-hint">TAARR finds rules by matching the words in your question.</p>
                <label className="field-label" htmlFor="reference-date">Reference date</label>
                <input
                  id="reference-date"
                  type="date"
                  value={referenceDate}
                  onChange={(event) => setReferenceDate(event.target.value)}
                  required
                />
                <div className="form-divider" />
                <div className="section-label">ABOUT YOUR ORGANISATION</div>
                <TriToggle name="rbi-regulated" label="RBI-regulated entity?" value={rbiRegulated} onChange={setRbiRegulated} />
                <TriToggle name="is-nbfc" label="Is it an NBFC?" value={isNbfc} onChange={setIsNbfc} />
                <TriToggle
                  name="nbfc-customer-interface"
                  label="Does the NBFC deal directly with customers?"
                  value={nbfcCustomerInterface}
                  onChange={setNbfcCustomerInterface}
                />
                <TriToggle name="is-listed" label="SEBI-listed entity?" value={isListed} onChange={setIsListed} />
                <label className="field-label" htmlFor="market-cap-rank">Market-cap rank</label>
                <input
                  id="market-cap-rank"
                  type="number"
                  min="1"
                  value={marketCapRank}
                  onChange={(event) => setMarketCapRank(event.target.value)}
                  placeholder="Leave blank if unknown"
                />
                <p className="field-hint">1 to 2000 counts as a top-2000 listed company.</p>
                {Object.keys(extraFacts).length > 0 && (
                  <div className="extra-answers">
                    <div className="section-label">YOUR OTHER ANSWERS</div>
                    <p className="form-footnote flush">
                      You gave these on the results. They count for every question until you change or forget them.
                    </p>
                    {Object.entries(extraFacts).map(([key, value]) => {
                      const fact = factMap.get(key);
                      if (!fact) return null;
                      return (
                        <FactQuestion
                          key={`${key}-${String(value)}`}
                          fact={fact}
                          value={value}
                          disabled={updating || loading}
                          onAnswer={(next) => answerFact(key, next)}
                          onClear={() => answerFact(key, undefined)}
                        />
                      );
                    })}
                  </div>
                )}
                <button className="primary-button" type="submit" disabled={loading || !query.trim() || !referenceDate}>
                  {loading ? <><span className="spinner" /> Checking…</> : <>Check the rules <span>→</span></>}
                </button>
                <p className="form-footnote">
                  Anything you leave as Not specified stays unknown. TAARR never assumes the answer is No.
                </p>
              </form>

              <div className="results-panel">
                <div className="results-topline">
                  <div>
                    <div className="eyebrow">WHAT TAARR FOUND</div>
                    <h3>
                      {queryResult
                        ? `${queryResult.outcomes.length} rule${queryResult.outcomes.length === 1 ? "" : "s"} found`
                        : "Results appear here"}
                      {updating && <span className="updating-inline"> · updating…</span>}
                    </h3>
                  </div>
                  {queryResult && (
                    <span className="date-chip">As of {formatShortDate(queryResult.reference_date)}</span>
                  )}
                </div>
                {!queryResult && (
                  <div className="empty-state">
                    <div className="empty-icon">↳</div>
                    <h3>Each rule gets a plain answer</h3>
                    <p>
                      Ask a question or pick an example. Every rule found shows one of these, with a one-line
                      reason. When TAARR needs more information, it asks you right on the result.
                    </p>
                    <div className="outcome-mini-grid">
                      <span className="mini-applicable">Applies</span>
                      <span className="mini-na">Doesn't apply</span>
                      <span className="mini-indeterminate">Need more info</span>
                      <span className="mini-conflict">Needs a human decision</span>
                    </div>
                  </div>
                )}
                {queryResult && (
                  <>
                    {queryResult.outcomes.length > 0 && (
                      <div className="outcome-counts">
                        {countPlainOutcomes(queryResult.outcomes).map(({ label, tone, count }) => (
                          <span key={label} className={`outcome-badge ${tone}`}>{count} {label}</span>
                        ))}
                      </div>
                    )}
                    {queryResult.outcomes.length === 0 ? (
                      <div className="empty-state compact">
                        <h3>No matching rule was found</h3>
                        <p>Try other words, a clause number, or one of the examples under Your question.</p>
                      </div>
                    ) : (
                      <ResultCards
                        results={queryResult.outcomes}
                        catalog={catalogMap}
                        facts={factMap}
                        onAnswer={answerFact}
                        updating={updating}
                      />
                    )}
                    <details className="run-info">
                      <summary>About this run</summary>
                      <dl className="detail-list">
                        <div><dt>Rules searched</dt><dd>{queryResult.retrieved_count}</dd></div>
                        <div><dt>No version in force</dt><dd>{queryResult.policy.no_version}</dd></div>
                        <div><dt>Missing facts</dt><dd>{queryResult.policy.missing_facts}</dd></div>
                        <div><dt>Unknown precedence</dt><dd>{queryResult.policy.unknown_precedence}</dd></div>
                      </dl>
                      <p className="form-footnote">
                        These are the resolver's settings from the backend .env file. They're the same for every question.
                      </p>
                    </details>
                    <p className="disclaimer">{queryResult.notice}</p>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {view === "clauses" && (
          <section className="workspace">
            <div className="workspace-heading">
              <div>
                <div className="eyebrow">SOURCE CORPUS</div>
                <h2>Clause explorer</h2>
                <p>Inspect source-linked obligations and the versions currently loaded in the catalog.</p>
              </div>
              <span className="date-chip" title="A rule that moved between circulars has one card per clause">
                {clauseFilter.trim()
                  ? `${filteredObligations.length} of ${clauseEntries.length} clauses`
                  : `${clauseEntries.length} clauses from ${obligations.length} rules`}
              </span>
            </div>
            <div className="explorer-layout">
              <div className="explorer-list">
                <label className="field-label" htmlFor="clause-filter">Search obligations</label>
                <input
                  id="clause-filter"
                  value={clauseFilter}
                  onChange={(event) => setClauseFilter(event.target.value)}
                  placeholder="Search by instrument, clause or topic"
                />
                {filteredObligations.length === 0 ? (
                  <p className="muted">No records match that search.</p>
                ) : filteredObligations.map((entry) => (
                  <button
                    className={selectedClause?.clause_id === entry.clauseId ? "clause-list-item selected" : "clause-list-item"}
                    key={entry.key}
                    onClick={() => entry.clauseId && openClause(entry.clauseId)}
                  >
                    <span className="clause-regulator">{entry.regulator ?? "REG"}</span>
                    <strong>{entry.clauseId ?? entry.obligationId}</strong>
                    <span>{entry.instrumentTitle}</span>
                    {entry.earlierLabel && <small>{entry.earlierLabel}</small>}
                    <small>{shortVerification(entry.verificationStatus)}</small>
                  </button>
                ))}
              </div>
              <div className="clause-detail">
                {!selectedClause ? (
                  <div className="empty-state">
                    <div className="empty-icon">§</div>
                    <h3>Select a clause</h3>
                    <p>Its loaded version history and official source records will appear here.</p>
                  </div>
                ) : (
                  <>
                    <div className="eyebrow">CLAUSE HISTORY</div>
                    <h3>{selectedClause.clause_id}</h3>
                    <p className="muted">{selectedClause.version_count} version record(s) loaded.</p>
                    {selectedClause.versions.map((version, index) => (
                      <article className="version-card" key={String(version.version_id ?? index)}>
                        <div className="version-header">
                          <strong>{String(version.version_id ?? "Unnamed version")}</strong>
                          <span className="verification-pill">{shortVerification(String(version.verification_status ?? ""))}</span>
                        </div>
                        <p>{String(version.clause_summary ?? version.clause_text ?? "No summary available.")}</p>
                        <div className="date-range">
                          <span>From: {String(version.effective_from ?? "Not recorded")}</span>
                          <span>To: {version.effective_to ? String(version.effective_to) : "Open end (verify current status)"}</span>
                        </div>
                        {typeof version.source_url === "string" && (
                          <a href={version.source_url} target="_blank" rel="noreferrer" className="source-anchor">
                            Open official source ↗
                          </a>
                        )}
                      </article>
                    ))}
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {view === "benchmark" && (
          <section className="workspace">
            <div className="workspace-heading">
              <div>
                <div className="eyebrow">RESEARCH EVALUATION</div>
                <h2>Benchmark dashboard</h2>
                <p>Only adjudicated, gold-verified items are scored. Draft items remain in the annotation queue.</p>
              </div>
              <button className="primary-button compact-button" onClick={handleBenchmark} disabled={loading}>
                {loading ? "Running…" : "Run TAARR benchmark →"}
              </button>
            </div>
            {!benchmark ? (
              <div className="empty-state benchmark-empty">
                <div className="empty-icon">∑</div>
                <h3>Evaluation starts with trustworthy labels</h3>
                <p>Run the benchmark to score the verified ledger. Draft hypotheses are intentionally excluded.</p>
              </div>
            ) : (
              <>
                <div className="metric-grid">
                  <Metric label="Gold items scored" value={benchmark.metrics.n} />
                  <Metric label="Accuracy" value={benchmark.metrics.accuracy === null ? "—" : `${(benchmark.metrics.accuracy * 100).toFixed(1)}%`} />
                  <Metric label="Macro F1" value={benchmark.metrics.macro_f1 === null ? "—" : benchmark.metrics.macro_f1.toFixed(3)} />
                  <Metric label="Dropped predictions" value={benchmark.metrics.dropped_predictions} />
                </div>
                <div className="notice info-notice">{benchmark.message}</div>
                <div className="per-class-grid">
                  {Object.entries(benchmark.metrics.per_outcome).map(([name, metric]) => (
                    <div className="class-metric" key={name}>
                      <strong>{name}</strong>
                      <span>Support {metric.support}</span>
                      <span>Precision {(metric.precision * 100).toFixed(1)}%</span>
                      <span>Recall {(metric.recall * 100).toFixed(1)}%</span>
                      <span>F1 {metric.f1.toFixed(3)}</span>
                    </div>
                  ))}
                </div>
                {benchmark.items.length > 0 && (
                  <div className="benchmark-table-wrap">
                    <table className="benchmark-table">
                      <thead><tr><th>Item</th><th>Gold</th><th>Prediction</th><th>Match</th></tr></thead>
                      <tbody>
                        {benchmark.items.map((item) => (
                          <tr key={String(item.benchmark_item_id)}>
                            <td>{String(item.benchmark_item_id)}</td>
                            <td>{String(item.gold_outcome)}</td>
                            <td>{String(item.predicted_outcome ?? "Dropped")}</td>
                            <td>{item.correct ? "Yes" : "No"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {view === "llm-crosscheck" && (
          <section className="workspace">
            <div className="workspace-heading">
              <div>
                <div className="eyebrow">INDEPENDENT BASELINE &middot; B6</div>
                <h2>AI cross-check</h2>
                <p>
                  Ask Gemini to read the same clause text and entity facts on its own, without ever
                  seeing TAARR&apos;s answer, then compare its outcome against the gold label.
                </p>
              </div>
            </div>

            <div className="notice policy-notice">
              <strong>What this does and does not prove</strong>
              <p>
                TAARR&apos;s own outcome always comes from the deterministic resolver — this screen
                never changes it. Gemini is given only the clause text, the entity facts and the
                date, and answers independently. Agreement with the gold label is a useful, fast
                signal, but it is <em>not</em> a substitute for the project&apos;s required human
                two-person verification (see <code>docs/ANNOTATION_PROTOCOL.md</code>). An LLM can
                misread a clause or be inconsistent across runs.
              </p>
            </div>

            <div className="query-layout">
              <form className="query-form" onSubmit={handleCrossCheck}>
                <div className="notice info-notice">
                  <strong>Key and model come from your .env file</strong>
                  <p>
                    Put <code>GEMINI_API_KEY=...</code> and <code>GEMINI_MODEL=...</code> in the{" "}
                    <code>.env</code> file in the project folder. It is re-read on every click, so a
                    model change needs no restart.
                    {health?.gemini_model ? <> Model at page load: <code>{health.gemini_model}</code>.</> : null}
                  </p>
                </div>
                <p className="form-footnote">
                  One click is <strong>one</strong> Gemini request, however many items you check:
                  every item is sent together in a single call.
                </p>
                <label className="field-label" htmlFor="crosscheck-limit">
                  How many gold items to check (1–127)
                </label>
                <input
                  id="crosscheck-limit"
                  type="number"
                  min={1}
                  max={127}
                  value={crossCheckLimit}
                  onChange={(event) => setCrossCheckLimit(event.target.value)}
                />
                <button
                  className="primary-button"
                  type="submit"
                  disabled={crossCheckLoading}
                >
                  {crossCheckLoading ? (
                    <><span className="spinner" /> Asking Gemini (1 request)…</>
                  ) : (
                    <>Run cross-check <span>→</span></>
                  )}
                </button>
              </form>

              <div className="results-panel">
                <div className="results-topline">
                  <div>
                    <div className="eyebrow">AGREEMENT WITH GOLD</div>
                    <h3>{crossCheck ? `${crossCheck.n} item(s) checked` : "Results appear here"}</h3>
                  </div>
                  {crossCheck && (
                    <span className="date-chip">
                      Model: {crossCheck.model} · {crossCheck.api_calls ?? 1} API call
                    </span>
                  )}
                </div>

                {crossCheckError && (
                  <div className="notice error-notice" role="alert">
                    <strong>Cross-check could not be completed</strong>
                    <p>{crossCheckError}</p>
                  </div>
                )}

                {!crossCheck && !crossCheckError && (
                  <div className="empty-state">
                    <div className="empty-icon">⇄</div>
                    <h3>Two independent readers, one clause</h3>
                    <p>
                      Run the check to see how often an independent language model agrees with
                      TAARR&apos;s gold-verified answers. It uses one Gemini request per click.
                    </p>
                  </div>
                )}

                {crossCheck && (
                  <>
                    <div className="metric-grid">
                      <Metric
                        label="Agreement rate"
                        value={
                          crossCheck.agreement_with_gold.accuracy === null
                            ? "—"
                            : `${(crossCheck.agreement_with_gold.accuracy * 100).toFixed(1)}%`
                        }
                      />
                      <Metric
                        label="Macro F1"
                        value={
                          crossCheck.agreement_with_gold.macro_f1 === null
                            ? "—"
                            : crossCheck.agreement_with_gold.macro_f1.toFixed(3)
                        }
                      />
                      <Metric label="Items checked" value={crossCheck.n} />
                      <Metric
                        label="Unparseable responses"
                        value={crossCheck.agreement_with_gold.dropped_predictions}
                      />
                    </div>
                    <div className="notice info-notice">{crossCheck.notice}</div>
                    <div className="benchmark-table-wrap">
                      <table className="benchmark-table">
                        <thead>
                          <tr><th>Item</th><th>Gold</th><th>Gemini</th><th>Agrees</th></tr>
                        </thead>
                        <tbody>
                          {crossCheck.items.map((item) => (
                            <tr key={item.benchmark_item_id}>
                              <td>{item.benchmark_item_id}</td>
                              <td>{item.gold_outcome}</td>
                              <td title={item.error ?? item.llm_raw_text}>
                                {item.llm_outcome ?? (item.error ? "Error" : "Unparsed")}
                              </td>
                              <td>{item.agrees_with_gold ? "Yes" : "No"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        <footer className="footer">
          <div>TAARR · Temporal and Applicability-Aware Regulatory Reasoning</div>
          <div>Deterministic decisions · Clause-level evidence · Research prototype</div>
        </footer>
      </main>
    </div>
  );
}
