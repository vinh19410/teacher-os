---
title: "Phase 4: Pack Workspace `/library/packs/$packId` & Index Upgrade"
status: done
---

# Phase 4: Pack Workspace `/library/packs/$packId` & Index Upgrade

## Goal
Chuyển `/library/packs` sang cấu trúc folder route (`packs/index.tsx` + `packs/$packId.tsx`) bảo toàn nguyên vẹn `#1241`, bổ sung nút Sửa bộ đề & Sửa bài tập lẻ tại `/library/packs`, và hoàn thiện workspace 2 cột `/library/packs/$packId` để chỉnh sửa đầy đủ cả bộ đề lẫn từng bài tập bên trong.

## Files to Create / Modify
- Move & Modify: `apps/admin/src/routes/_auth/library/packs.tsx` → `apps/admin/src/routes/_auth/library/packs/index.tsx`
- Move & Modify: `apps/admin/src/routes/_auth/library/packs.test.tsx` → `apps/admin/src/routes/_auth/library/packs/index.test.tsx`
- Create: `apps/admin/src/routes/_auth/library/packs/$packId.tsx`
- Create: `apps/admin/src/routes/_auth/library/packs/$packId.test.tsx`
- Regenerate: `apps/admin/src/routeTree.gen.ts` (via `pnpm --filter admin build`)

## Tasks & Steps

### Task 4.1 — Tách `packs.tsx` → `packs/index.tsx` và nâng cấp nút Sửa bộ đề / Sửa bài tập lẻ
- **Goal:** Giữ nguyên URL `/library/packs` và mọi testid của `#1241` `SelfStudyIllustrationsPanel`, đồng thời mở lối vào `/library/packs/$packId` và modal sửa bài tập lẻ.
- **Target files and symbols:** `apps/admin/src/routes/_auth/library/packs/index.tsx` (`Route` tại `"/_auth/library/packs/"`, `AdminLibraryPacksRoute`), `apps/admin/src/routes/_auth/library/packs/index.test.tsx`.
- **Steps:**
  1. Di chuyển `packs.tsx` sang `packs/index.tsx`, đổi `createFileRoute("/_auth/library/packs")` → `createFileRoute("/_auth/library/packs/")` và `useSearch({ from: "/_auth/library/packs/" })`.
  2. Trên mỗi hàng Self Study Plan hệ thống, thêm link **"Chỉnh sửa"** (`to="/library/packs/$packId" params={{ packId: pack.id }}`) bên cạnh nút "Ảnh bài đọc" và "Xoá".
  3. Trên mỗi hàng "Bài tập thư viện lẻ", thêm nút **"Chỉnh sửa"** mở `LibraryExerciseEditorDialog` (cho sửa nội dung bài lẻ trực tiếp bằng form; giữ form JSON tạo mới hiện tại để không vỡ test cũ).
  4. Di chuyển `packs.test.tsx` sang `packs/index.test.tsx`, cập nhật `LibraryExerciseView` fixtures (`hasAudio`, `audioName`, `audioSource`) và bổ sung test cho nút "Chỉnh sửa" bài tập lẻ + link tới `/library/packs/$packId`.
- **Success criteria:** Toàn bộ test hiện có của `/library/packs` và test mới đều xanh.
- **Verify:** `pnpm --filter admin test src/routes/_auth/library/packs/index.test.tsx` exits 0.

### Task 4.2 — Tạo workspace 2 cột `/library/packs/$packId`
- **Goal:** Cho phép admin chỉnh sửa metadata bộ đề, sắp xếp/thêm/xoá/đổi ngày/ghi chú các buổi học ở cột trái và chỉnh sửa chi tiết bài tập đang chọn ngay ở cột phải.
- **Target files and symbols:** `apps/admin/src/routes/_auth/library/packs/$packId.tsx` (`Route`, `AdminLibraryPackDetailRoute`), `apps/admin/src/routes/_auth/library/packs/$packId.test.tsx`.
- **Steps:**
  1. Tạo `packs/$packId.tsx` với header: `BackButton` về `/library/packs`, tiêu đề + badge trạng thái/trình độ/số ngày/số bài, nút **`Lưu bộ đề`** (`PUT /api/admin/library/packs/:id`), nút **`Xoá bộ đề`** (hộp thoại xác nhận xử lý 409 khi bộ đề đang gán cho lớp).
  2. Thêm khối chỉnh sửa Metadata bộ đề (`title`, `description`, `level`, `status`) và lưu ý rõ: `"Thay đổi lịch buổi áp dụng cho các lớp gán mới; lớp đang chạy giữ nguyên lịch đã giao."`
  3. Cột trái (Master list lịch buổi học):
     - Ô tìm kiếm + `ChipFilter` theo kỹ năng (`Tất cả`, `Reading`, `Listening`, `Grammar`, `Vocabulary` với `counts` aria-hidden).
     - Khối **"+ Thêm buổi học"**: chọn bài `library_exercise` (`status === "ready"`) kèm `dayIndex` (mặc định `maxDay + 1`) và `note`, HOẶC nút **"Tạo bài tập mới"** mở `LibraryExerciseEditorDialog` (tạo xong tự gắn bài `ready` mới vào ngày đang chọn và mở ở cột phải).
     - Danh sách item sắp theo `dayIndex` asc, `position` asc: chọn item (có confirm nếu bài đang mở ở cột phải có thay đổi chưa lưu), chỉnh `dayIndex` (1..366, tối đa 10 bài/ngày, chống trùng `(dayIndex, sourceKind, sourceId)`), nút Lên/Xuống đổi `position` trong cùng ngày, input `note`, nút Xoá khỏi bộ đề.
     - Hỗ trợ mobile master/detail toggle bằng `BackButton` giống `/assignments/packs/$packId`.
  4. Cột phải (Detail editor):
     - Khi `sourceKind === "library_exercise"`: render `LibraryExerciseEditor` (`key={item.sourceId}`, `skillLocked={true}`, tải chi tiết qua `adminLibraryExerciseDetailQueryOptions(item.sourceId)`).
     - Khi `sourceKind === "library_test_part"`: render thẻ chỉ-xem kèm link `/library/tests`.
  5. Gắn `useBlocker` cảnh báo rời trang khi pack draft hoặc exercise draft đang dirty.
  6. Viết unit tests `$packId.test.tsx` kiểm tra tải pack detail, đổi ngày/thứ tự/note + `PUT /packs/:id`, thêm bài có sẵn & tạo bài mới gắn vào pack, chỉnh bài tập ở cột phải, xử lý `library_test_part` chỉ-xem, và xoá 409/200.
- **Success criteria:** `$packId.test.tsx` pass 100%, `routeTree.gen.ts` cập nhật hợp lệ, toàn repo sạch lint & typecheck.
- **Verify:** `pnpm --filter admin test && pnpm --filter admin build && pnpm exec biome check . && pnpm check-types` exits 0.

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
