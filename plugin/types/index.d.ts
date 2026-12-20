// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

export type Frame = number;

declare module "claude-code" {
  interface PluginState {
    "version-rounds": { frame: Frame };
  }
}
