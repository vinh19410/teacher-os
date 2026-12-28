# Phase 6 — Admin Library Tests Facets & 401 Guards

## Goal
Thêm endpoint gọn `GET /api/admin/library/tests/facets` (đăng ký trước `/tests/:id`) cho `library/tests/new.tsx` thay vì tải toàn bộ đề không phân trang; vá guard 401 → `reauth()` cho 5 component ghi trực tiếp ngoài `useMutation` và chặn toast sai ngữ cảnh khi 401 ở `library/packs/index.tsx`.

## Target files and symbols
- `packages/api/src/library-contracts.ts` & `library-contracts.test.ts`
- `apps/server/src/routes/admin-library.ts` & `admin-library.test.ts`
- `apps/admin/src/lib/repos/library.ts` & `library.test.ts`
- `apps/admin/src/routes/_auth/library/tests/new.tsx` & `new.test.tsx` (new)
- `apps/admin/src/components/library/audio-uploader.tsx`, `exercise-audio-panel.tsx`, `exercise-reading-image-panel.tsx`, `self-study-illustrations-panel.tsx`, `library-exercise-editor.tsx`
- `apps/admin/src/routes/_auth/library/packs/index.tsx` & `index.test.tsx`

## Verify
`pnpm --filter @teacher-os/api exec vitest run src/library-contracts.test.ts && pnpm --filter server exec vitest run src/routes/admin-library.test.ts && pnpm --filter admin exec vitest run` exits 0.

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
