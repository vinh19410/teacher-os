---
title: "Cho phép giáo viên chọn nhiều đề và giao 1 lần cho lớp"
description: "Nâng cấp AssignClassPromptModal sang chọn nhiều đề (<= 20 đề/lượt), bổ sung POST /api/classes/:id/assignments/bulk nguyên tử/an toàn D1, và phát 1 thông báo gộp kèm email digest mỗi học viên."
status: completed
priority: P1
effort: "4h"
issue: 1219
branch: vinh19410/feat-bulk-assign-to
tags: [feature, fullstack, web, server, api, assignments]
created: 2026-12-07
---

# Cho phép giáo viên chọn nhiều đề và giao 1 lần cho lớp

## Overview

Nâng cấp luồng giao bài tập trong `AssignClassPromptModal` (`/classes/$classId` tab `Buổi học & luyện tập` và `SessionMaterialsModal`) để giáo viên có thể chọn nhiều đề sẵn sàng (từ nhiều kỹ năng/từ khóa tìm kiếm khác nhau) rồi giao trong 1 lần, dùng chung hạn nộp, buổi học (tuỳ chọn), lời nhắn và danh sách học viên nhận bài:

- **Chọn 1 đề (`K = 1`):** Giữ nguyên đường đi `POST /api/classes/:id/assignments`, copy/CTA/toast/preview để đạt **0% regression** trên toàn bộ 6 E2E specs và unit tests hiện có.
- **Chọn nhiều đề (`2 <= K <= 20`):** Gọi endpoint mới `POST /api/classes/:id/assignments/bulk` (`CLASS_ASSIGNMENT_BULK_MAX_PROMPTS = 20`), kiểm tra điều kiện all-or-nothing trước khi ghi, đóng gói toàn bộ `K` lệnh `INSERT class_assignment` có SQL guard trong Batch #1, dàn phẳng target chunks 15 dòng (`<= 50` statements/batch, compensating cleanup nếu Batch #2+ lỗi), catch-up TOCTOU bằng 1 query SQL, và phát **1 thông báo gộp `assignment_published` / học viên** kèm email digest liệt kê đủ `K` bài có link `/learn/quizzes/:id`.

## Locked Decisions & Non-Goals

- **D1 (Endpoint tách riêng):** Giữ `POST /api/classes/:id/assignments` nguyên vẹn cho `K = 1`; thêm `POST /api/classes/:id/assignments/bulk` cho `K >= 2` (tối đa `20` đề/lượt).
- **D2 (Shared batch settings):** Tất cả đề trong 1 lượt giao dùng chung hạn nộp, buổi học gắn kèm (tuỳ chọn), lời nhắn và danh sách học viên.
- **D3 (1 grouped notification per student):** Dùng lại `eventType: "assignment_published"`, `refType: "class_assignment_batch"`, `linkPath` không query string (`/classes/:id/sessions/:date` nếu gắn buổi, `/assignments` nếu không), kèm `htmlBody` + `textBody` liệt kê toàn bộ `K` bài với link làm bài trực tiếp.
- **D4 (Bảo toàn selector test & a11y):** Giữ `<button type="button" aria-pressed>` cho từng đề (đổi vòng tròn thành ô vuông `rounded-[4px]`), giữ 1 vùng `aria-live="polite"`, không tạo chip chứa tên đề hay checkbox `"Chọn tất cả"` ở cột trái, giữ `<select aria-label="Chọn đề để xem trước">` ngoài `previewTrigger.parentElement`.
- **Explicit Non-Goals:**
  - Không sửa `AssignPromptToClassesModal`.
  - Không hỗ trợ hạn nộp / lời nhắn / học viên riêng cho từng đề trong cùng 1 lượt giao.
  - Không thêm DB migration hoặc thay đổi schema.
  - Không thêm MCP tool mới.
  - Không chạy full E2E suite ở local (`AGENTS.md`).
  - Không bump `package.json` version.

## Architecture & Invariants

```mermaid
flowchart TD
    UI["AssignClassPromptModal (K=1 vs K>=2)"] -->|"K = 1"| SingleAction["assign-class-prompt -> POST /api/classes/:id/assignments"]
    UI -->|"K >= 2"| BulkAction["assign-class-prompts-bulk -> POST /api/classes/:id/assignments/bulk"]
    BulkAction --> Route["kernel.ts: auth + canPublishGrade + classAssignmentBulkCreateSchema"]
    Route --> Svc["createClassAssignmentsBulk (validate all prompts, class, session, due, roster, cap<=200)"]
    Svc --> Batch1["Batch #1 (<= 50 stmts): K guarded class_assignment inserts + target chunks (15 rows)"]
    Batch1 --> BatchN["Batch #2..M (if K*S targets overflow 50 stmts) + compensating cleanup on failure"]
    BatchN --> CatchUp["1 SQL TOCTOU catch-up query (when targetScope='class')"]
    CatchUp --> Notif["emitNotifications: 1 grouped assignment_published + email digest per student"]
```

