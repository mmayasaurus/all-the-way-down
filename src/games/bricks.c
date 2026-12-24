// Bricks: knock down the wall. Left and right move the bat, A serves.

const char INK[6] = { RED, ORANGE, YELLOW, LIME, SKY, PINK };
char wall[48];
int bat, bx, by, vx, vy, left, lives, score, best, level;     // ball positions are in 16ths of a dot

void bar() {
  rect(0, 0, 128, 9, NIGHT);
  number(28, 1, score, WHITE); text(52, 1, "LEVEL", SILVER); number(82, 1, level, WHITE);
  for (int i = 0; i < lives; i++) rect(100 + i * 8, 3, 5, 4, WHITE);
}
void brick(int i, int on) { rect((i & 7) * 16, 14 + (i >> 3) * 7, 15, 6, on ? INK[i >> 3] : NAVY); if (on) rect((i & 7) * 16, 14 + (i >> 3) * 7, 15, 1, WHITE); }
void serve() { bx = (bat + 10) * 16; by = 112 * 16; vx = random(2) ? 20 : -20; vy = -25 - level * 2; }
void lay() {
  rect(0, 9, 128, 119, NAVY); left = 48;
  for (int i = 0; i < 48; i++) { wall[i] = 1; brick(i, 1); }
}
void begin() { lives = 3; score = 0; level = 1; bat = 54; lay(); serve(); bar(); }
int main() {
  int playing = 0, buzz = 0, held = 0;
  begin();
  while (1) {
    int k = keys(), was = bat;
    if (!playing && k) { playing = 1; begin(); held = 1; }
    if (!playing) { int want = (bx >> 4) - 10 + (vx > 0 ? 3 : -3); k = want < bat - 1 ? LEFT : want > bat + 1 ? RIGHT : 0; }
    if (k & LEFT) bat -= 3;
    if (k & RIGHT) bat += 3;
    bat = max(0, min(108, bat));
    if (bat != was) { if (bat > was) rect(was, 118, bat - was, 4, NAVY); else rect(bat + 20, 118, was - bat, 4, NAVY); }
    rect(bat, 118, 20, 4, WHITE); rect(bat, 118, 4, 4, SKY); rect(bat + 16, 118, 4, 4, SKY);
    int ox = bx >> 4, oy = by >> 4;
    if (held) { bx = (bat + 10) * 16; by = 113 * 16; if (k & A) { held = 0; serve(); } }
    else {
      bx += vx;
      if (bx < 0) { bx = 0; vx = -vx; buzz = 2; tone(1, 700); }
      if (bx > 125 * 16) { bx = 125 * 16; vx = -vx; buzz = 2; tone(1, 700); }
      by += vy;
      int x = bx + 16 >> 4, y = by + 16 >> 4;
      if (y < 10) { by = 10 * 16; vy = -vy; }
      int row = y - 14;
      if (row >= 0 && row < 42) {
        int r = 0; while (row >= 7) { row -= 7; r++; }
        int i = r * 8 + (x >> 4);
        if (wall[i]) {
          wall[i] = 0; brick(i, 0); left--; score += 6 - r; vy = -vy; buzz = 3; if (playing) note(1, 0x50 + 2 * (5 - r)); bar();
          if (!left) { level++; lay(); bat = 54; held = 1; bar(); }
        }
      }
      if (y >= 116 && y < 121 && vy > 0 && x >= bat - 1 && x <= bat + 21) {
        vy = -vy; vx = (x - bat - 10) * 4 + (vx >> 2); buzz = 2; if (playing) tone(1, 1100);
        if (abs(vx) < 3) vx = 5;
      }
      if (y > 126) {
        lives--; if (playing) { noise(1500); wait(12); tone(1, 0); }
        held = playing; if (!playing) serve();
        if (!lives) {
          best = max(best, score);
          if (playing) { rect(29, 56, 70, 30, NIGHT); text(37, 61, "GAME OVER", WHITE); text(37, 73, "BEST", SILVER); number(83, 73, best, YELLOW); wait(60); int w = 0; while (!keys() && w++ < 400) wait(1); playing = keys() != 0; }
          begin(); held = playing;
        } else bar();
      }
    }
    rect(ox, oy, 3, 3, NAVY);
    int r = oy - 14; if (r > -3 && r < 42) for (int c = ox >> 4; c <= ox + 2 >> 4; c++) for (int q = 0; q < 6; q++) if (abs(q * 7 - r) < 7 && wall[q * 8 + c]) brick(q * 8 + c, 1);
    rect(bx >> 4, by >> 4, 3, 3, WHITE);
    if (buzz && !--buzz) tone(1, 0);
    wait(1);
  }
}
