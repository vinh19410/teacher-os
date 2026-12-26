---
title: "Mặc định ngày bắt đầu Self Study Plan sau ngày khai giảng 1 ngày (đẩy Chủ Nhật sang Thứ Hai)"
description: "Tự động điền sẵn ngày bắt đầu Self Study Plan là ngày khai giảng + 1 ngày (đẩy Chủ Nhật sang Thứ Hai tuần kế tiếp) trên cả UI lẫn fallback phía server khi không truyền startDate."
status: completed
priority: P2
tags: [study-packs, scheduling, api, server, web]
created: 2026-12-10
---

# Plan: Mặc định ngày bắt đầu Self Study Plan sau khai giảng 1 ngày (đẩy Chủ Nhật sang Thứ Hai)

## 1. Outcome, Constraints & Non-Goals

- **Outcome:** Khi gán bộ Self Study Plan cho lớp, ngày bắt đầu mặc định là `ngày khai giảng + 1 ngày`; nếu ngày đó rơi vào Chủ Nhật thì đẩy sang Thứ Hai tuần tiếp theo (`ngày khai giảng + 2 ngày`).
- **Constraints:**
  - Chế độ mặc định (không khoá cứng): UI tự điền sẵn giá trị mặc định nhưng giáo viên vẫn sửa tay được; lớp chưa có ngày khai giảng ISO hợp lệ (rỗng hoặc định dạng legacy như `"19/08"`) fallback về hôm nay (`vietnamTodayISO()`).
  - API `POST /api/classes/:classId/study-packs` cho phép bỏ trống `startDate` (tính theo cùng quy tắc từ `class.start_date` trên server, fallback `vietnamTodayISO(now)`), còn khi caller truyền tường minh `startDate` thì tôn trọng giá trị truyền vào (tương thích ngược 100%).
  - Chỉ áp dụng quy tắc đẩy Chủ Nhật cho Ngày 1 (ngày bắt đầu); từ Ngày 2 trở đi giữ nguyên logic chạy liên tiếp hằng ngày và chỉ bỏ qua ngày nghỉ lễ của lớp (`computeStudyPackSchedule` / `buildStudyPackSchedulePreview`).
  - `ClassStudyPackSection` giữ `<Input type="date">` (tương thích E2E) và nhận `classStartDate?: string` qua props (không gọi `useData()` trực tiếp để không vỡ unit test standalone).
  - `AssignPackToClassModal` dùng `DatePickerInput` nên cần reset `key` hợp lý khi mở modal / đổi lớp / async fallback để xoá sạch `draftText`/`internalInvalid` cũ, nhưng giữ nguyên dữ liệu người dùng nếu đã sửa tay khi `data.classes` refresh reference.
- **Non-Goals:**
  - Không tự động dời lịch `class_study_pack` đã gán khi giáo viên sửa ngày khai giảng lớp sau đó (`applyClassStartDateChange` ngoài phạm vi).
  - Không thay đổi lịch học buổi thường, không bỏ qua Chủ Nhật từ Ngày 2 trở đi.
  - Không chạy full E2E suite ở local (`AGENTS.md`); chỉ chạy `specs/study-pack.spec.ts` trên cổng `8100–8105`.

## 2. Validate & Red-Team Findings

- **Validate:**
  - Single source of truth: hàm thuần `resolveDefaultStudyPackStartDate` nằm tại `packages/api/src/study-pack-start-date.ts`, dùng chung `parseStartDateStrict`, `isoToLessonWeekday`, `addDaysISO`, `vietnamTodayISO`.
  - Ba điểm tiếp xúc đều được bao phủ đồng bộ: Server (`assignStudyPackSchema` + `assignStudyPackToClass`), UI tab lớp (`ClassStudyPackSection` nhận `classStartDate` từ `$classId.tsx`), UI từ chi tiết gói (`AssignPackToClassModal` lấy `selectedClass?.startDate` từ `data.classes`).
- **Red-Team (4 góc độ):**
  - *Assumptions:* Lớp cũ có thể lưu `startDate` dạng `"19/08"` hoặc `""` → `parseStartDateStrict` fail-closed về `fallback-today` thay vì throw hoặc ghép chuỗi sai.
  - *Failure modes:* Rollover cuối tháng (`2026-10-31` + 2 → `2026-11-02`), cuối năm (`2028-12-30` + 2 → `2029-01-01`), năm nhuận (`2020-02-29` + 2 → `2020-03-02`) xử lý bằng UTC-anchored `addDaysISO`. Nếu `fallbackTodayISO` rơi vào Chủ Nhật, không đẩy sang Thứ Hai để giữ hành vi "hôm nay" cho lớp chưa khai giảng.
  - *Scope:* Kiểm soát không làm thay đổi lịch Ngày 2+ và không chạm `applyClassStartDateChange`.
  - *Security:* `assignStudyPackSchema` giữ `.strict()`, `startDate` optional vẫn validate lịch hợp lệ qua regex + UTC roundtrip; không có lỗ hổng authz hay D1 bind limit vì chỉ select thêm `classTable.startDate` trong query có sẵn.

## 3. Acceptance Criteria

- [ ] `resolveDefaultStudyPackStartDate` tính đúng `openingDate + 1` và đẩy Chủ Nhật sang Thứ Hai (`openingDate + 2`), xử lý đúng biên tháng/năm/năm nhuận và fallback hôm nay khi `classStartDate` trống/không hợp lệ.
- [ ] `assignStudyPackSchema` chấp nhận bỏ trống `startDate` và `assignStudyPackToClass` dùng mặc định từ `classTable.startDate` khi không truyền `startDate`, đồng thời giữ nguyên giá trị khi truyền tường minh `startDate`.
- [ ] `ClassStudyPackSection` (nhận `classStartDate` từ `$classId.tsx`) và `AssignPackToClassModal` tự điền sẵn ngày bắt đầu mặc định, hiển thị hint tiếng Việt khi dựa theo ngày khai giảng (và nêu rõ nếu đẩy từ Chủ Nhật sang Thứ Hai), cập nhật khi đổi lớp trong `AssignPackToClassModal`, cho phép chỉnh tay, và giữ preview Ngày 2+ liên tiếp không bỏ Chủ Nhật.
- [ ] Đủ unit tests (`@teacher-os/api`, `server`, `web`), targeted E2E `specs/study-pack.spec.ts` kèm ảnh POT 3 viewport + light/dark không tràn ngang, và `pnpm exec biome check .`, `pnpm check-types`, `CI=1 pnpm test`, `pnpm build` đều pass.
- [ ] Dual-stage ship (`--ship --both`): Stage 1 Beta PR vào `develop` xanh CI & Deploy Staging; Stage 2 Stable PR vào `main` xanh E2E/CI & Deploy Production; issue có comment POT đầy đủ.

## 4. Phases

| Phase | Title | Status | File |
|---|---|---|---|
| 1 | Pure Helper, API Contract & Server Default | in_progress | [phase-01-api-and-server.md](./phase-01-api-and-server.md) |
| 2 | Web UI Modals, Unit Tests & E2E POT | pending | [phase-02-web-ui-and-e2e.md](./phase-02-web-ui-and-e2e.md) |
| 3 | Review, Dual-Stage Ship & POT | pending | [phase-03-dual-stage-ship.md](./phase-03-dual-stage-ship.md) |
