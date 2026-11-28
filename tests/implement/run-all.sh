#!/bin/bash
# runs every scenario of mock-ir.mjs; a crash, a FAIL, a HANG or a run without its PASS line counts as a failure
cd "$(dirname "$0")"
# RUNTIME runs the mocks, node by default
RUNTIME=${RUNTIME:-node}
bad=0; n=0
for sc in $("$RUNTIME" mock-ir.mjs list 2>&1 | tr '\n' ' '); do
  n=$((n+1))
  out=$(timeout 60 "$RUNTIME" mock-ir.mjs $sc 2>&1); rc=$?
  p=$(echo "$out" | grep -c "^PASS $sc$"); f=$(echo "$out" | grep -c "FAIL\|HANG\|SyntaxError\|TypeError\|ReferenceError")
  if [ "$f" != 0 ] || [ "$p" = 0 ] || [ "$rc" != 0 ]; then bad=$((bad+1)); echo "BAD $sc rc=$rc pass=$p fail=$f"; echo "$out" | grep -v '^{' | cut -c1-200 | head -2; fi
done
echo "scenarios=$n bad=$bad"
[ "$bad" = 0 ]
