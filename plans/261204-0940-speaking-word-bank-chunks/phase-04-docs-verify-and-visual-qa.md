---
phase: 4
title: "Docs Sync, Local Gates & 3-Viewport Light/Dark Visual QA"
status: done
priority: P2
effort: "2h"
dependencies: [1, 2, 3]
---

# Phase 4: Docs Sync, Local Gates & 3-Viewport Light/Dark Visual QA

## Goal

Cập nhật tài liệu kiến trúc/thiết kế (`DESIGN.md`, `docs/claude-desktop-mcp.md`), chạy đầy đủ bộ local quality gates và kiểm tra trực quan/a11y trên 3 kích thước màn hình ở cả Light và Dark mode kèm ảnh chụp bằng chứng vào `plans/reports/`.

## Files to Modify / Create

- Modify: `DESIGN.md`
- Modify: `docs/claude-desktop-mcp.md` (nếu có phần tham số `create_assignment_prompt` / `update_assignment_prompt`)
- Create: `plans/reports/<issue>-speaking-word-bank-*.png` (bằng chứng visual cho POT khi triển khai xong)

## Tasks & Steps

### Task 4.1 — Đồng bộ tài liệu `DESIGN.md` và `docs/claude-desktop-mcp.md`
- **Target:** `DESIGN.md`, `docs/claude-desktop-mcp.md`.
- **Steps:**
  1. Kiểm tra `docs/claude-desktop-mcp.md`: bổ sung ví dụ prompt Speaking có Word Bank trong mục 3 (*Ví dụ prompt sử dụng*) và bổ sung ghi chú về `wordBank` (Speaking-only, tối đa 40 mục) cùng hành vi `note` trên Speaking (hiển thị cho học viên như hướng dẫn thêm, tự ẩn dòng `Answer key:`/`Đáp án:`) vào mục 4 (*Lưu ý vận hành & giới hạn an toàn*).
  2. Bổ sung mục quy ước hiển thị **Speaking Word Bank (`SpeakingWordBankCard`)** vào `DESIGN.md`: nêu rõ dùng token full-strength `bg-warn-soft`, `border-reading-highlight-border`, chip `bg-reading-highlight border-reading-highlight-border`, nhấn đậm cụm chính (`font-semibold text-foreground`) vs nhạt nghiêng phần chỗ điền (`font-normal italic text-muted-foreground dark:text-foreground/80`) và header subtitle/count dùng `text-muted-foreground dark:text-foreground/80` để đạt WCAG AA ≥ 4.5:1 và 1.4.11 ≥ 3:1 ở cả Light và Dark mode.
- **Acceptance criteria:** Không phát sinh file docs dư thừa; mọi đường dẫn và tên token khớp chính xác với code.

### Task 4.2 — Chạy toàn bộ Local Quality Gates
- **Steps:**
  1. Chạy `pnpm exec biome check .` (nếu lỗi format ở file vừa sửa, chạy `pnpm check:fix` rồi kiểm lại).
  2. Chạy `pnpm check-types`.
  3. Chạy unit/integration test theo từng workspace (`pnpm --filter @teacher-os/api test`, `pnpm --filter @teacher-os/ui test`, `pnpm --filter @teacher-os/db test`, `pnpm --filter server test`, `pnpm --filter web test`, `pnpm --filter student test`).
  4. **Lưu ý theo `AGENTS.md`:** Không chạy full E2E suite ở local khi triển khai feature/bugfix; chỉ chạy spec E2E lẻ liên quan (ví dụ `student-quiz-media` hoặc spec Speaking mới nếu bổ sung) với port override `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103`.
- **Acceptance criteria:** `biome check`, `check-types` và toàn bộ Vitest suites pass 100%, không bỏ qua hay nới lỏng assertion.

### Task 4.3 — Kiểm tra trực quan 3 Viewport × Light/Dark & Accessibility (`REVIEW.md`)
- **Steps:**
  1. Khởi động local stack (`boot:api`, `web` 8001, `student` 8003 — hoặc override port 8100/8101/8103 nếu cổng 8000 bận) với dữ liệu mẫu chứa bài *Lesson 1 Homework 5.1* (legacy 12 chunks + dòng `Answer key:`) và một bài Speaking mới dùng `wordBank` có cấu trúc.
  2. Kiểm tra màn làm bài học viên (`QuizTakeView`) và màn xem trước / soạn đề giáo viên tại 3 viewport: `1440×900` (desktop), `768×1024` (tablet), `375×812` (mobile) ở cả **Light mode** và **Dark mode** (và kiểm tra reflow 320px):
     - Xác nhận 12 chunks hiển thị dạng chip gọn gàng, không tràn ngang, cụm chính đậm và chỗ điền nhạt nghiêng.
     - Xác nhận dòng `Answer key: Students' own answers...` biến mất hoàn toàn trên màn học viên và tab xem trước học viên.
     - Kiểm tra keyboard focus trên `SpeakingWordBankEditor` (Tab/Enter/xóa chip) và không vi phạm accessibility.
  3. Chụp screenshot bằng dữ liệu seed/e2e lưu vào `plans/reports/` (`1140-speaking-word-bank-*.png`) để dùng cho PR và comment POT trên GitHub Issue, và kiểm tra lại ảnh bằng `read_file`.
- **Acceptance criteria:** Đủ bằng chứng ảnh 3 viewport (Light/Dark) sạch dữ liệu nhạy cảm, không lỗi console/overflow.

## Verification

- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/ui test && pnpm --filter @teacher-os/db test && pnpm --filter server test && pnpm --filter web test && pnpm --filter student test`

## Risks & Mitigations

- **Quên dừng `boot:api` / Vite sau visual QA:** Tuân thủ quy tắc quản lý tiến trình trong `AGENTS.md` / `ak-process-management`, dừng sạch process nền đã khởi chạy sau khi chụp ảnh xong.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
