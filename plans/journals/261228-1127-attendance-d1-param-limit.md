# 2026-12-28 — Giữ lưu điểm danh lớp đông dưới trần 100 bind parameters của Cloudflare D1 (#1127)

## Bối cảnh & Nguyên nhân gốc

Trong `apps/server/src/lib/attendance-service.ts` (`applyAttendanceChanges`), hai đường SQL bị vượt trần 100 bound parameters/câu lệnh của Cloudflare D1 khi lớp có quy mô lớn (~75–150 học viên):

1. **Bug #1 (`targetCountGuard`):** Ghép `inArray(lesson.id, targetLessonIds)` trực tiếp vào câu `UPDATE class` CAS guard → `13 + N` binds ở `mode === "session"` (vỡ từ **`N >= 88`**) và `8 + N` ở `mode === "single"` (vỡ từ **`N >= 93`**).
2. **Bug #2 (Hoàn tác `excused_shift` hàng loạt):**
   - Pre-check R2 dùng `notInArray(lesson.id, excludeIds)` (`4 + M` binds, vỡ từ **`M >= 97`**) và chạy lặp trong vòng `for`.
   - `lastLessonR2LockSql` trong `reverseGuard` chạy vô điều kiện trên mọi dòng hoàn tác kể cả khi không có R2 (`26 + M` binds, vỡ từ **`M >= 75`**).

## Quyết định kỹ thuật

- **Không bỏ `targetCountGuard` ở `mode === "session"`** (tránh lỗ hổng swap race khi 1 dòng bị hủy đồng thời 1 dòng mới được thêm làm tổng `count(*)` giữ nguyên). Thay vào đó, chia `targetLessonIds` theo `D1_GUARD_ID_CHUNK = 40` thành các câu CAS guard trên `classTable` ở đầu `db.batch` (Statement 0 tối đa `53` binds; lớp `<= 40` học viên giữ nguyên 1 câu).
- **Cache pre-check R2 theo `makeupDate`** bằng `SELECT id FROM lesson` (3 binds, không `.limit(1)`, lọc JS qua `deletingMakeupIdSet`) và `SELECT id FROM class_session ... LIMIT 1` (4 binds).
- **Ghim `m.date` trong `reverseGuard`** (`= makeupRow.date` hoặc `IS NULL`) để đóng race `moveDate` song song, và chuyển kiểm tra R2 lock thành câu **post-delete `classTable` CAS guard** dùng correlated `NOT EXISTS` trên `class_session_meeting` (không đặt alias để tương thích `liveR2RecordingSql`) theo chunk `40` ngày ở cuối `db.batch` (`<= 45` binds/câu).

## Bằng chứng kiểm chứng

- **TDD Red Phase (trước khi sửa) trên `createD1TestClient()` + `createD1TestDatabase()` (`D1_LIMITS`):** `N = 88` (Bug #1), `M = 75` hoàn tác (Bug #2), và `mode: "single"` 100 entries đều ném `D1_ERROR: too many SQL variables`; `moveDate` race trả `200` thay vì `409`.
- **TDD Green Phase (sau khi sửa):** `attendance-service-d1.test.ts` (15/15), `attendance-absence-shift.test.ts` (9/9), `daily-attendance.test.ts` (20/20) — **44/44 passed**, `maxBindCount <= 53` (`<= 51` ở `single` 100 entries).
- `pnpm exec biome check .` (0 lỗi), `pnpm check-types` (15/15), `@teacher-os/api` tests (1040 passed).
