"""Test website scheduling apart from original research execution."""
from datetime import datetime, timezone
import fcntl
from pathlib import Path

import pytest

from trading_system.agent_evidence import atomic_json, read_json
from tigerbot.scheduler import BEIJING, new_session, record
from tigerbot.site_delivery import publish_next


NOW = datetime(2026, 11, 30, 0, 0, tzinfo=timezone.utc)


def set_session(root, day, status, run_digit):
    due = datetime.fromisoformat(day + "T07:00").replace(tzinfo=BEIJING)
    item = new_session(day, due, due.replace(hour=9))
    item.update(run_id="run-" + run_digit * 32, proof={"ok": True, "receipt_sha256": run_digit * 64})
    record(root, item, NOW, status)


def test_oldest_verified_report_first_and_daily_id_is_not_replayed(tmp_path):
    set_session(tmp_path, "2026-11-26", "failed", "1")
    set_session(tmp_path, "2026-11-27", "succeeded", "2")
    set_session(tmp_path, "2026-11-28", "succeeded", "3")
    calls = []

    def publish(_, item, token):
        assert token == "fixture"
        calls.append(item["session"])
        if len(calls) == 1:
            return {"status": "needs_reconcile", "code": "UNKNOWN"}
        return {"status": "published_and_verified", "record_sha256": "a" * 64}

    def tick():
        return publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=publish)

    assert tick()["status"] == "needs_reconcile"
    assert tick()["status"] == "published_and_verified"
    assert tick()["status"] == "published_and_verified"
    assert tick()["status"] == "no_verified_report_pending"
    assert calls == ["2026-11-27", "2026-11-27", "2026-11-28"]
    first = read_json(tmp_path, "website/2026-11-27.json")
    assert first["record_sha256"] == "a" * 64 and first["run_id"] == "run-" + "2" * 32
    assert "fixture" not in (tmp_path / "website/2026-11-27.json").read_text()


def test_unconfigured_and_overlapping_invocations_do_not_publish(tmp_path):
    def no_publication(*_):
        raise AssertionError("Unexpected publication attempt")

    assert publish_next(tmp_path, "", publisher=no_publication)["code"] == "SITE_TOKEN_MISSING"
    with (tmp_path / "website.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        assert publish_next(tmp_path, "fixture", publisher=no_publication)["status"] == "busy"


@pytest.mark.parametrize("code", ["PUBLICATION_EVIDENCE_INVALID", "PUBLICATION_SUPERSEDED"])
def test_permanently_blocked_old_report_does_not_hold_newer_report(tmp_path, code):
    set_session(tmp_path, "2026-11-27", "succeeded", "2")
    set_session(tmp_path, "2026-11-28", "succeeded", "3")
    calls = []

    def publish(_, item, token):
        calls.append(item["session"])
        if item["session"] == "2026-11-27":
            return {"status": "blocked", "code": code}
        return {"status": "published_and_verified"}

    result = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=publish)
    assert result["status"] == "published_and_verified" and result["session"] == "2026-11-28"
    assert calls == ["2026-11-27", "2026-11-28"]
    assert read_json(tmp_path, "website/2026-11-27.json")["code"] == code
    later = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=publish)
    assert later["status"] == "blocked" and later["session"] == "2026-11-27"
    assert calls.count("2026-11-27") == (1 if code == "PUBLICATION_SUPERSEDED" else 2)


@pytest.mark.parametrize("status,code", [
    ("blocked", "PUBLICATION_AUTHORITY_REJECTED"),
    ("needs_reconcile", "PUBLICATION_OUTCOME_UNKNOWN"),
    ("needs_reconcile", "PUBLICATION_EVIDENCE_UNAVAILABLE"),
])
def test_global_or_uncertain_problem_preserves_oldest_first_order(tmp_path, status, code):
    set_session(tmp_path, "2026-11-27", "succeeded", "2")
    set_session(tmp_path, "2026-11-28", "succeeded", "3")

    def publish(_, item, token):
        assert item["session"] == "2026-11-27"
        return {"status": status, "code": code}

    for _ in range(2):
        result = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=publish)
        assert (result["status"], result["code"], result["session"]) == (status, code, "2026-11-27")
    assert not (tmp_path / "website/2026-11-28.json").exists()


