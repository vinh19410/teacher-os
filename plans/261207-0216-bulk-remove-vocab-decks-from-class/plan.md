---
title: "Cho phép xóa hàng loạt bộ từ vựng ra khỏi lớp và ngân hàng từ vựng"
description: "Bổ sung API POST /api/kernel/vocab/decks/delete-bulk (<= 50 bộ/lô, D1-safe, dọn R2 không còn tham chiếu qua runInBackground/chunked, giữ vocab_review_log & bản gốc) và nút xoá hàng loạt ngữ cảnh trên thanh chọn nhiều của VocabDeckList."
status: completed
priority: P1
effort: "4h"
issue: 1188
branch: vinh19410/feat-remove-vocab-set
tags: [feature, fullstack, web, server, api, vocab]
created: 2026-12-07
---

# Cho phép xóa hàng loạt bộ từ vựng ra khỏi lớp và ngân hàng từ vựng

## Overview

Nâng cấp `VocabDeckList` (dùng chung tại `/classes/$classId?tab=vocab`, `/vocab`, và `/vocab/groups/$groupId`) để giáo viên có thể tick chọn một, nhiều hoặc cả thư mục bộ từ rồi xoá hàng loạt qua `POST /api/kernel/vocab/decks/delete-bulk` (tối đa `50` bộ/lô, tự chia lô trên client khi chọn `> 50` bộ) với **0 DB migration** và **0 thay đổi schema**.

- **Ngữ cảnh lớp học (`!isHubMode` hoặc toàn bộ bộ chọn đều có `classId != null`):** Nút `"Xoá khỏi lớp"` (`variant="danger"`) mở modal `"Xoá bộ từ khỏi lớp?"` liệt kê xem trước tối đa 5 bộ, nêu rõ bản gốc trong Ngân hàng riêng / Thư viện (nếu có) và lịch sử ôn tập `vocab_review_log` được giữ nguyên.
- **Ngữ cảnh Ngân hàng riêng / hỗn hợp:** Nút `"Xoá bộ từ"` mở modal `"Xoá bộ từ vựng?"`.
- **An toàn D1 & R2:** Xoá tường minh `vocab_card` (trừ `libword-%`), `vocab_suggestion`, `vocab_word`, `vocab_deck` trong 1 `db.batch` (mỗi statement `<= 51` bind vars `< 100`), kiểm tra quyền sở hữu tất cả `deckIds` trước khi xoá (all-or-nothing anti-IDOR), và tối ưu `deleteUnreferencedVocabMediaKeys` truy vấn `.selectDistinct()` theo chunk `<= 50` kết hợp `runInBackground` (`waitUntil`) để không chạm timeout `15s` của client.

## Locked Decisions & Non-Goals

- **A1 (Data semantics):** Xoá vĩnh viễn các bản sao được chọn (`vocab_deck` + `vocab_word` + `vocab_card` [trừ `libword-%`] + `vocab_suggestion`), giữ nguyên `vocab_review_log` và giữ nguyên bản gốc ở Ngân hàng riêng/Thư viện nếu là bản clone. 0 DB migration.
- **A2 (UI entry point & scope):** Đặt nút xoá hàng loạt trên thanh `vocab-bulk-action-bar` ở mọi nơi dùng `VocabDeckList`, tự đổi nhãn theo ngữ cảnh (`"Xoá khỏi lớp"` / `"Xoá bộ từ"`). Đồng bộ ngữ cảnh và chống double-click cho modal xoá lẻ (`deletingDeck`). Không thêm nút mới vào header thư mục.
- **Explicit Non-Goals:**
  - Không thay đổi DB schema / không tạo Drizzle migration mới.
  - Không thêm cơ chế gỡ/chuyển về Ngân hàng riêng (`classId = null`).
  - Không thêm MCP tool mới.
  - Không chạy full E2E suite ở local (`AGENTS.md`).
  - Không bump `package.json` version.

## Architecture & Invariants

```mermaid
flowchart TD
    UI["VocabDeckList (vocab-bulk-action-bar -> Modal xác nhận)"] --> Helper["vocab-deck-folders.ts (chunkBulkDeleteDeckIds + resolveVocabBulkDeleteContext)"]
    Helper --> Bus["DataProvider (data-provider.tsx) / kernelCommand (kernel.ts)"]
    Bus --> Route["POST /api/kernel/vocab/decks/delete-bulk (bodyLimit 16KB)"]
    Route --> Svc["vocab-service.ts: deleteVocabDecks (org check -> media select -> 1 db.batch)"]
    Svc --> Batch["db.batch: delete vocab_card (non-libword) -> vocab_suggestion -> vocab_word -> vocab_deck"]
    Batch --> Media["vocab-media.ts: deleteUnreferencedVocabMediaKeys (runInBackground / chunk <= 50)"]
```

