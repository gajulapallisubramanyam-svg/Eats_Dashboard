#!/bin/bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -x "$DIR/.venv/bin/python" ]; then
  PYTHON="${PYTHON:-$DIR/.venv/bin/python}"
else
  PYTHON="${PYTHON:-python3}"
fi
export PORT="${PORT:-5050}"
echo "Starting Eats dashboard on port ${PORT} with $PYTHON"
exec "$PYTHON" "$DIR/app.py"
