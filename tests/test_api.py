from __future__ import annotations

import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

from taarr.api import create_app
from taarr.catalog import load_catalog
from taarr.models import (
    MissingFactsPolicy,
    NoVersionPolicy,
    ResolverPolicy,
    UnknownPrecedencePolicy,
)


def policy():
    return ResolverPolicy(
        no_version=NoVersionPolicy.DROP,
        missing_facts=MissingFactsPolicy.KLEENE,
        unknown_precedence=UnknownPrecedencePolicy.INDETERMINATE_FIRST,
    )


@pytest.fixture
def client():
    return TestClient(
        create_app(
            catalog=load_catalog("data/obligations/obligations.jsonl"),
            benchmark_path="data/benchmark/benchmark.jsonl",
            resolver_policy=policy(),
        )
    )


@pytest.fixture
def na_client():
    """The shipped policy: a rule with no version in force reads as Not applicable."""
    return TestClient(
        create_app(
            catalog=load_catalog("data/obligations/obligations.jsonl"),
            benchmark_path="data/benchmark/benchmark.jsonl",
            resolver_policy=ResolverPolicy(
                no_version=NoVersionPolicy.NOT_APPLICABLE,
                missing_facts=MissingFactsPolicy.KLEENE,
                unknown_precedence=UnknownPrecedencePolicy.DEFINITIVE_RULES_FIRST,
            ),
        )
    )


