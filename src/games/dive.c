// Dive: how far down can a turtle go?
// Left and right steer, down swims faster. Mind the jellyfish and the rock.
// It plays by itself until you press something.

sprite TURTLE1 = {
  "bb....3333....bb", ".bb..353353..bb.", "..bb35333353bb..", "...b33533533b...",
  "....53355335....", "...3355335533...", "...3533333353...", "...5333aa3335...",
  "...3533333353...", "...3355335533...", "..bb53355335bb..", ".bbb33533533bbb.",
  "bbb..335533..bbb", "bb.....bb.....bb", "......b77b......", "......bbbb......" };
sprite TURTLE2 = {
  "......3333......", ".....353353.....", "....35333353....", "..bb33533533bb..",
  ".bbb53355335bbb.", "...3355335533...", "...3533333353...", "...5333aa3335...",
  "...3533333353...", ".bb3355335533bb.", "bbbb53355335bbbb", "bb..33533533..bb",
  ".....335533.....", ".......bb.......", "......b77b......", "......bbbb......" };
sprite JELLY1 = { "..eeee..", ".ef77fe.", "eefffeee", "eeeeeeee", ".e.ee.e.", ".e.e..e.", "..e.e.e.", ".e..e..." };
sprite JELLY2 = { ".eeeeee.", "eef77fee", "eefffeee", ".eeeeee.", "..e..e..", ".e.ee...", ".e...e..", "..e...e." };
sprite STAR = { "...aa...", "...aa...", "aaa99aaa", ".a9999a.", "..a99a..", ".aa..aa.", ".a....a.", "........" };

const int WATER = 1, ROCK = 4, EDGE = 9, TOP = 10, MANY = 5;
const short SEA[12] = { 0x3bc, 0x2ac, 0x29b, 0x18a, 0x179, 0x168, 0x157, 0x146, 0x135, 0x124, 0x113, 0x102 };
const char TUNE[32] = { 0x39, 0, 0x44, 0, 0x47, 0, 0x44, 0, 0x35, 0, 0x40, 0, 0x44, 0, 0x40, 0,
                        0x30, 0, 0x37, 0, 0x40, 0, 0x37, 0, 0x32, 0, 0x37, 0, 0x3b, 0, 0x37, 0 };

char left[18], right[18];           // how far the rock sticks out, for each strip of 8 lines
int slide;                          // how far the strips have moved up, 0 to 7
int ox[MANY], oy[MANY], kind[MANY]; // jellyfish and stars
int x, depth, stars, lives, hurt, best, playing, tick, buzz, gap;

void bar() {
  rect(0, 0, 128, TOP, NIGHT);
  if (!playing) { text(27, 1, "PRESS A TO DIVE", WHITE); return; }
  number(26, 1, depth >> 3, WHITE); letter(33, 1, 'M', SILVER);
  draw(52, 1, 8, 8, STAR); number(72, 1, stars, YELLOW);
  for (int i = 0; i < lives; i++) stamp(100 + i * 9, 1, 8, 8, HEART, RED);
}
const int HEART[2] = { 0x7effff66, 0x00183c7e };

// Paint the part of one line of rock that differs from the line above it.
void side(int was, int now, int y, int h, int mirror) {
  if (was == now) return;
  int lo = min(was, now) - 2, hi = max(was, now);
  if (lo < 0) lo = 0;
  if (mirror) {
    if (now - 2 > lo) rect(128 - now + 2, y, now - 2 - lo, h, ROCK);
    rect(128 - now, y, 2, h, EDGE);
    if (hi > now) rect(128 - hi, y, hi - now, h, WATER);
  } else {
    if (now - 2 > lo) rect(lo, y, now - 2 - lo, h, ROCK);
    rect(now - 2, y, 2, h, EDGE);
    if (hi > now) rect(now, y, hi - now, h, WATER);
  }
}
void strip(int i) {
  int y = i * 8 + TOP;
  rect(0, y, 128, 8, WATER);
  rect(0, y, left[i], 8, ROCK); rect(left[i] - 2, y, 2, 8, EDGE);
  rect(128 - right[i], y, right[i], 8, ROCK); rect(128 - right[i], y, 2, 8, EDGE);
}
int wander(int w) {
  int r = random(8);
  if (r < 2) w -= 4; else if (r < 4) w += 4;
  int most = 14 + min(depth >> 7, 20);
  return max(4, min(most, w));
}
void scroll(int v) {
  for (int i = 1; i < 16; i++) {
    int y = i * 8 + TOP - slide - v;
    if (y >= TOP) { side(left[i - 1], left[i], y, v, 0); side(right[i - 1], right[i], y, v, 1); }
  }
  slide += v;
  if (slide >= 8) {
    slide -= 8;
    for (int i = 0; i < 16; i++) { left[i] = left[i + 1]; right[i] = right[i + 1]; }
    left[16] = wander(left[15]); right[16] = wander(right[15]);
  }
}
void place(int i) {
  int l = left[15] + 2, r = 118 - right[15];
  ox[i] = l + random(max(1, r - l)); oy[i] = 120; kind[i] = random(5) < 3;
}
void begin() {
  slide = 0; depth = 0; stars = 0; lives = 3; hurt = 0; x = 56; tick = 0; buzz = 0; gap = 40;
  for (int i = 0; i < 18; i++) left[i] = right[i] = 6;
  palette(WATER, SEA[0]);
  for (int i = 0; i < 15; i++) strip(i);
  for (int i = 0; i < MANY; i++) { oy[i] = -20; }
  bar();
}

