// Barrel shifter. Five rows of switches: 16, 8, 4, 2, 1. Left shifts go through a mirror on both sides.
module turtle_shift (
    input  wire [31:0] a,
    input  wire [4:0]  n,
    input  wire        left,
    input  wire        arith,
    output wire [31:0] y
);
  function [31:0] mirror(input [31:0] v);
    integer i;
    for (i = 0; i < 32; i = i + 1) mirror[i] = v[31-i];
  endfunction
  wire        fill = arith & ~left & a[31];
  wire [31:0] s0 = left ? mirror(a) : a;
  wire [31:0] s1 = n[4] ? {{16{fill}}, s0[31:16]} : s0;
  wire [31:0] s2 = n[3] ? {{8{fill}}, s1[31:8]} : s1;
  wire [31:0] s3 = n[2] ? {{4{fill}}, s2[31:4]} : s2;
  wire [31:0] s4 = n[1] ? {{2{fill}}, s3[31:2]} : s3;
  wire [31:0] s5 = n[0] ? {fill, s4[31:1]} : s4;
  assign y = left ? mirror(s5) : s5;
endmodule
