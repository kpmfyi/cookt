"""Compare search models: paraphrased searches against the active recipes.

Labels were written from recipe titles only, before any results were seen.
Usage: eval_search.py NAME URL   (a llama-server started with --embeddings)
"""

import json
import sqlite3
import sys
import time
from pathlib import Path

import httpx
from cookt import llm, search

ROOT = Path(__file__).resolve().parents[1]
Q = {
    "cozy winter comfort food with beef": ["Guinness Beef Stew", "Beef Stroganoff", "Shepherd's Pie"],
    "coconut broth soup from Thailand": ["Tom Kha Gai", "Thai Pumpkin Soup"],
    "spicy Sichuan bean curd": ["Mapo Tofu"],
    "street cart food from New York": [
        "Halal Cart-Style Chicken and Rice With White Sauce", "New York-Style Pizza"],
    "dessert using ripe fruit for a spring party": [
        "One-Layer Strawberry Shortcake Cake", "Rhubarb Strawberry Tart"],
    "meatless middle eastern dinner": ["Cauliflower Shawarma", "Vegan Falafel"],
    "flatbread to scoop up curry": ["Oven-Baked Naan", "Yogurt Flatbread"],
    "use up overripe bananas": ["Miso Banana Bread"],
    "too many courgettes": ["Zucchini Bread"],
    "scandinavian sweet rolls": ["Swedish Cardamom Buns"],
    "slow cooked taco filling": ["Beef Barbacoa", "Carnitas Tacos with Salsa Verde"],
    "south american bird with green sauce": ["Peruvian Roast Chicken with Ají Verde"],
    "fermented cabbage leftovers dish": ["Kimchi Fried Rice"],
    "greek lemon egg soup": ["Avgolemono Soup"],
    "creamy italian rice": ["Lemony Risotto with Fresh Herbs and Garlic"],
    "sunday meat sauce for pasta": ["Ragu Bolognese"],
    "no-bake chocolate snack": ["Puppy Chow",
                                "Salted Dark Chocolate Cardamom Almond Butter Cups"],
    "dairy-free cucumber dip": ["Vegan Tzatziki"],
    "weekend breakfast off the griddle": ["Pancakes"],
    "grilled skewers with peanut dipping sauce": ["Oven Chicken Satay"],
    "bowl like sushi without rolling": ["Crunchy Roll Bowls"],
    "nutty Egyptian spice blend": ["Dukkah Seasoning"],
    "soft potato pasta pillows": ["Pumpkin Gnocchi with White Wine Sauce"],
    "fall pork with fruit": ["Pork Chops with Apple Cider Pan Sauce"],
}
name, url = sys.argv[1:]
c = sqlite3.connect(f"file:{ROOT / 'data/cookt.db'}?immutable=1", uri=True)
c.row_factory = sqlite3.Row
rows = c.execute("SELECT * FROM recipes WHERE archived_at IS NULL ORDER BY id").fetchall()
titles = [r["title"] for r in rows]
assert all(t in titles for v in Q.values() for t in v)


def embed(text):
    r = httpx.post(f"{url}/embeddings", json={"input": [text], "model": name}, timeout=300)
    r.raise_for_status()
    return llm.normalize(r.json()["data"][0]["embedding"])


docs = []
for r in rows:
    tags = [t[0] for t in c.execute(
        "SELECT value FROM recipe_tags WHERE recipe_id=? AND kind!='personal'", (r["id"],))]
    docs.append(embed(search.embedding_text(r, tags)))
hit1 = hit3 = mrr = 0
times, misses = [], []
for q, want in Q.items():
    t = time.monotonic()
    v = embed(llm.QUERY_INSTRUCT + q)
    times.append(time.monotonic() - t)
    ranked = [titles[i] for i in sorted(
        range(len(docs)), key=lambda i: -sum(a * b for a, b in zip(v, docs[i], strict=True)))]
    rank = min(ranked.index(w) for w in want) + 1
    hit1 += rank == 1
    hit3 += rank <= 3
    mrr += 1 / rank
    if rank > 1:
        misses.append((q, rank, ranked[0]))
print(json.dumps({"name": name, "n": len(Q), "dims": len(docs[0]), "top1": hit1, "top3": hit3,
                  "mrr": round(mrr / len(Q), 3), "median_query_s": sorted(times)[len(times) // 2],
                  "misses": misses}, ensure_ascii=False))
