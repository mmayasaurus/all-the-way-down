// Verilator test bench: plays the part of the cartridge, the screen and the player's thumbs.
//   sim program.bin [--cycles N] [--trace out.bin] [--screen out.ppm] [--keys file] [--ram out.bin]
// The trace is one 16-bit word per clock with every output pin, for comparing against the browser's
// gate-level simulation of the finished layout.
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include "Vturtle.h"
#include "Vturtle___024root.h"
#include "verilated.h"

struct Flash {                       // SPI flash, read command 0x03 only
  std::vector<uint8_t> data; uint32_t in = 0; int n = 0; bool sck = false; int out = 0;
  int step(bool cs_n, bool s, bool mosi) {
    if (cs_n) { n = 0; sck = s; return out; }
    if (s && !sck) { if (n < 32) in = in << 1 | mosi; n++; }
    if (!s && sck && n >= 32) {
      uint32_t bit = (in & 0xffffff) * 8 + (n - 32), byte = bit >> 3;
      out = byte < data.size() ? data[byte] >> (7 - (bit & 7)) & 1 : 0;
    }
    sck = s; return out;
  }
};
struct Lcd {
  uint8_t px[128][128] = {}; uint16_t pal[16]; uint8_t p[3] = {}; int np = 0, col = 0, row = 0; long drawn = 0;
  Lcd() {
    static const uint16_t d[16] = {0x112,0x235,0x625,0x374,0x853,0x655,0xbbb,0xfff,0xe35,0xf92,0xfe4,0x5d4,0x3af,0x76a,0xf8a,0xfca};
    memcpy(pal, d, sizeof d);
  }
  void step(int op, uint8_t d) {
    if (op == 3) { p[np] = d; np = (np + 1) % 3; col = row = 0; if (np == 0 && p[2] == 0) pal[p[0] >> 4] = (p[0] & 15) << 8 | p[1]; return; }
    np = 0; if (!op) return;
    uint8_t x = p[0] + col, y = p[1] + row;
    if (op == 1 && x < 128 && y < 128) { px[y][x] = d & 15; drawn++; }
    if (++col == p[2]) { col = 0; row++; }
  }
};
static std::vector<uint8_t> slurp(const char* f) {
  std::vector<uint8_t> v; FILE* h = fopen(f, "rb"); if (!h) { fprintf(stderr, "cannot open %s\n", f); exit(2); }
  int c; while ((c = fgetc(h)) != EOF) v.push_back(c); fclose(h); return v;
}
int main(int argc, char** argv) {
  VerilatedContext ctx; Vturtle top{&ctx}; Flash flash; static Lcd lcd;
  long cycles = 2000000; std::string trace, screen, ram; std::vector<std::pair<long, int>> keys;
  auto prog = slurp(argv[1]); while (prog.size() & 3) prog.push_back(0);
  for (int i = 2; i + 1 < argc; i += 2) {
    std::string a = argv[i];
    if (a == "--cycles") cycles = atol(argv[i + 1]);
    if (a == "--trace") trace = argv[i + 1];
    if (a == "--screen") screen = argv[i + 1];
    if (a == "--ram") ram = argv[i + 1];
    if (a == "--keys") { FILE* k = fopen(argv[i + 1], "r"); long c; int v; while (k && fscanf(k, "%ld %d", &c, &v) == 2) keys.push_back({c, v}); if (k) fclose(k); }
  }
  uint32_t words = prog.size() / 4; for (int i = 0; i < 4; i++) flash.data.push_back(words >> 8 * i);
  flash.data.insert(flash.data.end(), prog.begin(), prog.end());
  FILE* tf = trace.empty() ? nullptr : fopen(trace.c_str(), "wb");
  size_t k = 0; long c = 0, halted_at = -1;
  top.rst_n = 0; top.key = 0; top.cart_miso = 0;
  for (; c < cycles; c++) {
    if (c == 8) top.rst_n = 1;
    while (k < keys.size() && keys[k].first <= c) top.key = keys[k++].second;
    top.clk = 0; top.eval();
    uint16_t pins = top.lcd_op | top.lcd_d << 2 | top.audio << 10 | top.cart_cs_n << 12 | top.cart_sck << 13 | top.cart_mosi << 14 | top.halted << 15;
    uint8_t rec[3] = {uint8_t(pins), uint8_t(pins >> 8), uint8_t(top.heart)}; if (tf) fwrite(rec, 3, 1, tf);      // all 17 outputs
    lcd.step(top.lcd_op, top.lcd_d);
    top.cart_miso = flash.step(top.cart_cs_n, top.cart_sck, top.cart_mosi);
    if (top.halted && halted_at < 0) { halted_at = c; if (!tf) break; }
    top.eval(); top.clk = 1; top.eval();
  }
  if (tf) fclose(tf);
  if (!screen.empty()) {
    FILE* f = fopen(screen.c_str(), "wb"); fprintf(f, "P6 128 128 255\n");
    for (auto& r : lcd.px) for (uint8_t v : r) { uint16_t q = lcd.pal[v]; uint8_t o[3] = {uint8_t((q >> 8) * 17), uint8_t((q >> 4 & 15) * 17), uint8_t((q & 15) * 17)}; fwrite(o, 1, 3, f); }
    fclose(f);
  }
  auto* r = top.rootp;
  if (!ram.empty()) {
    FILE* f = fopen(ram.c_str(), "wb");
    for (int i = 0; i < 512; i++) { uint32_t v = r->turtle__DOT__u_ram__DOT__bank0__DOT__mem[i]; fwrite(&v, 4, 1, f); }
    for (int i = 0; i < 512; i++) { uint32_t v = r->turtle__DOT__u_ram__DOT__bank1__DOT__mem[i]; fwrite(&v, 4, 1, f); }
    for (int i = 0; i < 512; i++) { uint32_t v = r->turtle__DOT__u_ram__DOT__bank2__DOT__mem[i]; fwrite(&v, 4, 1, f); }
    for (int i = 0; i < 512; i++) { uint32_t v = r->turtle__DOT__u_ram__DOT__bank3__DOT__mem[i]; fwrite(&v, 4, 1, f); }
    fclose(f);
  }
  printf("cycles=%ld halted=%ld gp=%u pixels=%ld\n", c, halted_at, r->turtle__DOT__u_core__DOT__u_regs__DOT__x3, lcd.drawn);
  return 0;
}
