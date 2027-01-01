---
title: "Phase 1: Hợp đồng và máy chủ cho preset Other"
status: done
---

# Phase 1: Hợp đồng và máy chủ cho preset Other

## Goal
API nhận, lưu và đọc bộ đề `skill: "other"`; bộ đề các preset cũ giữ nguyên hành vi.

## Tasks & Steps

### Task 1.1 — Failing tests
- Goal: có test đỏ cho mọi quy tắc mới.
- Target files: `packages/api/src/contracts.test.ts`, `apps/server/src/routes/assignments/tests.test.ts`, `apps/server/src/routes/student-practice.test.ts`.
- Steps: viết test cho: tạo test `other`; gắn đề grammar + speaking + reading vào `o3, o1, o7` và đọc lại `position` 0,1,2; `p1` trên Other bị từ chối; `o1` trên reading bị từ chối; `o11` và 11 phần bị từ chối; đề ngoài trung tâm bị từ chối; đề kèm Writing gắn được vào Other nhưng bị preset cũ từ chối; một đề hai lần bị từ chối, kể cả khi trùng sau khi đổi sang bản sao; gửi lại cùng phần khác thứ tự ghi thứ tự mới ở Other; gửi lại y hệt bộ reading không ghi gì; đổi `other` sang `reading` bị từ chối; test `other` không chuyển `ready` được và không xuất hiện trong tự luyện kể cả khi dòng DB là `ready`.
- Success criteria: test mới đỏ vì thiếu hành vi, không phải lỗi cú pháp.
- Verify: `pnpm --filter server exec vitest run src/routes/assignments/tests.test.ts` exits non-zero with assertion failures; a passing run is a failure.

### Task 1.2 — Contracts
- Goal: kiểu và schema biết `other`.
- Target files: `packages/api/src/contracts.ts`.
- Steps:
  1. Thêm `ASSIGNMENT_TEST_OTHER_SKILL = "other"`, `ASSIGNMENT_TEST_OTHER_MAX_PARTS = 10`, `ASSIGNMENT_TEST_OTHER_SLOTS` (`o1`..`o10`), `ASSIGNMENT_TEST_SKILLS = [...PRACTICE_SKILLS, "other"]`.
  2. Thêm `assignmentTestPartLabel(skill, part, position)`: nhãn preset, hoặc `Part ${position + 1}` với Other.
  3. `assignmentTestCreateSchema.skill` dùng `ASSIGNMENT_TEST_SKILLS`; `assignmentTestPartsSetSchema` nhận slot Other, tối đa 10, và vẫn chặn quá 4 phần khi có slot preset.
- Success criteria: các test hợp đồng xanh.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/contracts.test.ts` exits 0.

### Task 1.3 — Services
- Goal: dịch vụ áp đúng quy tắc.
- Target files: `apps/server/src/lib/assignments/assignment-service.ts` (`validateTestPartsForSkill`, `createAssignmentTest`, `updateAssignmentTest`, `setAssignmentTestParts`, `listAssignmentTests`), `apps/server/src/routes/student-practice.ts` (`openPracticeTestConditions`), `apps/server/src/lib/access/unreadable-test-parts.ts`.
- Steps:
  1. `validateTestPartsForSkill` trả hàm `positionOf(part, index)`: chỉ số slot preset, hoặc `index` với Other. Với Other bỏ kiểm khớp skill/part và bỏ kiểm đề kèm Writing, giữ kiểm org.
  2. Từ chối đề trùng trên danh sách đã đổi sang bản sao, ở cả tạo và thay phần.
  3. `partsChanged` so thêm thứ tự, chỉ với Other.
  4. `updateAssignmentTest` trả 400 khi chuyển Other sang `ready`.
  5. `openPracticeTestConditions` thêm điều kiện skill thuộc `ASSIGNMENT_SKILLS`.
  6. `slotsTotal` của Other bằng số phần đã gắn; nhãn phần dùng `assignmentTestPartLabel`.
- Success criteria: test ở 1.1 xanh, test cũ không đổi.
- Verify: `pnpm --filter server exec vitest run src/routes/assignments/tests.test.ts src/routes/student-practice.test.ts` exits 0.

### Task 1.4 — Replace draft prompt
- Goal: thay bản nháp trong phần của Other không đòi trùng `part`, và không tạo đề trùng.
- Target files: `apps/server/src/lib/assignments/replace-prompt-service.ts` (`checkReplaceable`, câu UPDATE `assignmentTestPart`), test cạnh nó.
- Steps: viết test đỏ trước; cho phép khi test là `other`, kể cả đề thay thế có kèm Writing (`needsPlain` không tính bộ Other); từ chối khi bản thay thế đã có trong cùng bộ đề, hoặc cùng `test_delivery_key` (phần này bổ sung ở phase 3). Cả hai điều kiện nằm trong `guard` SQL của mọi câu ghi, không chỉ ở `checkReplaceable`; điều kiện `part = replacement.part` chỉ nới cho bộ đề `skill = 'other'`.
- Success criteria: thay được đề khác `part` trong Other; preset cũ vẫn đòi trùng.
- Verify: `pnpm --filter server exec vitest run replace-prompt` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