- **D1 bind-variable safety:** `VOCAB_DECK_BULK_DELETE_MAX = 50`, `MAX_MEDIA_REF_CHUNK = 50` → mọi câu SQL giữ `<= 51` bind params (`< 100`).
- **SQLite/D1 FK cascade trap:** Không dựa vào `ON DELETE CASCADE`; xoá tường minh 4 bảng trong 1 `db.batch` (dùng Drizzle `inArray(vocabCard.wordId, db.select({ id: vocabWord.id })...)` + `notLike(vocabCard.wordId, "libword-%")`).
- **Async R2 cleanup vs 15s client timeout:** Khi `deps.runInBackground` tồn tại (`waitUntil` trên production), đẩy `deleteUnreferencedVocabMediaKeys` chạy nền sau `db.batch`; khi `undefined` (unit/integration test), `await` đồng bộ để giữ assertion R2 xác định.
- **Single `[aria-live="polite"]`:** Lỗi trong modal dùng `role="alert"`, không thêm `aria-live="polite"` thứ hai bên cạnh `vocab-copy-live-status`.
- **Selection prune race guard & modal lock:** Guard `if (bulkMoveSaving || bulkDeleteSaving) return;` trong `useEffect` prune selection; chặn `onClose` + `disabled` khi `deleteSaving` / `bulkDeleteSaving`; ẩn nút submit khi `selectedDeckIds.size === 0 && bulkDeleteError`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts & Server Bulk Delete API](./phase-01-contracts-and-server-bulk-delete.md) | Completed |
| 2 | [Phase 2: Web Store, Helpers & Bulk Delete UI](./phase-02-web-store-helpers-and-bulk-delete-ui.md) | Completed |
| 3 | [Phase 3: QA, E2E, Visual Audit, Docs & Dual-Stage Ship](./phase-03-qa-e2e-visual-audit-docs-and-dual-ship.md) | Completed |

## Validation Log

### Session — 2026-12-07 (Red-Team & Validate Gate via `research` subagent)
- Verified all referenced file paths, Drizzle schemas (`packages/db/src/schema/vocab.ts`), contracts (`packages/api/src/contracts.ts`), test suites, UI components (`Button` `variant="danger"`, `Modal`), and package scripts against the repository.
- Applied all 6 findings from the review (see Red Team Review table below).

## Red Team Review

### Session — 2026-12-07
**Reviewer:** Fresh-context `research` subagent (`3e3466a9`) across Security/D1, Frontend/A11y/State, and Path/Symbol Verification lenses.
**Findings:** 6 accepted (2 High, 3 Medium, 1 Low), 0 rejected.

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `deleteUnreferencedVocabMediaKeys` đồng bộ có thể vượt timeout `15s` của `postKernelCommand` khi xoá 50 bộ nhiều media → dùng `deps.runInBackground` (`waitUntil`) ở prod và giữ `await` trong test | High | Accept | `plan.md`, `phase-01` |
| 2 | Modal `bulkDeleteOpen` khi `404` khiến `selectedDeckIds.size === 0` cần ẩn nút submit (giống bulk move) + modal `deletingDeck` & `bulkDeleteOpen` cần chặn `onClose` và `disabled` nút khi saving | High | Accept | `plan.md`, `phase-02` |
| 3 | Single-batch `404`/`outcome-unknown` và multi-batch `404` đầu lô (`deletedDecks === 0`) phải luôn `await refresh()`, và cả `refreshed` lẫn `committed` phải gọi `clearIfMatches("deck", id)` | Medium | Accept | `phase-02` |
| 4 | Dùng Drizzle `inArray(vocabCard.wordId, db.select(...))` + `notLike`, dùng `.selectDistinct()` giữ nguyên raw key trong `vocab-media.ts`, và xác nhận `resolveVocabBulkDeleteContext` xử lý multi-class vs mixed | Medium | Accept | `plan.md`, `phase-01`, `phase-02` |
| 5 | Phase 3 E2E cần dùng `CAPTURE_POT_DIR` vào thư mục scratch hoặc lọc `-g` test mới và chụp đủ 6 ảnh `{desktop,tablet,mobile}-{light,dark}` (helper `auditResponsiveAndCapture` cũ chỉ chụp 4 ảnh) | Medium | Accept | `phase-03` |
| 6 | Ghi rõ `DataProvider` nằm ở `apps/web/src/lib/data-provider.tsx` (re-export qua `data-store.tsx`) trong sơ đồ kiến trúc `plan.md` | Low | Accept | `plan.md` |

## Success Criteria

- [x] `packages/api`, `apps/server`, `apps/web` TDD unit & integration tests pass.
- [x] Targeted E2E `apps/e2e/specs/vocab-deck-groups.spec.ts` passes with port override `8100..8105` + 3-viewport (`1440×900`, `768×1024`, `375×812`) Light/Dark POT screenshots sạch overflow.
- [x] Full gates (`pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, `pnpm design:compare`) pass 100%.
- [x] Local `code-reviewer` + `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md` cập nhật.
- [ ] Beta PR merged to `develop` (CI & Staging Deploy green), clean cherry-pick Stable PR merged to `main` (CI & Prod Deploy green), POT comment posted on GitHub issue.

<!-- slug: bulk-remove-vocab-decks-from-class -->
