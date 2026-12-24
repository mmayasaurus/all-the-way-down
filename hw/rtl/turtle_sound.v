// Two square-wave voices and a noise source. A voice is a counter that flips an output pin each time
// it runs out: the sound you hear is literally a wire going up and down.
module turtle_sound (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        we0,
    input  wire        we1,
    input  wire [12:0] wdata,      // [11:0] period (0 = silent), [12] noise (voice 1 only)
    output wire [1:0]  audio,
    output reg  [15:0] noise
);
  reg [11:0] period0, period1, count0, count1;
  reg        noisy, out0, out1;
  wire       end0 = count0 == 12'd0;
  wire       end1 = count1 == 12'd0;

  assign audio = {out1 & (|period1), out0 & (|period0)};

  always @(posedge clk)
    if (!rst_n) begin
      period0 <= 12'd0;
      period1 <= 12'd0;
      count0  <= 12'd0;
      count1  <= 12'd0;
      noisy   <= 1'b0;
      out0    <= 1'b0;
      out1    <= 1'b0;
      noise   <= 16'hACE1;
    end else begin
      if (we0) period0 <= wdata[11:0];
      if (we1) {noisy, period1} <= wdata;
      count0 <= end0 ? period0 : count0 - 12'd1;
      count1 <= end1 ? period1 : count1 - 12'd1;
      if (end0) out0 <= ~out0;
      if (end1) out1 <= noisy ? noise[0] : ~out1;
      noise <= {noise[0] ^ noise[2] ^ noise[3] ^ noise[5], noise[15:1]};
    end
endmodule
