# 1. JavaScript limit of 430 kB

Status: approved by the owner on 2027-01-02.

## Context

`pnpm size` compares the gzip size of the built JavaScript with `bench/size-limits.json`. The limit was 400 kB, and the
client stood at 398 kB after the start menu. Light and sky need parts of three.js that were not in the build. Measured
one by one: cascaded shadows 2.7 kB, render passes 2.4 kB, ambient occlusion 2.7 kB, bloom 1.8 kB. All parts that were
tried together add 12.8 kB, and our own code comes on top.

## Decision

The limit for JavaScript is 430 kB. The limits for WASM (1,000 kB) and for everything together (15,000 kB) stay.

## Consequences

The whole client is about 1.4 MB, far from the first playable download of 15 MB, so a player sees no difference. The
next feature that does not fit has to shrink something or needs a new decision.
