#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

trap 'jobs -p | xargs -r kill 2>/dev/null' EXIT INT

(cd "$ROOT_DIR/backend" && npm run dev) &
(cd "$ROOT_DIR/frontend" && npm run dev) &

wait