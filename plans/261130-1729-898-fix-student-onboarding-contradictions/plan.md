---
title: "fix(student): chặn câu trả lời mâu thuẫn trong onboarding học viên (#898)"
description: "Ngăn wizard onboarding và API POST /api/student/onboarding chấp nhận tổ hợp mâu thuẫn giữa trình độ hiện tại, điểm đầu vào và mục tiêu."
status: completed
priority: P2
effort: "3h"
issue: 898
branch: vinh19410/fix-student-onboarding-ch-p-nh-n-c-u-tr-l-i-m-u
tags: [student, onboarding, api, server, validation, e2e]
created: 2026-11-30
---

# fix(student): chặn câu trả lời mâu thuẫn trong onboarding học viên (#898)

## Outcome

Học viên không thể gửi (và API `POST /api/student/onboarding` trả HTTP 400 `STUDENT_ONBOARDING_CONTRADICTION`) các tổ hợp mâu thuẫn giữa trình độ hiện tại, điểm đầu vào và mục tiêu trên cùng thang đo (ví dụ: `"Mới bắt đầu"` + điểm `7` + mục tiêu Band `5.0`). Các trường hợp hợp lệ biên (`unsure`, `target === entry`, `8.5`/`9.0` → `8.0+`, điểm khác thang đo như `"B2"` trên IELTS, dữ liệu DB cũ của học viên đã onboarding) vẫn hoạt động bình thường.

## Advisor Scope Lock

- **Locked Scope:**
  - Module thuần `packages/api/src/onboarding-consistency.ts` (+ unit tests) định nghĩa `parseIeltsBand`, `parseCefrLevel`, `validateOnboardingConsistency`, `getOnboardingTargetConstraint`.
  - Tái sử dụng `parseIeltsBand` trong `apps/student/src/lib/student-overview-selectors.ts`.
  - Tách `studentOnboardingStructureSchema` và `studentOnboardingPayloadSchema` + thêm `STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION` trong `packages/api/src/contracts.ts`.
  - Cập nhật `POST /api/student/onboarding` trong `apps/server/src/routes/student.ts` (phân biệt `entryScore === undefined` vs `""`, kiểm tra nhất quán trên `effectiveEntryScore`).
  - Cập nhật UI Step 1, Step 2, Step 5 và xử lý lỗi trong `apps/student` (`onboarding-steps.tsx`, `onboarding-wizard.tsx`, `lib/repos/student.ts`).
  - Unit tests (`packages/api`, `apps/server/src/student.test.ts`, `apps/student/test/onboarding.test.tsx`) và spec E2E lẻ `apps/e2e/specs/student-portal-onboarding.spec.ts` kèm ảnh POT.
- **Explicit Non-Goals:**
  - Không migration DB, không ép học viên đã onboarding làm lại, không chặn ở `GET /api/student/me` hay `deriveStudentGoalSummary`.
  - Không sửa `IELTS_LEVEL_RANGES` trong `student-overview-selectors.ts`.
  - Không đổi `studentCreateSchema` phía giáo viên hoặc luồng chấm placement test.
  - Không quy đổi chéo thang đo (IELTS ↔ CEFR ↔ TOEIC) và không parse chuỗi ghép (`"A2+ / B1 thấp"`, `"6.0 - 6.5"`).

## Architecture / Flow

```mermaid
flowchart TD
    UI[OnboardingWizard Step 1/2/5] -->|validateOnboardingConsistency| Shared[packages/api/src/onboarding-consistency.ts]
    UI -->|POST /api/student/onboarding| Server[apps/server/src/routes/student.ts]
    Server -->|1. studentOnboardingStructureSchema| StructErr[400 invalid body]
    Server -->|2. effectiveEntryScore + validateOnboardingConsistency| Shared
    Shared -->|issues > 0| ConsErr[400 STUDENT_ONBOARDING_CONTRADICTION]
    Shared -->|0 issues| DB[(Update student + onboardingCompletedAt)]
```

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: API Consistency Module, Contracts & Server Route](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Student Wizard UI, Tests & E2E POT](./phase-02-student-ui-and-e2e.md) | Pending |
| 3 | [Phase 3: Review, Ship Beta, Merge & CI/POT](./phase-03-review-ship-and-pot.md) | Pending |

## Acceptance Criteria

- [ ] Tổ hợp mâu thuẫn như `IELTS` + `"Mới bắt đầu"` + điểm đầu vào `7` + mục tiêu `Band 5.0` bị chặn ở UI (hiển thị `role="alert"` + gợi ý `"7.0 trở lên"`, khóa nút `"Tiếp tục"`) và bị từ chối với HTTP `400` (`code: "STUDENT_ONBOARDING_CONTRADICTION"`) ở `POST /api/student/onboarding`.
- [ ] Rule 1 (`LEVEL_ENTRY_SCORE_MISMATCH`), Rule 2 (`TARGET_BELOW_ENTRY_SCORE`), Rule 3 (`TARGET_BELOW_CURRENT_LEVEL`) hoạt động đúng trên cả IELTS và Communication (CEFR, gồm `A2+` `[2,3]` vs `B1 trở lên` `[3,6]`).
- [ ] Xử lý an toàn khi giáo viên điền sẵn `initialEntryScore`: bỏ qua `entryScore` giữ nguyên DB cũ nhưng vẫn validate nhất quán trên `effectiveEntryScore`; xóa trắng ô điểm ở UI gửi `entryScore: ""` để xóa DB về `null`.
- [ ] Các trường hợp hợp lệ biên (`unsure`, `target === entry`, `8.5`/`9.0` → `8.0+`, cross-scale `"B2"` trên IELTS, chuỗi ghép fail-open) và contract `{ error: "invalid body" }` được bảo toàn.
- [ ] Nút mục tiêu bị `disabled` ở Step 2 đạt tương phản WCAG AA ≥ 4.5:1 (Light/Dark, không `opacity-50`, không gắn `aria-pressed="false"`); luồng back-nav stale target hiển thị rõ lỗi và chặn tiếp tục.
- [ ] Tất cả local gates (`pnpm exec biome check .`, `pnpm check-types`, unit/integration tests, `pnpm build`, spec E2E lẻ `student-portal-onboarding.spec.ts`), PR beta review, merge vào `develop`, CI + Deploy Staging và POT trên #898 hoàn tất xanh.

<!-- slug: 898-fix-student-onboarding-contradictions -->
