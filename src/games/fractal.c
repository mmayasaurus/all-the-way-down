// Fractal: the Mandelbrot set, worked out one square at a time. Coarse first, then finer and finer.
// Arrows move, A goes in, B comes out. Watch the multiplier while this runs.

const int ONE = 4096;                          // numbers have twelve binary places
const short GRADE[14] = { 0x013, 0x026, 0x039, 0x15b, 0x38c, 0x6be, 0xadf, 0xfff, 0xfe9, 0xfc5, 0xf93, 0xe52, 0xb23, 0x613 };
int cx, cy, zoom;                              // the middle, and how many dots wide "one" is, as a shift

int count(int a, int b) {
  int x = a, y = b, n = 0;
  while (n < 40) {
    int xx = x * x >> 12, yy = y * y >> 12;
    if (xx + yy > 4 * ONE) return n;
    y = (x * y >> 11) + b; x = xx - yy + a; n++;
  }
  return -1;
}
int busy() { return keys(); }
int draw_at(int size, int first) {
  for (int y = 0; y < 128; y += size) for (int x = 0; x < 128; x += size) {
    if (!first && !(x & size) && !(y & size)) continue;            // already done, one size up
    int n = count(cx + ((x - 64) * ONE >> zoom), cy + ((y - 64) * ONE >> zoom));
    rect(x, y, size, size, n < 0 ? NIGHT : 1 + (n > 13 ? 13 - (n & 7) : n));
    if (keys()) return 0;
  }
  return 1;
}
int main() {
  const short TOUR[12] = { -2300, 0, -3050, 530, -5100, 0, 1180, 1500, -510, 2620, -6900, 60 };
  int idle = 0, stop = 0;
  for (int i = 0; i < 14; i++) palette(i + 1, GRADE[i]);
  palette(0, 0x001);
  cx = -2300; cy = 0; zoom = 5;
  while (1) {
    int done = 1;
    for (int size = 16; size >= 1 && done; size >>= 1) done = draw_at(size, size == 16);
    if (done) { int t = 0; while (!keys() && t++ < 420) wait(1); }
    int k = keys(), step = ONE * 16 >> zoom;
    if (k) {
      idle = 0;
      if (k & LEFT) cx -= step;
      if (k & RIGHT) cx += step;
      if (k & UP) cy -= step;
      if (k & DOWN) cy += step;
      if (k & A && zoom < 11) zoom++;
      if (k & B && zoom > 4) zoom--;
      int t = 0; while (keys() && t++ < 12) wait(1);
    } else {                                    // nobody there: go sightseeing
      if (++zoom > 9) { zoom = 5; stop = stop + 1; if (stop == 6) stop = 0; cx = -2300; cy = 0; }
      else { cx = TOUR[stop * 2]; cy = TOUR[stop * 2 + 1]; }
    }
  }
}
