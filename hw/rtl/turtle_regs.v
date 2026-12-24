// The register file: fifteen 32-bit registers (x0 is always zero), two read ports, one write port.
// 480 flip-flops. This is the biggest single thing in the processor, as it was in the 1980s.
module turtle_regs (
    input  wire        clk,
    input  wire        we,
    input  wire [3:0]  rd,
    input  wire [31:0] wdata,
    input  wire [3:0]  rs1,
    input  wire [3:0]  rs2,
    output wire [31:0] a,
    output wire [31:0] b
);
  reg [31:0] x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15;

  always @(posedge clk)
    if (we)
      case (rd)
        4'd1:  x1  <= wdata;
        4'd2:  x2  <= wdata;
        4'd3:  x3  <= wdata;
        4'd4:  x4  <= wdata;
        4'd5:  x5  <= wdata;
        4'd6:  x6  <= wdata;
        4'd7:  x7  <= wdata;
        4'd8:  x8  <= wdata;
        4'd9:  x9  <= wdata;
        4'd10: x10 <= wdata;
        4'd11: x11 <= wdata;
        4'd12: x12 <= wdata;
        4'd13: x13 <= wdata;
        4'd14: x14 <= wdata;
        4'd15: x15 <= wdata;
        default: ;
      endcase

  function [31:0] pick(input [3:0] s);
    case (s)
      4'd0:  pick = 32'd0;
      4'd1:  pick = x1;
      4'd2:  pick = x2;
      4'd3:  pick = x3;
      4'd4:  pick = x4;
      4'd5:  pick = x5;
      4'd6:  pick = x6;
      4'd7:  pick = x7;
      4'd8:  pick = x8;
      4'd9:  pick = x9;
      4'd10: pick = x10;
      4'd11: pick = x11;
      4'd12: pick = x12;
      4'd13: pick = x13;
      4'd14: pick = x14;
      4'd15: pick = x15;
    endcase
  endfunction
  assign a = pick(rs1);
  assign b = pick(rs2);
endmodule
