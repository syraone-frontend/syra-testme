"""/api/version: the deploy pipeline polls it to check that the running app is the shipped commit."""
import src.app.main as app_main


def test_version_reports_build_sha(client, monkeypatch):
    monkeypatch.setenv("BUILD_SHA", "abc1234def")

    response = client.get("/api/version")

    assert response.status_code == 200
    body = response.json()
    assert body["sha"] == "abc1234def"
    assert body["short_sha"] == "abc1234"


def test_version_is_served_during_maintenance_down(client, monkeypatch):
    monkeypatch.setenv("BUILD_SHA", "abc1234def")
    monkeypatch.setattr(app_main, "_get_cached_maintenance_mode", lambda: "down")

    version = client.get("/api/version")
    protected = client.get("/api/exams/")

    assert version.status_code == 200
    assert version.json()["sha"] == "abc1234def"
    assert protected.status_code == 503  # maintenance still blocks an anonymous caller everywhere else
