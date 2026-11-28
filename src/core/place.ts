// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Resolves a place of the input against the project root. The agents work in worktrees outside the
 * project, so every path they get is absolute.
 *
 * @param root - the project, absolute
 * @param place - a path relative to the root, or absolute
 * @returns the absolute path
 */
export function inRoot(root: string, place: string) {
  return place.startsWith("/") ? place : `${root}/${place}`;
}
