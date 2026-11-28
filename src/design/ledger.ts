// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { LedgerPlace } from "../core/ledger.ts";
import type { FromSchema } from "../core/schema.ts";
import { LEDGER, REPO } from "./config.ts";
import { args } from "./input.ts";
import type { DECIDE_SCHEMA } from "./schemas.ts";

/** A reply of the decision agent. */
export type DecideReply = FromSchema<typeof DECIDE_SCHEMA>;

/** The decision record of the round and the tool that appends to it. */
export const LEDGER_PLACE: LedgerPlace = {
  tool: `${REPO}/${args.toolsDir}/verify-basis.mjs`,
  root: REPO,
  file: LEDGER,
};
