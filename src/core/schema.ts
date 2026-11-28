// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** The value a JSON Schema describes, for the forms the rounds write. */
export type FromSchema<S> = S extends { enum: readonly (infer E)[] }
  ? E
  : S extends { type: "string" }
    ? string
    : S extends { type: "number" | "integer" }
      ? number
      : S extends { type: "boolean" }
        ? boolean
        : S extends { type: "array"; items: infer I }
          ? FromSchema<I>[]
          : S extends { type: "object"; properties: infer P }
            ? Flat<FromProperties<P, S extends { required: readonly (infer R)[] } ? R : never>>
            : S extends { type: "object"; additionalProperties: infer A }
              ? Record<string, FromSchema<A>>
              : unknown;

/** The fields of an object schema: the required ones always present, the others optional. */
type FromProperties<P, R> = { -readonly [K in keyof P & R]: FromSchema<P[K]> } & {
  -readonly [K in Exclude<keyof P, R>]?: FromSchema<P[K]>;
};

/** Merges an intersection into one object type, so a hover shows its fields. */
type Flat<T> = { [K in keyof T]: T[K] };

/** The schema of a string. */
export const STR = { type: "string" } as const;

/** The schema of a list of strings. */
export const STRS = { type: "array", items: STR } as const;

/**
 * One field of a reply whose form the caller does not know.
 *
 * @param out - the reply
 * @param key - the name of the field
 * @returns the value of the field, or undefined when the reply is no object or lacks it
 */
export function field(out: unknown, key: string): unknown {
  return typeof out === "object" && out !== null
    ? Object.getOwnPropertyDescriptor(out, key)?.value
    : undefined;
}

/**
 * The length of a list field of a reply.
 *
 * @param out - the reply
 * @param key - the name of the field
 * @returns the number of items, 0 when the field is no list
 */
export function count(out: unknown, key: string) {
  return list(out, key).length;
}

/**
 * A list field of a reply.
 *
 * @param out - the reply
 * @param key - the name of the field
 * @returns the items, empty when the field is no list
 */
export function list(out: unknown, key: string): unknown[] {
  const v = field(out, key);
  return Array.isArray(v) ? v : [];
}
