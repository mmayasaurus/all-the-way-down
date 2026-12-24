const R = ['zero', 'ra', 'sp', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10', 'x11', 'x12', 'x13', 'x14', 'x15'];
export const regName = (n: number): string => R[n & 15];

/** Machine word -> readable instruction, for any 32 bits (damaged chips fetch some strange ones). */
export function disasm(w: number, pc = 0): string {
  const op = (w >>> 2) & 31,
    rd = R[(w >>> 7) & 15],
    f3 = (w >>> 12) & 7,
    a = R[(w >>> 15) & 15],
    b = R[(w >>> 20) & 15],
    imm = w >> 20;
  const hex = (n: number) => `0x${(n >>> 0).toString(16)}`;
  switch (op) {
    case 0x04: {
      if (f3 === 1) return `slli ${rd}, ${a}, ${imm & 31}`;
      if (f3 === 5) return `${(w >>> 30) & 1 ? 'srai' : 'srli'} ${rd}, ${a}, ${imm & 31}`;
      if (f3 === 0 && a === 'zero') return w === 0x13 ? 'nop' : `li ${rd}, ${imm}`;
      if (f3 === 0 && imm === 0) return `mv ${rd}, ${a}`;
      return `${['addi', '', 'slti', 'sltiu', 'xori', '', 'ori', 'andi'][f3]} ${rd}, ${a}, ${imm}`;
    }
    case 0x0c: {
      if ((w >>> 25) & 1) return `mul ${rd}, ${a}, ${b}`;
      const n = ['add', 'sll', 'slt', 'sltu', 'xor', 'srl', 'or', 'and'][f3];
      return `${(w >>> 30) & 1 ? ({ add: 'sub', srl: 'sra' }[n] ?? n) : n} ${rd}, ${a}, ${b}`;
    }
    case 0x0d:
      return `lui ${rd}, ${hex(w >>> 12)}`;
    case 0x05:
      return `auipc ${rd}, ${hex(w >>> 12)}`;
    case 0x00:
      return `${['lb', 'lh', 'lw', 'lw?', 'lbu', 'lhu', 'lw?', 'lw?'][f3]} ${rd}, ${imm}(${a})`;
    case 0x08:
      return `${['sb', 'sh', 'sw', 'sw?', 'sb', 'sh', 'sw?', 'sw?'][f3]} ${b}, ${((w >> 25) << 5) | ((w >>> 7) & 31)}(${a})`;
    case 0x18: {
      const off = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
      return `${['beq', 'bne', 'beq?', 'bne?', 'blt', 'bge', 'bltu', 'bgeu'][f3]} ${a}, ${b}, ${hex(pc + off)}`;
    }
    case 0x1b: {
      const off = ((w >> 31) << 20) | (((w >>> 12) & 255) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1);
      return rd === 'zero' ? `j ${hex(pc + off)}` : `call ${hex(pc + off)}`;
    }
    case 0x19:
      return w === 0x8067 ? 'ret' : `jalr ${rd}, ${imm}(${a})`;
    case 0x1c:
      return 'halt';
    default:
      return `?? ${hex(w)}`;
  }
}
