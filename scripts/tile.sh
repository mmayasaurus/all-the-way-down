#!/bin/bash
# bash scripts/tile.sh out.png columns width pictures... : lay pictures out in a grid.
out=$1; cols=$2; w=$3; shift 3; n=$#; args=(); f=""; for ((i=0;i<n;i++)); do args+=(-i "${@:i+1:1}"); f+="[$i]scale=$w:-1[s$i];"; done
lay=""; ins=""; for ((i=0;i<n;i++)); do ins+="[s$i]"; x="0"; y="0"; for ((k=0;k<i%cols;k++)); do x+="+w0"; done; for ((k=0;k<i/cols;k++)); do y+="+h0"; done; lay+="${lay:+|}$x""_$y"; done
ffmpeg -y -loglevel error "${args[@]}" -filter_complex "$f${ins}xstack=inputs=$n:layout=$lay:fill=black" "$out"
