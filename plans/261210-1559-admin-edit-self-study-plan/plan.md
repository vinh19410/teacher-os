---
title: "Admin Edit Self Study Plan & Library Exercises"
description: "Cho phép Admin chỉnh sửa toàn diện bộ đề Self Study Plan (metadata, lịch theo ngày, ghi chú, thứ tự) và nội dung từng bài tập thư viện (tiêu đề, đề đọc/transcript, câu hỏi/đáp án/giải thích/dịch shadowing, ảnh minh hoạ Reading, audio R2/URL Listening) kèm đồng bộ an toàn sang các lớp đang gán."
status: in-progress
priority: P1
effort: "8h"
branch: feat/admin-edit-self-study-plan
mode: both
route: feature
tags: [admin, study-pack, library, r2, audio, ui, server, advice]
created: 2026-12-10
---

# Admin Edit Self Study Plan & Library Exercises

## Overview

Hiện tại trang `/library/packs` của `apps/admin` chỉ có tạo mới bằng JSON thô, xoá và quản lý ảnh minh hoạ Reading (`#1241`), dù backend đã có một phần API `PUT /api/admin/library/packs/:id` và `PUT /api/admin/library/exercises/:id`. Đồng thời `validateLibraryExercise` đang chặn nhầm HTTP 400 đối với 25 bài Listening dùng R2 `audioKey` trong `first-step-gt2.json`, và chưa có endpoint upload/nghe/xoá audio R2 cho `study_pack_exercise`.

Kế hoạch này hoàn thiện cả hai tầng chỉnh sửa bằng giao diện trực quan trong workspace 2 cột `/library/packs/$packId` (và modal sửa bài lẻ tại `/library/packs`), cùng cơ chế đồng bộ an toàn xuống `assignment_prompt` (bảo vệ toàn vẹn `quiz_attempt` lịch sử và ảnh tuỳ biến `#1241`).

## Advisor Scope Lock (`kongming` Checkpoint #1 — Conditional GO)

- **Locked Scope:**
  1. **Tầng bộ đề (`study_pack` + `study_pack_item`):** sửa metadata (`title`, `description`, `level`, `draft`/`ready`), thêm bài tập sẵn có hoặc tạo bài mới gắn vào ngày, đổi `dayIndex` (1..366), sắp xếp `position` trong ngày (nút Lên/Xuống), sửa `note` từng buổi, xoá bài khỏi bộ đề; giữ item `library_test_part` dạng chỉ-xem. Thay đổi lịch bộ đề chỉ áp dụng cho lượt gán lớp mới về sau.
  2. **Tầng bài tập (`study_pack_exercise`):** sửa toàn bộ nội dung qua form trực quan (`title`, `skill`/`part`/`type`, `band`, `level`, `status`, `intro`, `passage`/`transcript`, `note`, `questions` kèm `answer`/`alts`/`type` từng câu/giải thích/dịch shadowing, `optionBank`), tích hợp ảnh Reading `#1241` và preview/upload/xoá audio R2 Listening.
  3. **Đồng bộ an toàn (`PUT /exercises/:id`, `PUT /exercises/:id/audio`):** khi bài `ready`, tự động cập nhật `assignment_prompt` khớp `library_exercise:<id>` và `@superseded:`, khoá đổi `skill` (`409 SKILL_IMMUTABLE`) nếu đang được tham chiếu, giữ nguyên cột giáo viên/hybrid (`writing_*`, `word_bank`, `groups`, `source`, `prompt`, ảnh tuỳ biến `#1241`), và trong SQL `WHERE` luôn bảo vệ prompt đã có `quiz_attempt` khi `assignment_prompt.type <> body.data.type` (không kiểm tra bằng JS để tránh mở khoá ở lần sửa thứ 2). Dùng `extractAudioName` thống nhất để tránh supersede giả, ref-count R2 trên cả 3 bảng chỉ xoá key dưới `study-packs/admin-exercises/`, và khoá CAS bằng `EXISTS` trong `db.batch`.
  4. **Giao diện Admin:** tách `packs.tsx` thành `packs/index.tsx` (giữ nguyên `#1241` `SelfStudyIllustrationsPanel` và thêm nút Sửa bộ đề / Sửa bài tập lẻ) + workspace `/library/packs/$packId`.
