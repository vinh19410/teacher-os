---
title: "SpeakingGuideCard Copy Clarity & Collapsible Video Tips (LMS-FB-11)"
description: "Rút gọn card Hướng dẫn làm bài của Homework/Practice Speaking còn 2 gạch đầu dòng tự nhiên và gom mẹo quay video 720p, cài đặt iPhone HEVC 'Tương thích nhất' cùng danh sách định dạng vào khối <details> đóng mặc định."
status: completed
priority: P2
effort: "1.5h"
issue: 1144
branch: vinh19410/fix-homework-last-question
mode: beta
route: feature
tags: [speaking, ui, ux, copy]
blockedBy: []
blocks: []
created: 2026-12-04
---

# SpeakingGuideCard Copy Clarity & Collapsible Video Tips (`LMS-FB-11`)

## Overview

Phản hồi Google Docs 04/12 Phần Homework, Dòng 7 ý 3/3 (`LMS-FB-11` — *"Huong dan lam bai cau cuoi bi sao sao"*) kèm ảnh chụp cho thấy gạch đầu dòng cuối trong card `Hướng dẫn làm bài` (`SpeakingGuideCard`, [speaking-submission-panel.tsx](file:///root/orca/workspaces/teacher-os/trevally/apps/student/src/components/quiz/speaking-submission-panel.tsx#L74-L98)) đang nhồi 4 thông tin kỹ thuật lệch cú pháp vào 1 câu dài (8 đuôi file viết hoa, dấu `·` kiểu spec dev, lặp từ `"Định dạng"` với 2 nghĩa khác nhau, và câu cài đặt iPhone nối đuôi thiếu điều kiện ngữ cảnh), tạo thành mảng chữ 6 dòng trên mobile `375px`.

## Advisor Scope Lock (`kongming` Checkpoint #1 — GO & User-Approved Option A)

- **Locked Scope (Phương án A):**
  1. Giữ card `SpeakingGuideCard` gọn 2 gạch đầu dòng chính: dòng hướng dẫn theo part (nếu `speakingPartGuide(part)` khác `null`) và câu hướng dẫn nộp `Ghi âm hoặc quay video câu trả lời bằng điện thoại hoặc máy tính, rồi tải lên <strong>1 file</strong> (tối đa 50 MB).`.
  2. Chuyển mẹo quay video 720p, hướng dẫn iPhone (`Cài đặt → Camera → Định dạng → chọn "Tương thích nhất" để mở xem được trên mọi thiết bị`) và danh sách `SPEAKING_FORMAT_LABELS` vào khối `<details>`/`<summary>` native đóng mặc định (`Lưu ý khi quay video & định dạng hỗ trợ`).
  3. Dọn class trùng `rounded-lg rounded-xl` → `rounded-xl` trên `<section aria-label="Hướng dẫn làm bài">`.
- **Explicit Non-Goals:**
  - Không xoá hoặc đổi export `SPEAKING_FORMAT_LABELS` hay `rejectMessage` trong `apps/student/src/components/quiz/speaking-upload-state.ts`.
  - Không đụng `QUIZ_MEDIA_TYPES`, `QUIZ_MEDIA_MAX_BYTES`, `MediaDropzone` hint, `QuizPaper`, `SpeakingWordBankCard`, `QuizMediaPlayer`, `SubmissionMediaPlayer`, `quiz-take-view.tsx`, hay `DESIGN.md`.
  - Không bump version trong `package.json` (beta PR vào `develop`).
  - Không chạy full E2E ở local (`AGENTS.md`).

## Plan & Red-Team Validation Receipt

- Xác minh contract giữ nguyên: `<section aria-label="Hướng dẫn làm bài">`, `<strong>1 file</strong>`, `SPEAKING_FORMAT_LABELS` vẫn xuất hiện trong DOM (bên trong `<details>`), `student-quiz-take-review.spec.ts` matcher (`getByRole("region", { name: "Hướng dẫn làm bài" })` chứa `"1 phút chuẩn bị"`) không bị phá vỡ.
- Xác minh a11y & UI (`DESIGN.md`): `<details>` đóng mặc định (không có `open`), không dùng `flex` trên `<summary>` để giữ marker `▸`/`▾` gốc của trình duyệt, dùng `text-muted-foreground` (7.44:1 trên `--card` Light, đạt WCAG AA) + `focus-visible:shadow-[var(--focus-ring)]`, zero horizontal overflow ở `375×812` và `320×568`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [TDD Implementation, Gates & 3-Viewport Visual QA](./phase-01-speaking-guide-card-and-qa.md) | Completed |

## Acceptance Criteria

- [x] `SpeakingGuideCard` hiển thị tối đa 2 bullet chính (part guide + tải lên `<strong>1 file</strong> (tối đa 50 MB)`), dọn class `rounded-xl` (không còn `rounded-lg rounded-xl`).
- [x] Khối `<details>` đóng mặc định có `<summary>` `"Lưu ý khi quay video & định dạng hỗ trợ"` chứa đầy đủ mẹo 720p, mẹo iPhone `"Tương thích nhất"` (không lặp từ `"Định dạng"` trong cùng câu, văn phong tự nhiên cho cả Homework & Practice), và `SPEAKING_FORMAT_LABELS`.
- [x] Unit tests TDD (`speaking-submission-panel.test.tsx`, `speaking-upload-state.test.ts`), toàn bộ `pnpm --filter student test`, `pnpm check`, `pnpm check-types`, và targeted E2E `-g "speaking paper"` pass 100%.
- [x] Visual QA 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark (trạng thái đóng & mở), kiểm tra `Tab` + `Enter`/`Space` trên `<summary>`, zero horizontal overflow (`375×812` & `320×568`), và sẵn sàng đăng POT đầy đủ lên GitHub issue `#1144` sau khi merge vào `develop`.

<!-- slug: speaking-guide-card-copy-clarity -->
