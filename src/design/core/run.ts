// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { slots } from "../../core/limit.ts";

export const run = (model, prompt, opts) =>
  slots[model](() => agent(prompt, { ...opts, model: model === "measure" ? "sonnet" : model }));