- **D1 bind-parameter safety:** Mỗi `INSERT class_assignment` có SQL guard chạy 1 statement riêng (`~28` binds `< 100`), mỗi target insert chunk tối đa `15` dòng (`75` binds `< 100`), mỗi `db.batch` tối đa `50` statements (`D1_BATCH_STATEMENT_LIMIT = 50`).
- **Thứ tự hiển thị tất định:** Gán `createdAt = new Date(baseMs - index)` (`createdAt <= now`) để `snapshot.ts` (`ORDER BY created_at DESC, id DESC`) trả về đúng thứ tự giáo viên chọn.
- **Single `[aria-live="polite"]`:** Thanh tóm tắt chọn đề không đặt `aria-live="polite"`, giữ nguyên 1 vùng live cho sĩ số học viên.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts, Grouped Notifications & Bulk API](./phase-01-contracts-notifications-and-bulk-api.md) | Completed |
| 2 | [Phase 2: Web Store & Multi-Select Modal](./phase-02-web-store-and-multi-select-modal.md) | Completed |
| 3 | [Phase 3: QA, Targeted E2E, Visual Audit, Docs & Dual-Stage Ship](./phase-03-qa-e2e-visual-audit-docs-and-dual-ship.md) | Completed |

## Validation Log

### Session — 2026-12-07 (Red-Team & Validation Gate via `research` subagent)
- Verified all referenced file paths, schemas, contracts, D1 bind/batch bounds, notification templates, and E2E/unit selectors against the live codebase (`ak plan validate` passed `[OK]`).
- Applied all 6 findings from the review (1 Critical, 3 High, 1 Medium, 1 Low) into `plan.md` and `phase-01..03`.

## Red Team Review

### Session — 2026-12-07
**Reviewer:** Fresh-context `research` subagent (`ed0f2189`) across Path/Symbol, Security/D1, Failure/Atomicity, Frontend/A11y/E2E, and `--advice` Handover lenses.
**Findings:** 6 accepted (1 Critical, 3 High, 1 Medium, 1 Low), 0 rejected.

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `POST /classes/:id/assignments` in `kernel.ts` omits `code` in error JSON; bulk route MUST return `{ error, code, ...(reason) }` and align `CLASS_ASSIGNMENT_SERVICE_CODES` with `CLASS_ASSIGNMENT_ERROR_CODES` | Critical | Accept | `phase-01`, `phase-02` |
| 2 | Bulk `catch` block must NOT copy `createClassAssignment`'s `explicit_students` bug; check cap -> `promptIds` (`404`/`400`) -> `validSessionDate` (`409`), plus compensating cleanup on Batch #2+ failure (`requireActiveClass: false`) | High | Accept | `phase-01` |
| 3 | Clarify Batch #1 SQL cap guard `< 200` / `<= 200 - (K - index)` for sequential statements in one transaction and test `existingCount = 199, K = 2` | High | Accept | `phase-01` |
| 4 | Modal must branch bulk toast on `promptCount > 1` (survives `committed -> reconcile`), reset on `classGroup.id` change while open, and clear non-blocked `submit.error` on prompt/session change | High | Accept | `phase-02` |
| 5 | Pin exact CTA label (`"Giao bài tập"` for `K = 0,1`, `"Giao ${K} bài tập"` for `K >= 2`) and use `new Date(baseMs - index)` so `createdAt <= now` | Medium | Accept | `plan.md`, `phase-02`, `phase-03` |
| 6 | Fix `20 × 40` flattened target chunk math (`20 + ceil(800/15) = 20 + 54 = 74`, whereas unflattened is `80`; clarify `K * S` flattened calculation in test) and replace `<issue>` placeholder once issue is created | Low | Accept | `phase-01` |

## Success Criteria

- [x] `packages/api`, `apps/server`, `apps/web` TDD unit & integration tests pass 100%.
- [x] Targeted E2E `apps/e2e/specs/class-assign.spec.ts` passes (`E2E_*_PORT=8200..8205`) with 6 POT screenshots (3 viewports × light/dark) verified sạch overflow.
- [x] Full local gates (`pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `CI=1 pnpm test`, `pnpm design:compare`) pass 100%.
- [x] Local `code-reviewer` + `kongming` checkpoints + docs updated cleanly.
- [ ] Beta PR merged to `develop` (CI & Staging Deploy green), clean cherry-pick Stable PR merged to `main` (CI & Prod Deploy green), POT comment posted on GitHub issue.

<!-- slug: bulk-assign-class-prompts -->
