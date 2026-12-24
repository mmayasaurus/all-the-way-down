// Life: every cell looks at its eight neighbours. Two or three, it lives on.
// Exactly three, a new one is born. Anything else, it dies. That is the whole game.
// A starts again, B builds a glider gun, up and down change the speed.

int now[128], next[128], gone[128];            // 64 x 64 cells, 32 to a word, two words to a row
int age, pace;

void paint(int i, int bits, int ink) {
  int x = (i & 1) << 6, y = i >> 1 << 1;
  while (bits) {
    if (!(bits & 255)) { x += 16; bits = __srl(bits, 8); continue; }
    if (bits & 1) { int n = 1; while (bits >> n & 1 && n < 16) n++; rect(x, y, n * 2, 2, ink); x += n * 2; bits = __srl(bits, n); }
    else { x += 2; bits = __srl(bits, 1); }
  }
}
void soup() { for (int i = 0; i < 128; i++) { now[i] = gone[i] = 0; } for (int i = 24; i < 104; i++) { int r = 0; for (int k = 0; k < 4; k++) r = r << 8 ^ random(32768) & random(32768) ^ random(4096); now[i] = r; } }
void set(int x, int y) { now[y * 2 + (x >> 5)] |= 1 << (x & 31); }
// The gun Bill Gosper found in 1970, as column and row pairs.
const char G[72] = { 1,5, 1,6, 2,5, 2,6, 11,5, 11,6, 11,7, 12,4, 12,8, 13,3, 13,9, 14,3, 14,9, 15,6, 16,4, 16,8, 17,5, 17,6, 17,7, 18,6,
    21,3, 21,4, 21,5, 22,3, 22,4, 22,5, 23,2, 23,6, 25,1, 25,2, 25,6, 25,7, 35,3, 35,4, 36,3, 36,4 };
void gun() {
  for (int i = 0; i < 128; i++) now[i] = gone[i] = 0;
  for (int i = 0; i < 72; i += 2) set(G[i] + 4, G[i + 1] + 8);
}
void redraw() { cls(NIGHT); for (int i = 0; i < 128; i++) paint(i, now[i], LIME); age = 0; }

// All 32 cells of a word are worked out at the same time, by adding up neighbours in columns of bits.
void step() {
  for (int i = 0; i < 128; i++) {
    int up = i - 2 & 127, dn = i + 2 & 127, o = i ^ 1;
    int a = now[up], b = now[i], c = now[dn], A2 = now[up ^ 1], B2 = now[o], C2 = now[dn ^ 1];
    int al = a << 1 | __srl(A2, 31), ar = __srl(a, 1) | A2 << 31;
    int bl = b << 1 | __srl(B2, 31), br = __srl(b, 1) | B2 << 31;
    int cl = c << 1 | __srl(C2, 31), cr = __srl(c, 1) | C2 << 31;
    int s1 = al ^ a ^ ar, k1 = al & a | ar & (al ^ a);
    int s2 = cl ^ c ^ cr, k2 = cl & c | cr & (cl ^ c);
    int s3 = bl ^ br, k3 = bl & br;
    int ones = s1 ^ s2 ^ s3, k4 = s1 & s2 | s3 & (s1 ^ s2);
    int t = k1 ^ k2 ^ k3, four = k1 & k2 | k3 & (k1 ^ k2);
    int twos = t ^ k4; four |= t & k4;
    next[i] = twos & ~four & (ones | b);
  }
}
int main() {
  int old = 0;
  pace = 2; palette(GREEN, 0x142); soup(); redraw();
  while (1) {
    int k = keys(), go = k & ~old; old = k;
    if (go & A) { soup(); redraw(); }
    if (go & B) { gun(); redraw(); }
    if (go & UP) pace = max(0, pace - 2);
    if (go & DOWN) pace = min(30, pace + 4);
    step();
    int busy = 0;
    for (int i = 0; i < 128; i++) {
      int was = now[i], is = next[i], died = was & ~is;
      if (gone[i] & ~is) paint(i, gone[i] & ~is, NIGHT);
      if (died) { paint(i, died, GREEN); busy++; }
      if (is & ~was) paint(i, is & ~was, LIME);
      gone[i] = died; now[i] = is;
    }
    if (++age > 700 || busy < 3) { wait(60); if (random(3)) soup(); else gun(); redraw(); }
    wait(pace);
  }
}
