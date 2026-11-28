#!/bin/bash
# a fake of the project's bench build (<worktree> <build-dir> <out-dir> <bench-source>): the outputs of benchOutputs and sha
mkdir -p "$3" && git -C "$1" rev-parse HEAD > "$3/sha" && echo app > "$3/app" && echo bundle > "$3/app.bundle"
