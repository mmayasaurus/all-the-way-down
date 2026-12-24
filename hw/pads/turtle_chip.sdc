# Timing constraints at the bond pads. The clock is defined at its pad and arrives through the input buffer.
create_clock [get_ports clk_pad] -name clk -period $::env(CLOCK_PERIOD)
set_propagated_clock [all_clocks]
set_clock_uncertainty $::env(CLOCK_UNCERTAINTY_CONSTRAINT) [get_clocks clk]
set_timing_derate -early [expr {1 - $::env(TIME_DERATING_CONSTRAINT) / 100.0}]
set_timing_derate -late  [expr {1 + $::env(TIME_DERATING_CONSTRAINT) / 100.0}]
set_max_fanout $::env(MAX_FANOUT_CONSTRAINT) [current_design]
if { [info exists ::env(MAX_TRANSITION_CONSTRAINT)] } { set_max_transition $::env(MAX_TRANSITION_CONSTRAINT) [current_design] }
if { [info exists ::env(MAX_CAPACITANCE_CONSTRAINT)] } { set_max_capacitance $::env(MAX_CAPACITANCE_CONSTRAINT) [current_design] }

# A circuit board gives a pad a 1 ns edge and hangs 10 pF on it.
set_input_transition 1.0 [get_ports {clk_pad rst_n_pad key*_pad cart_miso_pad}]
set_load 10.0 [get_ports {lcd_*_pad audio*_pad cart_cs_n_pad cart_sck_pad cart_mosi_pad halted_pad heart_pad}]
# Buttons and reset come from the outside world whenever they like, and are synchronised inside.
set_false_path -from [get_ports {rst_n_pad key*_pad}]
# The cartridge and screen are given a quarter of a clock either side.
set_input_delay  [expr {$::env(CLOCK_PERIOD) / 4.0}] -clock clk [get_ports cart_miso_pad]
set_output_delay [expr {$::env(CLOCK_PERIOD) / 4.0}] -clock clk [get_ports {lcd_*_pad audio*_pad cart_cs_n_pad cart_sck_pad cart_mosi_pad halted_pad heart_pad}]
