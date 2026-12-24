// 8 KB of memory: four 2 KB SRAM blocks. One read/write port and one read-only port.
module turtle_ram (
`ifdef USE_POWER_PINS
    inout  wire        vccd1,
    inout  wire        vssd1,
`endif
    input  wire        clk,
    input  wire        en,
    input  wire        we,
    input  wire [3:0]  be,
    input  wire [12:2] addr,
    input  wire [31:0] wdata,
    output wire [31:0] rdata,
    input  wire        i_en,
    input  wire [12:2] i_addr,
    output wire [31:0] i_data
);
  reg  [1:0]  bank, i_bank;
  wire [31:0] q0, q1, q2, q3, p0, p1, p2, p3;

  always @(posedge clk) begin
    bank   <= addr[12:11];
    i_bank <= i_addr[12:11];
  end
  assign rdata  = bank[1] ? (bank[0] ? q3 : q2) : (bank[0] ? q1 : q0);
  assign i_data = i_bank[1] ? (i_bank[0] ? p3 : p2) : (i_bank[0] ? p1 : p0);

  sky130_sram_2kbyte_1rw1r_32x512_8 bank0 (
`ifdef USE_POWER_PINS
      .vccd1(vccd1), .vssd1(vssd1),
`endif
      .clk0(clk), .csb0(~(en & (addr[12:11] == 2'd0))), .web0(~we), .wmask0(be), .addr0(addr[10:2]),
      .din0(wdata), .dout0(q0), .clk1(clk), .csb1(~(i_en & (i_addr[12:11] == 2'd0))),
      .addr1(i_addr[10:2]), .dout1(p0));
  sky130_sram_2kbyte_1rw1r_32x512_8 bank1 (
`ifdef USE_POWER_PINS
      .vccd1(vccd1), .vssd1(vssd1),
`endif
      .clk0(clk), .csb0(~(en & (addr[12:11] == 2'd1))), .web0(~we), .wmask0(be), .addr0(addr[10:2]),
      .din0(wdata), .dout0(q1), .clk1(clk), .csb1(~(i_en & (i_addr[12:11] == 2'd1))),
      .addr1(i_addr[10:2]), .dout1(p1));
  sky130_sram_2kbyte_1rw1r_32x512_8 bank2 (
`ifdef USE_POWER_PINS
      .vccd1(vccd1), .vssd1(vssd1),
`endif
      .clk0(clk), .csb0(~(en & (addr[12:11] == 2'd2))), .web0(~we), .wmask0(be), .addr0(addr[10:2]),
      .din0(wdata), .dout0(q2), .clk1(clk), .csb1(~(i_en & (i_addr[12:11] == 2'd2))),
      .addr1(i_addr[10:2]), .dout1(p2));
  sky130_sram_2kbyte_1rw1r_32x512_8 bank3 (
`ifdef USE_POWER_PINS
      .vccd1(vccd1), .vssd1(vssd1),
`endif
      .clk0(clk), .csb0(~(en & (addr[12:11] == 2'd3))), .web0(~we), .wmask0(be), .addr0(addr[10:2]),
      .din0(wdata), .dout0(q3), .clk1(clk), .csb1(~(i_en & (i_addr[12:11] == 2'd3))),
      .addr1(i_addr[10:2]), .dout1(p3));
endmodule
