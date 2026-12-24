// Hatchlings: lead every baby turtle to the sea. Don't tread on the queue.
// Arrows steer, A starts.

sprite HEAD = { ".b.77.b.", "bb3333bb", ".33aa33.", ".3aaaa3.", ".3aaaa3.", ".33aa33.", "bb3333bb", ".b....b." };
sprite BABY = { "........", "..b..b..", "...33...", "..3bb3..", "..3bb3..", "...33...", "..b..b..", "........" };
sprite EGG = { "........", "...77...", "..7777..", ".777767.", ".777767.", ".777667.", "..7666..", "........" };
sprite CRAB = { "8......8", "88.88.88", ".888888.", ".878878.", ".888888.", "..8888..", ".8.88.8.", "8......8" };
const int SAND = 15, W = 16, H = 15;
char bodyx[240], bodyy[240], grid[240];
int len, hx, hy, dx, dy, ex, ey, score, best, crabs;

void cell(int x, int y) {
  rect(x * 8, y * 8 + 8, 8, 8, SAND);
  if ((x * 7 + y * 5 & 7) == 3) dot(x * 8 + 3, y * 8 + 12, BROWN);
}
int free() {                                  // an empty square, chosen by chance
  int at;
  do at = random(W * H); while (grid[at]);
  return at;
}
void egg() { int a = free(); ex = a & 15; ey = a >> 4; grid[a] = 2; draw(ex * 8, ey * 8 + 8, 8, 8, EGG); }
void crab() { int a = free(); if (abs((a & 15) - hx) + abs((a >> 4) - hy) < 4) return; grid[a] = 3; crabs++; draw((a & 15) * 8, (a >> 4) * 8 + 8, 8, 8, CRAB); }
void bar() { rect(0, 0, 128, 8, NIGHT); text(2, 0, "HATCHLINGS", LIME); number(92, 0, score, WHITE); number(122, 0, best, SILVER); }
void begin() {
  for (int i = 0; i < 240; i++) grid[i] = 0;
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) cell(x, y);
  len = 3; hx = 8; hy = 7; dx = 1; dy = 0; score = 0; crabs = 0;
  for (int i = 0; i < len; i++) { bodyx[i] = hx - i; bodyy[i] = hy; grid[hy * 16 + hx - i] = 1; }
  bar(); egg();
}
int clear(int x, int y) { x &= 15; if (y < 0) y = H - 1; if (y >= H) y = 0; return !(grid[y * 16 + x] & 1); }
int main() {
  int playing = 0, old = 0;
  palette(BROWN, 0xc96); palette(GREEN, 0x275);
  begin();
  while (1) {
    for (int t = 0; t < (playing ? 9 - min(5, len >> 3) : 7); t++) {
      int k = keys(), go = k & ~old; old = k;
      if (!playing && k) { playing = 1; begin(); }
      if (playing) {
        if (go & LEFT && !dx) { dx = -1; dy = 0; break; }
        if (go & RIGHT && !dx) { dx = 1; dy = 0; break; }
        if (go & UP && !dy) { dy = -1; dx = 0; break; }
        if (go & DOWN && !dy) { dy = 1; dx = 0; break; }
      }
      wait(1);
    }
    if (!playing) {                           // steer itself: towards the egg, unless something is in the way
      int wx = ex > hx ? 1 : ex < hx ? -1 : 0, wy = ey > hy ? 1 : ey < hy ? -1 : 0;
      if (wx && wx != -dx && clear(hx + wx, hy)) { dx = wx; dy = 0; }
      else if (wy && wy != -dy && clear(hx, hy + wy)) { dy = wy; dx = 0; }
      else if (!clear(hx + dx, hy + dy)) { int s = dx; dx = dy; dy = s; if (!clear(hx + dx, hy + dy)) { dx = -dx; dy = -dy; } }
    }
    int nx = hx + dx & 15, ny = hy + dy;
    if (ny < 0) ny = H - 1;
    if (ny >= H) ny = 0;
    int what = grid[ny * 16 + nx];
    if (what & 1) {
      for (int i = 0; i < 24; i++) { noise(300 + i * 60); wait(1); }
      tone(1, 0);
      if (playing) {
        best = max(best, score);
        rect(24, 48, 80, 32, NIGHT); text(34, 54, "OH, TURTLE.", WHITE); number(62, 67, score, YELLOW); text(70, 67, "SAFE", YELLOW);
        wait(60); while (keys()) wait(1); int t = 0; while (!keys() && t++ < 400) wait(1);
        playing = keys() != 0;
      }
      begin(); continue;
    }
    int tx = bodyx[len - 1], ty = bodyy[len - 1];
    for (int i = len; i > 0; i--) { bodyx[i] = bodyx[i - 1]; bodyy[i] = bodyy[i - 1]; }
    if (what == 2) {
      len++; score++; bar(); if (playing) note(0, 0x50 + min(11, score & 15));
      grid[ny * 16 + nx] = 0;
      egg(); if (score % 3 == 0) crab();
    } else { grid[ty * 16 + tx] = 0; cell(tx, ty); }
    cell(hx, hy); draw(hx * 8, hy * 8 + 8, 8, 8, BABY);
    hx = nx; hy = ny; bodyx[0] = hx; bodyy[0] = hy; grid[hy * 16 + hx] = 1;
    cell(hx, hy); draw(hx * 8, hy * 8 + 8, 8, 8, HEAD);
    wait(1); tone(0, 0);
  }
}
