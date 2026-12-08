# Random-target write trace: rebuild skip before and after (#69)

The top-K subscription used to rebuild its candidate cache on every commit. It
now seeds from the shared sort index and skips rebuilding when a commit cannot
change the visible top-K, so the random-target write trace performs no cache
rebuilds at all.

| Metric | Before | After |
| --- | ---: | ---: |
| Cache rebuilds, random-target trace | 171 | 0 |
| Cache rebuilds, whole run | 4,071 | 3,900 |
| Pooled p50 | 0.1160 ms | 0.1137 ms |
| Pooled p99 | 0.2121 ms | 0.2120 ms |

- Command: `BANANADB_TOP50_ROUNDS=3 npm run bench:top50`
- Host: Apple M5 Max, darwin 25.5.0 / arm64, Node v22.23.2
- Measured: 2026-12-08

The generated `bench/TOP50.md` is not hand-edited; this file records the
before/after comparison. The after run's random-target p50 is consistent with
the five-round gate trace in `bench/TOP50.md`.
