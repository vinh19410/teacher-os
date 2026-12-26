---
title: "Cập nhật nhãn hướng dẫn micro shadowing thành 'Nhấn để nói theo câu mẫu'"
description: "Đổi chuỗi nhãn trạng thái chờ của nút ghi âm shadowing từ 'Nhấn để nói đuổi theo câu mẫu' sang 'Nhấn để nói theo câu mẫu' trên component dùng chung và file thiết kế, kèm TDD unit test và E2E assertion."
status: completed
priority: P2
effort: "30m"
tags: [ui, copy, shadowing]
issue: 1095
created: 2026-11-30
branch: vinh19410/fix-shadowing-practice-label
---

# Cập nhật nhãn hướng dẫn micro shadowing thành "Nhấn để nói theo câu mẫu"

## Overview

Đổi nhãn hướng dẫn ở trạng thái chờ (`idle`) bên dưới nút ghi âm trong giao diện luyện tập **Shadowing** từ `"Nhấn để nói đuổi theo câu mẫu"` sang `"Nhấn để nói theo câu mẫu"` trên cả implementation (`packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`) và bản thiết kế đồng bộ (`open-design/shadowing-lesson.html`), kèm kiểm thử tự động theo quy trình TDD (unit test + E2E) và ảnh chụp kiểm chứng đa màn hình.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (dòng ~954): đổi `"Nhấn để nói đuổi theo câu mẫu"` thành `"Nhấn để nói theo câu mẫu"`.
  2. `open-design/shadowing-lesson.html` (dòng 397 và dòng 667): đổi cả hai chỗ `"Nhấn để nói đuổi theo câu mẫu"` thành `"Nhấn để nói theo câu mẫu"` để tài liệu thiết kế khớp với giao diện thật và repo còn 0 kết quả tìm kiếm chuỗi cũ.
  3. `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx`: bổ sung unit test theo TDD khẳng định `"Nhấn để nói theo câu mẫu"` hiển thị khi `mode="take"` và `disableMicrophone={false}`, đồng thời `"Nhấn để nói đuổi theo câu mẫu"` không còn xuất hiện.
  4. `apps/e2e/specs/shadowing-lesson.spec.ts`: bổ sung assertion kiểm tra `Nhấn để nói theo câu mẫu` hiển thị trên màn hình làm bài shadowing của học viên.
  5. `CHANGELOG.md`: thêm một mục mô tả thay đổi tiếng Việt dưới `## 2026-11-30` → `### Changed` gắn số issue.
  6. Hồ sơ plan trong `plans/261130-0650-shadowing-mic-label/` và 4 ảnh chụp POT trong `plans/reports/`.
- **Explicit Non-Goals:**
  - Không sửa `packages/ui/src/components/quiz/shadowing-summary-panel.tsx:56` (`"Bạn chưa luyện câu nào. Quay lại bài để bắt đầu nói đuổi theo từng câu."`).
  - Không sửa `packages/db/seed-data/study-packs/first-step-gt2.json`, `apps/e2e/specs/shadowing-lesson.spec.ts:96`, `lesson_details.csv`, hay `docs/reading-ielts/...`.
  - Không thay đổi version trong `package.json` (release beta trên `develop` tự tính hậu tố `-beta.<N>` qua `scripts/notify-discord-changelog.mjs`).
  - Không ghi đè các ảnh POT lịch sử `plans/reports/1091-shadowing-*.png`.
  - Không chạy toàn bộ bộ test E2E ở local (tuân thủ `AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Viết unit test TDD (red → green) bảo vệ nhãn mới `"Nhấn để nói theo câu mẫu"` | P0 |
| 2 | Cập nhật chính xác nhãn tại `shadowing-lesson-workspace.tsx` và `open-design/shadowing-lesson.html` | P0 |
| 3 | Bổ sung E2E assertion và vượt toàn bộ gate (`biome check`, `check-types`, unit tests, `design:compare`, E2E lẻ, POT 4 ảnh) | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Cập nhật nhãn micro shadowing & kiểm chứng TDD/E2E](./phase-01-update-shadowing-mic-label.md) | Done |

## Acceptance Criteria

- [x] `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` hiển thị `"Nhấn để nói theo câu mẫu"` ở trạng thái chờ (`idle`) khi micro được bật.
- [x] `open-design/shadowing-lesson.html` (cả HTML tĩnh và JS `renderRec()`) dùng `"Nhấn để nói theo câu mẫu"`.
- [x] `git grep -n "Nhấn để nói đuổi theo câu mẫu"` trả về 0 kết quả trên toàn repository (ngoài assertion phủ định trong test, `CHANGELOG.md` và hồ sơ `plans/`).
- [x] `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx` có test kiểm chứng nhãn mới (ban đầu fail trước khi sửa, pass sau khi sửa).
- [x] `apps/e2e/specs/shadowing-lesson.spec.ts` kiểm tra hiển thị nhãn mới trên cổng học viên và pass trên cổng cô lập `8100–8105`.
- [x] `pnpm exec biome check .`, `pnpm exec turbo run check-types --concurrency=2`, `@teacher-os/ui`, `student`, `web` tests và `pnpm design:compare` đều exit 0.
- [x] Có đủ 4 ảnh POT (`desktop-light`, `desktop-dark`, `tablet`, `mobile`) trong `plans/reports/` và `CHANGELOG.md` được cập nhật.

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
