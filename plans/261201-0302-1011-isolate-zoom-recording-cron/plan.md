---
title: "1011-isolate-zoom-recording-cron"
description: "Cô lập cron đồng bộ và hết hạn recording Zoom theo classId trong E2E trên local.db dùng chung mà không đổi MAX_CRON_REUP_PER_TICK = 2 ở production"
status: completed
priority: P1
effort: "2h"
tags: [e2e, zoom, recording-cron, isolation]
created: 2026-12-01
---

# 1011-isolate-zoom-recording-cron

## Overview

Cô lập `POST /__e2e/run-recording-cron` và `apps/e2e/specs/zoom-meeting.spec.ts` khỏi các bản ghi `class_session_meeting` do các spec E2E Online khác tạo trên `apps/e2e/local.db` dùng chung, giữ nguyên giới hạn bảo vệ `MAX_CRON_REUP_PER_TICK = 2` ở production.

## Root Cause Summary

1. `runRecordingSyncCron` (`apps/server/src/lib/zoom/session-zoom-service.ts`) quét toàn bảng `ORDER BY desc(date), asc(recordingSyncedAt) LIMIT MAX_CRON_SCAN_ROWS` (30). Các buổi học ngày `addDaysISO(todayISO, 2)` lúc `19:00` do spec Online khác tạo xếp trước `tomorrowISO` khi cron chạy ở `12:00+07:00`, chưa đủ `CRON_MIN_AFTER_END_MS`, nên giữ `pending` + `recordingSyncedAt = null` và làm đói các buổi cần xử lý.
2. `runRecordingExpiryCron` (`LIMIT 50`) và `trashCandidates` (`LIMIT 10`) cũng không lọc `classId`, dễ đụng hoặc bị đói bởi bản ghi của spec khác.
3. Vòng lặp `MAX_CRON_TICKS = 20` trong `apps/e2e/specs/zoom-meeting.spec.ts` chỉ vá triệu chứng, có thể hết lượt khi có >40 buổi đến hạn xếp trước hoặc che khuất lỗi cô lập.
4. `apps/e2e/src/boot.ts` trả `trashCalls` cộng dồn toàn vòng đời `boot:api`, và Test 1 trong `zoom-meeting.spec.ts` chưa reset đủ 5 cờ `fakeZoom`.

## Advisor Scope Lock

- **Locked Scope:**
  - `apps/server/src/lib/zoom/session-zoom-service.ts`: thêm `RecordingSyncCronOptions` (`{ classId?: string }`) tùy chọn; khi `opts === undefined` giữ nguyên luồng quét toàn bảng của production; khi `opts !== undefined` bắt buộc `typeof opts.classId === "string" && opts.classId.trim().length > 0` (fail-closed trả toàn `0` nếu thiếu/undefined/rỗng/khoảng trắng, không chạm DB hay Zoom) và lọc `eq(classSessionMeeting.classId, opts.classId.trim())` trên cả 3 truy vấn DB; giữ nguyên `MAX_CRON_REUP_PER_TICK = 2` và mọi hằng số production.
  - `apps/e2e/src/boot.ts`: gắn loopback guard (`isLoopbackHostHeader` + `isLoopbackRemoteAddress`, trả `403` cho non-loopback), parse body chặt bằng `await c.req.text()` (`rawText.length > 0` mới parse JSON), validate `classId` (trim) và `nowIso`, dùng per-call `scopedZoomClient` đếm `trashCalls`, truyền `{ classId }` vào `runRecordingSyncCron`.
  - `apps/server/src/routes/zoom-meeting.test.ts`: thêm 6 unit tests phủ cô lập theo `classId`, fail-closed khi `opts` thiếu/rỗng `classId` trên DB đã seed sẵn dữ liệu, và bảo toàn `MAX_CRON_REUP_PER_TICK = 2`.
  - `apps/e2e/specs/zoom-meeting.spec.ts`: bỏ `MAX_CRON_TICKS`, reset clock + đủ 5 cờ `fakeZoom` ở `beforeEach` và `finally`, truyền `classId` với exact assertions, bổ sung Test 3 kiểm chứng cô lập reup/expiry (có bước sync lớp mồi `404 -> 206` trước expiry) + validation 400.
  - `CHANGELOG.md`: thêm mục `### Fixed` cho `#1011` khi ship beta.