// The turtle's own idea of where to go, for when nobody is steering.
int think() {
  int row = 7, want = (left[row] + 128 - right[row] >> 1) - 8;
  for (int i = 0; i < MANY; i++) if (oy[i] > 30 && oy[i] < 92) {
    int d = ox[i] - x - 4;
    if (kind[i]) { if (abs(d) < 19) want = d > 0 ? x - 16 : x + 16; }
    else if (oy[i] < 74) want = ox[i] - 4;
  }
  return want < x - 1 ? LEFT : want > x + 1 ? RIGHT : 0;
}
void crash() {
  lives--; hurt = 45; buzz = 14; noise(900); bar();
}

int main() {
  palette(PINK, 0xf7b); palette(BROWN, 0x634); palette(GREEN, 0x175); palette(GREY, 0x4c8);
  begin();
  while (1) {
    int k = keys();
    if (!playing && k) { playing = 1; begin(); }
    if (!playing) k = think();
    int v = 1 + (depth > 400) + (depth > 2400) + (k >> 3 & 1), old = x;
    if (k & LEFT) x -= 2;
    if (k & RIGHT) x += 2;
    x = max(2, min(110, x));

    rect(old, 34, 16, 16, WATER);
    for (int r = 2; r < 6; r++) {                 // put back any rock that was behind it
      int y = r * 8 + TOP - slide;
      if (old < left[r]) { rect(0, y, left[r], 8, ROCK); rect(left[r] - 2, y, 2, 8, EDGE); }
      if (old + 16 > 128 - right[r]) { rect(128 - right[r], y, right[r], 8, ROCK); rect(128 - right[r], y, 2, 8, EDGE); }
    }
    for (int i = 0; i < MANY; i++) if (oy[i] > TOP - 8) {
      int y = max(oy[i], TOP);
      rect(ox[i], y, 8, oy[i] + 8 - y, WATER);
    }
    scroll(v); gap -= v;
    int touch = 0;
    for (int i = 0; i < MANY; i++) {
      oy[i] -= v;
      if (oy[i] < TOP) { if (gap <= 0) { place(i); gap = 25 + random(18); } continue; }
      if (oy[i] < 118) draw(ox[i], oy[i], 8, 8, kind[i] ? tick & 8 ? JELLY1 : JELLY2 : STAR);
      int dx = ox[i] - x - 4, dy = oy[i] - 38;
      if (dx > -10 && dx < 10 && dy > -9 && dy < 11) {
        if (!kind[i]) { stars++; rect(ox[i], oy[i], 8, 8, WATER); oy[i] = TOP - 20; tone(1, 420); buzz = 5; bar(); }
        else touch = 1;
      }
    }
    for (int r = 3; r < 5; r++) if (x + 3 < left[r] || x + 13 > 128 - right[r]) { touch = 1; x += x < 56 ? 3 : -3; }
    if (hurt) hurt--; else if (touch) crash();
    if (!(hurt & 2)) draw(x, 34, 16, 16, tick & 8 ? TURTLE1 : TURTLE2);

    depth += v; tick++;
    if (playing && (depth & 15) < v) { rect(0, 1, 32, 8, NIGHT); number(26, 1, depth >> 3, WHITE); }
    if ((depth & 127) < v) palette(WATER, SEA[min(11, depth >> 8)]);
    if (buzz) { if (!--buzz) tone(1, 0); }
    if (playing) { if (tick & 4) tone(0, 0); else note(0, TUNE[tick >> 3 & 31]); }
    else tone(0, 0);
    if (!lives) {
      tone(0, 0); tone(1, 0);
      if (playing) {
        best = max(best, depth >> 3);
        rect(14, 50, 100, 44, NIGHT);
        text(29, 56, "THAT WAS DEEP.", WHITE); text(24, 68, "YOU", SILVER); number(62, 68, depth >> 3, YELLOW); text(70, 68, "M", YELLOW);
        text(24, 80, "BEST", SILVER); number(62, 80, best, LIME); text(70, 80, "M", LIME);
        wait(50); while (keys()) wait(1); int t = 0; while (!keys() && t++ < 400) wait(1);
        playing = keys() != 0;
      }
      begin();
    }
    wait(2);
  }
}
