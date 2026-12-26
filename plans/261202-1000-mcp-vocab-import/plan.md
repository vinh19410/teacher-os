---
title: "Thêm import & biên tập bộ từ vựng qua Remote MCP (/mcp)"
description: "Mở rộng Remote MCP server (/mcp) với 9 tool quản trị bộ từ vựng trong Ngân hàng từ vựng của tổ chức (class_id IS NULL), dùng chung vocab-service.ts với HTTP kernel routes."
status: completed
priority: P1
effort: "1d"
tags: [mcp, vocab, server, docs]
created: 2026-12-02
---

# Thêm import & biên tập bộ từ vựng qua Remote MCP (`/mcp`)

## Overview

Mở rộng Remote Streamable HTTP MCP server (`/mcp`) từ phạm vi hiện tại (chỉ soạn bài tập & Full Test) sang cho phép giáo viên dùng Claude Desktop tạo nhóm, xem/tìm kiếm, import (JSON hoặc CSV) và biên tập bộ từ vựng + từng mục từ trong **Ngân hàng từ vựng của tổ chức** (`vocab_deck.class_id IS NULL`, quản lý tại `/teacher/vocab`).

## Advisor Scope Lock

- **Locked Scope:**
  - 9 MCP tools mới (tổng 19 tools cùng 10 assignment tools): `get_vocab_catalog`, `list_vocab_groups`, `create_vocab_group`, `list_vocab_decks`, `get_vocab_deck`, `import_vocab_decks`, `append_vocab_words`, `update_vocab_deck`, `upsert_vocab_word`.
  - 1 MCP resource (`teacheros://catalog/vocab`) và 1 MCP prompt (`import_vocab_decks`).
  - Trích xuất dịch vụ dùng chung `apps/server/src/lib/vocab/vocab-service.ts` cho 6 nhánh của `apps/server/src/routes/vocab-teacher.ts` và các MCP vocab tools, giữ nguyên 100% hành vi HTTP hiện hữu.
  - Cập nhật `scopes: ["assignments:write", "vocab:write"]` trong `apps/server/src/routes/mcp.ts`.
  - Cập nhật tài liệu `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` và pointer `docs/codebase-summary.md`.
- **Explicit Non-Goals:**
  - Không có tool xoá (`delete`/`remove`) nhóm, bộ từ hay từ vựng qua MCP.
  - Không đọc/ghi lớp học, học viên, gợi ý (`vocab_suggestion`), tiến độ hay bộ từ gắn lớp (`vocab_deck.class_id IS NOT NULL`).
  - Không nhận hoặc trả `audioKey` / `audioUrl` thô qua MCP (chỉ trả `hasAudio: boolean`).
  - Không thay đổi DB schema / Drizzle migration và không chỉnh UI `apps/web/src/components/profile/mcp-token-card.tsx` trong đợt beta này (sẽ ghi chú ở docs rằng PAT hiện hữu dùng chung cả Assignments và Ngân hàng từ vựng, và đề xuất cập nhật copy UI ở follow-up).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Tách `vocab-service.ts` dùng chung cho HTTP `/api/kernel/vocab/*` và MCP mà không gây regression HTTP | P1 |
| 2 | Bổ sung 9 MCP vocab tools, resource `teacheros://catalog/vocab`, prompt `import_vocab_decks` với bảo mật bank-only & IDOR chặt chẽ | P1 |
| 3 | Cập nhật `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` & `docs/codebase-summary.md` phản ánh đúng hợp đồng mới | P2 |
| 4 | Vượt qua toàn bộ local gates, isolated code review, PR beta vào `develop`, Deploy Staging và smoke check + POT | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Shared Vocab Service & HTTP Refactor](./phase-01-start.md) | Pending |
| 2 | [Phase 2: MCP Vocab Surface & Integration Tests](./phase-02-mcp-vocab-surface-and-tests.md) | Pending |
| 3 | [Phase 3: Documentation Sync](./phase-03-docs-sync.md) | Pending |
| 4 | [Phase 4: Verify, Review, Ship Beta & POT](./phase-04-verify-review-ship-beta.md) | Pending |

