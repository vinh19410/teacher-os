---
phase: 3
title: "Docs Sync, Changelog & Full Local Quality Gates"
status: pending
priority: P1
effort: "30m"
dependencies: [2]
---

# Phase 3: Docs Sync, Changelog & Full Local Quality Gates

## Goal
Cập nhật tài liệu (`README.md`, `docs/system-architecture.md`, `CHANGELOG.md`) khớp cơ chế backoff/giới hạn retry Zoom Trash mới và chạy toàn bộ cổng kiểm tra local (`biome check`, `check-types`, `pnpm test`).

## Files to Create / Modify
- Modify: `README.md`
- Modify: `docs/system-architecture.md`
- Modify: `CHANGELOG.md`

## Tasks & Steps

### Task 3.1 — Cập nhật `README.md`, `docs/system-architecture.md` và `CHANGELOG.md`
- Goal: Tài liệu vận hành Zoom và changelog phản ánh đúng hành vi sau #1004; không còn dòng tồn đọng `#1004` ở phần giới hạn mở.
- Target files and symbols: `README.md` (mục `### Zoom (Server-to-Server OAuth)`), `docs/system-architecture.md` (dòng Cron Triggers), `CHANGELOG.md` (mục `## 2026-11-30` → `### Changed`)
- Steps:
  1. Trong `README.md`:
     - Cập nhật gạch đầu dòng scope Trash (~dòng 78): nêu rõ khi lỗi quyền (`403` / `zoomCode 4711` / `zoomCode 104`, có tự làm mới `tokenCache` 1 lần nếu `4711` dùng token cache cũ) cron dừng retry tự động ngay sau lần đầu; khi lỗi tạm thời (`429`/`5xx`/mạng) cron backoff mũ `1h -> 2h -> 4h -> 8h -> 16h -> 24h` tối đa `8` lần thử trong vòng `7 ngày` kể từ lúc upload; giáo viên/quản trị vẫn có thể bấm `Đồng bộ recording` để thử Trash thủ công sau khi cấp scope.
     - Ở gạch đầu dòng giới hạn còn mở (~dòng 85): gỡ bỏ nội dung `Giới hạn còn mở: retry Trash chưa có backoff khi thiếu scope kéo dài (#1004).` gọn gàng.
  2. Trong `docs/system-architecture.md` (~dòng 43): cập nhật mô tả phần Zoom Trash thành có phân loại lỗi & backoff giới hạn (`permanent stop on 403/4711/104 with stale-token refresh on 4711, 1h→24h exponential backoff capped at 8 attempts / 7 days on transient 429/5xx, pending prioritized over failed`).
  3. Trong `CHANGELOG.md`: thêm 1 mục tiếng Việt dưới `## 2026-11-30` → `### Changed` mô tả ngắn gọn thay đổi của `(#1004)`. Tuyệt đối không sửa `package.json`.
- Success criteria: Docs và changelog chính xác, không còn ghi nhận #1004 là giới hạn còn mở, `package.json` giữ nguyên version.
- Verify: `! grep -n "retry Trash chưa có backoff" README.md && git diff -- package.json | wc -l | grep -Fx "0"` thoát mã 0.

### Task 3.2 — Chạy toàn bộ cổng kiểm tra local
- Goal: Toàn bộ repo pass lint/format, typecheck và full test suite local (không chạy full E2E local theo `AGENTS.md`).
- Target files and symbols: toàn bộ workspace
- Steps:
  1. Chạy `pnpm exec biome check .` (nếu có lỗi format thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  2. Chạy `pnpm check-types`.
  3. Chạy `pnpm test`.
- Success criteria: Cả 3 lệnh thoát mã 0 với 0 test fail và 0 lỗi type/lint.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm test` thoát mã 0.

## Verification
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm test`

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
