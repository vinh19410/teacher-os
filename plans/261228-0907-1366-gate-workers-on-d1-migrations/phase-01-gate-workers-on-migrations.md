---
phase: 1
title: "Worker chờ migration"
status: pending
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Worker chờ migration

## Goal
Trong một lần deploy, không Worker nào được tải lên trước khi bước migration của `database` thành công.

## Files to Create / Modify
- Create: `packages/infra/src/deploy-order.test.ts`
- Modify: `packages/infra/alchemy.run.ts`

## Tests Before

### Task 1.1 — Test thứ tự deploy trên stack thật
- Goal: có test đỏ tái hiện sự cố.
- Target files: `packages/infra/src/deploy-order.test.ts`.
- Steps:
  1. `vi.mock("dotenv")` để `.env` trên máy không ảnh hưởng; đặt `APP_DOMAIN`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` bằng `vi.stubEnv`.
  2. `vi.mock("@alchemy.run/cloudflare")` chỉ thay `providers` và `state`: provider giả cho `D1.Database` (lấy `stables` từ provider thật, lỗi bằng `Effect.fail`), `R2.Bucket`, `Worker`, `Command.Build`; state trong bộ nhớ. Provider giả ghi lại tên tài nguyên được `reconcile`.
  3. Chạy `Plan.make` rồi `Apply.apply` thật trên `default` export của `alchemy.run.ts`. Deploy lần 1 để tạo state, sau đó đổi migration và mã.
  4. Bốn ca: migration lỗi ⇒ không Worker nào được ghi lại; migration đạt ⇒ mọi Worker sau `database`; deploy lại sau lỗi ⇒ mọi Worker lên; không đổi gì ⇒ không tài nguyên nào `reconcile`.
- Success criteria: ca "migration lỗi" đỏ vì có `server`, `lms`, `landing`, `profile` trong danh sách.
- Verify (red): `pnpm --filter @teacher-os/infra exec vitest run src/deploy-order.test.ts` thoát khác 0 với assertion ở ca migration lỗi. Test xanh ở bước này là thất bại.

## Refactor

### Task 1.2 — Thêm cạnh phụ thuộc
- Goal: 4 Worker phụ thuộc kết quả migration.
- Target files: `packages/infra/alchemy.run.ts` (`db`, `server`, `lms`, `landing`, `profile`).
- Steps:
  1. `import * as Output from "alchemy/Output"`.
  2. Ngay sau `db`: `const migrationsApplied = Effect.map(db, (database) => Output.map(database.migrationsHashes, () => "applied"));` kèm comment nêu vì sao `DB: db` không đủ.
  3. `server.env`: thêm `D1_MIGRATIONS: migrationsApplied`.
  4. Trong `Effect.gen` của Stack: `const migrated = yield* migrationsApplied;` rồi thêm `D1_MIGRATIONS: migrated` vào `env` của `lms`, `landing`, `profile`. StaticSite phải nhận Output đã yield, vì nó JSON hoá kết quả của Effect.
- Success criteria: 4 ca của Task 1.1 xanh.
- Verify: `pnpm --filter @teacher-os/infra test` thoát 0.

## Tests After
Không thêm; bốn ca ở Task 1.1 đã phủ hành vi mới.

## Regression gate
`pnpm check-types` và `pnpm --filter @teacher-os/infra test` thoát 0. `ServerEnv` có thêm `D1_MIGRATIONS: string`, nên cần kiểm kiểu toàn repo.

## Risk
- Nâng Alchemy có thể đổi cách tính stable: test chạy engine thật với `stables` của provider D1 thật nên sẽ đỏ.
- Đường "binding chưa giải → giải lúc áp dụng → upload" với provider thật chỉ chạy được trên staging. Nếu lần deploy sau diễn tập lỗi ở binding `D1_MIGRATIONS`: revert commit cổng.
- Mỗi deploy có migration mới sẽ cập nhật cả 4 Worker, kể cả khi mã không đổi. Chấp nhận.

## Rollback
Revert commit; không có thay đổi dữ liệu. Binding `D1_MIGRATIONS` tự mất ở lần deploy sau.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
