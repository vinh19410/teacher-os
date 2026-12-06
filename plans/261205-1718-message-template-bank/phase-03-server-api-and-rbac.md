# Phase 3 — Server API, Lazy Seed & RBAC Matrix (TDD)

## Goal
Xây dựng service `apps/server/src/lib/message-templates.ts` (lazy atomic seed, lọc tiếng Việt không dấu, reset `missing_only` / `restore_all`) và router `apps/server/src/routes/message-templates.ts` gắn tại `/api/message-templates` trong `kernelRoutes`, kèm bộ test tích hợp phủ đầy đủ RBAC `TOS-17` và cô lập theo tổ chức.

## Files to Create or Modify
- `apps/server/src/lib/message-templates.ts` (create)
- `apps/server/src/routes/message-templates.ts` (create)
- `apps/server/src/routes/message-templates.test.ts` (create)
- `apps/server/src/routes/kernel.ts` (modify — mount `/message-templates`)

## Tasks & Steps

### Task 3.1 — Red phase: Viết integration test `/api/message-templates` (TDD)
- **Goal:** Có bộ test fail trước phủ toàn bộ hành vi nghiệp vụ, race seed, reset defaults và ma trận RBAC 5 role + role rỗng.
- **Target files and symbols:** `apps/server/src/routes/message-templates.test.ts`.
- **Steps:**
  1. Dựng harness in-memory libsql + `migrate` + `buildApp` (theo mẫu `apps/server/src/routes/courses.test.ts`), tạo 2 org với đủ các user `teacher`, `owner`, `admin`, `class_teacher`, `ta`, và `org2`.
  2. Viết test cho:
     - Lazy seed 9 mẫu (3/nhóm) ở lần `GET /api/message-templates` đầu tiên, kể cả khi gọi đồng thời (`Promise.all`), và không tự mọc lại sau khi xóa hết.
     - Lọc theo `?category=` và `?q=` (hỗ trợ tiếng Việt không dấu như `"hoc phi"` khớp `"Học phí"`), `counts` phản ánh tổng theo từng danh mục.
     - `POST`, `PATCH`, `POST /:id/duplicate`, `DELETE`: validation 400, không đụng cross-org (404).
     - Đổi `category` trên mẫu mặc định qua `PATCH` làm `defaultSlug = null` để khi `POST /reset-defaults` chèn lại mẫu mặc định cũ không bị xung đột.
     - `POST /reset-defaults`: `missing_only` (mặc định) chỉ khôi phục mẫu đã xóa và giữ nguyên mẫu mặc định đã sửa; `restore_all` đặt lại nội dung gốc của các mẫu mặc định và giữ nguyên mẫu tự tạo (`isDefault: false`).
     - Ma trận RBAC `TOS-17`: `class_teacher` chỉ thấy `feedback` & `daily_lesson`, nhận `403` khi `GET ?category=tuition`, `POST`/`PATCH`/`DUPLICATE`/`DELETE`/`reset-defaults` liên quan `tuition`, nhưng được CRUD `feedback`/`daily_lesson` và `reset-defaults` cho 2 nhóm đó; `ta` chỉ được đọc `feedback`/`daily_lesson` và nhận `403` trên mọi route ghi + `tuition`.
- **Success criteria:** Test file thất bại vì chưa có module `message-templates`.
- **Verify:** `pnpm --filter server test src/routes/message-templates.test.ts` exits non-zero.

### Task 3.2 — Green phase: Triển khai service & routes và mount vào `kernelRoutes`
- **Goal:** Triển khai `apps/server/src/lib/message-templates.ts`, `apps/server/src/routes/message-templates.ts`, và mount vào `apps/server/src/routes/kernel.ts`.
- **Target files and symbols:** `apps/server/src/lib/message-templates.ts` (`ensureDefaultMessageTemplates`, `listMessageTemplates`, `resetDefaultMessageTemplates`, `toMessageTemplateDto`), `apps/server/src/routes/message-templates.ts` (`messageTemplateRoutes`), `apps/server/src/routes/kernel.ts`.
- **Steps:**
  1. Tạo `apps/server/src/lib/message-templates.ts`: dùng `db.batch` cho `messageTemplateSeed` + 9 rows với `crypto.randomUUID()` làm `id` và `slug` làm `defaultSlug`, bắt `isSqliteUniqueError` (vẫn seed đủ 9 mẫu kể cả 3 mẫu `tuition` dù role gọi đầu tiên là `ta`/`class_teacher`); viết hàm lọc tiếng Việt không dấu; khi `!canAccessFinance`, lọc bỏ mọi hàng `tuition` và đặt `counts.tuition = 0` để không rò số lượng mẫu học phí; viết `resetDefaultMessageTemplates` luôn `onConflictDoNothing` vào `messageTemplateSeed`, chỉ tác động `allowedCategories` (tuyệt đối không chạm mẫu tự tạo `defaultSlug IS NULL`), hỗ trợ `missing_only` (chỉ insert bản thiếu và đếm số bản vừa khôi phục) và `restore_all` (upsert theo `(orgId, defaultSlug)`).
  2. Tạo `apps/server/src/routes/message-templates.ts`: thực thi đầy đủ `GET /`, `POST /`, `PATCH /:id`, `POST /:id/duplicate` (cắt ngắn phần tên gốc vừa `MESSAGE_TEMPLATE_TITLE_MAX` trước khi nối `" (Bản sao)"`; mọi `POST` trong test đều gửi `content-type: application/json` + `body: "{}"` qua middleware CSRF của `kernel.ts`), `DELETE /:id`, `POST /reset-defaults` với `canReadMessageTemplates`, `canWriteMessageTemplates`, và `canAccessFinance` ở mọi nhánh.
  3. Mount `kernel.route("/message-templates", messageTemplateRoutes(deps));` trong `apps/server/src/routes/kernel.ts`.
- **Success criteria:** 100% test trong `message-templates.test.ts` pass và `server` typecheck xanh.
- **Verify:** `pnpm --filter server test src/routes/message-templates.test.ts && pnpm --filter server check-types` exits 0.

## Verification
- `pnpm --filter server test src/routes/message-templates.test.ts` exits 0.
- `pnpm --filter server check-types` exits 0.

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
