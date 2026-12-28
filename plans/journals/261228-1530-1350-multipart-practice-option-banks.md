# 2026-12-28 — Sửa ngân hàng lựa chọn cho bài luyện tập nhiều phần (#1350)

## Bối cảnh
Bài luyện tập nhiều phần (Reading/Listening) đã lưu đủ `groups` của các phần vào `quiz_attempt.option_bank_snapshot` khi bắt đầu làm bài, nhưng cả 4 đường đọc đều đánh mất `optionBank` của phần 2 trở đi:
1. `student-practice.ts` (`toPracticeQuizDetail`) ép `liveGroups = []` và bỏ `resolvedBanks.groups` khi `parts.length > 1 && !hasClassify`.
2. `student.ts` (`loadAttemptForReview`) dùng `.limit(1)` chỉ đọc phần 1; `GET /attempts/:attemptId/detail` chỉ phát `optionBank`/`groups` khi `containsClassify`.
3. `grading.ts` (`loadAutoSubmission`) đã truy vấn đủ `partRows` nhưng vứt `groups = []` khi `partRows.length > 1`.
4. `quiz-review.ts` (`applyOptionBankSnapshot`) trả `liveGroups` ở nhánh `!snapshot.groups`, dễ làm rò nhóm live mới thêm vào snapshot ungrouped cũ; `createOptionBankResolver` fallback về `resolved.optionBank` của phần 1 khi nhóm phần 2+ có bank rỗng.

## Quyết định kỹ thuật
- Gom về 1 nguồn chân lý tại `apps/server/src/lib/quiz-review.ts`: `resolvePracticeLiveGroups`, `buildFlattenedPracticeGroups` (gom cụm liên tiếp theo type hiệu dụng cho part ungrouped trộn dạng với ưu tiên required-before-optional và chunk `<= 40`), `hasContiguousGroupCoverage`, siết `mergeSnapshotGroup` kiểm `live.type === snapGroup.type && live.count === snapGroup.count`, sửa nhánh `!snapshot.groups` trả `groups: []`, và cô lập `createOptionBankResolver`.
- Nối `resolvePracticeLiveGroups` + guard `hasContiguousGroupCoverage` cho lượt làm cũ (`optionBankSnapshot === null`) ở cả 3 route server và bổ sung `resolveAttemptDetailGroups` trên `apps/student`.
- Không sửa `QuizPaper.showPartBank` để giữ nguyên invariant RT2 (`info` không bank).

## Xác minh
- `apps/server`: 6 file test (171/171 pass, gồm `quiz-review.test.ts` mới + tích hợp multi-part/legacy/immutability).
- `apps/student` (Node 24): 110/110 file test, 1102/1102 pass.
- `packages/ui` (`quiz-paper.test.tsx`): 62/62 pass; `packages/api`: 87/87 file, 1040 pass.
- `biome check` sạch trên toàn bộ file thay đổi; `pnpm check-types` 15/15 task pass.
