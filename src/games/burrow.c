// Burrow: a maze, seen from inside. Find the golden door.
// Up and down walk, left and right turn, hold A for the map.
//
// There is no 3D hardware here, and no divider either. For each of the 32 columns the chip walks a ray
// through the maze square by square until it meets a wall, then draws that wall as tall as it is near.

const int TOP = 8, MID = 68, HALF = 60;
char maze[256], tall[256], colour[32], size[32];
short recip[176];
int px, py, face, level, began;

int wall(int x, int y) { return maze[(y >> 8) * 16 + (x >> 8)]; }

void dig() {
  char todo[64]; int n = 1;
  for (int i = 0; i < 256; i++) maze[i] = 1;
  int at = 17; maze[at] = 0; todo[0] = at;
  while (n) {                                  // wander until stuck, then back up
    at = todo[n - 1] & 255;
    int way = random(4), ok = 0;
    for (int i = 0; i < 4 && !ok; i++) {
      int d = way == 0 ? 1 : way == 1 ? -1 : way == 2 ? 16 : -16, to = at + d * 2, x = to & 15, y = to >> 4;
      if (x > 0 && x < 14 && y > 0 && y < 14 && maze[to]) { maze[at + d] = 0; maze[to] = 0; todo[n++] = to; ok = 1; }
      way = way + 1 & 3;
    }
    if (!ok) n--;
  }
  for (int i = 0; i < 8; i++) { int s = 17 + random(12) + (random(12) << 4); if ((s & 15) < 13 && s < 220 && (s & 1) != (s >> 4 & 1)) maze[s] = 0; }   // a few short cuts
  maze[13 * 16 + 14] = 2; maze[13 * 16 + 13] = 0;
  px = py = 384; face = maze[18] ? 64 : 0;
}

void look() {
  int c = cos(face), s = sin(face), rx = c * 32 + s * 21, ry = s * 32 - c * 21, sx = -(s * 21) >> 4, sy = c * 21 >> 4;
  for (int i = 0; i < 32; i++) {
    int dx = rx >> 5, dy = ry >> 5, at = (py >> 8) * 16 + (px >> 8), stepx, stepy, tx, ty, side;
    int ax = recip[abs(dx) >> 1], ay = recip[abs(dy) >> 1];
    if (dx < 0) { stepx = -1; tx = ax * (px & 255) >> 8; } else { stepx = 1; tx = ax * (256 - (px & 255)) >> 8; }
    if (dy < 0) { stepy = -16; ty = ay * (py & 255) >> 8; } else { stepy = 16; ty = ay * (256 - (py & 255)) >> 8; }
    do {
      if (tx < ty) { tx += ax; at += stepx; side = 0; } else { ty += ay; at += stepy; side = 1; }
    } while (!maze[at]);
    int far = side ? ty - ay : tx - ax, h = tall[min(255, far >> 4)];
    int ink = maze[at] == 2 ? YELLOW : (far < 700 ? 0 : far < 1500 ? 1 : 2) + (side ? 2 : 13);
    int x = i * 4, was = size[i];
    // Only touch the part of the column that is different from last time.
    if (ink != colour[i]) { rect(x, MID - h, 4, h * 2, ink); colour[i] = ink; }
    else if (h > was) { rect(x, MID - h, 4, h - was, ink); rect(x, MID + was, 4, h - was, ink); }
    if (h < was) { rect(x, MID - was, 4, was - h, SKY); rect(x, MID + h, 4, was - h, ORANGE); }
    size[i] = h;
    rx += sx; ry += sy;
  }
}
void fresh() { rect(0, TOP, 128, HALF, SKY); rect(0, MID, 128, HALF, ORANGE); for (int i = 0; i < 32; i++) { size[i] = 0; colour[i] = 0; } }
void map() {
  rect(18, 22, 92, 92, NIGHT);
  for (int i = 0; i < 256; i++) if (maze[i] && (i & 15) < 15 && i < 240) rect(20 + (i & 15) * 6, 24 + (i >> 4) * 6, 6, 6, maze[i] == 2 ? YELLOW : 3);
  while (keys() & A) { rect(20 + (px * 6 >> 8) - 1, 24 + (py * 6 >> 8) - 1, 3, 3, time() & 16 ? WHITE : RED); wait(1); }
  fresh();
}
void bar() { rect(0, 0, 128, TOP, NIGHT); text(2, 0, "BURROW", LIME); text(60, 0, "LEVEL", SILVER); number(92, 0, level, WHITE); }

int main() {
  int playing = 0, goal = 0, moving = 0;
  recip[0] = 32767;
  for (int i = 1; i < 176; i++) recip[i] = min(32767, 32768 / i);
  for (int i = 1; i < 256; i++) tall[i] = min(HALF, 880 / i);
  tall[0] = HALF;
  palette(13, 0xd74); palette(14, 0xa53); palette(15, 0x742); palette(2, 0xa53); palette(3, 0x843); palette(4, 0x532);
  palette(SKY, 0x135); palette(ORANGE, 0x242);
  level = 1; dig(); fresh(); bar();
  while (1) {
    int k = keys(), go = 0;
    if (!playing && k) { playing = 1; level = 1; dig(); fresh(); bar(); while (keys()) wait(1); k = 0; }
    if (playing) {
      if (k & A) map();
      if (k & LEFT) face -= 5;
      if (k & RIGHT) face += 5;
      go = k & UP ? 26 : k & DOWN ? -20 : 0;
    } else if (moving) { go = 32; moving -= 32; }
    else if (face != goal) face += (goal - face << 24 >> 24) > 0 ? 8 : -8;
    else {                                     // follow the right-hand wall, like anyone lost in a maze
      px = px & ~255 | 128; py = py & ~255 | 128;
      int turn = goal + 64;
      for (int i = 0; i < 4; i++) { if (!wall(px + cos(turn), py + sin(turn))) break; turn -= 64; }
      goal = turn & 255; face &= 255;
      if (face == goal) moving = 256;
    }
    face &= 255;
    if (go) {
      int mx = cos(face) * go >> 8, my = sin(face) * go >> 8, pad = playing ? 60 : 0;
      int hitx = wall(px + mx + (mx > 0 ? pad : -pad), py), hity = wall(px, py + my + (my > 0 ? pad : -pad));
      if (hitx == 2 || hity == 2) {
        level++; for (int i = 0; i < 24; i++) { note(0, 0x40 + (i & 7)); note(1, 0x50 + (i * 5 & 7)); rect(0, TOP + i * 5, 128, 5, YELLOW); wait(2); }
        tone(0, 0); tone(1, 0); dig(); fresh(); bar(); goal = face; moving = 0; continue;
      }
      if (!hitx) px += mx;
      if (!hity) py += my;
      if (playing && !(time() & 12)) noise(2600);
    }
    look();
    wait(1); tone(1, 0);
  }
}
