// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Pure JS, since check-reads.mjs and the round scripts both import it.

/**
 * The 32-bit FNV-1a hash of a text, over its UTF-16 code units.
 *
 * @param text - the text
 * @returns the hash as 8 hex digits
 */
export function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * The nonce of one call, from the nonce of the run and the label of the call.
 *
 * @param runNonce - the nonce of the run
 * @param label - the label of the call
 * @returns the nonce of the call
 */
export function callNonce(runNonce: string, label: string) {
  return hash(`${runNonce}\n${label}`);
}

/**
 * The token a passing reading check prints, from the nonce of the call and the files to read.
 *
 * @param nonce - the nonce of the call
 * @param expected - the files to read, each with its part when only a part is named
 * @returns the token
 */
export function readToken(nonce: string, expected: { file: string; part?: string }[]) {
  const names = expected.map((e) => (e.part ? `${e.file} (${e.part})` : e.file)).sort();
  return hash([nonce, ...names].join("\n"));
}
