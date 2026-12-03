"""Compare local chat/vision models on the same tests. Works on throwaway database copies.

    .venv/bin/python scripts/eval_models.py --name 27b --model MODEL_ID --url http://127.0.0.1:8080/v1

Saves every answer to data/eval/models/<name>.json as it goes.
"""

import argparse
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ap = argparse.ArgumentParser()
ap.add_argument("--name", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--url", default="http://127.0.0.1:8080/v1")
ap.add_argument("--only", default="tags,photos,nutrition")
ap.add_argument("--limit", type=int, default=999)
args = ap.parse_args()
TMP = Path(tempfile.mkdtemp(prefix="cookt-eval-"))
os.environ.update(
    COOKT_DATA_DIR=str(TMP), COOKT_LLM_LOCK=str(TMP / "lock"), LLAMA_BASE_URL=args.url,
    COOKT_TEXT_MODEL=args.model, COOKT_VISION_MODEL=args.model,
)
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]
import eval_photos  # noqa: E402
from cookt import db, llm  # noqa: E402
from cookt.enrich import nutrition, tagging  # noqa: E402
from cookt.extraction import pipeline  # noqa: E402

CALLS = {"first_try_bad_json": 0, "calls": 0}
real_chat = llm.chat


def counted(messages, **kw):
    CALLS["calls"] += 1
    CALLS["first_try_bad_json"] += len(messages) > 2  # a repair request
    return real_chat(messages, **kw)


llm.chat = counted


def copy(src, dst):
    a = sqlite3.connect(f"file:{src}?immutable=1", uri=True)
    b = sqlite3.connect(TMP / dst)
    a.backup(b)
    b.close()
    return db.connect(TMP / dst)


def tags(c):
    labels = json.loads((ROOT / "docs/evals/tagging-labels.json").read_text())
    labels.pop("_about")
    cuisines = tagging.known_cuisines(c)
    for prefix, label in list(labels.items())[: args.limit]:
        rid = c.execute("SELECT id FROM recipes WHERE id LIKE ?", (prefix + "%",)).fetchone()[0]

        def work(rid=rid, label=label):
            res = tagging.classify(c, rid)
            got = {}
            for kind in ("cuisine", "course", "protein", "diet"):
                limit = 4 if kind == "diet" else 2
                vals = [
                    tagging._normalize(kind, t.value, cuisines)
                    for t in sorted(getattr(res, kind), key=lambda t: -t.confidence)
                    if t.confidence >= tagging.MIN_CONFIDENCE
                ]
                got[kind] = [v for v in dict.fromkeys(vals) if v][:limit]
            if len(got["protein"]) > 1:
                got["protein"] = [v for v in got["protein"] if v != "none"]
            row = {"got": got}
            for kind in ("cuisine", "course", "protein"):
                row[kind] = any(v in label[kind] for v in got[kind]) if got[kind] else (
                    "" in label[kind])
            # Raw model answer, before the app's diet guard.
            row["false_veg"] = "vegetarian" in got["diet"] and label["veg"] is False
            row["false_vegan"] = "vegan" in got["diet"] and label["vegan"] is False
            return row

        yield label["t"], work


def photo_truth(c, prefix, n):
    r = c.execute("SELECT * FROM recipes WHERE id LIKE ?", (prefix + "%",)).fetchone()
    docs = [db.loads(r["document"])]
    for v in c.execute("SELECT snapshot FROM revisions WHERE recipe_id = ?", (r["id"],)):
        d = db.loads(v["snapshot"]).get("document")
        if d:
            docs.append(db.loads(d) if isinstance(d, str) else d)
    for d in reversed(docs):  # photos were made before later edits
        lines = [i["source_text"] for s in d["ingredient_sections"] for i in s["ingredients"]]
        if len(lines) == n:
            return lines
    raise SystemExit(f"no matching answer key for {prefix}")


def photos(c):
    old = {r["title"]: r for r in json.loads(
        (ROOT / "docs/evals/photo-import-synthetic.json").read_text())}
    groups = {}
    for p in sorted((ROOT / "data/eval/photos").glob("*.jpg")):
        kind, prefix, _ = p.stem.split("-")
        groups.setdefault((kind, prefix), []).append(p)
    for (kind, prefix), files in list(groups.items())[: args.limit]:
        title = c.execute(
            "SELECT title FROM recipes WHERE id LIKE ?", (prefix + "%",)).fetchone()[0]
        truth = photo_truth(c, prefix, old[title]["truth_lines"])

        def work(files=files, truth=truth, kind=kind):
            ex = pipeline.extract_from_images(
                [(f.read_bytes(), "image/jpeg") for f in files], handwritten=kind == "card")
            got = [i.source_text for s in ex.document.ingredient_sections for i in s.ingredients]
            recall, missing = eval_photos.score(truth, got)
            precision, extra = eval_photos.score(got, truth)
            return {"recall": recall, "precision": precision, "missing": missing, "extra": extra}

        yield title, work


def nutri(c):
    for t in ("ingredient_parse_cache",):  # else the old model's answers would be reused
        c.execute(f"DELETE FROM {t}")
    report = json.loads((ROOT / "docs/evals/nutrition.json").read_text())
    for r in report["results"][: args.limit]:
        rid = c.execute("SELECT id FROM recipes WHERE source_url = ?", (r["url"],)).fetchone()[0]

        def work(rid=rid, r=r):
            kcal = nutrition.compute_nutrition(c, rid)["per_serving"]["kcal"]
            diff = 100 * (kcal - r["publisher"]["kcal"]) / r["publisher"]["kcal"]
            return {"diff_pct": round(diff, 1), "ok": abs(diff) <= 20}

        yield r["title"], work


out = ROOT / "data/eval/models" / f"{args.name}.json"
out.parent.mkdir(parents=True, exist_ok=True)
main_db = copy(ROOT / "data/cookt.db", "cookt.db")
results = {"model": args.model}
jobs = {"tags": lambda: tags(main_db), "photos": lambda: photos(main_db),
        "nutrition": lambda: nutri(copy(ROOT / "data/eval/nutrition_eval.db", "nutrition.db"))}
for step in args.only.split(","):
    rows = results[step] = []
    for title, work in jobs[step]():
        start = time.monotonic()
        try:
            row = work()
        except Exception as exc:  # noqa: BLE001 - a failed case is a result
            row = {"error": f"{type(exc).__name__}: {exc}"[:300]}
        row.update(title=title, seconds=round(time.monotonic() - start, 1))
        rows.append(row)
        print(step, json.dumps(row, ensure_ascii=False), flush=True)
        out.write_text(json.dumps({**results, **CALLS}, indent=1, ensure_ascii=False))
    n = len(rows)
    s = {"n": n, "errors": sum("error" in r for r in rows),
         "median_s": sorted(r["seconds"] for r in rows)[n // 2]}
    if step == "tags":
        s |= {k: sum(bool(r.get(k)) for r in rows)
              for k in ("cuisine", "course", "protein", "false_veg", "false_vegan")}
    if step == "photos":
        s["pass"] = sum(
            r.get("recall", 0) >= 0.95 and r.get("precision", 0) >= 0.95 for r in rows)
    if step == "nutrition":
        s["pass"] = sum(bool(r.get("ok")) for r in rows)
    results[step + "_summary"] = s
    out.write_text(json.dumps({**results, **CALLS}, indent=1, ensure_ascii=False))
    print(step, "SUMMARY", s, CALLS, flush=True)
