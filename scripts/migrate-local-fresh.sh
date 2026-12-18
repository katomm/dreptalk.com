#!/usr/bin/env bash
# Applies every migration to an empty local D1 in a single wrangler call.
# `wrangler d1 migrations apply --local` runs one file per round trip, which
# takes about 40 s on a CI runner for the full set. This writes the same schema
# and the same d1_migrations rows, so a later `npm run db:migrate:local` only
# applies what is new. For an empty local state only (CI, a fresh checkout).
set -euo pipefail

state="${1:-.wrangler/state}"
if [ -d "$state/v3/d1" ]; then
  echo "A local D1 already exists in $state, use npm run db:migrate:local instead."
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sql="$tmp/migrations.sql"

{
  # Same table wrangler creates, so its migration tracking keeps working.
  cat <<'EOF'
CREATE TABLE IF NOT EXISTS "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
EOF
  for f in migrations/*.sql; do
    cat "$f"
    # A file may end in a comment without a newline.
    printf '\n'
    printf "INSERT INTO d1_migrations (name) VALUES ('%s');\n" "$(basename "$f")"
  done
} > "$sql"

npx wrangler d1 execute DB --local --persist-to "$state" --file "$sql"
