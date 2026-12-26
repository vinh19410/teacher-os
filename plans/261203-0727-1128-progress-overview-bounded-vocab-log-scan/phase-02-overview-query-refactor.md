# Phase 02 — Overview Query Refactor (TDD)

Status: Done

## Goal

Loại bỏ 2 truy vấn quét toàn bộ `vocab_review_log` (`streakRows`, `lastActRows`) trong `GET /api/kernel/vocab/progress/overview` bằng correlated `MAX(reviewed_at)` và `WITH RECURSIVE` `json_each` + `EXISTS` skip-scan, bảo toàn 100% hành vi hiển thị streak và `lastActivityAt`.

## Files to Create or Modify

- `apps/server/src/routes/vocab-teacher.test.ts`
- `apps/server/src/routes/vocab-teacher.ts`

## Tasks & Steps

### Task 2.1 — TDD Red: Add boundary, edge-case, and query-plan tests in `vocab-teacher.test.ts`
- **Goal:** Viết test phủ mọi trường hợp biên và test chặn truy vấn `GROUP BY` toàn lịch sử trên `vocab_review_log`.
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.test.ts`.
- **Steps:**
  1. Thêm test case kiểm tra:
     - Yesterday-anchored streak > 29 ngày (`-35..-1`, không có log hôm nay -> `streak === 35`).
     - Streak > 90 ngày (`-94..0` -> `streak === 95`, chứng minh không cắt ở 90 ngày).
     - Streak đúng 30 ngày với khoảng trống ở ngày `-30` và log cũ hơn ở `-31..-50` -> `streak === 30`.
     - Gap tại ngày `-28` với log ở `-29..-40` và `-27..0` -> `streak === 28` (bắt bẫy kiểm tra sai `daySet.has(oldestWindowDayISO)`).
     - Biên nửa đêm VN tại ngày `-29` (`00:00:00.000+07:00`) và `-30` (`23:59:59.999+07:00`) -> `streak === 31`; khi chỉ có `-31` (`23:59:59.999+07:00`) -> `streak === 30`.
     - Log cũ hơn 30 ngày (120 ngày trước) trên cả 3 nguồn deck (class, accepted suggestion, library) -> `activity30Days` toàn 0, `streak === 0`, `deck.lastActivityAt` và `student.lastActivityAt` đúng ISO timestamp.
     - Log cũ hơn 30 ngày chỉ nằm trên deck đã xoá/thu hồi -> kiểm tra cả 3 scope (`class`, `unassigned`, `student`) trả đúng `student.lastActivityAt` và không rò deck vào `decks`.
     - Timestamp tương lai (`+2 ngày`) không làm gãy streak neo hôm nay/hôm qua.
     - `> 40` học viên (45 học viên) đều chạm biên 32 ngày -> tất cả trả `streak === 32` (kiểm tra chunking `json_each`).
  2. Thêm test chặn kế hoạch truy vấn: bọc `client.execute` bằng proxy (chỉ ghi các lệnh `SELECT`/`WITH` chạm `vocab_review_log` và bỏ qua các lệnh `EXPLAIN QUERY PLAN` để tránh đệ quy) khi gọi `GET /api/kernel/vocab/progress/overview` (cho cả lớp có học viên chạm biên và học viên nghỉ >30d), chạy `EXPLAIN QUERY PLAN` cho mọi câu chạm `vocab_review_log`, và assert:
     - Không có `SCAN vocab_review_log` trong bất kỳ kế hoạch thực thi nào.
     - Mọi câu chạm `vocab_review_log` không có bộ lọc `reviewed_at >=` đều dùng `COVERING INDEX vocab_review_log_student_reviewed_idx` hoặc `COVERING INDEX vocab_review_log_student_deck_reviewed_idx` (riêng `activityRows` có lọc `reviewed_at >=` dùng `USING INDEX vocab_review_log_student_reviewed_idx`).
     - Không có câu `FROM vocab_review_log ... GROUP BY` thiếu `reviewed_at >=` (tránh báo giả với `GROUP BY student_id` ở truy vấn ngoài `FROM walk` của `WITH RECURSIVE`).
- **Success criteria:** Test chạy fail trước khi sửa `vocab-teacher.ts` vì vẫn còn 2 query `GROUP BY` toàn lịch sử.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits non-zero (failure expected before implementation).

### Task 2.2 — TDD Green: Refactor `GET /progress/overview` in `apps/server/src/routes/vocab-teacher.ts`
- **Goal:** Thay `streakRows` và `lastActRows` bằng correlated `MAX(reviewed_at)` và `WITH RECURSIVE` `json_each` + `EXISTS` skip-scan.
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.ts` (`MAX_PROGRESS_STUDENT_CHUNK`, `computeWindowStreak`, `parsePositiveTimestampMs`, `vocabTeacherRoutes` handler `/progress/overview`).
- **Steps:**
  1. Thêm hằng số `VN_DAY_MS = 86_400_000`, `MAX_STREAK_EXTENSION_DAYS = 3650`, `STUDENT_LAST_REVIEWED_AT_EXPR` với `"student"."id"` tường minh.
  2. Thay `computeStreakFromDays` bằng `computeWindowStreak(daySet, todayISO, oldestWindowDayISO)` trả `{ streak, hitsBoundary }` với `hitsBoundary = streak > 0 && addDaysISO(anchor, -streak) < oldestWindowDayISO` và helper `parsePositiveTimestampMs`.
  3. Xác thực `startOf30DaysVN` bằng `Number.isSafeInteger` và tạo `startOf30DaysSql = sql.raw(String(startOf30DaysVN))`.
  4. Thêm `lastReviewedAt: STUDENT_LAST_REVIEWED_AT_EXPR` vào cả 3 query `studentRows` (`class`, `unassigned`, `student`).
  5. Trong Bước A (`enrolledDecks`, `suggestedDecks`, `libraryDecks`), thêm `lastReviewedAt` correlated subquery tường minh table qualifier (`"enrollment"."student_id"`, `"vocab_deck"."id"`, `"vocab_suggestion"."student_id"`, `"vocab_card"."student_id"`, `"vocab_library_deck"."id"`) và ghi vào `lastActivityByStudentDeck` (chỉ khi không bị dedup bỏ qua).
  6. Trong Bước C & D, xoá hoàn toàn `streakRows` và `lastActRows`, chỉ giữ 3 query trong `Promise.all` (`orgCardRows`, `libCardRows`, `activityRows`), thu thập `active30DaysByStudent` trực tiếp từ `activityRows` khi `sessions > 0`.
  7. Thêm Bước D2: tính `baseStreak` + `hitsBoundary` cho từng học viên; nếu `boundaryStudentIds.length > 0`, chunk theo `MAX_PROGRESS_STUDENT_CHUNK` (40) và chạy `db.all(sql\`WITH RECURSIVE walk ...\`)` dùng `json_each(${JSON.stringify(boundaryChunk)})` và `EXISTS` trên `vocab_review_log`; cộng `extra_days` vào `streak`.
  8. Map `student.lastActivityAt` từ `parsePositiveTimestampMs(st.lastReviewedAt)`.
- **Success criteria:** Toàn bộ `vocab-teacher.test.ts` (cũ + mới + query-plan guard) pass 100%.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits 0.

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
