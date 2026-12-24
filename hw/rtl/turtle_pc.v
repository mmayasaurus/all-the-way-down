// Program counter. Decides which instruction is next.
//
// The SRAM registers its address on the clock edge, so the *next* pc goes straight to the memory and
// the instruction is waiting for us in the following cycle. While an instruction is stalled we simply
// ask for the same address again, which means there is no need for an instruction-hold register.
module turtle_pc (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        run,        // low while the boot loader owns the memory
    input  wire        done,       // the current instruction finishes this cycle
    input  wire        take,       // jump or taken branch
    input  wire        is_jalr,
    input  wire [12:0] imm,
    input  wire [12:0] alu_sum,    // rs1 + imm, for jalr
    output reg         valid,      // an instruction is present this cycle
    output reg  [12:2] pc,
    output wire [12:2] pc_plus4,
    output wire [12:2] pc_next
);
  assign pc_plus4 = pc + 11'd1;
  wire [12:2] target = is_jalr ? alu_sum[12:2] : pc + imm[12:2];

  assign pc_next = !valid ? pc
                 : !done  ? pc
                 : take   ? target
                 :          pc_plus4;

  always @(posedge clk)
    if (!rst_n || !run) begin
      valid <= 1'b0;
      pc    <= 11'd0;
    end else begin
      valid <= 1'b1;
      pc    <= pc_next;
    end
endmodule
