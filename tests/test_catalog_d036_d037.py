"""D-036 and D-037 catalog changes, pinned against the real catalog.

D-036: the three regulation 17(1)(b) board rules require a listed entity; the 2017 FEMA
version records its confirmed Gazette date.
D-037: the 42 RBI KYC rules carry two versions, the 2016 Master Direction up to its repeal
on 28 November 2025 and the 2025 Commercial Banks KYC Directions from that day.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from taarr.catalog import load_catalog
from taarr.models import (
    MissingFactsPolicy,
    NoVersionPolicy,
    Outcome,
    ResolverPolicy,
    UnknownPrecedencePolicy,
)
from taarr.reasoning import resolve_obligation

ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "data" / "obligations" / "obligations.jsonl"
POLICY = ResolverPolicy(
    no_version=NoVersionPolicy.NOT_APPLICABLE,
    missing_facts=MissingFactsPolicy.KLEENE,
    unknown_precedence=UnknownPrecedencePolicy.DEFINITIVE_RULES_FIRST,
)
REPEAL = date(2025, 11, 28)
URL_2016 = "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=10292"
URL_2025 = "https://www.rbi.org.in/scripts/BS_ViewMasDirections.aspx?id=13141"

BOARD_RULES = [
    ("SEBI-LODR-REG17-1B-ONETHIRD-INDEPENDENT",
     {"chairperson_is_non_executive": True, "chairperson_is_promoter_or_related": False}),
    ("SEBI-LODR-REG17-1B-HALF-INDEPENDENT-PROMOTER-CHAIR",
     {"chairperson_is_non_executive": True, "chairperson_is_promoter_or_related": True}),
    ("SEBI-LODR-REG17-1B-HALF-INDEPENDENT-NO-NONEXEC-CHAIR",
     {"chairperson_is_non_executive": False}),
]


def _records() -> list[dict]:
    return [json.loads(line) for line in CATALOG_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]


def _resolve(obligation_id: str, on: date, profile: dict):
    catalog = load_catalog(CATALOG_PATH)
    result = resolve_obligation(obligation_id, catalog.obligations, on, profile, POLICY)
    assert result is not None
    return result


@pytest.mark.parametrize("obligation_id,chair_facts", BOARD_RULES)
def test_board_rule_does_not_apply_to_an_unlisted_company(obligation_id, chair_facts):
    result = _resolve(obligation_id, date(2026, 8, 1), {"is_listed_entity": False, **chair_facts})
    assert result.outcome is Outcome.NOT_APPLICABLE


@pytest.mark.parametrize("obligation_id,chair_facts", BOARD_RULES)
def test_board_rule_unlisted_with_nothing_else_known_is_not_applicable(obligation_id, chair_facts):
    # Before D-036 this stayed Indeterminate, asking about the chairperson of an unlisted company.
    assert _resolve(obligation_id, date(2026, 8, 1), {"is_listed_entity": False}).outcome is Outcome.NOT_APPLICABLE


@pytest.mark.parametrize("obligation_id,chair_facts", BOARD_RULES)
def test_board_rule_applies_to_a_listed_company(obligation_id, chair_facts):
    result = _resolve(obligation_id, date(2026, 8, 1), {"is_listed_entity": True, **chair_facts})
    assert result.outcome is Outcome.APPLICABLE


@pytest.mark.parametrize("obligation_id,chair_facts", BOARD_RULES)
def test_board_rule_asks_whether_listed_when_unknown(obligation_id, chair_facts):
    result = _resolve(obligation_id, date(2026, 8, 1), chair_facts)
    assert result.outcome is Outcome.INDETERMINATE
    assert "is_listed_entity" in result.missing_facts


def test_fema_2017_version_records_the_gazette_notification():
    record = next(r for r in _records() if r["version_id"] == "RBI-FEMA-FCGPR-REPORTING-TIMELINE-v1")
    assert record["effective_from"] == "2017-11-07"
    assert "G.S.R. 1374(E)" in record["amendment_lineage"][0]


def _kyc_versions() -> dict[str, list[dict]]:
    grouped: dict[str, list[dict]] = {}
    for record in _records():
        if record["obligation_id"].startswith("RBI-KYC-"):
            grouped.setdefault(record["obligation_id"], []).append(record)
    return grouped


def test_every_kyc_rule_has_a_2016_and_a_2025_version():
    grouped = _kyc_versions()
    assert len(grouped) == 42
    for obligation_id, versions in grouped.items():
        assert len(versions) == 2, obligation_id
        old, new = sorted(versions, key=lambda r: r["effective_from"])
        assert old["effective_to"] == REPEAL.isoformat(), obligation_id
        assert old["source_url"] == URL_2016, obligation_id
        assert "2016" in old["instrument_title"], obligation_id
        assert new["effective_from"] == REPEAL.isoformat(), obligation_id
        assert new["effective_to"] is None, obligation_id
        assert new["source_url"] == URL_2025, obligation_id
        assert new["instrument_id"] == "RBI-KYC-CB-2025", obligation_id
        assert old["conditions"] == new["conditions"], obligation_id
        assert old["clause_text"] == new["clause_text"], obligation_id


def test_kyc_rule_switches_version_on_the_repeal_date():
    profile = {"is_rbi_regulated_entity": True}
    before = _resolve("RBI-KYC-P38E-DUE-NOTICES", date(2025, 11, 27), profile)
    on = _resolve("RBI-KYC-P38E-DUE-NOTICES", REPEAL, profile)
    assert before.clause_id == "paragraph-38(e)"
    assert on.clause_id == "paragraph-42(7)"
    assert before.version_id == "RBI-KYC-P38E-v1"
    assert on.version_id == "RBI-KYC-P38E-v2"


@pytest.mark.parametrize("obligation_id", sorted(_kyc_versions()))
@pytest.mark.parametrize("on", [date(2025, 9, 1), REPEAL, date(2026, 6, 1)])
def test_kyc_outcome_with_nothing_known_is_unchanged_by_the_split(obligation_id, on):
    # The split changes the citation, never the answer: both versions share one condition.
    catalog = load_catalog(CATALOG_PATH)
    versions = [v for v in catalog.obligations[obligation_id].versions if v.is_active(on)]
    assert len(versions) == 1
    result = _resolve(obligation_id, on, {"is_rbi_regulated_entity": True})
    assert result.version_id == versions[0].version_id