def test_health_reports_catalog_and_configured_policy(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["policy_configured"] is True
    assert payload["catalog"]["obligations"] >= 1
    assert payload["catalog"]["versions"] >= 1


def test_query_returns_deterministic_outcome_and_provenance(client):
    response = client.post(
        "/api/v1/query",
        json={
            "query": "RBI KYC due notice",
            "reference_date": "2025-07-01",
            "entity_profile": {"is_rbi_regulated_entity": True},
            "obligation_ids": ["RBI-KYC-P38E-DUE-NOTICES"],
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["retrieved_count"] == 1
    result = payload["outcomes"][0]
    assert result["outcome"] == "Applicable"
    assert result["version_id"] == "RBI-KYC-P38E-v1"
    assert result["evidence"][0]["verification_status"] == "gold_verified"
    assert payload["policy"]["no_version"] == "DROP"


def test_query_with_missing_entity_fact_abstains(client):
    response = client.post(
        "/api/v1/query",
        json={
            "query": "KYC notice",
            "reference_date": "2025-07-01",
            "entity_profile": {},
        },
    )
    assert response.status_code == 200
    assert response.json()["outcomes"][0]["outcome"] == "Indeterminate"
    assert "is_rbi_regulated_entity" in response.json()["outcomes"][0]["missing_facts"]


def test_query_can_target_obligation_id_without_retrieval(client):
    response = client.post(
        "/api/v1/query",
        json={
            "query": "Any query text",
            "reference_date": "2025-07-01",
            "entity_profile": {"is_rbi_regulated_entity": False},
            "obligation_ids": ["RBI-KYC-P38E-DUE-NOTICES"],
        },
    )
    assert response.status_code == 200
    assert response.json()["outcomes"][0]["outcome"] == "Not applicable"


def test_unknown_target_obligation_id_is_404(client):
    response = client.post(
        "/api/v1/query",
        json={
            "query": "KYC",
            "reference_date": "2025-07-01",
            "entity_profile": {},
            "obligation_ids": ["NOT-FOUND"],
        },
    )
    assert response.status_code == 404


def test_clause_explorer_shows_version_and_verification_status(client):
    # 2026-11-22 (D-021): clause_id was renumbered from the old 2016 value "paragraph-38(e)"
    # to "paragraph-42(7)", the confirmed clause in the live 2025 Commercial Banks KYC
    # Direction. This also surfaced a pre-existing catalog redundancy: a second obligation
    # (RBI-KYC-PARA38-ADVANCE-INTIMATION-COUNT, old clause_id "paragraph-38") turns out to
    # describe the exact same real-world clause, so version_count is now 2, not 1.
    response = client.get("/api/v1/clause/paragraph-42(7)")
    assert response.status_code == 200
    payload = response.json()
    assert payload["version_count"] == 2
    assert all(
        v["verification_status"] == "gold_verified" for v in payload["versions"]
    )


def test_clause_not_found_is_404(client):
    assert client.get("/api/v1/clause/no-such-clause").status_code == 404


def test_benchmark_scores_only_gold_verified_rows(client):
    # As of 2026-10-21, data/benchmark/benchmark.jsonl holds 127 real
    # gold_verified items (see docs/DECISIONS.md D-009). This test checks the
    # loader's own safety property -- draft-status rows are never scored --
    # not the resulting accuracy number, which is expected to be high due to
    # documented circularity (see docs/ILLUSTRATIVE_EVAL.md,
    # docs/EVALUATION_NEXT_STEPS.md): the benchmark's facts/expected outcomes
    # were generated from the same rule engine being evaluated.
    response = client.post("/api/v1/benchmark/run", json={"system_config": "TAARR"})
    assert response.status_code == 200
    payload = response.json()
    assert payload["metrics"]["n"] == 127
    assert payload["message"] == "Scored gold-verified benchmark items only."
    assert len(payload["items"]) == 127


def test_benchmark_run_excludes_non_gold_rows(tmp_path, client):
    # A row that is not annotation_status == "gold_verified" must never be
    # scored, even if it ends up in the benchmark ledger file by mistake.
    mixed_path = tmp_path / "mixed_benchmark.jsonl"
    mixed_path.write_text(
        "\n".join(
            [
                json.dumps(
                    {
                        "benchmark_item_id": "FAKE-DRAFT-0001",
                        "annotation_status": "draft",
                        "target_obligation_id": "RBI-KYC-P38E-DUE-NOTICES",
                        "reference_date": "2025-07-01",
                        "entity_profile": {"is_rbi_regulated_entity": True},
                        "gold_outcome": "Applicable",
                    }
                ),
            ]
        ),
        encoding="utf-8",
    )
    draft_only_client = TestClient(
        create_app(
            catalog=load_catalog("data/obligations/obligations.jsonl"),
            benchmark_path=str(mixed_path),
            resolver_policy=policy(),
        )
    )
    response = draft_only_client.post("/api/v1/benchmark/run", json={"system_config": "TAARR"})
    assert response.status_code == 200
    payload = response.json()
    assert payload["metrics"]["n"] == 0
    assert payload["metrics"]["accuracy"] is None
    assert "Draft annotation candidates are intentionally excluded" in payload["message"]
    assert payload["items"] == []


def test_llm_crosscheck_rejects_blank_api_key(client):
    response = client.post("/api/v1/baseline/llm-crosscheck", json={"api_key": "", "limit": 1})
    assert response.status_code == 422


def test_llm_crosscheck_uses_gemini_and_never_leaks_key(client, monkeypatch):
    from taarr import api as api_module

    captured = {}

    def fake_batch(*, api_key, items, catalog, http_client, model):
        captured["api_key"] = api_key
        from taarr.llm_baseline import LlmClassification
        return [LlmClassification(outcome="Applicable", raw_text="LABEL: Applicable\nREASON: stub")
                for _ in items], None

    monkeypatch.setattr(api_module, "classify_batch_with_gemini", fake_batch)

    response = client.post(
        "/api/v1/baseline/llm-crosscheck",
        json={"api_key": "secret-test-key", "limit": 2},
    )
    assert response.status_code == 200
    payload = response.json()
    assert captured["api_key"] == "secret-test-key"
    assert payload["n"] == 2
    assert "secret-test-key" not in json.dumps(payload)
    assert "agreement_with_gold" in payload
    assert all("llm_outcome" in row for row in payload["items"])


def test_llm_crosscheck_falls_back_to_env_key(client, monkeypatch):
    from taarr import api as api_module

    monkeypatch.setenv("GEMINI_API_KEY", "env-fallback-key")
    captured = {}

    def fake_batch(*, api_key, items, catalog, http_client, model):
        captured["api_key"] = api_key
        from taarr.llm_baseline import LlmClassification
        return [LlmClassification(outcome="Applicable", raw_text="LABEL: Applicable\nREASON: stub")
                for _ in items], None

    monkeypatch.setattr(api_module, "classify_batch_with_gemini", fake_batch)

    response = client.post("/api/v1/baseline/llm-crosscheck", json={"limit": 1})
    assert response.status_code == 200
    assert captured["api_key"] == "env-fallback-key"
    assert "env-fallback-key" not in json.dumps(response.json())


def test_llm_crosscheck_errors_clearly_with_no_key_anywhere(client, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    response = client.post("/api/v1/baseline/llm-crosscheck", json={"limit": 1})
    assert response.status_code == 422
    assert "GEMINI_API_KEY" in response.json()["detail"]


def test_health_reports_whether_gemini_key_is_configured(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "some-key")
    assert client.get("/api/v1/health").json()["gemini_api_key_configured"] is True
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert client.get("/api/v1/health").json()["gemini_api_key_configured"] is False


def test_query_fails_closed_if_policy_is_unconfigured(monkeypatch):
    # The developer's local .env may configure the resolver; this test must
    # explicitly simulate a deployment where policy values are absent.
    for key in (
        "TAARR_NO_VERSION_POLICY",
        "TAARR_MISSING_FACTS_POLICY",
        "TAARR_UNKNOWN_PRECEDENCE_POLICY",
    ):
        monkeypatch.delenv(key, raising=False)
    client = TestClient(
        create_app(catalog=load_catalog("data/obligations/obligations.jsonl"), resolver_policy=None)
    )
    response = client.post(
        "/api/v1/query",
        json={
            "query": "KYC",
            "reference_date": date(2025, 7, 1).isoformat(),
            "entity_profile": {"is_rbi_regulated_entity": True},
        },
    )
    assert response.status_code == 503
    assert "policy is not configured" in response.json()["detail"]


def test_query_rejects_blank_query(client):
    response = client.post(
        "/api/v1/query",
        json={"query": "  ", "reference_date": "2025-07-01", "entity_profile": {}},
    )
    assert response.status_code == 422


def test_checklist_metadata_comes_from_version_in_force():
    from datetime import date

    from taarr.api import _record_in_force

    old = {"version_id": "v1", "effective_from": "2016-02-25", "effective_to": "2025-11-28", "clause_id": "old"}
    new = {"version_id": "v2", "effective_from": "2025-11-28", "effective_to": None, "clause_id": "new"}
    assert _record_in_force([old, new], date(2025, 7, 1))["clause_id"] == "old"
    assert _record_in_force([old, new], date(2026, 1, 1))["clause_id"] == "new"
    # Before any version starts, show the first one to start, so "starts on" is right.
    assert _record_in_force([old, new], date(2010, 1, 1))["clause_id"] == "old"
    # After every version has ended, show the newest one.
    assert _record_in_force([old], date(2026, 1, 1))["clause_id"] == "old"
    ended = {"version_id": "v3", "effective_from": "2020-01-01", "effective_to": "2021-01-01", "clause_id": "x"}
    assert _record_in_force([old, ended], date(2026, 1, 1))["clause_id"] == "x"
    assert _record_in_force([], date(2026, 1, 1)) == {}


def test_health_reports_fact_count(client):
    body = client.get("/api/v1/health").json()
    assert body["catalog"]["facts"] == len(client.get("/api/v1/facts").json()["facts"])


def test_checklist_keeps_rules_not_in_force_apart_from_ruled_out(na_client):
    """A date before a rule's recorded start is not the same as "your answers rule it out"."""
    client = na_client
    body = client.post("/api/v1/checklist", json={
        "entity_profile": {"is_nbfc": True, "nbfc_has_customer_interface": False},
        "reference_date": "2026-01-15", "regulator": "RBI",
    }).json()
    ruled_out = {row["obligation_id"] for row in body["groups"]["does_not_apply"]}
    assert "RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT" in ruled_out

    early = client.post("/api/v1/checklist", json={
        "entity_profile": {"is_nbfc": True, "nbfc_has_customer_interface": True},
        "reference_date": "2025-11-27", "regulator": "RBI",
    }).json()
    not_in_force = {row["obligation_id"]: row for row in early["groups"]["not_in_force"]}
    assert "RBI-NBFC-PARA12-LOAN-APP-ACKNOWLEDGEMENT" in not_in_force
    assert all(row["version_id"] is None for row in early["groups"]["not_in_force"])
    assert not any(row["version_id"] is None for row in early["groups"]["does_not_apply"])
    assert early["counts"]["not_in_force"] == len(early["groups"]["not_in_force"])


def test_checklist_shows_the_first_version_to_start_for_an_early_date(na_client):
    body = na_client.post("/api/v1/checklist", json={
        "entity_profile": {}, "reference_date": "2017-11-06", "regulator": "RBI",
    }).json()
    rows = {row["obligation_id"]: row for row in body["groups"]["not_in_force"]}
    fema = rows["RBI-FEMA-FCGPR-REPORTING-TIMELINE"]
    assert fema["effective_from"] == "2017-11-07"
    assert fema["instrument_id"] == "RBI-FEMA-20R-2017"


@pytest.mark.parametrize("profile", [
    {"is_nbfc": "yes"},
    {"is_nbfc": 1},
    {"paid_up_equity_capital_crore": "abc"},
    {"paid_up_equity_capital_crore": True},
    {"risk_category": "extreme"},
])
def test_checklist_and_query_reject_answers_of_the_wrong_type(client, profile):
    checklist = client.post("/api/v1/checklist", json={"entity_profile": profile, "reference_date": "2026-01-15"})
    assert checklist.status_code == 422
    assert next(iter(profile)) in str(checklist.json()["detail"]["errors"])
    query = client.post("/api/v1/query", json={
        "query": "loan application", "entity_profile": profile, "reference_date": "2026-01-15",
    })
    assert query.status_code == 422


def test_checklist_accepts_well_typed_and_not_sure_answers(client):
    response = client.post("/api/v1/checklist", json={
        "entity_profile": {
            "is_nbfc": True, "nbfc_has_customer_interface": None,
            "paid_up_equity_capital_crore": 12.5, "director_age": 70, "risk_category": "high",
        },
        "reference_date": "2026-01-15",
    })
    assert response.status_code == 200


def test_obligations_list_includes_earlier_clauses_for_moved_rules(client: TestClient) -> None:
    """The FC-GPR rule moved from FEMA 20(R)/2017 to FEMA 395/2019, so both clauses are listed."""
    response = client.get("/api/v1/obligations")
    assert response.status_code == 200
    items = {item["obligation_id"]: item for item in response.json()["items"]}
    fema = items["RBI-FEMA-FCGPR-REPORTING-TIMELINE"]
    assert fema["clause_id"] == "regulation-4(1)"
    assert fema["earlier_clauses"] == [{
        "clause_id": "regulation-13.1(2)",
        "instrument_id": "RBI-FEMA-20R-2017",
        "instrument_title": fema["earlier_clauses"][0]["instrument_title"],
        "effective_from": "2017-11-07",
        "effective_to": "2019-10-17",
        "verification_status": fema["earlier_clauses"][0]["verification_status"],
    }]
    assert "FEMA 20(R)/2017" in fema["earlier_clauses"][0]["instrument_title"]
    # D-037: each KYC rule lists its 2016 Master Direction paragraph as an earlier clause.
    for key, item in items.items():
        if key.startswith("RBI-KYC-"):
            assert len(item["earlier_clauses"]) == 1
            earlier_kyc = item["earlier_clauses"][0]
            assert "2016" in earlier_kyc["instrument_title"]
            assert earlier_kyc["effective_to"] == "2025-11-28"
    # A rule that never changed clause lists nothing earlier.
    assert all(
        item["earlier_clauses"] == []
        for key, item in items.items()
        if key != "RBI-FEMA-FCGPR-REPORTING-TIMELINE" and not key.startswith("RBI-KYC-")
    )
    earlier = client.get("/api/v1/clause/regulation-13.1(2)")
    assert earlier.status_code == 200
