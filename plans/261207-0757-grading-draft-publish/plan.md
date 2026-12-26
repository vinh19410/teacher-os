---
title: "Tách nút Lưu nháp & Gửi điểm kèm popup xác nhận khi giáo viên chấm bài"
description: "Tách Lưu nháp (hỗ trợ chấm dang dở 0–4 tiêu chí, ẩn với học viên, kể cả khi AI_ENABLED=false) và Gửi điểm kèm popup xác nhận trên /grading/$attemptId."
status: in-progress
priority: P1
effort: "1d"
tags: [grading, draft, publish, confirm-modal]
mode: both
route: feature
branch: vinh19410/feat-grading-draft-publish
base: origin/develop
created: 2026-12-07
---

# Tách nút Lưu nháp & Gửi điểm kèm popup xác nhận khi giáo viên chấm bài

## Overview

Trên `/grading/$attemptId`, tách rõ hai nút hành động khi chấm bài chưa công bố: **Lưu nháp** (cho phép lưu cả khi mới chấm dang dở 0–3 tiêu chí hoặc chỉ gõ nhận xét, kể cả khi tắt AI `AI_ENABLED=false`, tạm chưa gửi điểm cho học viên) và **Gửi điểm** (chỉ mở khi đủ 4 tiêu chí, bấm sẽ mở popup xác nhận thông tin điểm & nhận xét trước khi công bố kết quả cuối cùng cho học viên). Đồng thời sửa lỗi CAS để giáo viên có thể cập nhật điểm sau khi đã gửi và gắn badge **Đã lưu nháp** trên hàng chờ `/grading`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Hỗ trợ Lưu nháp dang dở (0–4 tiêu chí + nhận xét) trên cùng bảng `ai_grading_draft` (`gradingMode: "manual"`, `version: 2`, không migration) và cô lập hoàn toàn khỏi học viên | P1 |
| 2 | Tách 2 nút `Lưu nháp` và `Gửi điểm` (chuyển sang `Cập nhật điểm` sau khi đã gửi) + popup xác nhận trước khi gửi/cập nhật kết quả cuối cùng cho học viên | P1 |
| 3 | Khắc phục race condition CAS (`INSERT ... SELECT` nguyên tử, guard `inArray` chống đè `ai_processing`, bump `version + 1` khi publish để mở khóa sửa điểm sau publish) | P1 |
| 4 | Hiển thị badge `Đã lưu nháp` không trùng lặp trên `/grading`, cập nhật đủ 5 spec E2E + POT 3 viewport Light/Dark + ship `--both` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Contracts and Server API](./phase-01-start.md) | Done |
| 2 | [Phase 2: Grading UI and Confirm Modal](./phase-02-grading-ui-and-confirm-modal.md) | Done |
| 3 | [Phase 3: Tests and Visual QA](./phase-03-tests-and-visual-qa.md) | Done |
| 4 | [Phase 4: Dual-Stage Ship and POT](./phase-04-dual-stage-ship-and-pot.md) | In Progress |

## Success Criteria

- [x] Ở cả `AI_ENABLED=false` (prod) và `AI_ENABLED=true`, giáo viên có thể chấm 0–4 tiêu chí hoặc chỉ nhập nhận xét rồi bấm **Lưu nháp**; tải lại trang giữ nguyên dữ liệu dang dở; hàng chờ `/grading` gắn badge **Đã lưu nháp**; học viên vẫn thấy `"Đã nộp — Đang chờ giáo viên chấm"`.
- [x] Bấm **Gửi điểm** (hoặc nhấn Enter) luôn mở popup xác nhận hiển thị học viên, Band tổng, 4 tiêu chí và nhận xét; bấm **Hủy** / `Escape` không gọi API; bấm **Xác nhận gửi điểm** khóa popup trong lúc lưu và gửi kết quả cho học viên.
- [x] Sau khi đã gửi điểm, giáo viên mở lại bài có thể chỉnh sửa và bấm **Cập nhật điểm** → xác nhận → lưu 200 thành công (không kẹt `409 E-011`, không gửi trùng email `grade_returned`).
- [x] Toàn bộ unit tests, server integration tests, `pnpm exec biome check .`, `pnpm check-types`, 5 spec E2E liên quan và kiểm tra 3 viewport Light/Dark đạt 100%.

<!-- slug: grading-draft-publish -->
