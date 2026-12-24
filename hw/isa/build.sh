#!/bin/sh
# Builds the official RISC-V user-level tests for Turtle (RV32E + MUL). Needs riscv64-unknown-elf-gcc.
# Tests come from github.com/riscv-software-src/riscv-tests at the commit below.
set -e
cd "$(dirname "$0")"
PIN=d11abcf43810c3f3abcb3e033d4b7de165cd07e7
[ -d riscv-tests ] || git clone -q https://github.com/riscv-software-src/riscv-tests.git
git -C riscv-tests checkout -q "$PIN" 2>/dev/null || true
ok=0; bad=""
for f in riscv-tests/isa/rv32ui/*.S riscv-tests/isa/rv32um/mul.S; do
  n=$(basename "$f" .S)
  case $n in fence_i|ma_data) continue ;; esac     # self-modifying code, misaligned access: not supported
  if riscv64-unknown-elf-gcc -march=rv32em -mabi=ilp32e -nostdlib -nostartfiles -static -Ienv \
      -Iriscv-tests/isa/macros/scalar -Tenv/link.ld "$f" -o /tmp/$n.elf 2>/tmp/$n.err; then
    riscv64-unknown-elf-objcopy -O binary /tmp/$n.elf bin/$n.bin; ok=$((ok+1))
  else bad="$bad $n"; head -3 /tmp/$n.err; fi
done
echo "built $ok tests; failed to build:$bad"
