#!/bin/bash
# Starts the local copy: the API (Node, SQLite database in /data) and Caddy (the IIS stand-in) in one container.
set -u
cd /app
mkdir -p /data/uploads
if [ -n "${BOOTSTRAP_ADMIN_EMAIL:-}" ] && [ -n "${BOOTSTRAP_ADMIN_PASSWORD:-}" ]; then
  # Creates the first administrator once; on later starts it reports that one already exists and changes nothing.
  out=$(node --no-warnings --import tsx scripts/bootstrap.ts 2>&1)
  case "$out" in
    # Errors first: a failure's trace quotes the script's source, which contains the success message too.
    *"Error: An administrator already exists"*) echo "Administrator already set up." ;;
    *"Error: Set BOOTSTRAP_ADMIN_EMAIL"*) echo "BOOTSTRAP_ADMIN_PASSWORD needs at least 16 characters. No administrator was created." ;;
    *Error:*) echo "Administrator set-up failed:"; echo "$out" | grep -m1 'Error:' ;;
    *"Administrator created"*) echo "Administrator created for ${BOOTSTRAP_ADMIN_EMAIL}." ;;
  esac
fi
node --no-warnings --import tsx server/index.ts &
api=$!
for _ in $(seq 1 60); do
  if node -e "fetch('http://127.0.0.1:3001/api/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; then break; fi
  if ! kill -0 "$api" 2>/dev/null; then echo "The API stopped during start-up. Its error is above."; exit 1; fi
  sleep 1
done
caddy run --config /app/local/Caddyfile --adapter caddyfile &
web=$!
echo "Detent Engage is running at ${PUBLIC_ORIGIN}"
trap 'kill -TERM "$api" "$web" 2>/dev/null; wait' TERM INT
wait -n "$api" "$web"
status=$?
kill -TERM "$api" "$web" 2>/dev/null
wait
exit "$status"
