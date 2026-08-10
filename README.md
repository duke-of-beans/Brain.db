# Brain.db

A persistent memory database for MCP systems: SQLite with FTS5 full-text search, vector embeddings, 3-signal reciprocal rank fusion recall, ACT-R-based decay, and graph edges between related observations.

## The problem

Vector search alone finds things that are semantically similar. Keyword search alone finds things that share words. Neither, on its own, reliably surfaces the thing that's actually most relevant to recall right now — and a memory store that never forgets anything degrades into noise as fast as one that forgets too much.

## What it does

Brain.db fuses three retrieval signals — vector similarity, full-text keyword match, and semantic re-ranking — through reciprocal rank fusion rather than picking one. Retrieval strength decays over time using an ACT-R-style model (the same cognitive-science model used to explain human memory decay), so unused observations fade rather than persisting forever at equal weight. Related observations connect through graph edges, so a query can surface not just direct matches but relevant neighbors.

## Part of a system

Brain.db is the memory layer in a larger cognitive-infrastructure stack. See [davidkirsch.me/builds](https://davidkirsch.me/builds) for the rest.
