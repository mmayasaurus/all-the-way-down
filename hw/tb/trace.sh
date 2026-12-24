#!/bin/sh
# Records every output pin on every clock while the Verilog source runs each game (see scripts/trace.ts).
cd "$(dirname "$0")"; n=${1:-3000000}
for f in ../tmp/trace/*.bin; do g=${f%.bin}; ./obj/Vturtle "$f" --cycles "$n" --trace "$g.trace" --keys "$g.keys" --ram "$g.ram"; done