- **Explicit Non-Goals:**
  - Không thay đổi `MAX_CRON_REUP_PER_TICK = 2` hay hằng số cron nào.
  - Không sửa `apps/server/src/lib/scheduled.ts` hoặc hành vi Cloudflare Cron production.
  - Không thêm migration hay index DB (`class_session_meeting_class_date_uq` đã có sẵn).
  - Không sửa `playwright.config.ts`, `.github/workflows/e2e.yml`, `package.json`, `docs/`, hay các spec Online khác.

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Cô lập `runRecordingSyncCron` và `runRecordingExpiryCron` theo `classId` tùy chọn (fail-closed) | P1 |
| 2 | Cô lập endpoint E2E `/__e2e/run-recording-cron` và bỏ vòng drain trong `zoom-meeting.spec.ts` | P1 |
| 3 | Kiểm chứng ổn định trên tổ hợp Online specs + `zoom-meeting.spec.ts` ở cả 2 chiều thứ tự | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Start](./phase-01-start.md) | Pending |
| 2 | [Phase 2: e2e-isolation-and-verification](./phase-02-e2e-isolation-and-verification.md) | Pending |

## Success Criteria

- [x] `runRecordingSyncCron` và `runRecordingExpiryCron` hỗ trợ `{ classId?: string }` fail-closed mà không đổi `MAX_CRON_REUP_PER_TICK = 2`
- [x] 6 unit tests mới và toàn bộ tests hiện có trong `zoom-meeting.test.ts` & `scheduled.test.ts` pass
- [x] `zoom-meeting.spec.ts` chạy 1 lượt cron có `classId` không cần `MAX_CRON_TICKS`, pass ổn định cùng các spec Online khác ở cả 2 chiều thứ tự trên cùng `boot:api`
- [x] `pnpm check`, `pnpm check-types`, `pnpm test` đều pass

## Red Team Review

### Session — 2026-12-01
**Findings:** 7 thô từ 2 reviewer độc lập (Security Adversary: 4, Assumption Destroyer: 3) → sau gộp trùng lặp còn 5 findings duy nhất (5 accepted, 0 rejected; 1 phần phụ về ép buộc `classId` ở `/__e2e/run-recording-cron` giữ optional theo issue #1011 nhưng khóa bằng loopback guard).
**Severity breakdown:** 0 Critical, 3 High (unique), 2 Medium (unique)

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `opts` dạng `{}` hoặc `{ classId: undefined }` fail-open khi không có `exactOptionalPropertyTypes` | High | Accept | `plan.md`, Phase 1 |
| 2 | `POST /__e2e/run-recording-cron` thiếu loopback guard trên bind `::` | High | Accept (loopback guard; giữ `classId` optional theo #1011) | `plan.md`, Phase 2 |
| 3 | Test 3 thiếu bước sync trung gian lớp mồi (`404 -> 206`) trước expiry & thiếu `beforeEach`/`finally` reset `fakeZoom` | High | Accept | `plan.md`, Phase 2 |
| 4 | `boot.ts` cần `rawText.length > 0` và truyền `classId` đã `.trim()` | Medium | Accept | `plan.md`, Phase 2 |
| 5 | Unit test fail-closed `classId: ""` phải seed dữ liệu nền trước khi gọi cron (tránh phantom test ở TDD Red) | Medium | Accept | `plan.md`, Phase 1 |

**Whole-Plan Consistency Sweep:** Đã kiểm tra đồng bộ giữa `plan.md`, `phase-01-start.md`, `phase-02-e2e-isolation-and-verification.md` và codebase (`session-zoom-service.ts`, `boot.ts`, `zoom-meeting.spec.ts`, `zoom-meeting.test.ts`, `scheduled.ts`, `class-session-meeting.ts`). Không có mâu thuẫn hợp đồng hay file path.

## Validation Log

### Session — 2026-12-01 (Autonomous `--ship --beta --advice` Gate)
**Verification Results:** Passed — `Failed: 0` (toàn bộ path, symbol, index `class_session_meeting_class_date_uq`, chữ ký `dispatchScheduledCron` → `runZoomSync`, và các hằng số cron đã được đối chiếu trực tiếp từ mã nguồn).
**Decisions Confirmed:**
- Áp dụng fail-closed khi `opts !== undefined` (`classId` thiếu/undefined/rỗng/khoảng trắng trả toàn `0` ngay lập tức); giữ `opts === undefined` cho production cron.
- Giữ `classId` optional trên `POST /__e2e/run-recording-cron` theo issue #1011, bổ sung loopback guard (`403`), `rawText.length > 0`, `classId.trim()`, và per-call `trashCalls` wrapper.
- Bổ sung `beforeEach` reset 5 cờ `fakeZoom` + `/__e2e/clock` và bước sync lớp mồi trong Test 3 của `zoom-meeting.spec.ts`.

<!-- slug: 1011-isolate-zoom-recording-cron -->
