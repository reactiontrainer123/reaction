#!/usr/bin/env bash
# ===========================================================================
#  Өгөгдлийн сангийн нөөц
#
#  SQLite-г АЖИЛЛАЖ БАЙХ ҮЕД нь зүгээр хуулж болохгүй (WAL файл задгай).
#  `sqlite3 .backup` нь зөв аргаар, серверийг зогсоолгүйгээр нөөцлөнө.
#
#  Өдөр бүр ажиллуулах (crontab -e):
#      15 3 * * *  /opt/reaction-trainer/deploy/backup.sh
# ===========================================================================
set -euo pipefail

DB="/opt/reaction-trainer/server/data/trainer.db"
DEST="/var/backups/reaction-trainer"
KEEP_DAYS=30

mkdir -p "$DEST"
STAMP="$(date +%Y%m%d-%H%M)"
OUT="$DEST/trainer-$STAMP.db"

sqlite3 "$DB" ".backup '$OUT'"
gzip -9 "$OUT"

# Хуучин нөөцийг цэвэрлэнэ
find "$DEST" -name 'trainer-*.db.gz' -mtime "+$KEEP_DAYS" -delete

echo "Нөөцлөлөө: $OUT.gz"
