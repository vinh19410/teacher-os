---
phase: 1
title: "Trình phát, chế độ xem, ẩn transcript"
status: pending
priority: P1
effort: ""
dependencies: []
---

# Phase 1: Trình phát, chế độ xem, ẩn transcript

## Goal
Workspace có ba tab, phụ đề bám theo video, ẩn được transcript và phóng to được video, không ghi tiến độ khi xem.

## Files to Create / Modify
Tất cả trong `packages/ui/src`.
- Create: `components/quiz/use-shadowing-watch.ts`, `components/quiz/shadowing-view-tabs.tsx`, `components/quiz/shadowing-watch-caption.tsx`, `components/quiz/shadowing-lesson-media.tsx`, `components/quiz/shadowing-watch-mode.test.tsx`
- Modify: `lib/youtube-embed.ts`, `lib/youtube-embed.test.ts`, `components/quiz/use-shadowing-segment.ts`, `components/quiz/shadowing-video-panel.tsx`, `components/quiz/shadowing-sentence-list.tsx`, `components/quiz/shadowing-lesson-workspace.tsx`

## Tasks & Steps

### Task 1.1 — Test đỏ
- Goal: test mô tả hành vi mới và đỏ vì chưa có code.
- Target files: `lib/youtube-embed.test.ts`, `components/quiz/shadowing-watch-mode.test.tsx`.
- Steps:
  1. Trình phát: `playFrom` tua, phát và không dừng sau nhiều phút; không gửi `setPlaybackRate`; người học dừng thì trạng thái về `idle`; `resume` phát từ chỗ dừng, từ 0 khi video đã hết, chạy cả khi bấm dừng rồi phát trong 200 ms và khi trình nhúng chưa sẵn sàng; bị chặn tự phát và lỗi báo như cũ.
  2. Tab: ba tab khi có video, hai tab khi không; mặc định «Luyện»; `←/→/Home/End` chuyển focus và lựa chọn, có vòng lại.
  3. Đồng bộ với 12 mốc của Kiki: quanh mỗi mốc, phụ đề và `aria-current` đúng câu trong 300 ms; khoảng lặng giữ câu cũ; trước câu đầu thì trống.
  4. Bấm câu thì `seekTo` đúng mốc và phát tiếp qua cuối câu; «Xem» → «Luyện» đúng câu và video dừng; iframe là cùng một phần tử.
  5. Hai câu liền mốc (4 và 5): luyện câu 4 rồi vào «Xem» thì phát từ đầu câu 4, sau đó sang câu 5.
  6. Focus thật: bấm chuột tab «Xem» rồi `Space` thì dừng; nút phát/dừng; đi qua bằng mũi tên không tự phát.
  7. Không có nút ghi âm, ô gõ, tự đánh giá, kết quả ở «Xem»; `onCommitProgress` không được gọi; ô gõ dở bị xóa; đang ghi âm thì bản ghi bị hủy.
  8. Câu không mốc bị khóa, `←/→` bỏ qua, phụ đề trống sau câu cuối có mốc.
  9. Ẩn transcript ở từng tab: chữ của câu khác không còn trong `document.body.innerHTML`; còn sau khi dựng lại; nút «Bản dịch» có ở thẻ luyện.
  10. Video hỏng, bị chặn, đã tắt ở «Xem»: lời báo đúng, không có nút đổi nguồn, giọng máy không đọc.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing-watch-mode.test.tsx src/lib/youtube-embed.test.ts` thoát khác 0 vì thiếu hành vi; nếu xanh là sai.

### Task 1.2 — Trình phát và hook đoạn
- Goal: `playFrom`, `resume`, `currentMs` dùng được từ `useShadowingSegment`.
- Target files: `lib/youtube-embed.ts`, `components/quiz/use-shadowing-segment.ts`.
- Steps: theo mục «Phát liền mạch» của `plan.md`. Ở hook, `playFrom`/`resume` gọi `stop()`, kiểm tra `canPlay`, nhận quyền phát, để `requestRef` rỗng để không chuyển nguồn.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/youtube-embed.test.ts` thoát 0.

### Task 1.3 — Chế độ «Xem», ẩn transcript, video lớn
- Goal: toàn bộ hành vi ở mục Design.
- Target files: các tệp còn lại ở trên.
- Steps:
  1. Tách nhóm tab và khung «Audio & transcript toàn bài» ra tệp riêng, giữ nguyên chữ và id.
  2. Viết `useShadowingWatch`, phụ đề, rồi nối vào workspace; `changeView` là nơi duy nhất đổi tab.
  3. Thêm hai công tắc cạnh thanh tiến độ, kiểu `shadowingToggleClassName`.
- Success criteria: test cũ của shadowing xanh mà không sửa kỳ vọng.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz src/lib` thoát 0; `pnpm --filter @teacher-os/ui check-types` thoát 0; `pnpm --filter student exec vitest run test/shadowing-student.test.tsx` thoát 0.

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
