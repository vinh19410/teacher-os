# Phase 1 — Auth RBAC Helpers & Shared Contracts (TDD)

## Goal
Xây dựng cặp helper phân quyền độc lập cho kho mẫu tin nhắn trong `@teacher-os/auth/role` và toàn bộ contract, catalog biến, 9 mẫu mặc định giọng "Cô Mỹ Dạy Tiếng Anh", cùng pure single-pass renderer trong `@teacher-os/api/message-template-contracts`.

## Files to Create or Modify
- `packages/auth/src/role.ts` (modify)
- `packages/auth/src/role.test.ts` (modify)
- `packages/api/src/message-template-contracts.ts` (create)
- `packages/api/src/message-template-contracts.test.ts` (create)

## Tasks & Steps

### Task 1.1 — Red/Green: Thêm RBAC helpers độc lập vào `packages/auth/src/role.ts`
- **Goal:** Có `canReadMessageTemplates(role)` và `canWriteMessageTemplates(role)` fail-closed theo chuẩn `TOS-17`.
- **Target files and symbols:** `packages/auth/src/role.ts` (`MESSAGE_TEMPLATE_WRITE_ROLES`, `MESSAGE_TEMPLATE_READ_ROLES`, `canReadMessageTemplates`, `canWriteMessageTemplates`), `packages/auth/src/role.test.ts`.
- **Steps:**
  1. Trong `packages/auth/src/role.test.ts`, viết test cho `canReadMessageTemplates` (`teacher`, `owner`, `admin`, `class_teacher`, `ta` → `true`; `null`, `undefined`, `""`, `"student"`, `"unknown"` → `false`) và `canWriteMessageTemplates` (`teacher`, `owner`, `admin`, `class_teacher` → `true`; `"ta"`, `null`, `undefined`, `""`, `"student"` → `false`). Chạy test để xác nhận fail trước (red).
  2. Trong `packages/auth/src/role.ts`, khai báo `MESSAGE_TEMPLATE_WRITE_ROLES = ["teacher", "owner", "admin", "class_teacher"] as const`, `MESSAGE_TEMPLATE_READ_ROLES = [...MESSAGE_TEMPLATE_WRITE_ROLES, "ta"] as const`, và 2 hàm lookup map fail-closed tương ứng.
- **Success criteria:** Tất cả role hợp lệ/bị chặn trả về đúng boolean, không tái sử dụng `MATERIAL_*` hay `GRADING_*`.
- **Verify:** `pnpm --filter @teacher-os/auth test src/role.test.ts` exits 0 and reports all tests passed.

### Task 1.2 — Red phase: Viết unit test cho `message-template-contracts`
- **Goal:** Có test fail trước phủ schema Zod `.strict()`, catalog 9 mẫu mặc định (3 mẫu/nhóm), catalog biến, và engine `renderMessageTemplate`.
- **Target files and symbols:** `packages/api/src/message-template-contracts.test.ts`.
- **Steps:**
  1. Kiểm tra `MESSAGE_TEMPLATE_CATEGORIES` gồm đúng `["tuition", "feedback", "daily_lesson"]`, `DEFAULT_MESSAGE_TEMPLATES` có 9 phần tử với `slug` duy nhất, mỗi category có đúng 3 mẫu, và mọi `{{token}}` trong mẫu mặc định đều thuộc `MESSAGE_TEMPLATE_VARIABLES`.
  2. Kiểm tra `renderMessageTemplate`:
     - Thay thế đúng các biến hợp lệ, trim giá trị, bỏ khoảng trắng quanh key (`{{ student_name }}`).
     - Chống thay thế lồng nhau (single-pass): nếu giá trị `student_name` chứa `"{{amount}}"` thì output giữ nguyên chuỗi đó mà không replace lần hai.
     - Biến thiếu/rỗng/null/undefined giữ nguyên `{{key}}` trong `text` và ghi nhận duy nhất trong `missingKeys`.
  3. Kiểm tra `messageTemplateCreateSchema`, `messageTemplateUpdateSchema` (reject empty object), `messageTemplateResetDefaultsSchema` (default `mode: "missing_only"`).
- **Success criteria:** Test file tồn tại và thất bại do thiếu module `./message-template-contracts`.
- **Verify:** `pnpm --filter @teacher-os/api test src/message-template-contracts.test.ts` exits non-zero due to missing `./message-template-contracts`.

### Task 1.3 — Green phase: Triển khai `packages/api/src/message-template-contracts.ts`
- **Goal:** Xuất đầy đủ constants, Zod schemas, DTO types, 9 mẫu mặc định, và hàm thuần `extractTemplateVariables`, `renderMessageTemplate`, `getVariablesForCategory`, `buildSampleTemplateValues`.
- **Target files and symbols:** `packages/api/src/message-template-contracts.ts`.
- **Steps:**
  1. Định nghĩa `MESSAGE_TEMPLATE_CATEGORIES`, `MESSAGE_TEMPLATE_CATEGORY_LABELS`, `isMessageTemplateCategory`, limits, `MESSAGE_TEMPLATE_ERROR_CODES`.
  2. Định nghĩa `MESSAGE_TEMPLATE_VARIABLES` (nhóm chung + `tuition` + `feedback` + `daily_lesson`) với `sampleValue` tiếng Việt thực tế.
  3. Soạn 9 mẫu trong `DEFAULT_MESSAGE_TEMPLATES` đúng giọng "Cô Mỹ Dạy Tiếng Anh".
  4. Triển khai `extractTemplateVariables`, `renderMessageTemplate` (single-pass regex `/\{\{\s*([a-z0-9_]+)\s*\}\}/g`), `getVariablesForCategory`, `buildSampleTemplateValues`, và 3 Zod `.strict()` schemas + response interfaces.
- **Success criteria:** Toàn bộ assertions trong `message-template-contracts.test.ts` pass.
- **Verify:** `pnpm --filter @teacher-os/api test src/message-template-contracts.test.ts` exits 0 and prints passed tests.

## Verification
- `pnpm --filter @teacher-os/auth test` exits 0.
- `pnpm --filter @teacher-os/api test` exits 0.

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
