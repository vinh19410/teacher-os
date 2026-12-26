---
title: "Phase 3: Documentation Sync"
status: completed
priority: P2
effort: "45m"
dependencies: [2]
---

# Phase 3: Documentation Sync

## Goal

Cập nhật tài liệu người dùng (`docs/claude-desktop-mcp.md`) và tài liệu kiến trúc (`docs/system-architecture.md`, `docs/codebase-summary.md`) để phản ánh đầy đủ khả năng import/biên tập bộ từ vựng qua MCP cùng các giới hạn, phạm vi PAT và ranh giới an toàn.

## Files to Create / Modify

- Modify: `docs/claude-desktop-mcp.md`
- Modify: `docs/system-architecture.md`
- Modify: `docs/codebase-summary.md`

## Tasks & Steps

### Task 3.1 — Hỏi cố vấn `kongming` cho docs update (`ak-docs --advice`)
- **Goal:** Xác nhận nội dung nên giữ, cắt hoặc cấu trúc lại trong docs trước khi sửa.
- **Target files and symbols:** `docs/claude-desktop-mcp.md`, `docs/system-architecture.md`, `docs/codebase-summary.md`.
- **Steps:**
  1. Spawn `kongming` tóm tắt các thay đổi hợp đồng MCP từ vựng và hỏi điểm cần lưu ý khi cập nhật 3 file docs.
- **Success criteria:** Nhận được phản hồi tư vấn (hoặc ghi nhận miss theo protocol nếu lỗi).
- **Verify:** `no verification needed`.

### Task 3.2 — Cập nhật `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` và `docs/codebase-summary.md`
- **Goal:** Đồng bộ hướng dẫn giáo viên, bản đồ ranh giới hệ thống và chỉ mục mã nguồn với code đã hoàn thiện.
- **Target files and symbols:** `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` (bảng Boundary map dòng `/mcp`), `docs/codebase-summary.md` (dòng vocab teacher). <!-- Updated: Red-Team #11 -->
- **Steps:**
  1. Trong `docs/claude-desktop-mcp.md`:
     - Cập nhật tiêu đề/mô tả đầu trang gồm cả Ngân hàng từ vựng (`/teacher/vocab`).
     - Bổ sung ví dụ prompt tạo/import bộ từ vựng (từ chủ đề, từ CSV/bảng nhiều buổi, bổ sung từ, sửa IPA/ví dụ).
     - Ghi rõ quy tắc an toàn: chỉ vào `class_id = null`, không tác động lớp/học viên, giới hạn 50 bộ / 500 từ / 512 KiB (khuyến nghị 100–200 từ/lần khi dùng JSON có ví dụ dài), `duplicateTitles` cảnh báo không chặn, nhóm tự tìm/tạo theo `group_name`, không có tool xoá, không upload audio qua MCP, và nêu rõ mọi mã kết nối MCP hiện có đều dùng chung phạm vi soạn đề (`assignments:write`) và Ngân hàng từ vựng (`vocab:write`) và có thể thu hồi bất kỳ lúc nào tại `/teacher/profile`. <!-- Updated: Red-Team #3, #9 -->
  2. Trong `docs/system-architecture.md`: cập nhật dòng bảng Boundary map của `/mcp` liên kết thêm `apps/server/src/lib/mcp/helpers.ts`, `apps/server/src/lib/mcp/vocab-tools.ts`, `apps/server/src/lib/mcp/vocab-catalog.ts`, `apps/server/src/lib/vocab/vocab-service.ts`, scope `vocab:write`, và ranh giới bank-only (`class_id IS NULL`) + không `audioKey`/`audioUrl`. <!-- Updated: Red-Team #11 -->
  3. Trong `docs/codebase-summary.md`: bổ sung `apps/server/src/lib/vocab/vocab-service.ts` vào mục hướng dẫn tìm code từ vựng giáo viên (dòng 71). <!-- Updated: Red-Team #11 -->
  4. Kiểm tra link tương đối trong các file docs đều tồn tại và mỗi file dưới 800 dòng.
- **Success criteria:** Tài liệu ngắn gọn, chính xác với code và test, không link gãy.
- **Verify:** `pnpm exec biome check docs/claude-desktop-mcp.md docs/system-architecture.md docs/codebase-summary.md` exits 0 và tất cả đường dẫn liên kết tồn tại.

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
