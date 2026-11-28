#!/bin/bash
# a fake of the project's bench run (<cpus|-> <runs> <out-dir> <name>=<output>,<output> ...): one scenario per name
OUT=$3; shift 3; mkdir -p "$OUT"
echo "{$(for s in "$@"; do printf '"%s": {"s": {"median": 1, "spread": 0}},' "${s%%=*}"; done | sed 's/,$//')}" > "$OUT/summary.json"
echo "summary $OUT/summary.json"
