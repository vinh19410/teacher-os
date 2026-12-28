# Phase 3 — Server & Web Vocab Image Versioned HTTP Caching

## Goal
Bật HTTP caching có phiên bản (`?v=`) cho `GET /api/kernel/vocab/words/:wordId/image` (`private, max-age=86400, immutable` cho R2 `imageKey` khớp `?v=`, `private, max-age=86400` cho `imageUrl` khớp `?v=`, fail-closed `private, no-store` khi thiếu/lệch `?v=`), và cập nhật `VocabWordRow` bỏ `cache: "no-store"` khi có `?v=`.

## Target files and symbols
- `apps/server/src/lib/vocab/vocab-media.ts`: `proxyAllowedLibraryMedia`
- `apps/server/src/routes/vocab-teacher.ts`: `GET /words/:wordId/image`
- `apps/web/src/components/vocab/vocab-word-row.tsx`: `VocabWordRow`
- `apps/server/src/routes/vocab-teacher.test.ts`
- `apps/web/src/components/vocab/vocab-word-row.test.tsx`

## Verify
`pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts src/lib/media-response.test.ts && pnpm --filter web exec vitest run src/components/vocab/vocab-word-row.test.tsx` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
