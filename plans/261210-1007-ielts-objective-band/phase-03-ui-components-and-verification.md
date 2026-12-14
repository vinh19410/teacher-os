# Phase 03 — UI Components, Callers, Gates & Visual Verification (`packages/ui`, `apps/student`, `apps/web`)

**Goal:** Nâng cấp `AttemptScoreCard` dùng `@container` (`@[440px]:grid-cols-2`), nối Band ước tính cho 3 caller + `PageHead` `/grading/$attemptId`, harden `SkillCatalog` (footer 2 hàng + regex `scorePercent`) và `HistoryList` (`whitespace-nowrap`), sau đó hoàn tất local gates, targeted E2E, screenshots POT và docs sync.

## Files to Create or Modify

- `packages/ui/src/components/quiz/attempt-score-card.tsx`
- `packages/ui/src/components/quiz/attempt-score-card.test.tsx`
- `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`
- `apps/student/test/attempt-summary.test.tsx`
- `apps/web/src/components/grading/auto-submission-view.tsx`
- `apps/web/src/components/grading/auto-submission-view.test.tsx`
- `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- `apps/web/src/routes/_auth/grading/index.test.tsx`
- `apps/web/src/components/assignments/preview-quiz-simulation.tsx`
- `apps/web/src/components/assignments/preview-quiz-simulation.test.tsx`
- `apps/student/src/components/practice/skill-catalog.tsx`
- `apps/student/src/components/practice/practice-catalog.test.tsx`
- `apps/student/src/components/history/history-list.tsx`
- `apps/student/src/components/history/history-list.test.tsx`
- `DESIGN.md` (nếu cần đồng bộ quy ước UI)

## Tasks & Steps

### Task 3.1 — Nâng cấp `AttemptScoreCard` với `@container` (TDD)
- **Goal:** Hiển thị khối Band cạnh khối Điểm trên container `>= 440px` và xếp dọc gọn gàng dưới `440px` (kể cả `<aside>` 320px của `AutoSubmissionView`).
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/attempt-score-card.test.tsx`
  - `packages/ui/src/components/quiz/attempt-score-card.tsx` (`AttemptScoreCard`)
- **Steps:**
  1. Tạo `packages/ui/src/components/quiz/attempt-score-card.test.tsx` (env `jsdom`) kiểm tra: vắng `ieltsBand` không render `attempt-estimated-band`; `11/13` render `"Band ước tính"`, `"7.5"`, `"Quy đổi 34/40"`; `34/40` render `"Band IELTS"`, `"7.5"`, không có `"Quy đổi"`; `5/6` (`isShortQuiz: true`) render `attempt-band-short-note`; `belowFour: true` render `"< 4.0"`; section gốc có `@container` và lưới có `@[440px]:grid-cols-2`; giữ nguyên `attempt-correct-count`, `attempt-correct`, `attempt-wrong`, `attempt-skipped`. Chạy test xác nhận RED.
  2. Sửa `packages/ui/src/components/quiz/attempt-score-card.tsx`: nhận `ieltsBand?: ObjectiveIeltsBand | null`, bỏ class trùng `rounded-lg`, gắn `@container rounded-xl border bg-card p-6 shadow-sm`, dùng `@[440px]:grid-cols-2` và `tabular-nums`.
- **Success criteria:** `AttemptScoreCard` pass toàn bộ unit test và `ui` typecheck.
- **Verify:** `pnpm --filter @teacher-os/ui test -- attempt-score-card && pnpm --filter @teacher-os/ui check-types` exits 0.

### Task 3.2 — Kết nối `AttemptScoreCard` ở Student Summary, Teacher AutoSubmission, PageHead & Preview Simulation (TDD)
- **Goal:** Truyền `ieltsBand` đúng guard cho 3 caller + hiển thị `auto-submission-band` tách biệt trên `PageHead` `/grading/$attemptId`.
- **Target files and symbols:**
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (`AttemptSummaryBody`) & `apps/student/test/attempt-summary.test.tsx`
  - `apps/web/src/components/grading/auto-submission-view.tsx` (`AutoSubmissionView`) & `apps/web/src/components/grading/auto-submission-view.test.tsx`
  - `apps/web/src/routes/_auth/grading/$attemptId.tsx` & `apps/web/src/routes/_auth/grading/index.test.tsx`
  - `apps/web/src/components/assignments/preview-quiz-simulation.tsx` (`PreviewQuizSimulation`) & `apps/web/src/components/assignments/preview-quiz-simulation.test.tsx`
