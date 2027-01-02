---
phase: 1
title: "Logic gộp"
status: completed
priority: P1
dependencies: []
---

# Phase 1: Logic gộp

## Goal
Hàm thuần nhận danh sách bài Reading theo thứ tự và trả payload tạo bài hợp lệ, hoặc lý do không gộp được.

## Files to Create / Modify
- Create: `apps/web/src/components/assignments/merge-prompts.ts`, `apps/web/src/components/assignments/merge-prompts.test.ts`
- Modify: `packages/api/src/lib/quiz-intro-sections.ts`, `packages/api/src/lib/quiz-parts.test.ts` (chỉ khi cần bỏ marker lạc)

## Tasks & Steps

### Task 1.1 — Failing tests
- Goal: có test đỏ cho mọi quy tắc trong mục Design của `plan.md`.
- Target files: `merge-prompts.test.ts`.
- Steps: viết test cho
  1. headings (p2, bank 7) + tfng (p1): `part = reading_other`, 10 câu, mỗi câu có `type` rõ, bank giữ nguyên, `assignmentPromptCreateSchema` nhận cả `draft` lẫn `ready`.
  2. dựng `buildQuizParts` từ payload: hai part «Questions 1–5», «Questions 6–10», đúng `typeId` và hướng dẫn riêng; `scopeFlattenedOptionBank` chỉ trả bank ở part headings.
  3. intro gốc có marker lệch («Questions 14–18»), marker sai khoảng, nhiều marker, plain text, rỗng: luôn ra đúng khoảng câu.
  4. tfng + sent (cùng p1): giữ `part = p1`.
  5. câu không có `type` trong bài `sent` mà đáp án là TRUE/FALSE nhận `tfng`.
  6. hai bài cùng có `answerSet: "set-1"`: hai khóa khác nhau sau khi gộp; khóa chung trong một bài vẫn chung.
  7. mỗi lý do chặn ở mục Design có một test.
  8. chỗ trống trong hướng dẫn: 5 câu T/F/NG rồi notes `[1]…[8]` thành `[6]…[13]`; 5 + 5; nguồn đánh số `[14]…`; `<strong>(n)</strong>`; năm `[1998]` giữ nguyên. Kiểm bằng `parseInlineInstruction` trên từng part của bài gộp: mỗi ô trỏ đúng câu.
  9. nguồn trộn dạng không có marker, có một hướng dẫn chung, hoặc marker chỉ phủ một phần: số nhóm và dạng giống lúc chưa gộp.
  10. khối hướng dẫn: nguồn chữ thuần được bọc thành `<p>`; mỗi dòng «Questions X–Y» nằm riêng một `<p>`; hai marker trong một đoạn; câu văn bắt đầu như marker («Câu 3 và 4 chọn hai đáp án») không mất chữ nào.
  11. quy tắc từng trường ở mục Design; chọn bài đọc độc lập với thứ tự; `type` không phải dạng điền từ khi có lựa chọn khác.
  12. `findMergeCandidates`: cùng bài đọc khác định dạng HTML là `same`, khác vài từ là `similar`, khác hẳn hoặc khác kỹ năng thì không có.
  13. tên gợi ý: bỏ phần trong ngoặc cuối khi phần đầu trùng nhau.
- Success criteria: test đỏ vì chưa có module.
- Verify: `pnpm --filter web exec vitest run src/components/assignments/merge-prompts.test.ts` exits non-zero; a passing run is a failure.

### Task 1.2 — Intro helper
- Goal: xóa được marker lạc khỏi intro trước khi ghép.
- Target files: `quiz-intro-sections.ts` (export `stripIntroMarkers(intro)`).
- Steps: dùng lại `splitHtmlBlocks`, `splitParagraphBlocks`, `markerAt`, `stripMarker`; bỏ block chỉ có marker.
- Success criteria: intro không có marker trả lại nguyên vẹn.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/lib/quiz-parts.test.ts` exits 0.

### Task 1.3 — Merge module
- Goal: `findMergeCandidates(prompt, prompts)`, `suggestMergedTitle(prompts)`, `buildMergedPromptPayload({ prompts, title, passageFrom })`.
- Target files: `merge-prompts.ts`.
- Steps:
  1. `buildMergedPromptPayload` kiểm lý do chặn cụ thể trước, rồi dựng payload `status: "draft"` và parse bằng `assignmentPromptCreateSchema`.
  2. Khi mọi bài gốc đều đạt `missingRequirementsForPrompt(..., "ready")` mà bài gộp không đạt thì trả lý do của bài gộp, để không tạo bản nháp không bao giờ sẵn sàng được.
  3. Tự kiểm trước khi trả: chạy `buildQuizParts` trên payload; số nhóm, khoảng câu hoặc dạng không đúng như dự định thì trả lý do, không tạo bài. Hướng dẫn bị khóa khi đã có lượt làm nên lỗi chia nhóm không sửa được sau khi giao.
  4. Trả kèm `groups` (tên bài, dạng, khoảng câu) và `notices` để hộp thoại hiện.
- Success criteria: mọi test ở 1.1 xanh.
- Verify: lệnh ở 1.1 exits 0 và `pnpm --filter web check-types` exits 0.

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
