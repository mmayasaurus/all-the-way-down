#!/bin/sh
# After LibreLane has laid the chip out: add the turtles, check the result against the factory's rules once more, and
# export what the web page needs. Run inside the LibreLane container:  sh hw/chip/finish.sh hw/chip/runs/<tag> hw/out/<tag>
set -e
R=$(cd "$1" && pwd); mkdir -p "$2"; O=$(cd "$2" && pwd); H=$(cd "$(dirname "$0")" && pwd); K=${PDK_ROOT:-/hw/pdk}
step() { ls -d "$R"/*-"$1" | tail -1; }
D=$(step klayout-drc); M=$(step magic-drc)

echo "== turtles"
python3 "$H/../art/turtles.py" add "$R/final/gds/turtle_chip.gds" "$O/turtle_chip.gds" "$H/../art/turtles.json"
python3 - "$D/state_in.json" "$O/turtle_chip.gds" "$O/state.json" <<'P'
import json, sys
s = json.load(open(sys.argv[1]))
for k in ('gds', 'klayout_gds', 'mag_gds'): s[k] = sys.argv[2]
json.dump(s, open(sys.argv[3], 'w'))
P

echo "== KLayout rules"
python3 -m librelane.steps run -c "$D/config.json" -i "$O/state.json" -o "$O/klayout-drc" --pdk-root "$K" --hide-progress-bar > "$O/klayout-drc.log" 2>&1 || true

echo "== Magic rules, with the foundry's pads and memories as closed boxes"
V=$K/ciel/sky130/versions/$(ls "$K/ciel/sky130/versions" | head -1)/sky130A; B=$O/maglef; mkdir -p "$B"
CELLS=$(python3 -c "
import klayout.db as db, sys
l = db.Layout(); l.read('$O/turtle_chip.gds'); print(' '.join(sorted({i.cell.name for i in l.top_cell().each_inst() if '_ef_io__' in i.cell.name or '_sram_' in i.cell.name})))")
CELLS="$CELLS" OUT=$B LEFS="$(ls "$V"/libs.ref/sky130_fd_io/lef/sky130_ef_io*.lef "$V"/libs.ref/sky130_sram_macros/lef/sky130_sram_2kbyte_1rw1r_32x512_8.lef | tr '\n' ' ' | sed 's/ $//')" \
  PDK_ROOT=$K/ciel/sky130/versions/$(ls "$K/ciel/sky130/versions" | head -1) magic -dnull -noconsole -rcfile "$V/libs.tech/magic/sky130A.magicrc" "$H/maglef.tcl" > "$O/maglef.log" 2>&1
python3 - "$M/config.json" "$B" "$O/magic.json" <<'P'
import glob, json, sys
c = json.load(open(sys.argv[1])); c['MAGIC_DRC_USE_GDS'] = True; c['MAGIC_DRC_MAGLEFS'] = sorted(glob.glob(sys.argv[2] + '/*.mag'))
json.dump(c, open(sys.argv[3], 'w'))
P
python3 -m librelane.steps run --id Magic.DRC -c "$O/magic.json" -i "$O/state.json" -o "$O/magic-drc" --pdk-root "$K" --hide-progress-bar > "$O/magic-drc.log" 2>&1 || true

echo "== what they found"
python3 "$H/verdict.py" "$O"
echo "== export"
sh "$H/../extract/export.sh" "$R" "$O"
