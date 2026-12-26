/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Reads a journal as it grows: a mod reads 4 MiB of a file at most, and a round writes more. */

/** One line of a journal: an agent that started, or that ended. */
export type Row = {
  type: string;
  key?: string;
  label?: string;
  agentId?: string;
  /** The progress group of the call, which the workflow gave it. */
  phase?: string;
};

/** Reads the lines of a journal, or of a part of one. */
export function parseJournal(text: string): Row[] {
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line) as Row] : [];
    } catch {
      // the last line may be half written
      return [];
    }
  });
}

/** The most bytes that one read asks for, the limit of the engine. */
export const CHUNK = 4 * 1024 * 1024;

export type Tail = { offset: number; rows: Row[] };

/** The bytes that a text takes in UTF-8. */
export function utf8Length(text: string) {
  let n = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    n += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }

  return n;
}

/**
 * Reads what was appended since the last call, whole lines only.
 *
 * @param read - gives the text of the file from a byte offset, at most `size` bytes
 * @param tail - what was read so far, which is changed
 * @param size - the bytes of one read
 */
export async function readTail(
  read: (offset: number, length: number) => Promise<string>,
  tail: Tail,
  size = CHUNK,
) {
  for (;;) {
    const chunk = await read(tail.offset, size);
    const isFull = utf8Length(chunk) >= size - 3;
    const end = chunk.lastIndexOf("\n") + 1;
    // a line longer than one read is passed over, and the rest of it fails to parse
    const taken = end > 0 ? chunk.slice(0, end) : isFull ? chunk : "";
    if (!taken) return;
    for (const row of parseJournal(taken)) tail.rows.push(row);
    tail.offset += utf8Length(taken);
    if (!isFull) return;
  }
}
