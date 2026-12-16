"""HTTP API: catalog, edit + revisions, favorites, cook log, notes, planning, shopping, inbox."""

from __future__ import annotations

import importlib
import json

import pytest
from fastapi.testclient import TestClient

DOC = {
    "schema_version": 2,
    "title": "Weeknight Chili",
    "yield_text": "Serves 4",
    "notes": [],
    "ingredient_sections": [
        {
            "id": "ingredients_1",
            "heading": None,
            "ingredients": [
                {"id": "i1", "source_text": "1 lb ground beef"},
                {"id": "i2", "source_text": "1 cup chopped onion"},
                {"id": "i3", "source_text": "2 tbsp chili powder"},
                {"id": "i4", "source_text": "1 tsp salt"},
            ],
        }
    ],
    "instruction_sections": [
        {
            "id": "instructions_1",
            "heading": None,
            "steps": [
                {"id": "s1", "text": "Brown the beef with the onion."},
                {"id": "s2", "text": "Add chili powder and simmer 20 minutes."},
            ],
        }
    ],
}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("COOKT_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("COOKT_RUN_WORKER", "0")
    monkeypatch.setenv("COOKT_LLM_LOCK", str(tmp_path / "llm.lock"))
    import cookt.config

    importlib.reload(cookt.config)
    modules = [
        "cookt.db",
        "cookt.search",
        "cookt.recipes",
        "cookt.planning",
        "cookt.jobs",
        "cookt.imports",
        "cookt.enrich.tagging",
        "cookt.api.intelligence",
        "cookt.api.planning",
        "cookt.api.imports",
        "cookt.mcp_server",
        "cookt.pipeline_jobs",
        "cookt.app",
    ]
    for name in modules:
        importlib.reload(importlib.import_module(name))
    import cookt.search as search

    monkeypatch.setattr(search, "semantic", lambda conn, q, limit=40: [])
    from cookt import db

    conn = db.connect()
    db.init(conn)
    now = db.now()
    conn.execute(
        "INSERT INTO recipes(id, slug, title, document, servings, origin, created_at, updated_at) "
        "VALUES ('r1', 'weeknight-chili', 'Weeknight Chili', ?, 4, 'test', ?, ?)",
        (json.dumps(DOC), now, now),
    )
    conn.execute(
        "INSERT INTO recipe_aliases(alias, recipe_id, system) VALUES ('old-id', 'r1', 'cookt2')"
    )
    conn.close()
    from cookt.app import app

    with TestClient(app) as c:
        yield c
    importlib.reload(cookt.config)


def test_catalog_and_alias_resolution(client):
    catalog = client.get("/api/catalog").json()
    assert [r["title"] for r in catalog["recipes"]] == ["Weeknight Chili"]
    assert client.get("/api/recipes/old-id").json()["id"] == "r1"
    assert client.get("/api/recipes/weeknight-chili").json()["id"] == "r1"
    assert client.get("/api/recipes/nope").status_code == 404


def test_edit_creates_revision_and_restore(client):
    doc = json.loads(json.dumps(DOC))
    doc["title"] = "Better Chili"
    doc["ingredient_sections"][0]["ingredients"].append({"id": "i5", "source_text": "1 can beans"})
    r = client.put(
        "/api/recipes/r1",
        json={"document": doc, "personal_tags": ["weeknight"], "expected_version": 1},
    )
    assert r.status_code == 200, r.text
    detail = r.json()
    assert detail["title"] == "Better Chili" and detail["slug"] == "better-chili"
    assert len(detail["revisions"]) == 1
    # the old slug still resolves
    assert client.get("/api/recipes/weeknight-chili").json()["id"] == "r1"
    # stale write rejected
    assert (
        client.put("/api/recipes/r1", json={"description": "x", "expected_version": 1}).status_code
        == 422
    )
    rev = detail["revisions"][0]["id"]
    restored = client.post(f"/api/recipes/r1/revisions/{rev}/restore", json={}).json()
    assert restored["title"] == "Weeknight Chili"
    assert len(restored["document"]["ingredient_sections"][0]["ingredients"]) == 4
    assert len(restored["revisions"]) == 2


def test_manual_tag_removal_is_remembered(client):
    client.put("/api/recipes/r1", json={"cuisine_tags": ["Tex-Mex"]})
    client.put("/api/recipes/r1", json={"cuisine_tags": []})
    from cookt import db

    conn = db.get_conn()
    assert (
        conn.execute("SELECT COUNT(*) FROM rejected_tags WHERE value='Tex-Mex'").fetchone()[0] == 1
    )


def test_people_favorites_cooklog_notes(client):
    person = client.post("/api/people", json={"name": "Sam"}).json()
    assert client.post("/api/people", json={"name": "Sam"}).json()["id"] == person["id"]
    client.post("/api/recipes/r1/favorite", json={"person_id": person["id"], "on": True})
    client.post(
        "/api/recipes/r1/cooked",
        json={
            "person_id": person["id"],
            "cooked_on": "2026-09-20",
            "make_again": True,
            "note": "great",
            "next_time": "more cumin",
        },
    )
    recipe = client.get("/api/catalog").json()["recipes"][0]
    assert recipe["favorites"] == [person["id"]]
    assert recipe["cooked"] == {"count": 1, "last": "2026-09-20"}
    assert recipe["next_time"][0]["text"] == "more cumin"
    detail = client.get("/api/recipes/r1").json()
    assert detail["cook_log"][0]["person"] == "Sam"
    client.delete(f"/api/notes/{recipe['next_time'][0]['id']}")
    assert client.get("/api/catalog").json()["recipes"][0]["next_time"] == []


def test_plan_and_shopping_merge_and_staples(client):
    client.post("/api/pantry", json={"name": "salt"})
    client.post("/api/plan", json={"day": "2026-09-28", "recipe_id": "r1", "servings": 8})
    client.post("/api/plan", json={"day": "2026-09-29", "recipe_id": "old-id"})
    plan = client.get("/api/plan?start=2026-09-28").json()
    assert len(plan["entries"]) == 2
    result = client.post("/api/shopping/from-plan", json={"start": "2026-09-28", "days": 7}).json()
    assert result["skipped_staples"] == ["salt"]
    items = {i["name"]: i for i in client.get("/api/shopping").json()["items"]}
    # 2x (8 servings) + 1x = 3 lb beef, merged into one line
    assert items["ground beef"]["quantity"] == "3" and items["ground beef"]["unit"] == "lb"
    assert items["onion"]["quantity"] == "3" and items["onion"]["unit"] == "cups"
    assert len(items["ground beef"]["sources"]) == 2
    assert "salt" not in items


def test_shopping_offline_sync_last_writer_wins(client):
    client.post("/api/shopping/items", json={"id": "a", "name": "limes"})
    r = client.post(
        "/api/shopping/sync",
        json={
            "ops": [
                {"id": "a", "op": "check", "at": "2099-01-01T00:00:00+00:00"},
                {"id": "b", "op": "add", "at": "2099-01-01T00:00:01+00:00", "name": "cilantro"},
            ]
        },
    ).json()
    by_name = {i["name"]: i for i in r["items"]}
    assert by_name["limes"]["checked"] is True
    assert "cilantro" in by_name
    # an older offline op does not override a newer server change
    r = client.post(
        "/api/shopping/sync",
        json={"ops": [{"id": "a", "op": "uncheck", "at": "2000-01-01T00:00:00+00:00"}]},
    ).json()
    assert {i["name"]: i for i in r["items"]}["limes"]["checked"] is True


def test_what_can_i_make(client):
    client.post("/api/pantry", json={"name": "chili powder"})
    results = client.get("/api/what-can-i-make").json()["results"]
    assert results[0]["title"] == "Weeknight Chili"
    assert "chili powder" not in results[0]["to_buy"]


def test_changes_feed_revert_remembers(client):
    from cookt import db
    from cookt.enrich import tagging

    conn = db.get_conn()
    result = tagging.TagResult(
        cuisine=[tagging.TagEvidence(value="Tex-Mex", confidence=0.9, evidence="chili powder")],
        course=[tagging.TagEvidence(value="main", confidence=0.95, evidence="title")],
        protein=[tagging.TagEvidence(value="beef", confidence=0.95, evidence="1 lb ground beef")],
        diet=[tagging.TagEvidence(value="vegetarian", confidence=0.9, evidence="wrong")],
        prep_minutes=10,
        cook_minutes=None,
        total_minutes=None,
        servings=None,
        ingredient_names=[tagging.CleanName(id="i1", name="ground beef")],
    )
    summaries = tagging.apply(conn, "r1", result, model="fake")
    assert "+protein:beef" in summaries
    assert not any("vegetarian" in s for s in summaries)  # diet guard: beef present
    feed = client.get("/api/changes").json()
    change = next(c for c in feed["items"] if c["field"] == "tag:cuisine")
    assert client.post(f"/api/changes/{change['id']}/revert").json()["ok"]
    tags = {t["value"] for t in client.get("/api/recipes/r1").json()["tags"]}
    assert "Tex-Mex" not in tags
    # re-applying never re-suggests the reverted tag
    tagging.apply(conn, "r1", result, model="fake")
    tags = {t["value"] for t in client.get("/api/recipes/r1").json()["tags"]}
    assert "Tex-Mex" not in tags and "beef" in tags
    # prep_minutes was filled (it was empty) and is revertible
    prep = next(c for c in feed["items"] if c["field"] == "prep_minutes")
    client.post(f"/api/changes/{prep['id']}/revert")
    assert client.get("/api/recipes/r1").json()["prep_minutes"] is None


def test_inbox_paste_extract_dedupe_save_merge(client, monkeypatch):
    from cookt import imports, jobs
    from cookt.extraction import pipeline

    body = "\n".join(
        [
            "Weeknight Chili",
            "",
            "Ingredients",
            "1 lb ground beef",
            "1 cup chopped onion",
            "2 tbsp chili powder",
            "1 tsp salt",
            "",
            "Directions",
            "Brown the beef with the onion.",
            "Add chili powder and simmer 25 minutes.",
        ]
    )
    inbox_id = client.post("/api/import/text", json={"text": body}).json()["id"]
    from cookt import db

    conn = db.get_conn()
    assert jobs.run_one(conn)  # the queued import job
    item = client.get(f"/api/inbox/{inbox_id}").json()
    assert item["status"] == "ready", item["error"]
    assert item["draft"]["document"]["title"] == "Weeknight Chili"
    assert item["duplicates"] and item["duplicates"][0]["recipe_id"] == "r1"
    saved = client.post(f"/api/inbox/{inbox_id}/save", json={"merge_into": "r1"}).json()
    assert saved["recipe_id"] == "r1"
    detail = client.get("/api/recipes/r1").json()
    assert "25 minutes" in json.dumps(detail["document"])
    assert detail["revisions"][0]["reason"].startswith("merged import")
    assert client.get("/api/inbox").json()["items"] == []
    _ = (imports, pipeline, monkeypatch)


def test_classifier_supersedes_only_cookt2_machine_tags(client):
    from cookt import db
    from cookt.enrich import tagging

    conn = db.get_conn()
    now = db.now()
    for kind, value, evidence in (
        ("course", "dessert", "cookt2 tag meal_type:Dessert"),  # machine guess: may be replaced
        ("diet", "vegetarian", "cookt2 tag diet:Vegetarian"),  # unconfirmed machine diet: removed
        ("cuisine", "Tex-Mex", "recipe-table facet"),  # human (recipe-table): never touched
    ):
        conn.execute(
            "INSERT INTO recipe_tags(recipe_id, kind, value, source, evidence, created_at) "
            "VALUES ('r1', ?, ?, 'migrated', ?, ?)",
            (kind, value, evidence, now),
        )
    result = tagging.TagResult(
        cuisine=[tagging.TagEvidence(value="American", confidence=0.8, evidence="chili")],
        course=[tagging.TagEvidence(value="main", confidence=0.95, evidence="title")],
        protein=[],
        diet=[],
        prep_minutes=None,
        cook_minutes=None,
        total_minutes=None,
        servings=None,
        ingredient_names=[],
    )
    tagging.apply(conn, "r1", result, model="fake")
    tags = {(t["kind"], t["value"]) for t in client.get("/api/recipes/r1").json()["tags"]}
    assert ("course", "main") in tags and ("course", "dessert") not in tags
    assert ("diet", "vegetarian") not in tags
    assert ("cuisine", "Tex-Mex") in tags and ("cuisine", "American") in tags
    removed = [c for c in client.get("/api/changes").json()["items"] if c["after"] is None]
    assert {c["before"] for c in removed} == {"dessert", "vegetarian"}


def test_optional_pin_gate(client, monkeypatch):
    import cookt.app as app_module

    monkeypatch.setattr(app_module.settings.__class__, "pin", property(lambda self: "4321"))
    # TestClient's client host is "testclient", i.e. not loopback
    assert client.get("/api/catalog").status_code == 401
    assert client.post("/pin", data={"pin": "nope"}).status_code == 401
    r = client.post("/pin", data={"pin": "4321"}, follow_redirects=False)
    assert r.status_code == 303
    assert client.get("/api/catalog").status_code == 200  # cookie now set


def test_archive_and_restore_recipe(client):
    assert [r["id"] for r in client.get("/api/catalog").json()["recipes"]] == ["r1"]
    res = client.delete("/api/recipes/weeknight-chili")
    assert res.status_code == 200
    assert res.json() == {"ok": True, "id": "r1"}
    assert client.get("/api/catalog").json()["recipes"] == []
    assert client.get("/api/recipes/r1").status_code == 404

    restored = client.post("/api/recipes/r1/restore")
    assert restored.status_code == 200
    assert restored.json() == {"ok": True, "id": "r1"}
    assert [r["id"] for r in client.get("/api/catalog").json()["recipes"]] == ["r1"]
    assert client.post("/api/recipes/missing/restore").status_code == 404


def test_inbox_live_duplicate_detection(client):
    from cookt import db, imports

    conn = db.connect()
    # Add a second existing recipe so we can test title containment & variant matching
    banana_doc = {
        "schema_version": 2,
        "title": "Banana Bread",
        "notes": [],
        "ingredient_sections": [
            {
                "id": "ing1",
                "heading": None,
                "ingredients": [
                    {"id": "b1", "source_text": "3 ripe bananas"},
                    {"id": "b2", "source_text": "2 cups flour"},
                    {"id": "b3", "source_text": "1/2 cup butter"},
                    {"id": "b4", "source_text": "2 eggs"},
                ],
            }
        ],
        "instruction_sections": [
            {"id": "ins1", "heading": None, "steps": [{"id": "s1", "text": "Bake."}]}
        ],
    }
    now = db.now()
    conn.execute(
        "INSERT INTO recipes(id, slug, title, document, servings, origin, created_at, updated_at) "
        "VALUES ('r2', 'banana-bread', 'Banana Bread', ?, 8, 'test', ?, ?)",
        (json.dumps(banana_doc), now, now),
    )
    # Queue an inbox item with a variant title and empty stored duplicate_of
    variant_draft = {
        "document": {
            **banana_doc,
            "title": "Brown Butter Banana Bread",
            "ingredient_sections": [
                {
                    "id": "ing1",
                    "heading": None,
                    "ingredients": [
                        {"id": "x1", "source_text": "3 bananas"},
                        {"id": "x2", "source_text": "1 cup oat flour"},
                    ],
                }
            ],
        },
        "method": "json-ld",
        "source_site": "example.com",
    }
    # Queue an inbox item with a different title but high ingredient overlap with Chili (r1)
    same_ings_draft = {
        "document": {
            **DOC,
            "title": "Hearty Texas Beef Stew",
        },
        "method": "json-ld",
        "source_site": "example.com",
    }
    imports.create(
        conn, "url", {"url": "https://example.com/1"}, status="ready", draft=variant_draft
    )
    imports.create(
        conn, "url", {"url": "https://example.com/2"}, status="ready", draft=same_ings_draft
    )
    conn.close()

    items = client.get("/api/inbox").json()["items"]
    by_title = {item["draft"]["document"]["title"]: item for item in items}
    assert by_title["Brown Butter Banana Bread"]["duplicates"][0]["recipe_id"] == "r2"
    assert "title" in by_title["Brown Butter Banana Bread"]["duplicates"][0]["reason"]
    assert by_title["Hearty Texas Beef Stew"]["duplicates"][0]["recipe_id"] == "r1"
    assert "same ingredients" in by_title["Hearty Texas Beef Stew"]["duplicates"][0]["reason"]


def test_voice_status_and_helpers(client):
    from cookt.api.voice import (
        available_tts_voices,
        clean_spoken_answer,
        format_recipe_for_assistant,
    )

    status = client.get("/api/voice/status").json()
    assert status["local_tts"] is False
    assert status["tts_voices"] == []
    assert status["cook_assistant"] is False
    assert client.post("/api/voice/speak", json={"text": "Hello"}).status_code == 503
    assert (
        client.post(
            "/api/voice/ask",
            json={"recipe_key": "weeknight-chili", "question": "How long to simmer?"},
        ).status_code
        == 503
    )

    assert "af_heart" in available_tts_voices("mlx-community/Kokoro-82M-bf16", "af_heart")
    assert "Ryan" in available_tts_voices("Qwen3-TTS-0.6B-CustomVoice-6bit", "Ryan")
    assert clean_spoken_answer("<think>hmm</think> **Heat** to `350°F`.") == "Heat to 350°F."

    ctx = format_recipe_for_assistant(
        {"title": "Weeknight Chili", "servings": 4, "document": DOC},
        step_index=0,
        scale=2.0,
    )
    assert "Servings: 8 (scaled 2x from 4)" in ctx
    assert "Step 1 [CURRENT STEP]:" in ctx


def test_import_url_gate_restore_and_dismiss_dupes(client):
    from cookt import db, imports

    # 1. Pre-import URL gate catches duplicates already in inbox, and allows force=True override.
    first = client.post("/api/import/url", json={"url": "https://example.com/pho-bo"}).json()
    assert "already_exists" not in first

    second = client.post(
        "/api/import/url", json={"url": "https://example.com/pho-bo?utm_source=x"}
    ).json()
    assert second["already_exists"]["kind"] == "inbox"
    assert second["already_exists"]["id"] == first["id"]

    forced = client.post(
        "/api/import/url", json={"url": "https://example.com/pho-bo", "force": True}
    ).json()
    assert "already_exists" not in forced
    assert forced["id"] != first["id"]

    # 2. Dismiss + restore round-trip.
    conn = db.get_conn()
    pho_doc = {
        "title": "Vietnamese Pho Bo",
        "ingredient_sections": [
            {
                "id": "p1",
                "heading": None,
                "ingredients": [
                    {"id": "pi1", "source_text": "8 cups beef broth"},
                    {"id": "pi2", "source_text": "8 oz rice noodles"},
                    {"id": "pi3", "source_text": "2 star anise pods"},
                    {"id": "pi4", "source_text": "1 tbsp fish sauce"},
                ],
            }
        ],
        "instruction_sections": [
            {"id": "pm1", "heading": None, "steps": [{"id": "ps1", "text": "Simmer broth."}]}
        ],
    }
    draft = {"document": pho_doc, "method": "json-ld"}
    ready_id = imports.create(
        conn, "url", {"url": "https://example.com/ready"}, status="ready", draft=draft
    )
    dupe_draft = {"document": {**DOC, "title": "Weeknight Chili"}, "method": "json-ld"}
    dupe_id = imports.create(
        conn, "url", {"url": "https://example.com/dupe"}, status="ready", draft=dupe_draft
    )

    assert client.post(f"/api/inbox/{ready_id}/dismiss").status_code == 200
    assert client.get(f"/api/inbox/{ready_id}").json()["status"] == "dismissed"
    restored = client.post(f"/api/inbox/{ready_id}/restore").json()
    assert restored["status"] == "ready"

    # 3. Bulk dismiss-dupes clears flagged duplicates without touching clean items.
    cleared = client.post("/api/inbox/dismiss-dupes").json()
    assert dupe_id in cleared["ids"]
    assert ready_id not in cleared["ids"]
    assert client.get(f"/api/inbox/{dupe_id}").json()["status"] == "dismissed"
    assert client.get(f"/api/inbox/{ready_id}").json()["status"] == "ready"

    # 4. detect_gap_fill relies purely on semantic draft["tags"] (never guesses when untagged).
    profile = {
        "thin_proteins": {"fish", "shellfish", "beans/legumes"},
        "thin_courses": {"breakfast", "dessert"},
        "thin_cuisines": {"vietnamese"},
    }
    assert imports.detect_gap_fill({"draft": draft, "duplicates": []}, profile) is None
    tagged_viet = {
        **draft,
        "tags": {"cuisine": ["Vietnamese"], "course": ["soup"], "protein": ["beef"], "diet": []},
    }
    assert imports.detect_gap_fill({"draft": tagged_viet, "duplicates": []}, profile) == (
        "Fills Vietnamese gap"
    )
    tagged_fish = {
        "document": {**DOC, "title": "Crispy Pan-Seared Salmon"},
        "method": "json-ld",
        "tags": {"cuisine": ["American"], "course": ["main"], "protein": ["fish"], "diet": []},
    }
    assert imports.detect_gap_fill({"draft": tagged_fish, "duplicates": []}, profile) == (
        "Fills fish gap"
    )
    garlic_pancakes = {
        "document": {**DOC, "title": 'Panfried "Garlic Knot" Pancakes'},
        "method": "epub",
        "tags": {
            "cuisine": ["American"],
            "course": ["bread", "side"],
            "protein": ["none"],
            "diet": [],
        },
    }
    assert imports.detect_gap_fill({"draft": garlic_pancakes, "duplicates": []}, profile) is None

    # 5. Semantic embedding match flags conceptual duplicates even when title & ingredients differ.
    import base64

    from cookt import llm
    from cookt.config import settings

    vec = llm.normalize([1.0, 0.0, 0.0, 0.0])
    emb_b64 = base64.b64encode(llm.pack(vec)).decode("ascii")
    dupes = imports.find_duplicates(
        db.get_conn(),
        {
            "document": pho_doc,
            "method": "json-ld",
            "embedding": emb_b64,
            "embedding_model": settings.embedding_model,
        },
        vectors={"r1": vec},
    )
    assert any(d["recipe_id"] == "r1" and "semantic match" in d["reason"] for d in dupes)
