// Multiply the way you learned at school, in binary: one row per cycle, stopping as soon as the
// remaining digits of b are all zero. It borrows the barrel shifter for "a << step".
module turtle_mul (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        en,
    input  wire [31:0] shifted,    // a << step
    input  wire [31:0] b,
    output reg  [4:0]  step,
    output wire        last,
    output wire [31:0] product
);
  reg  [31:0] acc;
  wire [31:0] above = ~(32'hffffffff >> (5'd31 - step));  // digits we have not reached yet
  assign last    = (b & above) == 32'd0;
  assign product = acc + (b[step] ? shifted : 32'd0);

  always @(posedge clk)
    if (!rst_n || !en || last) begin
      step <= 5'd0;
      acc  <= 32'd0;
    end else begin
      step <= step + 5'd1;
      acc  <= product;
    end
endmodule
