---
title: "Phase 3: Documentation Sync"
status: completed
priority: P2
effort: "45m"
dependencies: [2]
---

# Phase 3: Documentation Sync

## Goal

Cập nhật tài liệu người dùng (`docs/claude-desktop-mcp.md`) và tài liệu kiến trúc (`docs/system-architecture.md`, `docs/codebase-summary.md`) để phản ánh chính xác khả năng xem lớp/buổi học và gán bài tập cho buổi học qua Remote MCP cùng các ranh giới an toàn và phạm vi quyền PAT mới.

## Files to Create / Modify

- Modify: `docs/claude-desktop-mcp.md`
- Modify: `docs/system-architecture.md`
- Modify: `docs/codebase-summary.md`

## Tasks & Steps

### Task 3.1 — Cập nhật 3 tài liệu MCP & kiến trúc
- **Goal:** Đồng bộ hướng dẫn giáo viên, bản đồ ranh giới hệ thống và chỉ mục mã nguồn với code đã triển khai ở Phase 1–2.
- **Target files and symbols:** `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` (dòng `/mcp` trong Boundary map và 2 rule MCP ở Architectural rules), `docs/codebase-summary.md` (dòng MCP starting files).
- **Steps:**
  1. Trong `docs/claude-desktop-mcp.md`:
     - Cập nhật tiêu đề/mô tả đầu trang gồm soạn bài tập, Full Test, Ngân hàng từ vựng và **gán bài tập cho buổi học của lớp**.
     - Bổ sung ví dụ prompt ở mục 3 về kiểm tra buổi học của lớp và gán đề vào buổi học cụ thể.
     - Cập nhật mục 4 (Lưu ý vận hành & giới hạn an toàn): nêu rõ chỉ giao đề `ready` cho **cả lớp** (`targetScope = "class"`, 1–100 học viên đang học), **bắt buộc gắn vào một buổi học cụ thể** (`session_date`), chặn lớp tạm dừng và chặn trùng cùng đề trên cùng buổi mặc định, tự động gửi thông báo in-app + email tới học viên giống web, **không lộ dữ liệu cá nhân học viên**, vẫn **không có tool xoá** và vẫn không giao bộ từ vựng lớp / bộ đề tự học / tài liệu mở rộng.
     - Cập nhật mục 5 (Phạm vi quyền của mã kết nối): nêu rõ các PAT hiện có dùng chung 3 quyền `assignments:write`, `vocab:write` và `classes:assign` (có thể gán bài tập và gửi email tới học viên — thu hồi ngay token không còn dùng ở `/teacher/profile`).
  2. Trong `docs/system-architecture.md`: cập nhật dòng `/mcp` trong Boundary map và mục Architectural rules cho MCP thêm `class-assignment-tools.ts`, `class-assignment-service.ts`, scope `classes:assign`, quy tắc whole-class session assignment + 0 PII + lazy `mailer` + `emitNotifications`.
  3. Trong `docs/codebase-summary.md`: cập nhật dòng chỉ mục Remote MCP (`/mcp`) thêm `apps/server/src/lib/mcp/class-assignment-tools.ts` và `apps/server/src/lib/assignments/class-assignment-service.ts`.
  4. Kiểm tra tất cả link tương đối trong 3 file docs đều tồn tại trên đĩa và mỗi file dưới 800 dòng.
- **Success criteria:** Tài liệu ngắn gọn, khớp 100% với hành vi code và test, không link gãy.
- **Verify:** `pnpm exec biome check docs/claude-desktop-mcp.md docs/system-architecture.md docs/codebase-summary.md` exits 0 và các file liên kết đều tồn tại.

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
