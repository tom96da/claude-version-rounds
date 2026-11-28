#!/bin/bash
# usage: mkwt.sh <repo> <run-dir> <setup> <version> <name> <base> [existing]
# Makes the worktree <run-dir>/wt/<name> of the checkout <repo> on the new branch lane/<version>/<name> from <base>, then runs the
# worktree setup of the project, `bash <setup> <repo> <worktree>`, with its output in <run-dir>/setup-<name>.log.
# When the branch lane/<version>/<name> exists already, a worktree is attached to it as it is (a last argument `existing` says so).
set -e
REPO=$1; ROOT=$2; SETUP=$3; V=$4; N=$5; BASE=$6; MODE=${7:-}
WT=$ROOT/wt/$N
mkdir -p "$ROOT/wt"
cd "$REPO"
if [ "$MODE" = existing ] || git rev-parse --verify -q "lane/$V/$N" >/dev/null; then
  # the branch of the lane exists already (an earlier run left it): attach a worktree to it as it is
  git worktree add "$WT" "lane/$V/$N"
else
  git worktree add -b "lane/$V/$N" "$WT" "$BASE"
fi
LOG=$ROOT/setup-$N.log
bash "$SETUP" "$REPO" "$WT" >"$LOG" 2>&1 || { tail -20 "$LOG" >&2; exit 1; }
echo "worktree $WT"
