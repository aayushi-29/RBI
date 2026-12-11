import { useEffect, useMemo, useState, type FormEvent } from "react";
import Checklist from "./Checklist";
import {
  getClause,
  getHealth,
  listObligations,
  runBenchmark,
  runLlmCrossCheck,
  runQuery,
} from "./api";
import type {
  BenchmarkResponse,
  ClauseHistoryResponse,
  HealthResponse,
  LlmCrossCheckResponse,
  ObligationSummary,
  QueryResponse,
  Resolution,
} from "./types";

type View = "checklist" | "query" | "clauses" | "benchmark" | "llm-crosscheck";
type TriState = "unknown" | "true" | "false";
const INITIAL_REFERENCE_DATE = "2025-07-01";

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

function OutcomeBadge({ outcome }: { outcome: Resolution["outcome"] }) {
  const className = outcome
    ? outcome === "Applicable"
      ? "outcome-badge applicable"
      : outcome === "Not applicable"
        ? "outcome-badge not-applicable"
        : outcome === "Indeterminate"
          ? "outcome-badge indeterminate"
          : "outcome-badge conflict"
    : "outcome-badge dropped";
  return <span className={className}>{outcome ?? "Dropped by temporal policy"}</span>;
}

function ResultCard({ result }: { result: Resolution }) {
  const [expanded, setExpanded] = useState(false);
  const sources = result.evidence.filter(
    (item) => typeof item.source_url === "string",
  );
  return (
    <article className="result-card">
      <div className="result-heading">
        <div>
          <div className="eyebrow">{result.obligation_id}</div>
          <h3>{result.clause_id || "Clause not selected"}</h3>
        </div>
        <OutcomeBadge outcome={result.outcome} />
      </div>
      <p className="result-reason">{result.reason}</p>
      {result.missing_facts && result.missing_facts.length > 0 && (
        <div className="missing-facts">
          <strong>Facts needed</strong>
          <div className="tag-row">
            {result.missing_facts.map((fact) => (
              <span className="fact-tag" key={fact}>{fact}</span>
            ))}
          </div>
        </div>
      )}
      <div className="result-meta">
        {result.version_id && <span>Version: {result.version_id}</span>}
        {typeof result.retrieval_score === "number" && (
          <span>Lexical match score: {result.retrieval_score}</span>
        )}
      </div>
      {sources.length > 0 && (
        <div className="source-links">
          <strong>Source evidence</strong>
          {sources.map((item, index) => (
            <a
              key={`${String(item.source_url)}-${index}`}
              href={String(item.source_url)}
              target="_blank"
              rel="noreferrer"
            >
              {String(item.clause_id || item.version_id || "Open official source")}
            </a>
          ))}
        </div>
      )}
      <button className="text-button" type="button" onClick={() => setExpanded(!expanded)}>
        {expanded ? "Hide full evidence chain" : `Inspect evidence chain (${result.evidence.length})`}
      </button>
      {expanded && (
        <pre className="evidence-json">{JSON.stringify({
          evidence: result.evidence,
          dependencies: result.dependencies ?? [],
        }, null, 2)}</pre>
      )}
      {result.evidence.some((item) => item.verification_status && item.verification_status !== "gold_verified") && (
        <div className="draft-warning">
          <strong>Source verification note:</strong> This record is not a gold-verified
          benchmark item. Confirm its amendment lineage and adjudication status before relying on it.
        </div>
      )}
    </article>
  );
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
    return () => {
      mounted = false;
    };
  }, []);

  const clauseEntries = useMemo(() => toClauseEntries(obligations), [obligations]);
  const filteredObligations = useMemo(() => {
    const needle = clauseFilter.trim().toLowerCase();
    if (!needle) return clauseEntries;
    return clauseEntries.filter((entry) => entry.searchText.includes(needle));
  }, [clauseFilter, clauseEntries]);

  async function handleQuery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setPageError("");
    setQueryResult(null);
    try {
      const result = await runQuery({
        query,
        reference_date: referenceDate,
        entity_profile: toProfile(rbiRegulated, isNbfc, nbfcCustomerInterface, isListed, marketCapRank),
      });
      setQueryResult(result);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Query failed.");
    } finally {
      setLoading(false);
    }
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
          <span className="brand-mark">T</span>
          <span>
            <strong>TAARR</strong>
            <small>Regulatory reasoning</small>
          </span>
        </a>
        <div className="topbar-right">
          <span className="environment-pill"><span className="status-dot" /> Research prototype</span>
          <a className="github-link" href="https://github.com/ArYa-n0104/RBI" target="_blank" rel="noreferrer">
            Repository ↗
          </a>
        </div>
      </header>

      <main id="top" className="main-content">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow hero-eyebrow">RBI KYC · SEBI LODR · PLAIN ENGLISH</div>
            <h1>Which rules apply to you?<br /><span>See why, with the source.</span></h1>
            <p>
              Describe your organisation in your own words. TAARR checks every obligation in its
              catalogue for the date you pick and tells you what applies, what does not, and what it
              still needs to know — with the official clause behind each answer.
            </p>
          </div>
          <div className="hero-stats">
            <div><strong>{health?.catalog.obligations ?? "—"}</strong><span>Obligations loaded</span></div>
            <div><strong>{health?.catalog.facts ?? "—"}</strong><span>Plain questions</span></div>
            <div><strong>4</strong><span>Decision outcomes</span></div>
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
            <a href="https://github.com/ArYa-n0104/RBI/blob/main/docs/DECISIONS.md" target="_blank" rel="noreferrer">
              Review the open design decision ↗
            </a>
          </div>
        )}

        {pageError && (
          <div className="notice error-notice" role="alert">
            <strong>Action could not be completed</strong>
            <p>{pageError}</p>
          </div>
        )}

        <nav className="view-tabs" aria-label="TAARR workspaces">
          <button className={view === "checklist" ? "active" : ""} onClick={() => setView("checklist")}>
            <span>01</span> Check my rules
          </button>
          <button className={view === "query" ? "active" : ""} onClick={() => setView("query")}>
            <span>02</span> Reasoning console
          </button>
          <button className={view === "clauses" ? "active" : ""} onClick={() => setView("clauses")}>
            <span>03</span> Clause explorer
          </button>
          <button className={view === "benchmark" ? "active" : ""} onClick={() => setView("benchmark")}>
            <span>04</span> Benchmark
          </button>
          <button className={view === "llm-crosscheck" ? "active" : ""} onClick={() => setView("llm-crosscheck")}>
            <span>05</span> AI cross-check
          </button>
        </nav>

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
                <p>The reference date and supplied entity facts shape the decision.</p>
              </div>
              <div className="policy-indicator">
                <span className={health?.policy_configured ? "status-dot green" : "status-dot amber"} />
                {health?.policy_configured ? "Policy configured" : "Policy not configured"}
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
                <label className="field-label" htmlFor="reference-date">Reference date</label>
                <input
                  id="reference-date"
                  type="date"
                  value={referenceDate}
                  onChange={(event) => setReferenceDate(event.target.value)}
                  required
                />
                <div className="form-divider" />
                <div className="section-label">ENTITY PROFILE</div>
                <label className="field-label" htmlFor="rbi-regulated">RBI-regulated entity?</label>
                <select id="rbi-regulated" value={rbiRegulated} onChange={(event) => setRbiRegulated(event.target.value as TriState)}>
                  <option value="unknown">Not specified</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
                <label className="field-label" htmlFor="is-nbfc">Is it an NBFC?</label>
                <select id="is-nbfc" value={isNbfc} onChange={(event) => setIsNbfc(event.target.value as TriState)}>
                  <option value="unknown">Not specified</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
                <label className="field-label" htmlFor="nbfc-customer-interface">Does the NBFC deal directly with customers?</label>
                <select
                  id="nbfc-customer-interface"
                  value={nbfcCustomerInterface}
                  onChange={(event) => setNbfcCustomerInterface(event.target.value as TriState)}
                >
                  <option value="unknown">Not specified</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
                <label className="field-label" htmlFor="is-listed">SEBI-listed entity?</label>
                <select id="is-listed" value={isListed} onChange={(event) => setIsListed(event.target.value as TriState)}>
                  <option value="unknown">Not specified</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
                <label className="field-label" htmlFor="market-cap-rank">
                  Market-cap rank (1 to 2000 counts as a top-2000 listed company)
                </label>
                <input
                  id="market-cap-rank"
                  type="number"
                  min="1"
                  value={marketCapRank}
                  onChange={(event) => setMarketCapRank(event.target.value)}
                  placeholder="Leave blank if unknown"
                />
                <button className="primary-button" type="submit" disabled={loading || !query.trim() || !referenceDate}>
                  {loading ? <><span className="spinner" /> Resolving…</> : <>Resolve obligation <span>→</span></>}
                </button>
                <p className="form-footnote">
                  Missing facts remain unknown. They are not automatically treated as false.
                </p>
              </form>

              <div className="results-panel">
                <div className="results-topline">
                  <div>
                    <div className="eyebrow">DECISION OUTPUT</div>
                    <h3>{queryResult ? `${queryResult.outcomes.length} result(s)` : "Results appear here"}</h3>
                  </div>
                  {queryResult && <span className="date-chip">As of {queryResult.reference_date}</span>}
                </div>
                {!queryResult && (
                  <div className="empty-state">
                    <div className="empty-icon">↳</div>
                    <h3>Evidence first, answer second</h3>
                    <p>Run a query to see the four-way outcome, relevant clause version, missing facts and provenance.</p>
                    <div className="outcome-mini-grid">
                      <span className="mini-applicable">Applicable</span>
                      <span className="mini-na">Not applicable</span>
                      <span className="mini-indeterminate">Indeterminate</span>
                      <span className="mini-conflict">Conflict</span>
                    </div>
                  </div>
                )}
                {queryResult && (
                  <>
                    <div className="run-summary">
                      <div><span>Policy</span><strong>{queryResult.policy.no_version} / {queryResult.policy.missing_facts}</strong></div>
                      <div><span>Retrieved</span><strong>{queryResult.retrieved_count}</strong></div>
                    </div>
                    {queryResult.outcomes.length === 0 ? (
                      <div className="empty-state compact">
                        <h3>No matching clause was retrieved</h3>
                        <p>Try regulator, instrument, clause number or a more specific obligation phrase.</p>
                      </div>
                    ) : (
                      <div className="result-list">
                        {queryResult.outcomes.map((result, index) => (
                          <ResultCard key={`${result.obligation_id}-${index}`} result={result} />
                        ))}
                      </div>
                    )}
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
              <span className="date-chip">{obligations.length} catalog record(s)</span>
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
