#!/bin/sh
# Every official test must halt with gp = 1.
cd "$(dirname "$0")"; pass=0; bad=""
for f in ../isa/bin/*.bin; do
  r=$(./obj/Vturtle "$f"); case "$r" in *" gp=1 "*) case "$r" in *halted=-1*) bad="$bad $f:$r" ;; *) pass=$((pass+1)) ;; esac ;; *) bad="$bad
  $f: $r" ;; esac
done
echo "RTL: $pass passed; failed:$bad"
