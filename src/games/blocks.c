// Blocks: pack them tight. A full row disappears.
// Left and right move, up or A turns, down drops.

const int CELL = 6, X0 = 10, Y0 = 4, COLS = 10, ROWS = 20;
// Each piece is four cells in a 4 x 4 box, one hex digit per row.
const short SHAPE[28] = {
  0x00f0, 0x2222, 0x00f0, 0x2222,  0x0066, 0x0066, 0x0066, 0x0066,  0x0072, 0x0262, 0x0270, 0x0232,
  0x0036, 0x0462, 0x0036, 0x0462,  0x0063, 0x0264, 0x0063, 0x0264,  0x0071, 0x0226, 0x0470, 0x0322,  0x0074, 0x0622, 0x0170, 0x0223 };
const char INK[8] = { 0, SKY, YELLOW, PINK, LIME, RED, ORANGE, SLATE };
const char TUNE[32] = { 0x40, 0x44, 0x47, 0x44, 0x49, 0, 0x47, 0, 0x45, 0x44, 0x42, 0x44, 0x40, 0, 0, 0, 0x39, 0x40, 0x44, 0x40, 0x45, 0, 0x44, 0, 0x42, 0x40, 0x3b, 0x37, 0x39, 0, 0, 0 };
char well[200];
int piece, turn, px, py, next, score, rows, best;

void square(int x, int y, int c) {
  int sx = X0 + x * CELL, sy = Y0 + y * CELL;
  if (!c) { rect(sx, sy, CELL, CELL, NIGHT); return; }
  rect(sx, sy, CELL - 1, CELL - 1, INK[c]); rect(sx, sy, CELL - 2, 1, WHITE);
}
int bits(int p, int t) { return SHAPE[p * 4 + t] & 0xffff; }
void show(int c) {
  int b = bits(piece, turn);
  for (int i = 0; i < 16; i++) if (b >> i & 1 && py + (i >> 2) >= 0) square(px + (i & 3), py + (i >> 2), c);
}
int fits(int p, int t, int x, int y) {
  int b = bits(p, t);
  for (int i = 0; i < 16; i++) if (b >> i & 1) {
    int cx = x + (i & 3), cy = y + (i >> 2);
    if (cx < 0 || cx >= COLS || cy >= ROWS) return 0;
    if (cy >= 0 && well[cy * 10 + cx]) return 0;
  }
  return 1;
}
void panel() {
  rect(76, 0, 52, 128, NAVY);
  text(80, 6, "SCORE", SILVER); number(118, 16, score, WHITE);
  text(80, 32, "ROWS", SILVER); number(118, 42, rows, WHITE);
  text(80, 58, "BEST", SILVER); number(118, 68, best, WHITE);
  text(80, 86, "NEXT", SILVER);
  int b = bits(next, 0);
  for (int i = 0; i < 16; i++) if (b >> i & 1) { rect(84 + (i & 3) * 6, 98 + (i >> 2) * 6, 5, 5, INK[next + 1]); }
}
void begin() {
  cls(NAVY); rect(X0 - 2, 0, 64, 128, SLATE); rect(X0 - 1, 0, 62, Y0 + 121, NIGHT);
  for (int i = 0; i < 200; i++) well[i] = 0;
  score = rows = 0; next = random(7);
}
void settle() {
  int b = bits(piece, turn), got = 0;
  for (int i = 0; i < 16; i++) if (b >> i & 1 && py + (i >> 2) >= 0) well[(py + (i >> 2)) * 10 + px + (i & 3)] = piece + 1;
  for (int y = 0; y < ROWS; y++) {
    int full = 1;
    for (int x = 0; x < COLS; x++) if (!well[y * 10 + x]) { full = 0; break; }
    if (!full) continue;
    got++;
    rect(X0, Y0 + y * CELL, 60, CELL, WHITE); tone(1, 300 - got * 40); wait(5);
    for (int i = y * 10 + 9; i >= 10; i--) well[i] = well[i - 10];
    for (int i = 0; i < 10; i++) well[i] = 0;
    for (int yy = 0; yy <= y; yy++) for (int x = 0; x < COLS; x++) square(x, yy, well[yy * 10 + x]);
  }
  tone(1, 0);
  if (got) { rows += got; score += got * got * 10; }
}
// How good would this landing be? Low is good; holes are bad.
int judge(int t, int x) {
  int y = -2; if (!fits(piece, t, x, y)) return -9999;
  while (fits(piece, t, x, y + 1)) y++;
  int b = bits(piece, t), s = y * 6;
  for (int i = 0; i < 16; i++) if (b >> i & 1) {
    int cx = x + (i & 3), cy = y + (i >> 2) + 1;
    s += cy;
    if (!(b >> i + 4 & 1) && cy < ROWS && cy >= 0 && !well[cy * 10 + cx]) s -= 22;
    if (cx == 0 || cx == 9) s += 3;
  }
  return s;
}
int main() {
  int playing = 0, old = 0, t = 0;
  begin();
  while (1) {
    piece = next; next = random(7); turn = 0; px = 3; py = -1; panel();
    int aimx = 3, aimt = 0;
    if (!playing) {
      int top = -9999;
      for (int r = 0; r < 4; r++) for (int x = -2; x < 9; x++) { int s = judge(r, x); if (s > top) { top = s; aimx = x; aimt = r; } if (keys()) break; }
    }
    if (!fits(piece, 0, px, py)) {
      for (int y = ROWS - 1; y >= 0; y--) { for (int x = 0; x < COLS; x++) square(x, y, 7); noise(200 + y * 60); wait(2); }
      tone(1, 0); tone(0, 0); best = max(best, score); panel();
      if (playing) { text(16, 58, "ALL FULL", WHITE); wait(60); int w = 0; while (!keys() && w++ < 400) wait(1); playing = keys() != 0; }
      begin(); continue;
    }
    show(piece + 1);
    int fall = 0;
    while (1) {
      int k = keys(), go = k & ~old;
      if (!playing && k) { playing = 1; begin(); panel(); piece = random(7); turn = 0; px = 3; py = -1; k = go = 0; old = 255; show(piece + 1); while (keys()) wait(1); }
      old = k; t++;
      if (!playing) { go = 0; if (!(t & 3)) go = turn != aimt ? UP : px < aimx ? RIGHT : px > aimx ? LEFT : 0; if (!go && turn == aimt && px == aimx) k = DOWN; }
      int x = px, r = turn;
      if (go & LEFT || k & LEFT && (t & 7) == 7) x--;
      if (go & RIGHT || k & RIGHT && (t & 7) == 7) x++;
      if (go & (UP | A)) r = turn + 1 & 3;
      if (go & B) r = turn - 1 & 3;
      if ((x != px || r != turn) && fits(piece, r, x, py)) { show(0); px = x; turn = r; show(piece + 1); if (playing) tone(1, 900); }
      fall += k & DOWN ? 10 : 1;
      if (fall >= max(4, 32 - (rows >> 1))) {
        fall = 0;
        if (!fits(piece, turn, px, py + 1)) break;
        show(0); py++; show(piece + 1);
      }
      if (playing) note(0, t & 4 ? 0 : TUNE[t >> 3 & 31]); else tone(0, 0);
      wait(1); tone(1, 0);
    }
    if (playing) { noise(700); wait(2); tone(1, 0); }
    settle();
  }
}
