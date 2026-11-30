import json
from pathlib import Path

ROOT = Path(__file__).parent / "dataset"
EXT = {".jpg", ".jpeg", ".png", ".webp"}

def label_from(stem):
    return stem.replace("_", " ").replace("-", " ").strip()

def sidecar(path):
    p = path.with_suffix(".json")
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}

items = []

# Currency: dataset/currency/500_rupee_note.jpg  -> label "500 rupee note"
for f in sorted((ROOT / "currency").glob("*")):
    if f.suffix.lower() in EXT:
        items.append({"category": "currency", "label": label_from(f.stem),
                      "file": f"currency/{f.name}"})

# Objects: dataset/objects/table.jpg (+ optional table.json)
for f in sorted((ROOT / "objects").glob("*")):
    if f.suffix.lower() in EXT:
        meta = sidecar(f)
        items.append({"category": "objects", "label": meta.get("name", label_from(f.stem)),
                      "file": f"objects/{f.name}", "height_m": meta.get("height_m")})

# Products: dataset/products/<Product Name>/*.jpg (+ optional info.json with mfg/exp)
for d in sorted(p for p in (ROOT / "products").glob("*") if p.is_dir()):
    info = json.loads((d / "info.json").read_text(encoding="utf-8")) if (d / "info.json").exists() else {}
    for f in sorted(d.iterdir()):
        if f.suffix.lower() in EXT:
            items.append({"category": "products", "label": d.name,
                          "file": f"products/{d.name}/{f.name}",
                          "mfg": info.get("mfg"), "exp": info.get("exp")})

(ROOT / "manifest.json").write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
counts = {c: sum(1 for i in items if i["category"] == c) for c in ("currency", "objects", "products")}
print("manifest.json written:", counts)
