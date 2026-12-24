// Environment that lets the official riscv-tests run on a bare Turtle chip: no CSRs, no traps.
// Result: x3 (gp) holds the failing test number, or 1 for "all passed", then EBREAK stops the clock.
#ifndef _TURTLE_RISCV_TEST_H
#define _TURTLE_RISCV_TEST_H
#define RVTEST_RV64U
#define RVTEST_RV32U
#define TESTNUM gp
#define RVTEST_CODE_BEGIN .section .text.init; .globl _start; _start: li gp, 0;
#define RVTEST_CODE_END ebreak;
#define RVTEST_PASS li gp, 1; ebreak;
#define RVTEST_FAIL ebreak;
#define EXTRA_DATA
#define RVTEST_DATA_BEGIN .align 4;
#define RVTEST_DATA_END .align 4;
#endif
