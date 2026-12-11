import type {
  BenchmarkResponse,
  ChecklistResponse,
  FactExtractionResponse,
  FactListResponse,
  ClauseHistoryResponse,
  ExemptionsResponse,
  HealthResponse,
  LlmCrossCheckResponse,
  ObligationListResponse,
  QueryResponse,
} from "./types";

const API_BASE = (import.meta.env.VITE_TAARR_API_BASE_URL as string | undefined) ?? "";

/** An error from the TAARR service, with a message that is safe to show on screen. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const UNREACHABLE_MESSAGE = "TAARR can't reach its rules service right now. Please try again in a moment.";
const NOT_SET_UP_MESSAGE = "The rules engine isn't set up on this copy of TAARR yet, so checks can't run.";

/** A plain message for a failed AI step (autofill or the AI cross-check). */
export function friendlyAiError(error: unknown, feature: string): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return UNREACHABLE_MESSAGE;
    if (error.status === 422) return `${feature} isn't switched on for this copy of TAARR.`;
    if (error.status === 502 || error.status === 504) {
      return "The AI service didn't give an answer. Please try again in a minute.";
    }
  }
  return `${feature} couldn't finish. Please try again in a minute.`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(UNREACHABLE_MESSAGE, 0);
  }

  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 503) throw new ApiError(NOT_SET_UP_MESSAGE, 503);
    const maybeObject = payload as { detail?: unknown };
    const detail = maybeObject?.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail !== undefined
          ? JSON.stringify(detail)
          : `Request failed with HTTP ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/v1/health");
}

export function listObligations(): Promise<ObligationListResponse> {
  return requestJson<ObligationListResponse>("/api/v1/obligations");
}

export function runQuery(input: {
  query: string;
  reference_date: string;
  entity_profile: Record<string, unknown>;
}): Promise<QueryResponse> {
  return requestJson<QueryResponse>("/api/v1/query", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getClause(clauseId: string): Promise<ClauseHistoryResponse> {
  return requestJson<ClauseHistoryResponse>(
    `/api/v1/clause/${encodeURIComponent(clauseId)}`,
  );
}

export function getExemptions(
  clauseId: string,
  referenceDate?: string,
): Promise<ExemptionsResponse> {
  const params = referenceDate
    ? `?reference_date=${encodeURIComponent(referenceDate)}`
    : "";
  return requestJson<ExemptionsResponse>(
    `/api/v1/clause/${encodeURIComponent(clauseId)}/exemptions${params}`,
  );
}

export function runBenchmark(): Promise<BenchmarkResponse> {
  return requestJson<BenchmarkResponse>("/api/v1/benchmark/run", {
    method: "POST",
    body: JSON.stringify({ system_config: "TAARR" }),
  });
}

export function runLlmCrossCheck(input: {
  api_key?: string;
  limit: number;
  model?: string;
}): Promise<LlmCrossCheckResponse> {
  return requestJson<LlmCrossCheckResponse>("/api/v1/baseline/llm-crosscheck", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listFacts(): Promise<FactListResponse> {
  return requestJson<FactListResponse>("/api/v1/facts");
}

export function extractFacts(input: {
  description: string;
  api_key?: string;
}): Promise<FactExtractionResponse> {
  return requestJson<FactExtractionResponse>("/api/v1/facts/extract", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function runChecklist(input: {
  entity_profile: Record<string, unknown>;
  reference_date: string;
  regulator?: "RBI" | "SEBI" | null;
}): Promise<ChecklistResponse> {
  return requestJson<ChecklistResponse>("/api/v1/checklist", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
