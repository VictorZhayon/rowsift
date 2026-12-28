# rowsift

A **100% local-first CSV, TSV, and NDJSON inspector & cleaner** powered by **[Blood](https://blood-lang.org/)** compiled to freestanding **WebAssembly (`wasm32-unknown-unknown`)**.

Your files never leave your browser — zero server uploads, zero accounts, zero GC pauses, zero `unsafe`.

## What It Does
- Auto-detects **CSV**, **semicolon CSV**, **TSV**, and **NDJSON**
- Calculates a **Data Health Score** (`0–100`, Blood refinement type)
- Profiles every column (`integer`, `float`, `boolean`, `email`, `date`, `string`, `empty`) with completeness bars, missing counts, invalid-type counts, numeric `min–max`, and sample bad values
- Flags **unclosed quotes**, **ragged rows**, **exact duplicate rows** (FNV-1a-64 open-addressing hash set), **blank rows**, and **broken JSON lines**
- One-click **clean & export** to normalized RFC-4180 CSV (or cleaned NDJSON) with live before/after row and byte deltas
- Searchable preview table with highlighted invalid cells and an *"Issues only"* filter

## Build Locally (Ubuntu / WSL)
```bash
sudo apt-get update && sudo apt-get install -y clang lld
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh
export PATH="$HOME/.blood/bin:$PATH"
chmod +x ./build.sh && ./build.sh
python3 -m http.server 8000
```

## Deploy to Vercel
Import the repository in Vercel with Framework Preset **Other**, no build command, and root output directory `.`.
