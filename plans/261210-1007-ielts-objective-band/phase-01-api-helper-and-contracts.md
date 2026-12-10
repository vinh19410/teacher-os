# Phase 01 — Pure Helper & `.strict()` Contracts (`packages/api`)

**Goal:** Thêm hàm quy đổi điểm thô Reading/Listening sang Band IELTS vào `@teacher-os/api/lib/ielts-band` (thuần, zero-import) và mở rộng `.strict()` schema `quizAttemptSummarySchema` + `teacherAutoSubmissionSchema` để nhận optional `classType`.

## Files to Create or Modify

- `packages/api/src/lib/ielts-band.ts`
- `packages/api/src/lib/ielts-band.test.ts`
- `packages/api/src/contracts.ts`
- `packages/api/src/grading-review.contracts.test.ts`
- `packages/api/src/student-quiz.contracts.test.ts`

## Tasks & Steps

### Task 1.1 — Viết TDD unit tests (Red) cho `estimateObjectiveIeltsBand` & formatters
- **Goal:** Tạo bộ test bao phủ mọi mốc quy đổi 0..40, làm tròn, guard loại trừ và hàm định dạng chuỗi trước khi sửa code.
- **Target files and symbols:** `packages/api/src/lib/ielts-band.test.ts` (import `estimateObjectiveIeltsBand`, `formatObjectiveIeltsBandValue`, `formatObjectiveScoreWithBand` from `./ielts-band`).
- **Steps:**
  1. Thêm `describe("estimateObjectiveIeltsBand — quy đổi Reading/Listening sang Band IELTS")` vào cuối `packages/api/src/lib/ielts-band.test.ts`.
  2. Kiểm tra đủ 12 ngưỡng trên đề 40 câu: `1/40..9/40 → belowFour: true, band: null`; `10,12 → 4.0`; `13,14 → 4.5`; `15,18 → 5.0`; `19,22 → 5.5`; `23,26 → 6.0`; `27,29 → 6.5`; `30,31 → 7.0`; `32,34 → 7.5`; `35,36 → 8.0`; `37,38 → 8.5`; `39,40 → 9.0` (`isExact: true, isShortQuiz: false`).
  3. Kiểm tra bài lẻ và làm tròn `.5` lên: `11/13 → scaledScore: 34, band: 7.5, isExact: false, isShortQuiz: false`; `8/10 → scaledScore: 32, band: 7.5`; `10/14 → scaledScore: 29, band: 6.5`; `5/16 → scaledScore: 13, band: 4.5`; `5/6 → scaledScore: 33, band: 7.5, isShortQuiz: true`; `40/41 → scaledScore: 39, band: 9.0, isExact: false`; `1/100 → scaledScore: 0, band: null, belowFour: true`; `2/13 → scaledScore: 6, band: null, belowFour: true`.
  4. Kiểm tra các nhánh trả `null`: `0/13`, `0/40`, `totalCount: 0`, `correctCount: -1`, `correctCount: 14` với `totalCount: 13`, `1.5/10`, `NaN`, `Infinity`, `skill` thuộc `"grammar" | "vocabulary" | "writing" | "speaking" | "" | null | undefined`, `isShadowing: true`, `classType: "communication"`.
  5. Kiểm tra `formatObjectiveIeltsBandValue` (`7 → "7.0"`, `7.5 → "7.5"`, `belowFour → "< 4.0"`) và `formatObjectiveScoreWithBand` (`34/40 → "34/40 · Band 7.5"`, `5/40 → "5/40 · Band < 4.0"`, `11/13 → "11/13 · ~Band 7.5"`, `2/13 → "2/13 · ~Band < 4.0"`, `null → "0/13"`).
- **Success criteria:** Test fail vì các symbol mới chưa tồn tại.
- **Verify:** `pnpm --filter @teacher-os/api test -- ielts-band` exits non-zero (RED state).

