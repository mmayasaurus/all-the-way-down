// Keeps time: one tick every 4096 clocks, and a count of ticks since power-on.
module turtle_timer (
    input  wire        clk,
    input  wire        rst_n,
    output wire        tick,
    output reg  [15:0] frames
);
  reg [11:0] cycles;
  assign tick = &cycles;
  always @(posedge clk)
    if (!rst_n) begin
      cycles <= 12'd0;
      frames <= 16'd0;
    end else begin
      cycles <= cycles + 12'd1;
      if (tick) frames <= frames + 16'd1;
    end
endmodule
