# The chip, and what state it is in

Turtle is a complete chip layout: processor, memory, pads and all. It has never been manufactured, and
as it stands no factory would take it. This page says what has been checked, what has not, and what the
checks found.

| | |
| --- | --- |
| Process | SkyWater SKY130 (130 nm, five layers of metal), standard cells `sky130_fd_sc_hd` |
| Size | 2.07 × 1.705 mm, including forty pads |
| Processor | RV32E with multiply, two stages, one clock for most instructions, two for a load |
| Memory | 8 KB, in four OpenRAM blocks |
| Transistors | 765,382 in the logic and the memory, 673,936 of them in the memory. Another 48,542 only steady the power supply, and the pads have about 54,000 of their own |
| Gates | 8,429, of which 837 are flip-flops |
| Wire | 0.78 metres |
| Clock | laid out for 12.5 MHz. The web page runs it at 245,760 Hz |
| Power | about 9.5 mW at 12.5 MHz, by estimate |

## What was checked

Everything here is from the run that is on the page (LibreLane 3.1.0, typical, slow-and-hot and
fast-and-cold corners).

| Check | Result |
| --- | --- |
| Does the layout match the netlist (LVS, Netgen)? | Yes, no differences |
| Do KLayout and Magic write the same shapes (XOR)? | Yes, no differences |
| Routing rules | No violations |
| Antenna rules | No violations. 736 diodes were added to get there |
| Setup time | Met everywhere, 5.9 ns to spare in the worst corner, of 80 |
| Hold time | Met everywhere, 0.33 ns to spare in the worst corner |
| Design rules, KLayout | 14 marks, all of one rule (`nwell.6`) and all inside two of the foundry's own pad cells |
| Design rules, Magic, every shape | 20 million marks by its own count, which it says to divide by three or four. All inside the foundry's pads and the memory blocks, whose dense layout follows special rules that this check does not know. None anywhere else |

Both design rule checks were repeated after the turtles were added in the top metal. They touch nothing.

## What it does not meet

- **Edges.** 700 pins in the typical corner, and 2,424 in the slow one, see a signal that rises or falls
  more lazily than the cell library likes. The slowest logic edge is about 1.4 ns, or 2.2 in the slow
  corner, on a clock of 80 ns, so the timing above still holds. The memory's library asks for 0.04 ns at its
  inputs, which no cell in the kit can deliver. The report also gives the 17 output pins edges of 88 ns, on the
  far side of the pads. That has not been looked into.
- **Load.** 259 pins drive more than they are rated for in the typical corner. Most belong to unused analog
  wires in the pad ring. The memory outputs are at about twice their rating.
- **Fan-out.** 77 wires feed more gates than the flow's guideline.

## What was not checked, or not done

- No metal fill, no density check and no seal ring. A factory would insist on all three.
- The memory blocks come with timing for one corner only, so the slow and fast results use typical memory.
- No simulation of the finished layout with its delays, and no transistor-level simulation of the whole
  chip. The gates are checked against the Verilog source with no delays: 24 million clocks, all 17 output pins.
- Nothing about electrostatic discharge, packaging or test equipment.
- The low-cost shuttle for this process currently turns away designs with OpenRAM memories, according to
  [suanpan's notes](https://github.com/lai3d/suanpan). Making Turtle would mean changing its memory.

## Build it again

You need Docker, about 10 GB of disk and half an hour. The process kit comes from
[ciel](https://github.com/fossi-foundation/ciel), version `18519922fbe66f4bb44388c662ab9bb1daa19f53`, in
`hw/pdk`. The rest runs in LibreLane's own image, with this repository's `hw` folder mounted at `/hw`:

```
docker run -it -v "$PWD/hw:/hw" -w /hw -e PDK_ROOT=/hw/pdk ghcr.io/librelane/librelane:3.1.0 sh
python3 pads/prep.py                                          # collect the pad cells
librelane --pdk sky130A --run-tag mine --skip KLayout.Render chip/chip.yaml
sh chip/finish.sh chip/runs/mine out/mine                     # turtles, checks, export
```

Copy `logic.json`, `layout.bin.gz` and `delay.bin` from `hw/out/mine` to `public/chip`, then make sure it is
still the same computer. (The museum and the list of lively cuts name cells in this very layout, so after a
new one, run `scripts/breaks.ts` and choose again.)

```
node scripts/trace.ts write           # games and button presses to try
sh hw/tb/build.sh && sh hw/tb/trace.sh   # run them on the Verilog source; needs Verilator
node scripts/trace.ts check           # and on the gates of the new layout
npm test
```

## The turtles

Nine of them, down the left side in the top metal, each a fifth smaller than the one before, except the last, which
is as small as the rules allow. They are not connected to anything.