def test_mismatched_local_website_state_is_preserved_and_reconciled_from_original(tmp_path):
    set_session(tmp_path, "2026-11-27", "succeeded", "2")
    set_session(tmp_path, "2026-11-28", "succeeded", "3")
    wrong_state = {"schema_version": "tigerbot.website-delivery/v1", "status": "published_and_verified",
                   "session": "2026-11-27", "run_id": "run-" + "1" * 32, "receipt_sha256": "1" * 64}
    original = atomic_json(tmp_path, "website/2026-11-27.json", wrong_state)
    calls = []

    def reconcile(_, item, token):
        calls.append((item["session"], item["run_id"], item["proof"]["receipt_sha256"]))
        return {"status": "published_and_verified"}

    first = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=reconcile)
    second = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=reconcile)
    assert first["session"] == "2026-11-27" and second["session"] == "2026-11-28"
    assert calls == [("2026-11-27", "run-" + "2" * 32, "2" * 64),
                     ("2026-11-28", "run-" + "3" * 32, "3" * 64)]
    assert read_json(tmp_path, "website/2026-11-27.json") == wrong_state
    recovered = read_json(tmp_path, "website/recovered/2026-11-27.json")
    assert recovered["run_id"] == "run-" + "2" * 32 and recovered["receipt_sha256"] == "2" * 64
    assert original.is_file()


def test_corrupt_sidecar_and_recovery_never_allow_an_unverified_write(tmp_path):
    set_session(tmp_path, "2026-11-27", "succeeded", "2")
    set_session(tmp_path, "2026-11-28", "succeeded", "3")
    for location in ("website", "website/recovered"):
        atomic_json(tmp_path, f"{location}/2026-11-27.json", {})

    def reconcile(_, item, token):
        assert item["session"] == "2026-11-28"
        return {"status": "published_and_verified"}

    result = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=reconcile)
    assert result["session"] == "2026-11-28"
    result = publish_next(tmp_path, "fixture", clock=lambda: NOW, publisher=reconcile)
    assert (result["session"], result["code"]) == ("2026-11-27", "PUBLICATION_DELIVERY_STATE_INVALID")


def test_skips_old_incomplete_and_corrupt_session_records(tmp_path, caplog):
    set_session(tmp_path, "2026-11-01", "succeeded", "1")
    set_session(tmp_path, "2026-11-29", "running", "2")
    atomic_json(tmp_path, "sessions/2026-11-28.json", {"schema_version": None})
    assert publish_next(tmp_path, "fixture", clock=lambda: NOW)["status"] == "no_verified_report_pending"
    assert "Cannot read a TigerBot session" in caplog.text


def test_failed_daily_notice_has_only_date_and_public_code_and_ack_is_reused(tmp_path):
    from tigerbot.site_delivery import publish_daily_status
    import json
    due = NOW.astimezone(BEIJING).replace(hour=7)
    item = new_session('2026-11-29', due, due.replace(hour=9))
    record(tmp_path, item, NOW, 'failed', 'MODEL_OUTPUT_TRUNCATED', 'private message')
    expected = {'reportDate':'2026-11-30','code':'MODEL_OUTPUT_TRUNCATED'}
    dispatched = []
    def transport(method, url, headers, body):
        dispatched.append(json.loads(body))
        assert method == 'PUT' and url.endswith('/daily-status')
        return 200, expected
    assert publish_daily_status(tmp_path,'fixture',clock=lambda: NOW,transport=transport)['status'] == 'daily_failure_visible'
    assert publish_daily_status(tmp_path,'fixture',clock=lambda: NOW,transport=transport) is None
    assert dispatched == [expected]
