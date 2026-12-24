// The painter: a tiny graphics engine. Give it a rectangle and it streams one pixel per clock to the
// screen, either a flat colour, a 16-colour sprite, or one-bit artwork such as letters.
//
// Sprite pixels are fetched from memory by stealing cycles on the data port whenever the processor is
// not using it, so drawing and computing overlap.
//
// Screen protocol (lcd_op): 0 idle, 1 draw this pixel and step, 2 step without drawing (transparent),
// 3 shift lcd_d into the window registers x, y, width.
module turtle_painter (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        we_rect,
    input  wire        we_draw,
    input  wire [31:0] wdata,
    output wire        busy,
    output wire        m_req,       // wants a word from memory
    input  wire        m_grant,
    output wire [12:2] m_addr,
    input  wire [31:0] m_data,      // valid the cycle after a grant
    output reg  [1:0]  lcd_op,
    output reg  [7:0]  lcd_d
);
  localparam IDLE = 3'd0, SENDX = 3'd1, SENDY = 3'd2, SENDW = 3'd3, PIXELS = 3'd4;

  reg [2:0]  state;
  reg [7:0]  x, y, w, h;
  reg [7:0]  col, row;
  reg [3:0]  fg, bg;
  reg        opaque;     // one-bit art: paint the background too
  reg [1:0]  mode;       // 0 fill, 1 sixteen-colour sprite, 2 one-bit art
  reg [12:2] src;
  reg [31:0] bits;
  reg [5:0]  left;       // pixels remaining in `bits`
  reg        coming;     // memory data arrives this cycle

  wire fill   = mode == 2'd0;
  wire onebit = mode[1];
  assign busy = state != IDLE;

  wire have  = fill | (left != 6'd0);
  wire emit  = (state == PIXELS) & have;
  wire eol   = col == w - 8'd1;
  wire eof   = eol & (row == h - 8'd1);

  assign m_req  = (state == PIXELS) & ~fill & ~coming & (left <= 6'd2);
  assign m_addr = src;

  wire       ink   = bits[0];
  wire [3:0] color = fill ? fg : onebit ? (ink ? fg : bg) : bits[3:0];
  wire       solid = fill | (onebit ? (ink | opaque) : (bits[3:0] != 4'd0));

  always @(posedge clk)
    if (!rst_n) begin
      state  <= IDLE;
      lcd_op <= 2'd0;
      lcd_d  <= 8'd0;
      coming <= 1'b0;
      left   <= 6'd0;
    end else begin
      lcd_op <= 2'd0;
      coming <= m_req & m_grant;
      if (m_req & m_grant) src <= src + 11'd1;

      if (coming) begin
        bits <= m_data;
        left <= onebit ? 6'd32 : 6'd8;
      end else if (emit & ~fill) begin
        bits <= onebit ? {1'b0, bits[31:1]} : {4'd0, bits[31:4]};
        left <= left - 6'd1;
      end

      case (state)
        IDLE: begin
          left <= 6'd0;
          col  <= 8'd0;
          row  <= 8'd0;
          if (we_rect) {h, w, y, x} <= wdata;
          if (we_draw) begin
            fg     <= wdata[3:0];
            bg     <= wdata[7:4];
            mode   <= wdata[9:8];
            opaque <= wdata[10];
            src    <= wdata[28:18];
            state  <= SENDX;
          end
        end
        SENDX: begin lcd_op <= 2'd3; lcd_d <= x; state <= SENDY; end
        SENDY: begin lcd_op <= 2'd3; lcd_d <= y; state <= SENDW; end
        SENDW: begin lcd_op <= 2'd3; lcd_d <= w; state <= (w == 8'd0 || h == 8'd0) ? IDLE : PIXELS; end
        default:
          if (emit) begin
            lcd_op <= solid ? 2'd1 : 2'd2;
            lcd_d  <= {4'd0, color};
            col    <= eol ? 8'd0 : col + 8'd1;
            if (eol) row <= row + 8'd1;
            if (eof) state <= IDLE;
          end
      endcase
    end
endmodule
