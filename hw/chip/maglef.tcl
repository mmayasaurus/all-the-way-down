# Make "closed box" views of the foundry's pads and memory, so that the design rule check can
# concentrate on the parts of the chip that are new. Run with magic; writes into $::env(OUT).
crashbackups disable
foreach f [split $::env(LEFS)] { lef read $f }
cd $::env(OUT)
foreach c [split $::env(CELLS)] { load $c; save $c; puts "saved $c" }
quit -noprompt
