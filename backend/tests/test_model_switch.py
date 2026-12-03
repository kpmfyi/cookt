"""A missing model server fails fast; vectors from another model are never compared."""

import httpx
import pytest
from cookt import llm


def test_server_off_fails_after_one_quick_retry(monkeypatch):
    calls, sleeps = [], []

    def refuse(*args, **kwargs):
        calls.append(1)
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(llm.httpx, "post", refuse)
    monkeypatch.setattr(llm.time, "sleep", sleeps.append)
    with pytest.raises(llm.ModelUnavailable):
        llm._post("http://x/v1", {}, timeout=1)
    assert len(calls) == 2 and sum(sleeps) <= 1


def test_busy_server_keeps_long_backoff(monkeypatch):
    calls = []

    def busy(url, **kwargs):
        calls.append(1)
        return httpx.Response(503, request=httpx.Request("POST", url))

    monkeypatch.setattr(llm.httpx, "post", busy)
    monkeypatch.setattr(llm.time, "sleep", lambda s: None)
    with pytest.raises(llm.ModelUnavailable):
        llm._post("http://x/v1", {}, timeout=1)
    assert len(calls) == 6


def test_vectors_from_another_model_are_ignored(monkeypatch, caplog):
    import sqlite3

    from cookt import search
    from cookt.config import settings

    c = sqlite3.connect(":memory:")
    c.row_factory = sqlite3.Row
    c.executescript(
        "CREATE TABLE recipes(id, archived_at);"
        "CREATE TABLE embeddings(recipe_id, model, vector, created_at);"
        "INSERT INTO recipes VALUES ('old', NULL), ('new', NULL);"
    )
    c.execute("INSERT INTO embeddings VALUES ('old', 'other', ?, '1')", (llm.pack([1.0, 0.0]),))
    c.execute(
        "INSERT INTO embeddings VALUES ('new', ?, ?, '2')",
        (settings.embedding_model, llm.pack([1.0, 0.0, 0.0])),
    )
    monkeypatch.setattr(search, "_matrix", {"stamp": None, "ids": [], "vectors": []})
    assert search._load_matrix(c)[0] == ["new"]
    assert "another model" in caplog.text
    monkeypatch.setattr(llm, "embed_query", lambda q: [1.0, 0.0])  # wrong size
    assert search.semantic(c, "soup") == []
    assert "semantic search off" in caplog.text
