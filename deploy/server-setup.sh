#!/usr/bin/env bash
# Sets up (or updates) AutoApply on the Ubuntu server from an unpacked deploy\pack.ps1 bundle.
#   cd ~/autoapply-ai && bash deploy/server-setup.sh
# Safe to run again: the database is restored only when it is still empty, settings are only overwritten for
# the server-specific keys, and pm2 / nginx are reloaded.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
echo "AutoApply root: $ROOT"

# ---------------------------------------------------------------- database (Docker, 127.0.0.1:5433 / 6381)
if [ ! -f deploy/.env.db ]; then
  echo "AUTOAPPLY_DB_PASSWORD=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 28)" > deploy/.env.db
  chmod 600 deploy/.env.db
  echo "Created deploy/.env.db with a new database password"
fi
set -a; . deploy/.env.db; set +a
docker compose -f deploy/docker-compose.server.yml --env-file deploy/.env.db up -d
echo -n "Waiting for Postgres"
until docker exec autoapply-postgres pg_isready -U autoapply -q; do echo -n .; sleep 2; done; echo

tables=$(docker exec autoapply-postgres psql -U autoapply -d autoapply -Atc "select count(*) from information_schema.tables where table_schema='public'")
if [ "$tables" = "0" ] && [ -f deploy/out/autoapply.dump ]; then
  echo "Restoring the database from deploy/out/autoapply.dump"
  docker cp deploy/out/autoapply.dump autoapply-postgres:/tmp/autoapply.dump
  docker exec autoapply-postgres pg_restore -U autoapply -d autoapply --no-owner --role=autoapply /tmp/autoapply.dump || echo "pg_restore reported warnings (usually harmless)"
  echo "Rewriting Windows file paths stored in the database"
  # Values that start with D:\auto\autoapply-ai\ (21 characters) become $ROOT/... with forward slashes.
  docker exec -i autoapply-postgres psql -U autoapply -d autoapply -v ON_ERROR_STOP=1 -v root="$ROOT" <<'SQL'
SELECT set_config('aa.root', :'root', false);
DO $$
DECLARE r record; root text := current_setting('aa.root'); n bigint;
BEGIN
  FOR r IN SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND data_type IN ('text', 'character varying') LOOP
    EXECUTE format(
      'UPDATE %I SET %I = %L || replace(substr(%I, 22), chr(92), ''/'') WHERE lower(left(%I, 21)) = %L',
      r.table_name, r.column_name, root || '/', r.column_name, r.column_name,
      'd:' || chr(92) || 'auto' || chr(92) || 'autoapply-ai' || chr(92));
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE NOTICE '%.%: % path(s) rewritten', r.table_name, r.column_name, n; END IF;
  END LOOP;
END $$;
SQL
else
  echo "Database already has $tables tables; not restoring"
fi

# ---------------------------------------------------------------- data files and .env
python3 deploy/fix-paths.py "$ROOT"

setenv() { # setenv KEY VALUE  (replace or append in backend/.env)
  if grep -q "^$1=" backend/.env; then sed -i "s|^$1=.*|$1=$2|" backend/.env; else echo "$1=$2" >> backend/.env; fi
}
sed -i 's/\r$//' backend/.env
setenv DB_HOST 127.0.0.1
setenv DB_PORT 5433
setenv DB_USERNAME autoapply
setenv DB_PASSWORD "$AUTOAPPLY_DB_PASSWORD"
setenv DB_DATABASE autoapply
setenv REDIS_HOST 127.0.0.1
setenv REDIS_PORT 6381
setenv NODE_ENV production
setenv FRONTEND_URL https://autoapply.veltora.tech
setenv LOCAL_LLM_URL http://127.0.0.1:11434
setenv LOCAL_LLM_MODEL "${AUTOAPPLY_LLM_MODEL:-qwen2.5:3b}"
chmod 600 backend/.env

# ---------------------------------------------------------------- backend packages (dist comes built from the PC)
cd backend
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev --no-audit --no-fund
cd "$ROOT"
mkdir -p logs
chmod +x scripts/start-chrome.sh

# ---------------------------------------------------------------- board (nginx)
sudo mkdir -p /var/www/autoapply
sudo rsync -a --delete frontend/dist/ /var/www/autoapply/
sudo cp deploy/nginx-autoapply.conf /etc/nginx/sites-available/autoapply
sudo ln -sf /etc/nginx/sites-available/autoapply /etc/nginx/sites-enabled/autoapply
sudo nginx -t
sudo systemctl reload nginx

# ---------------------------------------------------------------- processes
if pm2 describe autoapply-core >/dev/null 2>&1; then
  pm2 restart deploy/ecosystem.config.js --update-env
else
  pm2 start deploy/ecosystem.config.js
fi
pm2 save

echo
echo "Done. Checks:"
echo "  curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/settings   (expect 200)"
echo "  pm2 logs --lines 40"
echo "API token for the board: $(grep -o '"apiToken": *"[^"]*"' backend/settings.json | sed 's/.*"\([^"]*\)"$/\1/')"
