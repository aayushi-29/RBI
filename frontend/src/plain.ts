import type { EvidenceRecord, Outcome, Resolution } from "./types";

/**
 * Plain-language words for the resolver's outcomes. The resolver's own outcome
 * is never changed; these are only the words a reader sees. The original
 * outcome name stays available under each result's Details.
 */
export type PlainTone = "applicable" | "not-applicable" | "indeterminate" | "conflict" | "dropped";

export const PLAIN_OUTCOME: Record<Outcome, string> = {
  Applicable: "Applies",
  "Not applicable": "Doesn't apply",
  Indeterminate: "Need more info",
  Conflict: "Needs a human decision",
};

export const NO_VERSION_LABEL = "No version on this date";
export const NO_VERSION_TEXT = "No version of this rule existed on this date.";

export function outcomeTone(outcome: Outcome | null | undefined): PlainTone {
  if (!outcome) return "dropped";
  if (outcome === "Applicable") return "applicable";
  if (outcome === "Not applicable") return "not-applicable";
  if (outcome === "Indeterminate") return "indeterminate";
  return "conflict";
}

/** True when the rule had no version in force on the date, so nothing was checked. */
export function hasNoVersion(result: Pick<Resolution, "outcome" | "version_id">): boolean {
  return !result.outcome || (result.outcome === "Not applicable" && !result.version_id);
}

export function plainOutcome(result: Pick<Resolution, "outcome" | "version_id">): { label: string; tone: PlainTone } {
  if (hasNoVersion(result)) return { label: NO_VERSION_LABEL, tone: "dropped" };
  return { label: PLAIN_OUTCOME[result.outcome as Outcome], tone: outcomeTone(result.outcome) };
}

function niceDate(iso?: string | null): string {
  if (!iso) return "";
  const parsed = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** The first version the evidence chain mentions, used to say when a rule's record starts. */
export function firstVersion(evidence: EvidenceRecord[]): EvidenceRecord | undefined {
  return evidence.find((item) => item.kind === "clause_version");
}

/** Every fact that would settle the result, including facts a dependency still needs. */
export function missingFactsOf(result: Resolution): string[] {
  const seen = new Set<string>();
  const walk = (item: Resolution) => {
    for (const key of item.missing_facts ?? []) {
      if (!key.startsWith("obligation:")) seen.add(key);
    }
    for (const dependency of item.dependencies ?? []) {
      if (dependency.outcome === "Indeterminate") walk(dependency);
    }
  };
  walk(result);
  return [...seen];
}

/** One plain sentence saying why the result came out the way it did. */
export function plainReason(result: Resolution): string {
  const reason = result.reason ?? "";
  if (hasNoVersion(result)) {
    const version = firstVersion(result.evidence);
    const start = typeof version?.effective_from === "string" ? version.effective_from : null;
    if (start && start > result.reference_date) {
      return `${NO_VERSION_TEXT} TAARR's record of it starts on ${niceDate(start)}.`;
    }
    return NO_VERSION_TEXT;
  }
  switch (result.outcome) {
    case "Applicable":
      return `It is in force on ${niceDate(result.reference_date)} and your answers meet its conditions.`;
    case "Not applicable":
      if (/exemption/i.test(reason)) return "An exemption covers your case.";
      if (/dependency/i.test(reason)) return "It relies on another rule that doesn't apply to you.";
      return "Your answers rule it out.";
    case "Indeterminate": {
      const count = missingFactsOf(result).length;
      if (/not present in the loaded/i.test(reason)) return "This rule isn't in the loaded catalogue.";
      if (/cycle/i.test(reason)) return "The rule's records point back at each other, so TAARR can't decide it.";
      if (count === 1) return "One answer is still missing. Answer the question below to settle it.";
      if (count > 1) return `${count} answers are still missing. Answer the questions below to settle it.`;
      if (/dependency/i.test(reason)) return "It relies on another rule that still needs more information.";
      return "TAARR can't decide this from the answers given.";
    }
    case "Conflict":
      return "Two rules point in opposite directions for your answers, so a person needs to decide.";
    default:
      return reason;
  }
}

/** "paragraph-42(7)" becomes "Paragraph 42(7)". */
export function clauseLabel(clauseId?: string | null): string {
  if (!clauseId) return "";
  const match = /^([a-z]+)-(.*)$/i.exec(clauseId);
  if (!match) return clauseId;
  const word = match[1];
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${match[2]}`;
}