## Success Criteria

- [x] `apps/server/src/routes/vocab-teacher.test.ts` pass 14/14 nguyên vẹn sau khi refactor 6 route sang `vocab-service.ts`.
- [x] `apps/server/src/routes/mcp.test.ts` xác nhận đúng 19 tools (0 tool `delete`/`remove`), đọc đủ resource & prompt.
- [x] `apps/server/src/routes/mcp-vocab.test.ts` pass toàn bộ kịch bản CSV/JSON import, `duplicateTitles`, find-or-create group (Vietnamese NFC + concurrent race), append, update deck, patch upsert word (giữ audio), IDOR/class-deck isolation, pagination & `CHARACTER_LIMIT`.
- [x] `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` và `docs/codebase-summary.md` khớp 100% với code.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test` xanh; PR vào `develop` merge thành công; `ci.yml` + `deploy-staging.yml` xanh; live staging `POST /mcp` trả `401` kèm `cache-control: no-store`; issue có comment POT.

## Red Team Review

### Session — 2026-12-02
**Findings:** 22 raw → 11 deduplicated (2 Critical, 5 High, 4 Medium; 10 accepted/partial, 1 rejected scope change out-of-scope)
**Severity breakdown:** 2 Critical, 5 High, 4 Medium (deduplicated)

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `tsc --noEmit` fails with `composite`/`emitDeclarationOnly` (`TS5053`); use `pnpm --filter server check-types` | Critical | Accept | Phase 1 |
| 2 | `ak plan update 261202-1000` fails (`plan not found`); use `261202-1000-mcp-vocab-import` consistently & populate issue from Step B | Critical | Accept | Phase 4 |
| 3 | Global `vocab:write` scope widens existing PATs without UI notice | High | Accept (partial: disclose in docs + follow-up; keep no DB/UI change per Scope Lock) | `plan.md`, Phase 3 |
| 4 | `duplicateTitles` contract (non-blocking warning), `isNull(classId)`, `groupId: undefined -> null`, empty guards & JSON 500-word total cap | High | Accept | Phase 1, Phase 2 |
| 5 | `listVocabDecks` D1 100-bind limit (`limit` cap + `inArray` chunk 50), `LIKE` `ESCAPE '\\'`, non-ASCII JS pagination | High | Accept | Phase 1 |
| 6 | `updateVocabDeck` IDOR oracle (`requireOrgDeck` must precede `requireOrgGroup`) & orphan group guard | High | Accept | Phase 1, Phase 2 |
| 7 | Missing exact `outputSchema`, `structuredContent` keys, `annotations` for 9 tools & pagination/limit for `list_vocab_groups` | High | Accept | Phase 2 |
| 8 | Missing non-empty `word`/`translation` guards on `upsert_vocab_word` / `append_vocab_words` JSON & `title` derivation bounds | Medium | Accept | Phase 1, Phase 2 |
| 9 | 512 KiB `/mcp` body limit vs 500 words with long examples | Medium | Accept (document in catalog & docs) | Phase 2, Phase 3 |
| 10 | Staging `401` smoke check verifies auth boundary only (not tool runtime) | Medium | Accept (clarify scope + rely on `@modelcontextprotocol/client` integration tests) | Phase 4 |
| 11 | Docs sync missing `helpers.ts` in `system-architecture.md` & `vocab-service.ts` in `codebase-summary.md` | Medium | Accept | Phase 3 |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-mcp-vocab-surface-and-tests.md`, `phase-03-docs-sync.md`, `phase-04-verify-review-ship-beta.md`
- Decision deltas checked: 11
- Reconciled stale references: 4 (plan identifier `261202-1000` → `261202-1000-mcp-vocab-import`, `tsc --noEmit` → `pnpm --filter server check-types`, `list_vocab_groups` pagination + `outputSchema` table added, `docs/codebase-summary.md` + `helpers.ts` added to Phase 3)
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Standard (4 phases — Fact Checker + Contract Verifier)
- **Claims checked:** 24
- **Verified:** 24 | **Failed:** 0 | **Unverified:** 0

<!-- slug: mcp-vocab-import -->
