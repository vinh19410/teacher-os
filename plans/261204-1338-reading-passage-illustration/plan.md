---
title: "Reading Passage Illustration Support & Buổi 1 Disney Theme Park Illustration"
description: "Hỗ trợ ảnh minh hoạ cho bài đọc (study_pack_exercise.image_url → assignment_prompt.image_url → Student Take/Review & Preview), gắn ảnh minh hoạ WebP đóng gói tĩnh cho Buổi 1 — Disney will open theme park in Middle East (sysex-first-step-gt2-b01) kèm migration 0115/0116."
status: completed
priority: P2
effort: "5h"
branch: vinh19410/feat-disney-theme-park
mode: beta
route: feature
tags: [study-pack, student, reading, ui, db-migration]
blockedBy: []
blocks: []
created: 2026-12-04
---

# Reading Passage Illustration Support & Buổi 1 Disney Theme Park Illustration

## Overview

Phản hồi từ bảng Feedback website LMS (Google Docs — Dòng 2, 01/12/26) cho thấy bài **Buổi 1 — Disney will open theme park in Middle East** (`sysex-first-step-gt2-b01` trong `packages/db/seed-data/study-packs/first-step-gt2.json`) ở student mode chỉ hiển thị văn bản thuần trong pane `BÀI ĐỌC`, tạo cảm giác đơn điệu.

Hiện trạng codebase:
- Bảng `study_pack_exercise` chưa có cột `image_url`, và `study-pack-clone.ts` gán cứng `imageUrl: ""` cho `library_exercise`.
- Bảng `assignment_prompt` đã có `image_url`, và `GET /api/student/assignments/:id/quiz` đã trả `imageUrl`.
- Phía UI mới chỉ render ảnh cho dạng đặc thù `reading/diagram` và `listening/map`, chưa hiển thị ảnh minh hoạ cho bài đọc thường ở `QuizReadingSplitLayout`, `QuizPaper` (non-split-pane), `StudyPackItemViewer`, `PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`, `TestPreviewOverlay`.

## Advisor Scope Lock (`kongming` Checkpoint #1 — GO)

- **Locked Scope:**
  1. Bổ sung hạ tầng ảnh minh hoạ cho bài Reading xuyên suốt stack (`study_pack_exercise.image_url` → materialize sang `assignment_prompt.image_url` → hiển thị trong pane Bài đọc) và gắn ảnh minh hoạ cho bài `sysex-first-step-gt2-b01`, kèm migration forward-only `0115` (DDL) và `0116` (DML backfill cho `study_pack_exercise` và `assignment_prompt` active + `@superseded:`).
  2. Sinh ảnh minh hoạ phong cách editorial (công viên giải trí trên đảo Yas, Abu Dhabi / UAE, tỉ lệ 16:9, tuyệt đối không chữ/số/watermark/logo thương hiệu), tối ưu WebP (`≤ 90 KB`, `960×540`) đặt tại `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp`, dùng canonical path `/study-pack-images/first-step-gt2/b01-disney-middle-east.webp` + Vite `?url` registry trong `@teacher-os/ui` (vẫn hỗ trợ URL `https://` cho bài sau).
  3. Hiển thị ảnh trên Student Mode (màn làm bài `quiz-take-view.tsx` và màn soi bài `$attemptId.detail.tsx`), xem trước bộ đề (`study-pack-item-viewer.tsx`, `PreviewQuizSimulation`), xem trước ngân hàng (`PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`), xem trước admin (`TestPreviewOverlay`), và đồng bộ `resolveAssignmentImageSrc` cho `PinEditor`/`QuestionKeyEditor`.
  4. Khoá 6 điểm bảo vệ từ `kongming`: (a) `libraryExerciseUpdateSchema` giữ `imageUrl` optional (không `.default("")`) để `PUT` không xoá nhầm ảnh cũ; (b) `library-contracts.ts` giữ HTTPS-only cho `library_test_part` diagram/map; (c) mọi `<img>` đi qua `resolveAssignmentImageSrc`; (d) `beforeContent` ngoài `passageRef` giữ nguyên offset highlight/note; (e) `max-w-[540px] aspect-[16/9]` tránh crop méo 16:9; (f) cập nhật đủ 10 điểm trong `promote-study-packs.ts` và 2 test cũ (`foun-gt1-grammar-guide-migration.test.ts`, `r2-audio.test.ts`).
- **Explicit Non-Goals:**
  - Không thêm ô nhập URL ảnh minh hoạ vào form soạn đề của giáo viên (`apps/web`) hay admin (`apps/admin`).
  - Không phụ thuộc Cloudflare R2 cho ảnh minh hoạ đầu tiên này.
  - Không gắn ảnh cho 47 bài Reading còn lại của `First Step/GT2` hay `Foun/GT1`.
  - Không chạy full E2E ở local (`AGENTS.md`).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Asset WebP, API Contracts & DB Migrations 0115/0116](./phase-01-asset-contracts-db.md) | Completed |
| 2 | [Server Wiring & UI Rendering Across Portals](./phase-02-server-ui-rendering.md) | Completed |
| 3 | [Quality Gates, Targeted E2E, Visual QA & Beta Ship](./phase-03-verification-visual-qa-ship.md) | Completed |

## Acceptance Criteria

- [x] Ảnh minh hoạ WebP (`≤ 90 KB`, `960×540`, 16:9, không chữ/logo/watermark) được đóng gói tĩnh tại `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp` và đăng ký trong `STUDY_PACK_IMAGE_REGISTRY`.
- [x] `packages/api` hỗ trợ `STUDY_PACK_IMAGE_PATH_PATTERN` trong `isAssignmentImageUrl` (giữ `library-contracts.ts` HTTPS-only), tách create/update schema (`imageUrl` optional khi update), và thêm `imageUrl` vào `LibraryExerciseView`.
- [x] `study_pack_exercise` có cột `image_url` (`0115`), `sysex-first-step-gt2-b01` và `assignment_prompt` (active + `@superseded:`) được backfill an toàn (`0116`, giữ nguyên dòng đã có custom `image_url` hoặc `type = 'diagram'`), `first-step-gt2.json`, `study-packs.ts`, `seed-study-packs.ts`, `promote-study-packs.ts`, `study-pack-materialized-prompts.ts` đồng bộ và `verifyStudyPackContentParity() === true`.
- [x] `study-pack-clone.ts` truyền `imageUrl` khi materialize/load chi tiết và `admin-library.ts` bảo toàn `imageUrl` khi `PUT` không gửi trường này.
- [x] Student mode (Làm bài + Soi bài), `StudyPackItemViewer` (Đề & Đáp án + Làm thử), `PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`, `TestPreviewOverlay` hiển thị ảnh minh hoạ không crop méo 16:9 ở 3 viewport Light/Dark, không làm lệch highlight/note, và không nhân đôi ảnh với đề `reading/diagram`.
- [x] Toàn bộ test (`pnpm test`), typecheck (`pnpm check-types`), lint (`pnpm exec biome check .`), build `apps/lms`, targeted E2E (`student-reading-highlight-notes.spec.ts`), code review, PR review, merge vào `develop` + `Deploy Staging` xanh và đăng POT trên GitHub issue.

<!-- slug: reading-passage-illustration -->
