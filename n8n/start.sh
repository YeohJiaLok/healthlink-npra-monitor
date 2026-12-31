#!/usr/bin/env bash
# Starts n8n on this computer only, with the NPRA workflow loaded: http://localhost:5678
#   ./start.sh         use the real database
#   ./start.sh demo    use a copy with the latest document removed, so the run finds something new
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .node24/node_modules ]; then npm install --prefix .node24 node@24.24.0 --no-fund --no-audit; fi
export PATH="$PWD/.node24/node_modules/node/bin:$PWD/node_modules/.bin:$PATH"
if [ ! -x node_modules/.bin/n8n ]; then npm ci --no-fund --no-audit; fi

export NPRA_DIR="$(cd ../npra-monitor && pwd)"
export NPRA_DATA="$NPRA_DIR/data"
if [ ! -x "$NPRA_DIR/.venv/bin/python" ]; then echo "Set up npra-monitor first (see README.md)."; exit 1; fi
if [ "${1:-}" = demo ]; then
  export NPRA_DATA="$NPRA_DIR/data/demo"
  "$NPRA_DIR/.venv/bin/python" - "$NPRA_DIR/data/npra.sqlite" "$NPRA_DATA" <<'PY'
import pathlib, sqlite3, sys
source, folder = sys.argv[1], pathlib.Path(sys.argv[2])
if not pathlib.Path(source).exists():
    sys.exit("Run the backfill first (see README.md).")
folder.mkdir(parents=True, exist_ok=True)
copy = sqlite3.connect(folder / "npra.sqlite")
sqlite3.connect(source).backup(copy)
copy.execute("PRAGMA foreign_keys = ON")
latest = copy.execute("SELECT MAX(dca_no) FROM documents").fetchone()[0]
copy.execute("DELETE FROM documents WHERE dca_no = ?", (latest,))
copy.commit()
print(f"Demo copy ready: DCA{latest} removed, so the workflow will find it as new.")
PY
fi

export N8N_USER_FOLDER="${N8N_USER_FOLDER:-$PWD/data}"
export N8N_LISTEN_ADDRESS=127.0.0.1
export GENERIC_TIMEZONE=Asia/Kuala_Lumpur
export N8N_DIAGNOSTICS_ENABLED=false N8N_PERSONALIZATION_ENABLED=false N8N_VERSION_NOTIFICATIONS_ENABLED=false
# n8n blocks Execute Command by default. This workflow needs it, so only the other default stays blocked.
export NODES_EXCLUDE='["n8n-nodes-base.localFileTrigger"]'
# Lets Code steps use the PDF library that comes with n8n (its two files), and no other.
# n8n loads these before it locks the Code steps down, so both must be listed.
export NODE_FUNCTION_ALLOW_EXTERNAL=pdfjs-dist/legacy/build/pdf.mjs,pdfjs-dist/legacy/build/pdf.worker.mjs

mkdir -p "$N8N_USER_FOLDER"
if [ ! -e "$N8N_USER_FOLDER/.workflow-loaded" ]; then
  n8n import:workflow --input=npra-monitor.workflow.json
  n8n publish:workflow --id=npraMonitorDaily
  touch "$N8N_USER_FOLDER/.workflow-loaded"
fi
# The second version of the same job, built only from n8n steps. Run it by hand; its schedule is off.
if [ ! -e "$N8N_USER_FOLDER/.n8n-only-loaded" ]; then
  n8n import:workflow --input=npra-n8n-only.workflow.json
  touch "$N8N_USER_FOLDER/.n8n-only-loaded"
fi
exec n8n start
