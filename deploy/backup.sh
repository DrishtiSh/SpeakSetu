#!/usr/bin/env bash
# Nightly Postgres backup, keeping the last 14. Add to crontab on the server:
#   0 3 * * * /home/azureuser/SpeakSetu/deploy/backup.sh >> /home/azureuser/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
docker compose exec -T postgres pg_dump -U speaksetu speaksetu | gzip > "backups/speaksetu-$(date +%F).sql.gz"
ls -1t backups/*.sql.gz | tail -n +15 | xargs -r rm --
echo "$(date) backup ok"
