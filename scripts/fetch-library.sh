#!/usr/bin/env bash
# Télécharge les sources dans vendor/ (non versionné, environ 1,5 Go décompressé).
# Relançable : ce qui est déjà présent n'est pas repris.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p vendor/omr vendor/rebrickable
get() { [ -s "$2" ] || { curl -fsSL --retry 2 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
LD=https://library.ldraw.org/library
if [ ! -d vendor/ldraw/parts ]; then get $LD/updates/complete.zip vendor/complete.zip; unzip -qo vendor/complete.zip -d vendor; rm vendor/complete.zip; fi
if [ ! -d vendor/unofficial/parts ]; then get $LD/unofficial/ldrawunf.zip vendor/unf.zip; unzip -qo vendor/unf.zip -d vendor/unofficial; rm vendor/unf.zip; fi
if [ ! -d vendor/mirror/models ]; then
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/gkjohnson/ldraw-parts-library vendor/mirror
  git -C vendor/mirror sparse-checkout set models
fi
for f in sets themes inventories inventory_parts parts colors part_relationships; do
  get https://cdn.rebrickable.com/media/downloads/$f.csv.gz vendor/rebrickable/$f.csv.gz
done
# Modèles officiels : trois à la fois, avec une pause, pour ménager le serveur.
# Seul un vrai 404 est mémorisé comme absent ; toute autre erreur sera retentée au prochain lancement.
omr() {
  [ -s "vendor/omr/$1.mpd" ] || [ -e "vendor/omr/$1.absent" ] && return 0
  code=$(curl -sSL --retry 2 -m 60 -o "vendor/omr/$1.part" -w '%{http_code}' "$2/omr/$1.mpd" || true)
  case $code in
    200) mv "vendor/omr/$1.part" "vendor/omr/$1.mpd" ;;
    404) rm -f "vendor/omr/$1.part"; touch "vendor/omr/$1.absent" ;;
    *) rm -f "vendor/omr/$1.part"; echo "à retenter : $1 ($code)" ;;
  esac
  sleep 0.3
}
export -f omr
grep -v '^#' scripts/omr-sets.txt | xargs -P 3 -I{} bash -c 'omr "$1" "$2"' _ {} "$LD"
echo "Sources prêtes : $(ls vendor/omr/*.mpd | wc -l) modèles OMR"
