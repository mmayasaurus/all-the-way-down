// Fast stand-in for the OpenRAM block: same ports and same behaviour as seen from the clock edge.
// (The vendor model drives X between edges; tb_strict.v uses that one to prove we never look too early.)
module sky130_sram_2kbyte_1rw1r_32x512_8 (
    input  wire        clk0, csb0, web0,
    input  wire [3:0]  wmask0,
    input  wire [8:0]  addr0,
    input  wire [31:0] din0,
    output reg  [31:0] dout0,
    input  wire        clk1, csb1,
    input  wire [8:0]  addr1,
    output reg  [31:0] dout1
);
  reg [31:0] mem [0:511] /* verilator public_flat_rd */;
  always @(posedge clk0)
    if (!csb0) begin
      if (web0) dout0 <= mem[addr0];
      else begin
        if (wmask0[0]) mem[addr0][7:0]   <= din0[7:0];
        if (wmask0[1]) mem[addr0][15:8]  <= din0[15:8];
        if (wmask0[2]) mem[addr0][23:16] <= din0[23:16];
        if (wmask0[3]) mem[addr0][31:24] <= din0[31:24];
      end
    end
  always @(posedge clk1) if (!csb1) dout1 <= mem[addr1];
endmodule
