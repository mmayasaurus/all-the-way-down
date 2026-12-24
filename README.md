# All the Way Down

**[Open it in your browser](https://mmayasaurus.github.io/all-the-way-down/)** and scroll.

![Zooming from a game console into its circuit board, its chip, a logic gate, a transistor and an atom, which has the same console inside it](docs/loop.webp)

A see-through game console you can zoom into without ever stopping. Past the screen is the circuit
board. On the board is a chip. In the chip are wires, then gates, then transistors, then atoms. One of
the atoms is not silicon.

The chip is a complete layout for a real 130-nanometre process: a small RISC-V computer with 765,000
transistors, most of them in its memory. The game on the screen runs on its gates, all of them, right
there in the page. The wires that light up are the wires that are at 1. Cut a transistor and the game may
well break.

## Things to try

- **Play.** Arrow keys with `A` and `B`, a gamepad, or the buttons on the console itself. There are eight
  cartridges and they play themselves until you take over. Once you have fallen in, use `Z` and `X` instead of
  `A` and `B`.
- **Fall in.** Scroll, pinch or press `+`, and slide around by dragging or with `W A S D`. Time slows as you go
  down, until you can watch one tick of the clock ripple through the gates.
- **Break it.** Pick *Break* and tap a transistor, or let the page choose. From then on a healthy console runs
  next to yours, and the page can light up every wire and every bit that is not as it should be. Hold `R` to
  rewind time.
- **Fix it.** Under *Fix* there is a repair shop, with 158 broken consoles in line. In each, one transistor is cut,
  out of the 91,446 in its gates, and you have to find it. Run it next to one that works, stop time at the first
  mistake, and follow the light back to the gate where it begins: what goes in is right, and what comes out is wrong.
- **Visit the museum.** It is under *Break*: twenty-four consoles with one transistor cut in each. A turtle that
  keeps getting longer, a game that spells SCORE as QAMPE, and twelve Mandelbrot sets drawn by chips that cannot
  quite add up.
- **Ask what happens when you press a button.** It is under *Tour*. Two identical consoles run side by
  side, somebody presses A on one of them, and only the wires that differ are lit: first one, then six,
  then, a few thousand ticks later, a thousand or more, all over the chip.
- **Point at a wire.** It lights up from end to end and shows its last 64 ticks. Turn on *Sound* and
  you can hear it. Go deep enough with the sound on and each tick of the clock is a shower of rain: every
  drop is one wire changing.
- **Rewrite the game.** *Code* opens the source of whatever is running. Change a line and the chip runs
  it a moment later. Click a variable to fly to the memory cells that hold it.
  There is a cheat sheet for writing your own.
- **Send somebody a place.** The address bar remembers where you are and what you broke.
- **Find the turtles.** They are on the chip, in metal.

![Twenty-four small screens: garbled games in the top two rows, broken Mandelbrot sets in the bottom two](docs/museum.png)

*One cut transistor each. The bottom half should be twelve copies of the same picture.*

![A glowing trail of wires across the chip, with a panel that says: The first mistake. Time stands still. 62 wires are wrong, and they are lit](docs/fix.jpg)

*Console no. 12 in the repair shop, at its first mistake. All 62 of these wires are wrong because of one transistor. [Which one?](https://mmayasaurus.github.io/all-the-way-down/#fix=12)*

## What is real, and what is not

| Real | Made up |
| --- | --- |
| The processor, written for this in Verilog and laid out with open tools | The console, its circuit board and the package. Only the wiring between them matches the chip's pins |
| Every wire, contact and transistor on the chip, in its place and at its size | The colours |
| Every 1 and 0, on every wire of the logic and in every memory cell. The logic is worked out gate by gate. The memory blocks are kept as a list of bits, so the wires inside them stay dark | Electrons are dots: far too few, far too slow |
| The order in which gates switch, and how long each takes, from the timing analysis of the layout | The shape of the silicon *under* each transistor. A layout is flat, so the depth is a typical profile |
| What happens when you cut a transistor, worked out from the ones that are left | The atoms are tidier than nature, and there is probably no console in them |

Nobody has made this chip. [The state of its layout](docs/CHIP.md) says which checks it passes and which
it does not.

## Is it honestly running on the gates?

That is the claim worth doubting, so there are tests for it.

- The gates come out of the finished layout, not out of the source code. For all eight games they match a
  simulation of the Verilog source on every output pin, on every one of 24 million clock ticks, and leave the same
  8 KB in memory (`scripts/trace.ts`). A shorter version runs on every push.
- They pass the 42 official [riscv-tests](https://github.com/riscv-software-src/riscv-tests) for the
  instructions this processor has.
- Every kind of gate on the chip is also simulated from the transistors drawn in its layout, for every
  combination of inputs, and gives the answers the foundry says it should.
- The slow-motion simulator, which plays each gate at its own speed, ends every tick with every wire where
  the fast one says it should be.
- It does not matter what the flip-flops and memory hold when the power comes on.
- The compiled gates agree with a second, deliberately plodding simulator on every wire, with the chip whole
  and with random damage.

And one for fun: `scripts/breaks.ts` cut 1,800 transistors, one at a time, and watched the game for three
seconds each. 1,185 made no difference you could see. In 229 cases the game went differently but looked
normal, or nearly. 194 spoiled the picture, 186 froze it and 6 crashed the processor outright.

## Run it yourself

```
npm install
npm run dev      # http://localhost:5199
npm test
```

With that running, `node scripts/check.ts` opens a browser and uses the page the way a visitor would, and
`node scripts/mischief.ts` does so in the most awkward order. `node scripts/shop.ts` takes forty minutes and mends
all 158 broken consoles, by tapping gates and following the hints.

It was built with Node 22 and 24. The chip files are in the repository, so you do not need any chip tools.
To build the chip again you need Docker and patience: see [docs/CHIP.md](docs/CHIP.md).

[How it works](docs/HOW-IT-WORKS.md) explains the simulator, the renderer and the tiny C compiler.

| | |
| --- | --- |
| `hw/rtl` | the chip, in Verilog |
| `hw/chip`, `hw/pads`, `hw/art` | how it is laid out, its ring of pads, and the turtles |
| `hw/extract` | turns the layout into what the page needs |
| `src/sim` | runs the gates |
| `src/world` | draws everything |
| `src/lang`, `src/games` | the compiler, and eight games for it |
| `scripts` | checks, benchmarks and the camera that filmed the picture above |

## How it was made

Claude, an AI made by Anthropic, designed and built this in about 16 hours of work. The brief was to make
something amazing, with the choice of what left open. No person wrote or reviewed the code, the Verilog or
these words before they were published, so if you find a mistake, please open an issue.

## Thanks

To [Visual 6502](http://www.visual6502.org/), which showed that you can watch a processor think. To
SkyWater and Google for the [open process kit](https://github.com/google/skywater-pdk), to
[OpenRAM](https://github.com/VLSIDA/OpenRAM) for the memory, to
[LibreLane](https://github.com/librelane/librelane), [KLayout](https://www.klayout.de/), Magic, Netgen,
Yosys, OpenROAD and [Verilator](https://www.veripool.org/verilator/) for everything between Verilog and
metal, and to [suanpan](https://github.com/lai3d/suanpan) for working out how to put a ring of pads round
it. The page uses [three.js](https://threejs.org/), [CodeMirror](https://codemirror.net/) and the
[Recursive](https://www.recursive.design/) typeface.

Apache-2.0. See [NOTICE](NOTICE) for what came from elsewhere.
