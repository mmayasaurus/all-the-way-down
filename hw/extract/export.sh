#!/bin/sh
# Turn a finished LibreLane run into what the browser needs: sh export.sh <run directory> <output directory>
set -e
R=$1; O=$2; mkdir -p "$O"
DEF=$(ls -t "$R"/*/*.def | head -1); NL=$(ls -t "$R"/*/*.nl.v | head -1); SDF=$(ls "$R"/*stapostpnr*/nom_tt_025C_1v80/*.sdf)
python3 /hw/extract/geometry.py "$DEF" "$NL" "$O"
python3 /hw/extract/delays.py "$SDF" "$O/logic.json" "$O/delay.bin"
gzip -9 -n -c "$O/layout.bin" > "$O/layout.bin.gz"
