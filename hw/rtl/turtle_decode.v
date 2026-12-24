// Instruction decoder: 32 bits in, control wires and an immediate out. RV32E plus MUL.
module turtle_decode (
    input  wire [31:0] ins,
    output wire [3:0]  rd,
    output wire [3:0]  rs1,
    output wire [3:0]  rs2,
    output wire [2:0]  f3,
    output wire        is_load,
    output wire        is_store,
    output wire        is_branch,
    output wire        is_jal,
    output wire        is_jalr,
    output wire        is_mul,
    output wire        is_halt,     // ebreak / ecall: stop the machine
    output wire        is_shift,
    output wire        alu_reg,     // second operand is rs2 rather than the immediate
    output wire        alu_op,      // the instruction uses f3 as an ALU operation
    output wire        sub,
    output wire        sra,
    output wire        a_is_pc,
    output wire        a_is_zero,
    output wire        writes_rd,
    output reg  [31:0] imm
);
  wire [4:0] op = ins[6:2];
  assign rd  = ins[10:7];
  assign rs1 = ins[18:15];
  assign rs2 = ins[23:20];
  assign f3  = ins[14:12];

  localparam LOAD = 5'b00000, OPIMM = 5'b00100, AUIPC = 5'b00101, STORE = 5'b01000,
             OP   = 5'b01100, LUI   = 5'b01101, BRANCH = 5'b11000, JALR = 5'b11001,
             JAL  = 5'b11011, SYSTEM = 5'b11100;

  wire is_op    = op == OP;
  wire is_opimm = op == OPIMM;
  wire is_lui   = op == LUI;
  wire is_auipc = op == AUIPC;

  assign is_load   = op == LOAD;
  assign is_store  = op == STORE;
  assign is_branch = op == BRANCH;
  assign is_jal    = op == JAL;
  assign is_jalr   = op == JALR;
  assign is_halt   = op == SYSTEM;
  assign is_mul    = is_op & ins[25];

  assign alu_reg   = is_op | is_branch;
  assign alu_op    = (is_op | is_opimm) & ~is_mul;
  assign is_shift  = alu_op & (f3[1:0] == 2'b01);
  assign sub       = is_branch | (is_op & ins[30]) | (alu_op & (f3[2:1] == 2'b01));  // slt too
  assign sra       = ins[30];
  assign a_is_pc   = is_auipc;
  assign a_is_zero = is_lui;
  assign writes_rd = is_op | is_opimm | is_lui | is_auipc | is_load | is_jal | is_jalr;

  always @* begin
    if (is_store)                imm = {{21{ins[31]}}, ins[30:25], ins[11:7]};
    else if (is_branch)          imm = {{20{ins[31]}}, ins[7], ins[30:25], ins[11:8], 1'b0};
    else if (is_lui | is_auipc)  imm = {ins[31:12], 12'd0};
    else if (is_jal)             imm = {{12{ins[31]}}, ins[19:12], ins[20], ins[30:21], 1'b0};
    else                         imm = {{21{ins[31]}}, ins[30:20]};
  end
endmodule
