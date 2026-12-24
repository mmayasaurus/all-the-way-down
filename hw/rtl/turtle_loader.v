// Boot loader. At power-on it reads the cartridge (an ordinary SPI flash chip) one bit at a time into
// the SRAM, then lets the processor go. The first word on the cartridge says how many words follow.
module turtle_loader (
    input  wire        clk,
    input  wire        rst_n,
    output reg         cart_cs_n,
    output reg         cart_sck,
    output wire        cart_mosi,
    input  wire        cart_miso,
    output wire        we,
    output reg  [12:2] addr,
    output wire [31:0] wdata,
    output reg         ready        // finished: the processor may run
);
  reg [31:0] sh;
  reg [4:0]  bitno;
  reg [1:0]  phase;                 // 0 command, 1 length, 2 data
  reg [11:0] words;                 // words still to come
  reg        word_done;

  assign cart_mosi = sh[31];
  assign wdata = {sh[7:0], sh[15:8], sh[23:16], sh[31:24]};   // bytes arrive lowest address first
  assign we = word_done & (phase == 2'd2);

  always @(posedge clk)
    if (!rst_n) begin
      sh        <= 32'h03000000;    // "read, starting at address 0"
      bitno     <= 5'd0;
      phase     <= 2'd0;
      words     <= 12'd0;
      addr      <= 11'd0;
      word_done <= 1'b0;
      cart_cs_n <= 1'b1;
      cart_sck  <= 1'b0;
      ready     <= 1'b0;
    end else if (!ready) begin
      word_done <= 1'b0;
      cart_cs_n <= 1'b0;
      if (!cart_cs_n) begin
        cart_sck <= ~cart_sck;
        if (cart_sck) begin         // falling edge: our bit has been taken, theirs is stable
          sh        <= {sh[30:0], cart_miso};
          bitno     <= bitno + 5'd1;
          word_done <= &bitno;
        end
      end
      if (word_done)
        case (phase)
          2'd0: phase <= 2'd1;
          2'd1: begin
            words <= wdata[11:0];
            phase <= 2'd2;
          end
          default: begin
            addr  <= addr + 11'd1;
            words <= words - 12'd1;
            if (words == 12'd1) begin
              ready     <= 1'b1;
              cart_cs_n <= 1'b1;
              cart_sck  <= 1'b0;
            end
          end
        endcase
    end
endmodule
