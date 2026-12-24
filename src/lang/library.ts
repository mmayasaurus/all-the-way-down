/** What every Turtle program can use without asking. Only the parts a program calls end up on the cartridge. */
export const LIBRARY = `
// --- buttons, as bits of keys() ---
const int LEFT = 1, RIGHT = 2, UP = 4, DOWN = 8, A = 16, B = 32, START = 64, SELECT = 128;

// --- the sixteen colours ---
const int NIGHT = 0, NAVY = 1, PLUM = 2, GREEN = 3, BROWN = 4, GREY = 5, SILVER = 6, WHITE = 7;
const int RED = 8, ORANGE = 9, YELLOW = 10, LIME = 11, SKY = 12, SLATE = 13, PINK = 14, PEACH = 15;

// --- talking to the hardware ---
int peek(int a) { return *(int*)a; }
void poke(int a, int v) { *(int*)a = v; }

// Fill a rectangle.
void rect(int x, int y, int w, int h, int color) {
  *(int*)0x4000 = x & 255 | (y & 255) << 8 | w << 16 | h << 24;
  *(int*)0x4004 = color;
}
void cls(int color) { rect(0, 0, 128, 128, color); }
void dot(int x, int y, int color) { rect(x, y, 1, 1, color); }

// Draw a 16-colour sprite of any size (width a multiple of 8 keeps rows aligned). Colour 0 is see-through.
void draw(int x, int y, int w, int h, const int *art) {
  *(int*)0x4000 = x & 255 | (y & 255) << 8 | w << 16 | h << 24;
  *(int*)0x4004 = 0x100 | (int)art << 16;
}
// Draw one-bit art in a single colour.
void stamp(int x, int y, int w, int h, const int *art, int ink) {
  *(int*)0x4000 = x & 255 | (y & 255) << 8 | w << 16 | h << 24;
  *(int*)0x4004 = 0x200 | ink | (int)art << 16;
}
// Change one of the sixteen colours; rgb is 0xRGB.
void palette(int i, int rgb) { *(int*)0x4000 = i << 4 | rgb >> 8 | (rgb & 255) << 8; *(int*)0x4004 = 0; }

int keys() { return *(int*)0x400c; }
int time() { return *(int*)0x4010; }                  // ticks since power-on, 60 a second
void wait(int ticks) { while (ticks-- > 0) *(int*)0x4014; }

// --- letters ---
const int FONT[64] = {
  0x0, 0x202222, 0x55, 0xafaafa, 0x27a65e, 0x912489, 0xa5d252, 0x22, 0x422224, 0x244442, 0x527250, 0x227220, 0x1220000, 
  0xf000, 0x200000, 0x112488, 0x69bd96, 0xe44464, 0xf24896, 0x698687, 0x88f999, 0x69871f, 0x699716, 0x22448f, 0x699696, 
  0x68e996, 0x20020, 0x1220020, 0x84248, 0xf0f00, 0x12421, 0x404896, 0xe1dd96, 0x99f996, 0x799797, 0x691196, 0x799997, 
  0xf1171f, 0x11171f, 0xe99d1e, 0x999f99, 0x722227, 0x698888, 0x953359, 0xf11111, 0x999ff9, 0x9ddbb9, 0x699996, 
  0x117997, 0xa59996, 0x957997, 0x78861e, 0x222227, 0x699999, 0x669999, 0x9ff999, 0x996699, 0x222555, 0xf1248f, 
  0x622226, 0x884211, 0x644446, 0x66ffa, 0xf00000
};
void letter(int x, int y, int c, int ink) {
  if (c >= 96) c = c - 32;
  stamp(x, y, 4, 8, &FONT[c - 32], ink);
}
void text(int x, int y, const char *s, int ink) {
  while (*s) { letter(x, y, *s, ink); s++; x += 5; }
}
// Right-aligned number: x is where the last digit goes.
void number(int x, int y, int n, int ink) {
  int minus = n < 0;
  if (minus) n = -n;
  do {
    int q = n < 10 ? 0 : n / 10;
    letter(x, y, 48 + n - q * 10, ink);
    n = q; x -= 5;
  } while (n);
  if (minus) letter(x, y, '-', ink);
}

// --- sound ---
// tone(voice, period): the speaker pin flips every period clocks. 0 is silence.
void tone(int voice, int period) { ((int*)0x4018)[voice] = period; }
void noise(int period) { *(int*)0x401c = 0x1000 | period; }
// note(0, 0x49) plays octave 4, semitone 9: concert A.
const short NOTES[12] = { 3757, 3546, 3347, 3159, 2982, 2814, 2656, 2507, 2367, 2234, 2109, 1990 };
void note(int voice, int n) { tone(voice, n ? NOTES[n & 15] >> (n >> 4) - 1 : 0); }

// --- numbers ---
int abs(int a) { return a < 0 ? -a : a; }
int min(int a, int b) { return a < b ? a : b; }
int max(int a, int b) { return a > b ? a : b; }
int __seed;
int random(int n) {
  int s = __seed + *(int*)0x4020;
  s ^= s << 13; s ^= __srl(s, 17); s ^= s << 5;
  __seed = s;
  return (s & 0x7fff) * n >> 15;
}
const short __SIN[65] = { 0, 6, 13, 19, 25, 31, 38, 44, 50, 56, 62, 68, 74, 80, 86, 92, 98, 104, 109, 115, 121, 126, 132,
  137, 142, 147, 152, 157, 162, 167, 172, 177, 181, 185, 190, 194, 198, 202, 206, 209, 213, 216, 220, 223, 226, 229, 231,
  234, 237, 239, 241, 243, 245, 247, 248, 250, 251, 252, 253, 254, 255, 255, 256, 256, 256 };
// A full turn is 256 steps and the answer runs from -256 to 256.
int sin(int a) {
  int q = a & 63;
  if (a & 64) q = 64 - q;
  q = __SIN[q];
  return a & 128 ? -q : q;
}
int cos(int a) { return sin(a + 64); }

// The chip cannot divide, so this does it by hand.
int __div(int a, int b) {
  int sign = (a ^ b) >> 31, q = 0, bit = 1;
  if (a < 0) a = -a;
  if (b < 0) b = -b;
  if (!b) return -1;
  while (b <= a >> 1) { b = b << 1; bit = bit << 1; }
  while (bit) {
    if (a >= b) { a -= b; q |= bit; }
    b = b >> 1; bit = __srl(bit, 1);
  }
  return (q ^ sign) - sign;
}
int __mod(int a, int b) { return a - __div(a, b) * b; }
`;