- **Explicit Non-Goals:**
  - Không thêm DB migration mới (`study_pack_exercise` giữ nguyên schema, không thêm cột `audio_name`).
  - Không thay đổi lịch/danh sách bài của các lớp đã gán (`class_study_pack`) khi sửa bộ đề.
  - Không sửa luồng giáo viên `/api/study-packs/*`, CLI `seed-study-packs` / `promote-study-packs`, giao diện học viên `apps/student`, hoặc biên tập `library_test_part` trong pack workspace.
  - Không làm drag-and-drop hay tạo audio AI.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Sửa bug contract `validateLibraryExercise` cho Listening R2 `audioKey`, bổ sung endpoint audio (`GET`/`PUT`/`DELETE`) và propagation an toàn kèm CAS | P1 |
| 2 | Mở rộng `QuestionKeyEditor` dùng chung (`allowedTypesOverride`) và bổ sung repo client `/api/admin/library/*` | P1 |
| 3 | Xây `LibraryExerciseEditor` đầy đủ (MCQ/TFNG/Cloze/OptionBank/Shadowing/Audio R2/Reading Image `#1241`) | P1 |
| 4 | Xây workspace 2 cột `/library/packs/$packId` và nút sửa bài lẻ tại `/library/packs` | P1 |
| 5 | Hoàn tất review, targeted E2E, 3-viewport POT screenshots, cập nhật `AGENTS.md` và dual-stage ship (`--ship --both --advice`) | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts & Server API (TDD)](./phase-01-start.md) | Done |
| 2 | [Phase 2: Shared Question Editor & Admin Repo](./phase-02-shared-question-editor-and-admin-repo.md) | Done |
| 3 | [Phase 3: Exercise Editor, Audio & Reading Image UI](./phase-03-exercise-editor-and-audio-image-ui.md) | Done |
| 4 | [Phase 4: Pack Workspace `/library/packs/$packId` & Index Upgrade](./phase-04-pack-workspace-and-standalone-edit-ui.md) | Done |
| 5 | [Phase 5: Review, Targeted E2E, POT, Docs & Dual-Stage Ship](./phase-05-e2e-pot-docs-and-ship.md) | In Progress |

## Acceptance Criteria

- [x] `packages/api` export `libraryExerciseAllowedTypes(skill)`, nới `libraryExerciseUpdateSchema` cho Listening `audioKey` không cần `audioUrl` (100% bài trong `first-step-gt2.json` và `foun-gt1-discipline.json` round-trip qua update schema), mở rộng `LibraryExerciseView` (`hasAudio`, `audioName`, `audioSource`) và error codes audio/CAS.
- [x] `apps/server` có `GET /exercises/:id`, `GET /exercises/:id/audio` (CORP `same-site`, `Referrer-Policy: no-referrer`, `Range` 206, preview được cả `draft`), `PUT /exercises/:id/audio` (magic bytes, ≤50MB, CAS, `extractAudioName`, ref-count cleanup 3 bảng chỉ dưới `study-packs/admin-exercises/`), `DELETE /exercises/:id/audio` (`409 EXERCISE_AUDIO_READY_LOCKED` khi `ready`), nâng cấp `PUT /exercises/:id` (propagation an toàn bảo vệ `quiz_attempt` & `#1241`, CAS `EXISTS` trong `db.batch`, `SKILL_IMMUTABLE` khi đang tham chiếu), và dọn `audioKey` khi `DELETE /exercises/:id`.
- [x] `packages/ui` hỗ trợ `allowedTypesOverride` trong `QuestionKeyEditor`/`AnswerKeyGrid` mà không ảnh hưởng luồng teacher/library hiện có.
- [x] `apps/admin` có trang `/library/packs/$packId` 2 cột (metadata + danh sách buổi thêm/xoá/đổi ngày/lên-xuống/ghi chú + editor bài tập trực quan gồm Shadowing, Audio R2, ảnh Reading `#1241`) và nút "Chỉnh sửa" bộ đề / bài tập lẻ tại `/library/packs` (bảo toàn trọn vẹn `SelfStudyIllustrationsPanel`).
- [ ] Toàn bộ gates local (`pnpm exec biome check .`, `pnpm check-types`, unit/integration tests `api`/`ui`/`server`/`admin`, `pnpm --filter admin build`), targeted E2E (`admin-self-study-illustrations.spec.ts` + `admin-self-study-pack-edit.spec.ts`), 4 screenshot POT, review, và dual-stage ship (`develop` → `main`) đều xanh, kèm comment POT đầy đủ trên GitHub issue.

<!-- slug: admin-edit-self-study-plan -->
