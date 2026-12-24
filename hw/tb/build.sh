#!/bin/sh
# Needs verilator, make and g++ (Debian: apt install verilator g++ make). Builds the RTL simulator at hw/tb/obj/Vturtle.
set -e
cd "$(dirname "$0")"
verilator --cc --exe --build -O3 -Wno-fatal -Wno-WIDTH --public-flat-rw --top-module turtle --Mdir obj ../rtl/turtle*.v sram_model.v sim.cpp > obj.log 2>&1 || { tail -20 obj.log; exit 1; }
