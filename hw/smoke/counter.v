// Toolchain smoke test: the smallest useful thing to push through RTL -> GDS.
module counter (input wire clk, input wire rst_n, input wire en, output reg [7:0] q);
  always @(posedge clk)
    if (!rst_n) q <= 8'd0;
    else if (en) q <= q + 8'd1;
endmodule
