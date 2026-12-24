// The whole chip: processor, memory, painter, sound, timer, buttons and boot loader.
//
//   0x0000-0x1fff  RAM (program and data)
//   0x4000 W  RECT   {height, width, y, x}, one byte each
//   0x4004 W  DRAW   start painting: [3:0] ink [7:4] paper [9:8] mode [10] opaque [28:16] source address
//   0x4008 R  BUSY   1 while the painter is working
//   0x400c R  KEYS   buttons, 1 = pressed
//   0x4010 R  FRAME  ticks since power-on (4096 clocks each)
//   0x4014 R  WAIT   the same, but the processor sleeps until the next tick first
//   0x4018 W  VOICE0 period of the first voice, 0 = silent
//   0x401c W  VOICE1 the second voice; bit 12 makes it noise
//   0x4020 R  NOISE  sixteen pseudo-random bits
//
// Writing RECT or DRAW while the painter is busy holds the processor until it has finished.
module turtle (
`ifdef USE_POWER_PINS
    inout  wire       vccd1,
    inout  wire       vssd1,
`endif
    input  wire       clk,
    input  wire       rst_n,
    input  wire [7:0] key,
    output wire [1:0] lcd_op,
    output wire [7:0] lcd_d,
    output wire [1:0] audio,
    output wire       cart_cs_n,
    output wire       cart_sck,
    output wire       cart_mosi,
    input  wire       cart_miso,
    output wire       halted,
    output wire       heart        // a light that blinks about once a second
);
  // Reset is released in step with the clock.
  reg [1:0] rst_sync;
  always @(posedge clk) rst_sync <= {rst_sync[0], rst_n};
  wire rst_ok = rst_sync[1];

  wire        ready, boot_we;
  wire [12:2] boot_addr;
  wire [31:0] boot_data;
  turtle_loader u_loader (
      .clk(clk), .rst_n(rst_ok), .cart_cs_n(cart_cs_n), .cart_sck(cart_sck), .cart_mosi(cart_mosi),
      .cart_miso(cart_miso), .we(boot_we), .addr(boot_addr), .wdata(boot_data), .ready(ready));

  wire [12:2] i_addr;
  wire [31:0] i_data, d_addr, d_wdata, d_rdata, ram_rdata;
  wire [3:0]  d_be;
  wire        d_req, d_we, d_phase2, d_wait;
  turtle_core u_core (
      .clk(clk), .rst_n(rst_ok), .run(ready), .i_addr(i_addr), .i_data(i_data), .d_req(d_req),
      .d_we(d_we), .d_phase2(d_phase2), .d_addr(d_addr), .d_be(d_be), .d_wdata(d_wdata),
      .d_rdata(d_rdata), .d_wait(d_wait), .halted(halted));

  wire is_io  = d_addr[14];
  wire ram_go = d_req & ~is_io;
  wire io_we  = d_req & is_io & d_we;
  wire [3:0] reg_no = d_addr[5:2];

  wire        paint_busy, m_req;
  wire [12:2] m_addr;
  wire        m_grant = m_req & ~ram_go;
  wire        to_painter = io_we & (reg_no[3:1] == 3'd0);
  turtle_painter u_painter (
      .clk(clk), .rst_n(rst_ok), .we_rect(to_painter & ~reg_no[0]), .we_draw(to_painter & reg_no[0]),
      .wdata(d_wdata), .busy(paint_busy), .m_req(m_req), .m_grant(m_grant), .m_addr(m_addr),
      .m_data(ram_rdata), .lcd_op(lcd_op), .lcd_d(lcd_d));

  wire [15:0] frames, noise;
  wire        tick;
  turtle_timer u_timer (.clk(clk), .rst_n(rst_ok), .tick(tick), .frames(frames));
  assign heart = frames[5];

  turtle_sound u_sound (
      .clk(clk), .rst_n(rst_ok), .we0(io_we & (reg_no == 4'd6)), .we1(io_we & (reg_no == 4'd7)),
      .wdata(d_wdata[12:0]), .audio(audio), .noise(noise));

  wire [7:0] keys;
  turtle_keys u_keys (.clk(clk), .pins(key), .keys(keys));

  reg [15:0] io_rdata;
  always @*
    case (reg_no)
      4'd2:       io_rdata = {15'd0, paint_busy};
      4'd3:       io_rdata = {8'd0, keys};
      4'd4, 4'd5: io_rdata = frames;
      4'd8:       io_rdata = noise;
      default:    io_rdata = 16'd0;
    endcase
  assign d_rdata = is_io ? {16'd0, io_rdata} : ram_rdata;
  assign d_wait  = (to_painter & paint_busy) | (d_phase2 & is_io & (reg_no == 4'd5) & ~tick);

  turtle_ram u_ram (
`ifdef USE_POWER_PINS
      .vccd1(vccd1), .vssd1(vssd1),
`endif
      .clk(clk),
      .en(boot_we | ram_go | m_grant),
      .we(boot_we | (ram_go & d_we)),
      .be(boot_we ? 4'b1111 : d_be),
      .addr(boot_we ? boot_addr : ram_go ? d_addr[12:2] : m_addr),
      .wdata(boot_we ? boot_data : d_wdata),
      .rdata(ram_rdata), .i_en(ready), .i_addr(i_addr), .i_data(i_data));
endmodule
