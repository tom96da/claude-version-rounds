#!/bin/bash
# a fake of the project's checks (<worktree> <build-dir> <out-dir> <label>): every step passes
mkdir -p "$3"; OUT=$3/$4.out; : > "$OUT"
for s in ${ONLY:-0 1 6 9 14}; do echo "step $s exit=0 warnings=0 : true" >> "$OUT"; done
echo DONE >> "$OUT"
