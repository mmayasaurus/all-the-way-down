// The source design against the finished layout, clock by clock.
//   node scripts/trace.ts write [clocks]    compile every game, invent some button presses
//   sh hw/tb/trace.sh [clocks]              run them on the Verilog source (Verilator)
//   node scripts/trace.ts check             run them on the layout's gates and compare every pin, every clock
//   node scripts/trace.ts golden            keep a short fingerprint of the source's traces for tests/chip.test.ts
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';

const dir = 'hw/tmp/trace',
  games = readdirSync('src/games')
    .filter((f) => f.endsWith('.c'))
    .map((f) => f.slice(0, -2));
const clocks = Number(process.argv[3]) || 3_000_000;

function write() {
  let s = 7;
  const rnd = (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >> 8) % n;
  };
  for (const g of games) {
    writeFileSync(`${dir}/${g}.bin`, compile(readFileSync(`src/games/${g}.c`, 'utf8')).bytes);
    let c = 200_000,
      out = '';
    while (c < clocks) {
      out += `${c} ${rnd(3) ? 1 << rnd(6) : 0}\n`;
      c += 20_000 + rnd(200_000);
    }
    writeFileSync(`${dir}/${g}.keys`, out);
  }
  process.stdout.write(`${games.join(' ')}: ${clocks} clocks each\n`);
}

async function check() {
  const chip = JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip;
  const light = chip.ports.heart.nets[0];
  let total = 0,
    bad = 0;
  for (const g of games) {
    const sim = await GateSim.create(chip),
      cart = Cartridge.fromProgram(new Uint8Array(readFileSync(`${dir}/${g}.bin`)));
    const keys = readFileSync(`${dir}/${g}.keys`, 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split(' ').map(Number));
    let c = 0,
      k = 0,
      first = -1,
      was = 0,
      beats = 0,
      left: Buffer = Buffer.alloc(0);
    for await (const part of createReadStream(`${dir}/${g}.trace`, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
      const b = left.length ? Buffer.concat([left, part]) : part,
        n = Math.floor(b.length / 3);
      for (let i = 0; i < n; i++, c++) {
        if (c === 8) sim.nets[sim.rstNet] = 1;
        while (k < keys.length && keys[k][0] <= c) {
          const v = keys[k++][1];
          sim.keyNets.forEach((net, bit) => {
            sim.nets[net] = (v >> bit) & 1;
          });
        }
        // The heartbeat light is not among the pins that a tick returns, so let every wire settle and look at it.
        sim.settle();
        const heart = sim.nets[light],
          p = sim.step(),
          all = p | (heart << 16),
          want = b[i * 3] | (b[i * 3 + 1] << 8) | (b[i * 3 + 2] << 16);
        beats += +(heart !== was);
        was = heart;
        // While reset is held the source's pins hold whatever the simulator started them with.
        if (all !== want && c >= 8 && first < 0) {
          first = c;
          process.stdout.write(
            `${g}: clock ${c} gates ${all.toString(2).padStart(17, '0')} source ${want.toString(2).padStart(17, '0')}\n`,
          );
        }
        sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
      }
      left = b.subarray(n * 3);
    }
    const ram = readFileSync(`${dir}/${g}.ram`),
      same = Buffer.compare(ram, Buffer.from(sim.ram)) === 0;
    total += c;
    if (first >= 0 || !same || !c) bad++;
    process.stdout.write(
      `${g.padEnd(11)} ${c} clocks, ${beats} heartbeats, pins ${first < 0 ? 'identical' : `differ from ${first}`}, memory at the end ${same ? 'identical' : 'DIFFERENT'}\n`,
    );
  }
  process.stdout.write(`${total} clocks compared, ${bad} of ${games.length} games differ\n`);
  process.exitCode = bad ? 1 : 0;
}
/** Programs, button presses and a hash of the pins over each stretch of 50,000 clocks. */
function golden() {
  const step = 50_000,
    out = games.map((g) => {
      const t = readFileSync(`${dir}/${g}.trace`),
        hashes: string[] = [];
      for (let c = 0; c < 600_000; c += step)
        hashes.push(
          createHash('sha256')
            .update(t.subarray(Math.max(c, 8) * 3, (c + step) * 3))
            .digest('hex')
            .slice(0, 16),
        );
      return {
        game: g,
        program: readFileSync(`${dir}/${g}.bin`).toString('base64'),
        keys: readFileSync(`${dir}/${g}.keys`, 'utf8')
          .trim()
          .split('\n')
          .map((l) => l.split(' ').map(Number))
          .filter(([c]) => c < 600_000),
        hashes,
      };
    });
  writeFileSync('tests/source-traces.json', `${JSON.stringify({ step, games: out })}\n`);
}
if (process.argv[2] === 'write') write();
else if (process.argv[2] === 'golden') golden();
else await check();
