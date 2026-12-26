# Roadmap sync marker

[roadmap:3569c428-100a-4e45-a88f-f3ecc99ea682]
date: 2026-12-26
base-head: 0869bca31da757284a40a4ef7202ec55b8a8f965
state-sha256: 1cdfdd4af028d2c9f80be814d5298c3254f41ce1990a40fa31ecada0bb1deade
database-write: logger-completed
scope: other
source: ai
summary: Fix the regenerated RPC type mismatch while preserving null mission IDs for ungated lessons and verified admin completion.

This record binds local scoped changes. The guard does not independently verify the remote roadmap row.
Marker-only mode is an explicit operator assertion, not proof of a database write.
