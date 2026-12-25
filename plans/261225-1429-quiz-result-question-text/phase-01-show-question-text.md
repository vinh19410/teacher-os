---
phase: 1
title: "Hiện câu hỏi trong Bảng đáp án"
status: completed
priority: P2
effort: 3h
dependencies: []
---

# Phase 1: Hiện câu hỏi trong Bảng đáp án

## Files
- Create: `packages/api/src/lib/quiz-stem.ts`, `packages/api/src/lib/quiz-stem.test.ts`
- Modify: `packages/api/src/contracts.ts` (chỉ comment), `packages/ui/src/lib/cloze.ts` (re-export `parseTableStem`)
- Modify: `apps/server/src/lib/quiz-review.ts`, `apps/server/src/routes/student.ts`
- Modify: `packages/ui/src/components/quiz/attempt-compact-list.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `apps/web/src/components/assignments/preview-quiz-simulation.tsx`
- Tests: `student-quiz.test.ts`, `student-classify.test.ts`, `grading.test.ts` (server); `attempt-compact-list.test.tsx` (ui); `attempt-summary.test.tsx` (student); `preview-quiz-simulation.test.tsx` (web); `student-quiz-take-review.spec.ts` (e2e)
- Docs: `CHANGELOG.md`

## Các bước (test trước)
1. Viết test cho `quizStemText`, summary có `stem`, bố cục `stacked`, bản làm thử; chạy và xác nhận đỏ.
2. Thêm helper, chuyển `parseTableStem` sang `packages/api` và re-export từ `packages/ui`.
3. Thêm cờ `includeStems` cho `buildQuizReviewItems`; chỉ route summary của học viên bật. Cờ chỉ tác động tới câu không phải classify; câu classify luôn gửi `stem` như trước, kể cả ở màn chấm.
4. Thêm `stemLayout` cho `AttemptCompactList`; màn học viên và bản làm thử truyền `stacked` khi đề không phải classify.
5. Chạy test liên quan, `biome check`, `check-types`, spec E2E lẻ; chụp ảnh 3 viewport, kiểm tra focus bàn phím và chạy `pnpm design:compare`.

## Test matrix
| Trường hợp | Kết quả mong đợi |
|---|---|
| Câu thường, đúng/sai/bỏ qua | câu hỏi + đáp án + key; bỏ qua hiện "—" |
| Stem rỗng hoặc payload cũ | dòng một hàng như trước |
| Stem bảng | "Hàng r — Cột c: …" |
| Đề classify | bố cục `inline`, "Chưa xếp" |
| Đề trộn classify và dạng khác | mọi câu có `stem`, bố cục `stacked`; câu classify bỏ qua hiện "—" như các câu khác thay cho "Chưa xếp" |
| Stem chứa `<` hoặc thẻ | hiện dạng text, không chạy HTML |

## Rủi ro và rollback
Payload summary lớn hơn: tối đa 40 câu × 500 ký tự cho mỗi phần của đề. Stem dài nhất trong dữ liệu study pack là 220 ký tự nên mức tăng thực tế nhỏ. Rollback bằng cách revert commit.
