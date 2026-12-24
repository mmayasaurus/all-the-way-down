# How it works

Every picture of the chip is drawn from the same three files, and all three came out of its finished
layout. Nothing in it was drawn by hand to look like a chip. Only the console around it and the depth under each
transistor are made up.

```
hw/rtl/*.v          the design, about 740 lines of Verilog
   │  LibreLane: synthesis, placement, clock tree, routing, checks
   ▼
the layout          cells, wires and vias, and a timing report for every pin
   │  hw/extract: KLayout and Yosys scripts
   ▼
public/chip/logic.json      which gates there are and what connects to what
public/chip/layout.bin.gz   every rectangle, and which wire it belongs to (not for most of those inside the memory and the pads)
public/chip/delay.bin       how long each gate takes to react
   │
   ▼
the page            src/sim runs it, src/world draws it, src/ui explains it
```

## Running the gates

`src/sim/gatesim.ts` sorts the chip's 8,429 working gates so that each one comes after everything it
listens to, then writes a WebAssembly module with a few instructions per gate. One call is one tick of
the clock: all the gates settle, then all the flip-flops and memories capture at once. The module knows
nothing about processors. It only knows gates.

The foundry describes its gates as sums of products, which is a slow way to compute them: an exclusive or
becomes three operations instead of one. `src/sim/factor.ts` finds the short form from each gate's truth
table. A signal that has passed through a chain of repeaters is still the same signal, so it is stored
once. Together these made it 1.4 times as fast in Firefox, 1.5 in Chrome and 1.8 in Safari's engine, which a phone or
a laptop on its last battery can use.

On an M5 laptop it manages between one and one and a half million ticks a second, depending on the browser.
The console runs at 245,760, which is exactly 60 frames of 4,096 ticks. A device that cannot keep up runs
the game slower, and the page says so. The real chip was laid out for 12.5 million, but the games were
written for this speed.

Cutting a transistor recompiles the module, which takes about 20 ms, with a new truth table for the
damaged gate. The table is worked out by `src/sim/switches.ts` from the gate's transistors, by asking
which nodes are still joined to power and which to ground. When both or neither are, the stronger side
wins or the node keeps its charge. That is why a cut transistor sometimes changes nothing, sometimes
gives a wrong answer for one combination of inputs, and sometimes turns a gate into a tiny memory.

## Slowing time down

Above a few thousand ticks a second, a wire's brightness is how often it was at 1 during the last frame.
Zoom in and time slows, until you are watching one tick last several minutes.

At that point `src/sim/ripple.ts` takes over. It knows the state before the tick and the state after,
and fills in the journey: the clock edge spreads through its tree of repeaters, the flip-flops change,
and the news ripples outwards, each gate taking as long as the timing analysis of the layout says. A
typical tick has a few hundred changes and is over in about 42 ns. The longest take 53. The clock in the console is much
slower than that, so most of every tick is spent waiting. In slow motion the wait is left out: a tick is shown
as the 80 ns the chip was laid out for. Very deep down, it skips
ticks in which the gate you are looking at does nothing, and says so.

## What happens when you press a button?

For the second tour there are two chips, both run gate by gate, both starting from the same instant. One of
them does not feel the button. After every tick, `src/sim/worker.ts` compares all their wires and all their
memory, and the page dims everything that is the same in both.

The route the camera takes is not written down. The simulator runs ahead until the two chips are about to
differ in a new flip-flop, says which one, and the camera goes there. That it turns out to be bit 4 of
register 9 is the compiler's doing, and would change if you edited the game.

## Breaking it

The first cut brings the second chip back. This time it is an exact copy made at the moment of the cut, without
the cut, and from then on the two run side by side. The page counts how many wires and bits differ, and can
light them up. A device that cannot run both at full speed drops the healthy one.

The pieces in the museum were found by cutting about two thousand transistors, one at a time, and looking at what
became of the picture. `scripts/breaks.ts` did most of that, and `src/games/museum.ts` is the list. The labels
describe what can be seen. A cause is only given where it was checked: under *Totem poles*, for instance, the
painter's height register really does read 40 where the program wrote 8.

## Fixing it

The repair shop turns that round. It cuts a transistor and does not say which. A few thousand ticks later the
damage is everywhere, and looking for it there is hopeless. So the page goes back to the moment of the cut, runs
both chips one tick at a time, and compares every wire after each. It stops at the first tick in which anything
differs, before the clock has let a flip-flop take the mistake in. What is lit then is one wrong answer and
whatever has been worked out from it since the last tick: usually a handful of wires, 455 in the worst case.

Every gate on that trail has something wrong going in, except one. That is the broken gate, and it makes the
puzzle fair. `scripts/jobs.ts` checked it for every console in the shop, breaking each at three different moments,
and left out the few where it did not hold. One of those was a flip-flop whose output comes back round to its own
input, so that nothing on the trail looked like the start of it.

From far away a wire is much thinner than a pixel, and lighting it would show nothing. So there are sparks along
the ones that are wrong, one for every 12 µm, and the first look at the damage is a glowing line across the chip.

## Drawing it

The chip is about 19 million boxes. `src/world/die` cuts it into tiles 41 µm across and builds only the
ones near the camera, as instanced boxes that look up their own wire's voltage in a small texture. The
view from far away is a 4,096-pixel map that stores wire numbers instead of colours, so it lights up
with the same voltages as the boxes and one can fade into the other.

Floating point runs out long before nine orders of magnitude do. So the camera never moves: it always
sits one unit from the thing it is looking at, and the world is scaled and shifted around it
(`src/world/rig.ts`). Positions are kept in double precision until the last moment.

Falling needs some help too (`src/world/dive.ts`). The chip is a speck on the board, most of its rim is empty, and
the camera leans over on the way down. Somebody who only scrolls is taken to the logic, and ends up at a transistor
that is conducting. Somebody who points at a spot keeps that spot under the pointer all the way.

Below about 4 µm the chip is sliced open at the transistor you are heading for (`src/world/deep.ts`).
Which regions the slice passes through comes from the layout. Their depth does not, because a layout is
a stack of flat drawings: the profile of the source and drain, the trench and the channel are typical
shapes for this kind of process, drawn to look right. The gate is 150 nm long and its glass 4 nm thick,
as in the real process. The silicon atoms sit on the real crystal lattice, seen along its [110]
direction. The electrons are dots that drift the right way, far too slowly and far too few.

One atom in every 9.6 nm is marked, and holds the console again, a billion times smaller. When the view
gets close enough the two swap places, which nobody can see, because they are the same model.

## The game's own language

The console is programmed in a small C (`src/lang`). It has `int`, `short`, `char`, arrays, pointers,
functions and sprites, and a compiler with an optimiser and a register allocator that turns out RV32E
machine code in a few milliseconds. The built-in games are between 900 and 5,700 bytes.
`scripts/fuzz.ts` writes random programs, compiles them with this and with the computer's own C
compiler, and checks that they agree.

The Code panel can fly you to a variable: the compiler knows its address, `hw/extract/geometry.py`
worked out which memory cell holds each bit, and the numbers over the cells are read from the running
memory.

## Hearing it

The chip has two sound wires. The loudspeaker gets their average, 48,000 times a second, so when time slows
down the music sinks until it is a row of clicks. Below a hundred ticks a second something else takes
over: every wire that changes makes a short, quiet drop of sound, at the moment it changes. A tick becomes a
shower of rain with a dry spell after it. Point at a wire and the speaker is connected to that instead.