- **Steps:**
  1. Bổ sung unit test ở 4 file test trên cho: Reading/Listening IELTS hiện Band, `40` câu hiện `"Band IELTS"`, `< 10` câu có chú thích, `0/N` ẩn Band, `communication` ẩn Band, `grammar` ẩn Band, hybrid có `essay`/`writing` ẩn Band, snapshot-first historical MCQ dưới `detail.type="shadowing"` vẫn hiện Band, và `data-testid="auto-submission-score"` giữ nguyên `{correct}/{total}` trong khi `data-testid="auto-submission-band"` hiện Band tương ứng. Chạy test xác nhận RED.
  2. Cập nhật 4 file component/route theo đúng điều kiện trên.
- **Success criteria:** Tất cả test mới và test cũ ở `student` và `web` đều pass.
- **Verify:** `pnpm --filter student test -- attempt-summary && pnpm --filter web test -- auto-submission-view preview-quiz-simulation grading/index` exits 0.

### Task 3.3 — Hardening `SkillCatalog` và `HistoryList` (TDD)
- **Goal:** Sửa parser `scorePercent` và đổi footer `TestCard` thành 2 hàng; thêm `whitespace-nowrap` cho ô điểm `HistoryList`.
- **Target files and symbols:**
  - `apps/student/src/components/practice/skill-catalog.tsx` (`scorePercent`, `TestCard`) & `apps/student/src/components/practice/practice-catalog.test.tsx`
  - `apps/student/src/components/history/history-list.tsx` (`HistoryList`) & `apps/student/src/components/history/history-list.test.tsx`
- **Steps:**
  1. Thêm test trong `practice-catalog.test.tsx` kiểm tra bar width với `"11/13 · ~Band 7.5"`, `"2/13 · ~Band < 4.0"`, `"34/40 · Band 7.5"`, `"0/13"`, `"Band 6.5"`; và thêm test trong `history-list.test.tsx` cho `"11/13 · ~Band 7.5"` + `"2/13 · ~Band < 4.0"` + `whitespace-nowrap`. Chạy test xác nhận RED.
  2. Cập nhật `scorePercent` bằng regex `/^(\d+)\s*\/\s*(\d+)/` trước `"Band "` và đổi footer `TestCard` sang `flex-col gap-1.5` (hàng trên label + score, hàng dưới progress bar `w-full`).
  3. Thêm `whitespace-nowrap` vào `<td className="whitespace-nowrap px-3 font-medium tabular-nums">` ở `history-list.tsx`.
- **Success criteria:** Unit test `practice-catalog` và `history-list` pass.
- **Verify:** `pnpm --filter student test -- practice-catalog history-list` exits 0.

### Task 3.4 — Full Local Gates, Targeted E2E, Visual POT Screenshots & Docs Sync
- **Goal:** Kiểm chứng toàn bộ workspace bằng lint, typecheck, unit test, các spec E2E liên quan, ảnh chụp 3 viewport × Light/Dark, và cập nhật `DESIGN.md`.
- **Target files and symbols:** `DESIGN.md`, `plans/reports/<ISSUE_NUM>-ielts-objective-band-*.png`, các spec E2E liên quan nếu cần cập nhật assertion.
- **Steps:**
  1. Chạy `pnpm exec biome check . && pnpm check-types && pnpm test`.
  2. Chạy targeted E2E specs (KHÔNG chạy full suite):
     `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-take-review.spec.ts specs/student-history.spec.ts specs/student-practice.spec.ts specs/teacher-auto-graded-review.spec.ts`
  3. Chụp screenshot POT ở 3 viewport (`1440×900`, `768×1024`, `375×812`) × Light & Dark lưu vào `plans/reports/<ISSUE_NUM>-ielts-objective-band-*.png` và kiểm tra trực quan qua `read_file`.
  4. Cập nhật ngắn gọn `DESIGN.md` ghi quy ước `AttemptScoreCard` (`@container` + `@[440px]:grid-cols-2`) và `TestCard` footer 2 hàng.
- **Success criteria:** Mọi gate đều xanh; ảnh POT sạch, không tràn ngang, đủ tương phản.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0 và các E2E targeted specs exit 0.

## Verification
- `pnpm exec biome check .` exits 0.
- `pnpm check-types` exits 0.
- `pnpm test` exits 0.
- Targeted E2E specs exit 0.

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
