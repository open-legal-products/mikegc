#!/usr/bin/env bash
# Download the film's music and convert it to audio/music/clair_de_lune.wav.
#
# Debussy, Suite bergamasque, III. Clair de lune, performed by Laurens
# Goedhart (2011), licensed CC BY 3.0, from Wikimedia Commons:
#   https://commons.wikimedia.org/wiki/File:Clair_de_lune_(Claude_Debussy)_Suite_bergamasque.ogg
# The film uses Commons' 199 kbps MP3 rendition of that file (the analysis in
# music/*.json was measured on it). The Mutopia score is the alignment's reference.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
M="$HERE/music"
mkdir -p "$M"
MP3="$M/goedhart_clair_de_lune_199k.mp3"
if [ ! -s "$MP3" ]; then
  curl -fsS -A "mikegc-feature-film/1.0" -o "$MP3" \
    "https://upload.wikimedia.org/wikipedia/commons/transcoded/b/be/Clair_de_lune_%28Claude_Debussy%29_Suite_bergamasque.ogg/Clair_de_lune_%28Claude_Debussy%29_Suite_bergamasque.ogg.mp3"
fi
echo "7044558c873aa9011ba200a9d52c39ca3d9e2d87  $MP3" | sha1sum -c -
ffmpeg -y -v error -i "$MP3" -ar 48000 -c:a pcm_s24le "$M/clair_de_lune.wav"
# The score, for re-running the alignment (scripts/align_clair.py, then scripts/events.py).
[ -s "$M/clair_de_lune_score.mid" ] || curl -fsS -o "$M/clair_de_lune_score.mid" \
  "https://www.mutopiaproject.org/ftp/DebussyC/L75/debussy_Ste_Bergamesq_Clair/debussy_Ste_Bergamesq_Clair.mid"
echo "music ready: $M/clair_de_lune.wav"
