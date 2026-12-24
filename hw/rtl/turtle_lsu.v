// Load/store lanes: moves bytes and halfwords to and from the right part of a 32-bit word.
module turtle_lsu (
    input  wire [1:0]  at,
    input  wire [2:0]  f3,
    input  wire [31:0] store_in,
    input  wire [31:0] load_in,
    output wire [3:0]  be,
    output wire [31:0] store_out,
    output wire [31:0] load_out
);
  wire byte_op = f3[1:0] == 2'b00;
  wire half_op = f3[1:0] == 2'b01;
  assign be = byte_op ? 4'b0001 << at : half_op ? (at[1] ? 4'b1100 : 4'b0011) : 4'b1111;
  assign store_out = byte_op ? {4{store_in[7:0]}} : half_op ? {2{store_in[15:0]}} : store_in;

  wire [15:0] h = at[1] ? load_in[31:16] : load_in[15:0];
  wire [7:0]  q = at[0] ? h[15:8] : h[7:0];
  wire        s = ~f3[2] & (byte_op ? q[7] : h[15]);
  assign load_out = byte_op ? {{24{s}}, q} : half_op ? {{16{s}}, h} : load_in;
endmodule
