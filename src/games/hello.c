// A little scene that never stops, to keep the chip busy.
sprite TURTLE = {
  "...bb...", "..bbbb..", ".b3bb3b.", "bbbbbbbb", ".b3bb3b.", "..bbbb..", "...33...", "........" };
int main() {
  int t = 0;
  cls(NAVY);
  text(29, 10, "HELLO, TURTLE!", WHITE);
  while (1) {
    for (int i = 0; i < 16; i++) rect(i * 8, 56 + (sin(i * 16 + t) >> 3), 8, 8, NAVY);
    t += 3;
    for (int i = 0; i < 16; i++) draw(i * 8, 56 + (sin(i * 16 + t) >> 3), 8, 8, TURTLE);
    wait(1);
  }
}
