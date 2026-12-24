// Buttons are pressed whenever a human feels like it, not on a clock edge. Two flip-flops in a row per
// button give a wobbly signal time to settle before the processor looks at it.
module turtle_keys (
    input  wire       clk,
    input  wire [7:0] pins,
    output reg  [7:0] keys
);
  reg [7:0] settling;
  always @(posedge clk) begin
    settling <= pins;
    keys     <= settling;
  end
endmodule
