// Turtle: a two-stage RV32E+MUL processor that finishes one instruction per clock.
//
//   stage 1  the SRAM reads the instruction at pc
//   stage 2  decode, read registers, compute, write back, choose the next pc
//
// Loads take one more cycle (the data has to come back). MUL takes one cycle per binary digit used.
module turtle_core (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        run,
    output wire [12:2] i_addr,
    input  wire [31:0] i_data,
    output wire        d_req,     // load address phase, or store
    output wire        d_we,
    output wire        d_phase2,  // load data phase
    output wire [31:0] d_addr,
    output wire [3:0]  d_be,
    output wire [31:0] d_wdata,
    input  wire [31:0] d_rdata,
    input  wire        d_wait,    // the device is not ready: hold the instruction
    output reg         halted
);
  wire        valid;
  wire [12:2] pc, pc_plus4;
  wire [3:0]  rd, rs1, rs2;
  wire [2:0]  f3;
  wire        is_load, is_store, is_branch, is_jal, is_jalr, is_mul, is_halt, is_shift;
  wire        alu_reg, alu_op, sub, sra, a_is_pc, a_is_zero, writes_rd;
  wire [31:0] imm, ra, rb, sum, alu_y, shift_y, product, load_out;
  wire        eq, lt, ltu, mul_last;
  wire [4:0]  mul_step;
  reg         phase2;

  wire active = valid & ~halted;
  wire waiting = (is_load & (~phase2 | d_wait)) | (is_store & d_wait) | (is_mul & ~mul_last) | is_halt;
  wire done = active & ~waiting;

  turtle_decode u_decode (
      .ins(i_data), .rd(rd), .rs1(rs1), .rs2(rs2), .f3(f3), .is_load(is_load), .is_store(is_store),
      .is_branch(is_branch), .is_jal(is_jal), .is_jalr(is_jalr), .is_mul(is_mul), .is_halt(is_halt),
      .is_shift(is_shift), .alu_reg(alu_reg), .alu_op(alu_op), .sub(sub), .sra(sra),
      .a_is_pc(a_is_pc), .a_is_zero(a_is_zero), .writes_rd(writes_rd), .imm(imm));

  wire cond = (f3[2] ? (f3[1] ? ltu : lt) : eq) ^ f3[0];
  wire take = is_jal | is_jalr | (is_branch & cond);
  turtle_pc u_pc (
      .clk(clk), .rst_n(rst_n), .run(run), .done(done), .take(take), .is_jalr(is_jalr),
      .imm(imm[12:0]), .alu_sum(sum[12:0]), .valid(valid), .pc(pc), .pc_plus4(pc_plus4),
      .pc_next(i_addr));

  wire [31:0] op_a = a_is_zero ? 32'd0 : a_is_pc ? {19'd0, pc, 2'b00} : ra;
  wire [31:0] op_b = alu_reg ? rb : imm;
  turtle_alu u_alu (
      .a(op_a), .b(op_b), .sub(sub), .use_f3(alu_op), .f3(f3), .sum(sum), .eq(eq), .lt(lt),
      .ltu(ltu), .y(alu_y));

  turtle_shift u_shift (
      .a(ra), .n(is_mul ? mul_step : op_b[4:0]), .left(is_mul | ~f3[2]), .arith(sra), .y(shift_y));

  turtle_mul u_mul (
      .clk(clk), .rst_n(rst_n), .en(active & is_mul), .shifted(shift_y), .b(rb), .step(mul_step),
      .last(mul_last), .product(product));

  turtle_lsu u_lsu (
      .at(sum[1:0]), .f3(f3), .store_in(rb), .load_in(d_rdata), .be(d_be), .store_out(d_wdata),
      .load_out(load_out));

  wire [31:0] result = is_load            ? load_out
                     : (is_jal | is_jalr) ? {19'd0, pc_plus4, 2'b00}
                     : is_mul             ? product
                     : is_shift           ? shift_y
                     :                      alu_y;
  turtle_regs u_regs (
      .clk(clk), .we(done & writes_rd), .rd(rd), .wdata(result), .rs1(rs1), .rs2(rs2), .a(ra),
      .b(rb));

  assign d_req    = active & ((is_load & ~phase2) | is_store);
  assign d_we     = is_store;
  assign d_phase2 = active & is_load & phase2;
  assign d_addr   = sum;

  always @(posedge clk)
    if (!rst_n) begin
      phase2 <= 1'b0;
      halted <= 1'b0;
    end else begin
      phase2 <= active & is_load & (~phase2 | d_wait);
      halted <= halted | (valid & is_halt);
    end
endmodule
