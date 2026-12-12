// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Table, Unit } from "./support.ts";

/**
 * A unit of the plan tables: a unit of the fixture design, its own file and no needs.
 *
 * @param id - its id
 * @param lane - its lane
 * @param extra - fields that differ
 * @returns the unit
 */
export const unit = (id: string, lane: string, extra: Partial<Unit> = {}): Unit => ({
  id,
  design: "A-example.md",
  section: "10",
  model: "sonnet",
  lane,
  needs: [],
  kind: "commit",
  title: `refactor(node): ${id}`,
  files: [`mods/${id}/src/lib.rs`],
  checks: [],
  measureRequests: [],
  ...extra,
});

/** Three lanes, and W3 waits for the last unit of W1; P-3 may need P-2. */
export const planTable = (p3Needs: string[] = []): Table => ({
  version: "vmockplan",
  prs: [
    { id: "PR1", branch: "feature/m-1", units: ["P-1", "P-2"] },
    { id: "PR2", branch: "feature/m-2", units: ["P-3", "P-4", "Q-1", "Q-2"] },
    { id: "PR3", branch: "feature/m-3", units: ["R-1", "R-2"] },
  ],
  units: [
    unit("P-1", "W1"),
    unit("P-2", "W1"),
    unit("P-3", "W1", { needs: p3Needs }),
    unit("P-4", "W1"),
    unit("Q-1", "W2"),
    unit("Q-2", "W2", { needs: ["Q-1"] }),
    unit("R-1", "W3", { needs: ["P-4"] }),
    unit("R-2", "W3", { needs: ["R-1"] }),
  ],
});

/**
 * P-3 of lane W1 calls code of Q-2 of lane W2, but the table orders it only by after (the shape that
 * stopped a round: an after that brings no code).
 */
export const afterTable = (): Table => ({
  version: "vmockafter",
  prs: [
    { id: "PR1", branch: "feature/m-1", units: ["Q-1", "Q-2"] },
    { id: "PR2", branch: "feature/m-2", units: ["P-1", "P-3"] },
  ],
  units: [
    unit("Q-1", "W2"),
    unit("Q-2", "W2", { needs: ["Q-1"] }),
    unit("P-1", "W1"),
    unit("P-3", "W1", { needs: ["P-1"], after: ["Q-2"] }),
  ],
});

/**
 * L-1 of lane L needs X-1 of lane V. L-2 is on the fork branch x and needs L-1, and more units of
 * other lanes when `forkNeeds` names them (Y-1 of lane U). L-3 joins the fork.
 */
export const forkOfCrossLaneTable = (forkNeeds: string[] = []): Table => ({
  version: "vmockxfork",
  prs: [
    { id: "PR1", branch: "feature/x-1", units: ["X-1", "Y-1"] },
    { id: "PR2", branch: "feature/x-2", units: ["L-1", "L-2", "L-3"] },
  ],
  units: [
    unit("X-1", "V"),
    unit("Y-1", "U"),
    unit("L-1", "L", { needs: ["X-1"] }),
    unit("L-2", "L", { branch: "x", needs: ["L-1", ...forkNeeds] }),
    unit("L-3", "L", { needs: ["L-2"] }),
  ],
});

/** Six units in one lane L, two to a PR. */
export const oneLaneTable = (): Table => ({
  version: "vmock1lane",
  prs: [1, 3, 5].map((i, k) => ({
    id: `P${k + 1}`,
    branch: `feature/m-p${k + 1}`,
    units: [`L-${i}`, `L-${i + 1}`],
  })),
  units: [1, 2, 3, 4, 5, 6].map((i) =>
    unit(`L-${i}`, "L", {
      needs: i > 1 ? [`L-${i - 1}`] : [],
      title: `refactor(node): step ${i}`,
      files: [`mods/c${i}/src/lib.rs`, "build.cfg"],
    }),
  ),
});

/** One lane L: L-1 to L-3 are a batch in the first PR, L-4 and L-5 follow in the second. */
export const batchTable = (): Table => ({
  version: "vmockbatch",
  prs: [
    { id: "P1", branch: "feature/m-p1", units: ["L-1", "L-2", "L-3"] },
    { id: "P2", branch: "feature/m-p2", units: ["L-4", "L-5"] },
  ],
  units: [1, 2, 3, 4, 5].map((i) =>
    unit(`L-${i}`, "L", {
      needs: i > 1 ? [`L-${i - 1}`] : [],
      ...(i <= 3 ? { batch: "b" } : {}),
      title: `refactor(node): step ${i}`,
      files: [`mods/c${i}/src/lib.rs`],
    }),
  ),
});

/** One lane with a fork: L-2 on the branch x, joined by L-4. */
export const oneForkTable = (): Table => ({
  version: "vmock1fork",
  prs: [
    { id: "P1", branch: "feature/m-p1", units: ["L-1", "L-2", "L-3", "L-4"] },
    { id: "P2", branch: "feature/m-p2", units: ["L-5", "L-6"] },
  ],
  units: [1, 2, 3, 4, 5, 6].map((i) =>
    unit(`L-${i}`, "L", {
      needs: i === 4 ? ["L-2"] : [],
      ...(i === 2 ? { branch: "x" } : {}),
      title: `refactor(node): step ${i}`,
      files: [`mods/c${i}/src/lib.rs`],
    }),
  ),
});

