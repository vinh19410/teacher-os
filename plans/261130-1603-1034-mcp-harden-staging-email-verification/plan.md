---
title: "1034-mcp-harden-staging-email-verification"
description: "Harden MCP staging email verification parity, no-store headers, update_assignment_prompt error copy, SQLite list pagination, and TA 403 + 320px UX"
status: completed
priority: P1
effort: "4h"
tags: [mcp, auth, sqlite, ui, a11y]
created: 2026-11-30
---

# 1034-mcp-harden-staging-email-verification

Tracking: #1034

## Outcome

Đồng bộ kiểm tra `AUTH_ASSUME_EMAIL_VERIFIED` trên `/mcp` với session web trên staging, bảo đảm mọi phản hồi `handler.fetch` của `/mcp` đều mang `Cache-Control: no-store`, tách thông báo từ chối chuyển `ready` khi thiếu media ở `update_assignment_prompt`, đẩy lọc `query` và `LIMIT`/`OFFSET` xuống SQLite trong `assignment-service.ts`, và hoàn thiện UX 403 cho trợ giảng (`ta`) cùng chống tràn ngang 320px trên `McpTokenCard`.

## Locked Scope & Explicit Non-Goals

- **Locked Scope (6 items from #1034):**
  1. Parity `AUTH_ASSUME_EMAIL_VERIFIED` cho `verifyMcpBearerToken` qua `AppDeps.assumeEmailVerified` (`apps/server/src/index.ts`, `app.ts`, `routes/mcp.ts`, `lib/mcp/token-service.ts`).
  2. Bọc response của `handler.fetch` ở `apps/server/src/routes/mcp.ts` để mọi nhánh (200/202/405...) mang `Cache-Control: no-store` (giữ `no-transform` nếu SSE gốc có).
  3. Phân biệt UX 403 cho `ta` ở `apps/web/src/components/profile/mcp-token-card.tsx` (ẩn badge/form/danh sách và hiện thông báo trung tính `mcp-token-forbidden-notice`, xử lý 403 cả lúc tạo và thu hồi).
  4. Chống tràn ngang 320px với tên thiết bị 80 ký tự không dấu cách ở `mcp-token-card.tsx` (`max-w-full`, `min-w-0`, `flex-wrap` cho nút xác nhận thu hồi).
  5. Tách câu lỗi thiếu media khi `update_assignment_prompt` chuyển `ready` ở `apps/server/src/lib/mcp/server.ts`.
  6. Đẩy lọc `query` và `LIMIT`/`OFFSET` xuống SQLite trong `listAssignmentPrompts` và `listAssignmentTests` (`apps/server/src/lib/assignments/assignment-service.ts`) qua `db.batch`.
- **Explicit Non-Goals:**
  - Không thêm migration DB, cột shadow normalized hay FTS5.
  - Không sửa `packages/infra/*`, `.github/workflows/*`, hay `apps/e2e/src/boot.ts`.
  - Không sửa `BankLinkPanel`, `GoogleLinkCard`, `ProfileRoute`, `mcp-token-contracts.ts`, hay policy `canPublishGrade`.
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Parity `AUTH_ASSUME_EMAIL_VERIFIED` trên `/mcp` và `Cache-Control: no-store` trên mọi response `handler.fetch` | P1 |
| 2 | Tách thông báo thiếu media ở `update_assignment_prompt` và đẩy lọc `query` + `LIMIT`/`OFFSET` xuống SQLite | P1 |
| 3 | UX phân quyền `ta` (403) + chống tràn ngang 320px trên `McpTokenCard` và kiểm chứng Chromium/`design:compare` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Staging Email Verification Parity & No-Store Headers](./phase-01-start.md) | Done |
| 2 | [Phase 2: MCP Update Error Copy & SQLite Query Pagination](./phase-02-mcp-server-and-sqlite-pagination.md) | Done |
| 3 | [Phase 3: Profile TA 403 UX, 320px Overflow & Verification](./phase-03-profile-ta-ux-320px-and-verification.md) | Done |

## Acceptance Criteria

- [x] `AUTH_ASSUME_EMAIL_VERIFIED="true"` cho phép giáo viên allowlist chưa xác thực email gọi `/mcp`, mặc định `false` (fail-closed), vẫn chặn email ngoài allowlist, `ta`, và `student`.
- [x] Mọi response của `/mcp` (kể cả 200, 202, 405 từ `handler.fetch`) đều có `Cache-Control` chứa `no-store` mà không mutate immutable `Headers`.
- [x] `update_assignment_prompt` từ chối chuyển `ready` khi thiếu media bằng thông báo nhánh update (không chứa `"đã lưu ở trạng thái nháp"`), trong khi nhánh create giữ nguyên copy cũ.
- [x] `listAssignmentPrompts` và `listAssignmentTests` lọc `query` và phân trang `LIMIT`/`OFFSET` trực tiếp trên SQLite trong 1 `db.batch`, xử lý đúng ký tự wildcard (`%`, `_`, `\`), tiếng Việt có chữ hoa có dấu (`Đề`), `offset >= total`, và loại trừ library/demo.
- [x] `McpTokenCard` ẩn badge/form/danh sách khi `isLoading` hoặc `403`, hiển thị `mcp-token-forbidden-notice` trung tính, xử lý 403 ở cả create/revoke, và không tràn ngang ở `320px` với tên thiết bị 80 ký tự không dấu cách (kể cả khi mở xác nhận thu hồi).
- [x] Toàn bộ unit/integration tests server & web, `pnpm check`, `pnpm check-types`, `pnpm test:topology-drift`, kiểm chứng Chromium 320px/1440px/768px/375px và `pnpm design:compare --screens t-profile` đều pass.

## Gates & Review Log

- **Kongming Checkpoint #1 (Post-investigation)**: GO (2026-11-30).
- **Plan Validation (`ak plan validate`)**: PASS (`valid: true`, 0 errors).
- **Red-Team 4-Lens Audit (Assumptions / Failure / Scope / Security)**: PASS — verified fail-closed default `assumeEmailVerified`, immutable Response header clone + `NULL_BODY_STATUSES = [204, 205, 304]` + SSE `no-transform`, SQLite Vietnamese case variants (`Đ`/`đ`) + `limit >= 1` clamping + `db.batch` count accuracy, and `isForbidden` precedence over stale `data`.
- **Kongming Checkpoint #2 (Post-plan-gates)**: CONDITIONAL GO resolved — all 3 phase files populated with full specs, TDD steps, and Failure Protocols; 5 technical risks addressed in Phase 1–3 specs.
- **Kongming Checkpoint #3 (Post-implementation)**: CONDITIONAL GO resolved — fixed 320px confirm-revoke flexbox crush (`min-w-[min(100%,11rem)] flex-1`) in `mcp-token-card.tsx` and verified bounding boxes + visual screenshots in Chromium.
- **Local `code-reviewer`**: `0 Critical / 3 Important / 4 Minor` — resolved 3/3 Important and 2 full + 1 partial Minor; re-verified full `pnpm test`, `biome check .`, `pnpm check-types`, and `pnpm build`.
- **Kongming Checkpoint #4 (Post-review)** & **Checkpoint #5 (Pre-ship)**: GO.

<!-- slug: 1034-mcp-harden-staging-email-verification -->