### Task 1.2 — Triển khai pure helper trong `packages/api/src/lib/ielts-band.ts`
- **Goal:** Cài đặt `estimateObjectiveIeltsBand`, `formatObjectiveIeltsBandValue`, `formatObjectiveScoreWithBand` không import bất kỳ module nào khác.
- **Target files and symbols:** `packages/api/src/lib/ielts-band.ts` (`OBJECTIVE_BAND_SKILLS`, `ObjectiveIeltsBandInput`, `ObjectiveIeltsBand`, `estimateObjectiveIeltsBand`, `formatObjectiveIeltsBandValue`, `formatObjectiveScoreWithBand`).
- **Steps:**
  1. Không thêm bất kỳ câu lệnh `import` nào ở đầu file `packages/api/src/lib/ielts-band.ts`.
  2. Định nghĩa `OBJECTIVE_BAND_SKILLS = ["reading", "listening"] as const`, mảng ngưỡng `OBJECTIVE_BAND_THRESHOLDS` từ cao xuống thấp (`[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4]`).
  3. Trong `estimateObjectiveIeltsBand(input: ObjectiveIeltsBandInput): ObjectiveIeltsBand | null` (chỉ nhận `skill`, `correctCount`, `totalCount`, `isShadowing?`, `classType?` — KHÔNG có `type?`):
     - Kiểm tra `input.skill === "reading" || input.skill === "listening"`.
     - Kiểm tra `input.isShadowing !== true` và `input.classType !== "communication"`.
     - Kiểm tra `Number.isSafeInteger(correctCount) && Number.isSafeInteger(totalCount) && totalCount > 0 && correctCount > 0 && correctCount <= totalCount`.
     - Tính `scaledScore = Math.min(40, Math.max(0, Math.round((correctCount * 40) / totalCount)))`.
     - Tra bảng: nếu `scaledScore < 10`, trả `{ scaledScore, band: null, belowFour: true, isExact: totalCount === 40, isShortQuiz: totalCount < 10 }`; ngược lại trả `band` tương ứng và `belowFour: false`.
  4. Cài đặt `formatObjectiveIeltsBandValue` (`result.belowFour || result.band === null ? "< 4.0" : formatBand(result.band)`) và `formatObjectiveScoreWithBand(correctCount, totalCount, result)`.
- **Success criteria:** Toàn bộ unit test ở Task 1.1 pass.
- **Verify:** `pnpm --filter @teacher-os/api test -- ielts-band` exits 0.

### Task 1.3 — Mở rộng `quizAttemptSummarySchema` và `teacherAutoSubmissionSchema` (TDD)
- **Goal:** Cho phép optional `classType: z.enum(CLASS_TYPES).optional()` trên hai schema `.strict()` mà không phá tương thích ngược.
- **Target files and symbols:**
  - `packages/api/src/contracts.ts` (`quizAttemptSummarySchema`, `teacherAutoSubmissionSchema`)
  - `packages/api/src/grading-review.contracts.test.ts`
  - `packages/api/src/student-quiz.contracts.test.ts`
- **Steps:**
  1. Trước khi sửa `contracts.ts`, thêm test case trong `student-quiz.contracts.test.ts` (assert `quizAttemptSummarySchema.safeParse({ ..., classType: "communication" }).success === true` và reject `classType: "other"` / key lạ) và trong `grading-review.contracts.test.ts` (assert `teacherAutoSubmissionSchema.safeParse({ ...sampleAuto, classType: "communication" }).success === true` và vẫn reject `extra: "bad"`). Chạy test để xác nhận RED.
  2. Thêm `classType: z.enum(CLASS_TYPES).optional(),` vào `quizAttemptSummarySchema` và `teacherAutoSubmissionSchema` trong `packages/api/src/contracts.ts` (giữ `.strict()`).
- **Success criteria:** Cả payload có và không có `classType` đều parse hợp lệ; key lạ vẫn bị `.strict()` từ chối.
- **Verify:** `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types` exits 0.

## Verification
- `pnpm --filter @teacher-os/api test` exits 0.
- `pnpm --filter @teacher-os/api check-types` exits 0.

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
