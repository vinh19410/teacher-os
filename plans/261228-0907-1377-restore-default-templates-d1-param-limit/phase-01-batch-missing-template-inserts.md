---
phase: 1
title: "Chèn mẫu thiếu theo lô"
status: completed
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Chèn mẫu thiếu theo lô

## Goal

`missing_only` không bao giờ gửi câu lệnh quá 100 tham số, và trả đúng số mẫu đã thêm.

## Files to Create / Modify

- Modify: `apps/server/src/routes/message-templates.test.ts`
- Modify: `apps/server/src/lib/message-templates.ts`

## Tasks & Steps

### Task 1.1 — Test đỏ trên DB có giới hạn như D1
- Goal: lỗi 500 tái hiện được bằng test.
- Target files: `apps/server/src/routes/message-templates.test.ts` (`beforeEach`).
- Steps:
  1. Thay libsql trong `beforeEach` bằng `createD1TestClient()` + `createD1TestDatabase()` (`apps/server/src/lib/d1-test-client.ts`, `d1-test-database.ts`), migration vẫn qua `migrateTestDb`.
  2. Thêm test: xóa hết mẫu mặc định rồi `missing_only` không chọn nhóm → 200, `restoredCount` 10, đủ mọi `defaultSlug`; gọi lại lần nữa → 200, `restoredCount` 0.
- Success criteria: lệnh dưới thất bại đúng vì 500 ở `missing_only`.
- Verify: `pnpm --filter server exec vitest run src/routes/message-templates.test.ts` thoát khác 0, log có `too many SQL variables`, và chỉ các test `missing_only` đủ nhóm đỏ. Test xanh ở bước này là thất bại.

### Task 1.2 — Chèn theo lô
- Goal: test ở Task 1.1 xanh.
- Target files: `apps/server/src/lib/message-templates.ts` (`resetDefaultMessageTemplates`).
- Steps:
  1. Trong nhánh `missing_only`, lấy các câu từ `insertSeedStatements(db, orgId, targetSeeds, now)` và gắn `.returning({ id: messageTemplate.id })` cho từng câu. Không gắn trong helper, để `ensureDefaultMessageTemplates` giữ nguyên.
  2. Chạy tất cả trong một `db.batch` theo mẫu `[first, ...rest]` đã dùng ở nhánh `restore_all`.
  3. `restoredCount` là tổng số dòng trả về của mọi câu; `ON CONFLICT DO NOTHING` không trả dòng cho mẫu đã có.
- Success criteria: mọi test của file xanh.
- Verify: `pnpm --filter server exec vitest run src/routes/message-templates.test.ts` thoát 0.

### Task 1.3 — Gate
- Goal: không có hồi quy.
- Steps: chạy type, lint và toàn bộ test của `server` qua `ak host gate --`.
- Verify: `pnpm check-types`, `pnpm exec biome check .` và `pnpm --filter server test` đều thoát 0.

## Risks

- `.returning()` trong `db.batch` phải trả về mảng dòng cho từng câu trên driver D1. Test dùng đúng driver D1 của Drizzle nên kiểm tra được điều này.
- Hai người bấm khôi phục cùng lúc: `ON CONFLICT DO NOTHING` giữ mỗi `defaultSlug` một dòng; `db.batch` là một giao dịch nên không có trạng thái thêm dở.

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