/** Six lanes of 2, 3, 2, 1, 2 and 2 units, a PR each; the first unit of L6 needs the last of L3. */
export const queueTable = (): Table => {
  const lens = [2, 3, 2, 1, 2, 2];
  const units = lens.flatMap((n, i) =>
    Array.from({ length: n }, (_, k) =>
      unit(
        `L${i + 1}-${k + 1}`,
        `L${i + 1}`,
        k ? { needs: [`L${i + 1}-${k}`] } : i === 5 ? { needs: ["L3-2"] } : {},
      ),
    ),
  );
  return {
    version: "vmockqueue",
    prs: lens.map((_, i) => ({
      id: `PR${i + 1}`,
      branch: `feature/q-${i + 1}`,
      units: units.filter((u) => u.lane === `L${i + 1}`).map((u) => u.id),
    })),
    units,
  };
};

/** W2 is waited for and longer than W1, so the run starts it first, and it waits for W1. */
export const valveTable = (): Table => ({
  version: "vmockvalve",
  prs: [
    { id: "PR1", branch: "feature/v-1", units: ["A-1", "A-2", "B-1", "B-2", "B-3", "C-1", "C-2"] },
  ],
  units: [
    unit("A-1", "W1"),
    unit("A-2", "W1"),
    unit("B-1", "W2", { needs: ["A-2"] }),
    unit("B-2", "W2"),
    unit("B-3", "W2"),
    unit("C-1", "W3", { needs: ["B-3"] }),
    unit("C-2", "W3"),
  ],
});

/** A fork in lane W: F-2 and F-3 on the branch x beside F-4, joined by F-5; V-1 needs F-5. */
export const forkTable = (): Table => ({
  version: "vmockfork",
  prs: [
    { id: "PR1", branch: "feature/f-1", units: ["F-1", "F-2", "F-3", "F-4", "F-5"] },
    { id: "PR2", branch: "feature/f-2", units: ["V-1", "V-2"] },
  ],
  units: [
    unit("F-1", "W"),
    unit("F-2", "W", { branch: "x" }),
    unit("F-3", "W", { branch: "x", needs: ["F-2"] }),
    unit("F-4", "W"),
    unit("F-5", "W", { needs: ["F-3"] }),
    unit("V-1", "V", { needs: ["F-5"] }),
    unit("V-2", "V"),
  ],
});

/** A-2 of lane WA needs B-1 of lane WB, and the stage of PR1 (A-1) starts before B-1. */
export const startedTable = (): Table => ({
  version: "vmockstarted",
  prs: [
    { id: "PR1", branch: "feature/s-1", units: ["A-1"] },
    { id: "PR2", branch: "feature/s-2", units: ["B-1"] },
    { id: "PR3", branch: "feature/s-3", units: ["A-2"] },
  ],
  units: [unit("B-1", "WB"), unit("A-1", "WA"), unit("A-2", "WA", { needs: ["B-1"] })],
});

/**
 * The first unit of a fork of lane W needs Y-2, which is in PR2, and its lane holds Z-1 of PR1, which
 * Y-2 does not hold. PR2 is built only after Y-3.
 */
export const forkWaitsTable = (): Table => ({
  version: "vmockforkwait",
  prs: [
    { id: "PR1", branch: "feature/w-1", units: ["Z-1"] },
    { id: "PR2", branch: "feature/w-2", units: ["Y-1", "Y-2", "Y-3"] },
    { id: "PR3", branch: "feature/w-3", units: ["W-1", "W-2", "W-3"] },
  ],
  units: [
    unit("Z-1", "WZ"),
    unit("Y-1", "WY"),
    unit("Y-2", "WY", { needs: ["Y-1"] }),
    unit("Y-3", "WY", { needs: ["Y-2"] }),
    unit("W-1", "WW", { needs: ["Z-1"] }),
    unit("W-2", "WW", { branch: "x", needs: ["Y-2"] }),
    unit("W-3", "WW", { needs: ["W-2"] }),
  ],
});

/** A-1 needs B-1 and C-1 of two other lanes, and no one of them holds the other. */
export const twoLinesTable = (): Table => ({
  version: "vmocktwolines",
  prs: [{ id: "PR1", branch: "feature/two-lines", units: ["B-1", "C-1", "A-1"] }],
  units: [unit("B-1", "WB"), unit("C-1", "WC"), unit("A-1", "WA", { needs: ["B-1", "C-1"] })],
});

/** One lane with two forks, L-2 on x and L-3 on y, joined by L-4 whose needs name y first. */
export const twoForkTable = (): Table => ({
  version: "vmock2fork",
  prs: [
    { id: "P1", branch: "feature/m-p1", units: ["L-1", "L-2", "L-3", "L-4"] },
    { id: "P2", branch: "feature/m-p2", units: ["L-5"] },
  ],
  units: [1, 2, 3, 4, 5].map((i) =>
    unit(`L-${i}`, "L", {
      needs: i === 4 ? ["L-3", "L-2"] : [],
      ...(i === 2 ? { branch: "x" } : i === 3 ? { branch: "y" } : {}),
      title: `refactor(node): step ${i}`,
      files: [`mods/c${i}/src/lib.rs`],
    }),
  ),
});
