sprite TURTLE = {
  "...bb...", "..bbbb..", ".b3bb3b.", "bbbbbbbb", ".b3bb3b.", "..bbbb..", "...33...", "........" };
int main() {
  cls(NAVY);
  text(10, 10, "HELLO, TURTLE!", WHITE);
  number(100, 30, 12345, YELLOW);
  number(100, 40, -678, LIME);
  for (int i = 0; i < 16; i++) { rect(i * 8, 60, 8, 8, i); draw(i * 8, 80 + (sin(i * 16) >> 4), 8, 8, TURTLE); }
  halt();
}
