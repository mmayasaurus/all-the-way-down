// Arithmetic and logic. One adder does add, subtract, compare and every address calculation.
module turtle_alu (
    input  wire [31:0] a,
    input  wire [31:0] b,
    input  wire        sub,
    input  wire        use_f3,     // otherwise the answer is always the sum
    input  wire [2:0]  f3,
    output wire [31:0] sum,
    output wire        eq,
    output wire        lt,
    output wire        ltu,
    output reg  [31:0] y
);
  wire [32:0] s = {1'b0, a} + {1'b0, b ^ {32{sub}}} + {32'd0, sub};
  assign sum = s[31:0];
  assign ltu = ~s[32];
  assign lt  = (a[31] ^ b[31]) ? a[31] : sum[31];
  assign eq  = sum == 32'd0;

  always @*
    if (!use_f3) y = sum;
    else
      case (f3)
        3'b010:  y = {31'd0, lt};
        3'b011:  y = {31'd0, ltu};
        3'b100:  y = a ^ b;
        3'b110:  y = a | b;
        3'b111:  y = a & b;
        default: y = sum;
      endcase
endmodule
