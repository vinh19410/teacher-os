---
phase: 3
title: "Phím tắt"
status: completed
priority: P1
effort: "3h"
dependencies: [1, 2]
---

# Phase 3: Phím tắt

## Goal
Luyện trọn bài bằng bàn phím, xem và đổi được mọi phím trong bảng «Phím tắt».

## Files
- Create: `packages/ui/src/components/quiz/shadowing-shortcuts-dialog.tsx`, `shadowing-shortcuts.test.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (bộ nghe phím, dòng nhắc ở chân thẻ)
- Modify: `packages/ui/src/components/quiz/shadowing-playback-options.tsx` (nút «Phím tắt»)
- Modify: `packages/ui/src/components/quiz/use-shadowing-segment.ts` (trả focus khi chuột rời video)
- Modify: `packages/ui/src/lib/shadowing-settings.ts` và test

## Tasks & Steps

### Task 3.1 — Quy tắc phím
- Goal: `normalizeShortcutKey(key)` trả phím chuẩn hoặc `null`; `assignShortcut(keys, action, key)` trả `{ keys }`, hoặc `{ takenBy }` khi trùng.
- Steps: chữ cái quy về chữ thường; nhận `" "`, `ArrowLeft`, `ArrowRight` và một ký tự nhìn thấy được; từ chối `/`, `'` và mọi tên phím khác. Gán lại đúng phím của chính nó thì coi như không đổi.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/shadowing-settings.test.ts` thoát 0.

### Task 3.2 — Bộ nghe phím
- Goal: phím tra theo `settings.keys`; thêm «Phát lại câu từ đầu» và «Nghe lại bản ghi của bạn».
- Steps: giữ nguyên mọi điều kiện an toàn đang có, thêm bỏ qua `event.isComposing`. Giữ phím lâu chỉ lặp cho câu trước/sau ở bài không có mốc (như hiện nay); các thao tác khác bỏ qua. «Phát lại» dừng giọng máy trước khi đọc lại, vì `speakSentence` đang đọc mà gọi nữa thì thành lệnh dừng. «Nghe lại bản ghi» chưa có bản ghi thì báo «Bạn chưa ghi âm câu này.».
- Tests: từng phím mặc định; `Ctrl+R`, `Meta+R` và `Tab` không bị chặn; không phím nào chạy khi focus ở ô gõ, ở nút hoặc khi bảng đang mở; trọn vòng nghe, ghi, nghe lại, sang câu bằng `keyDown`.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing` thoát 0.

### Task 3.3 — Bảng «Phím tắt»
- Goal: nút «Phím tắt» trên thanh điều khiển mở hộp thoại liệt kê 6 thao tác, mỗi dòng có phím và nút «Đổi».
- Steps: `role="dialog"`, `aria-modal`, bẫy Tab, Esc đóng. Gắn vào modal cha gần nhất nếu có, không thì `document.body`. Nghe phím ở pha capture và chặn lan, để Esc không đóng luôn modal «Làm thử». Bấm «Đổi» thì dòng đó chờ phím; Esc hoặc Tab hủy chờ; phím sai hoặc trùng thì báo trong `role="status"`. Sau khi nhận phím thì chặn luôn `keyup` của phím đó, để `Space` không bấm lại nút «Đổi». Nút «Khôi phục mặc định». Mở bảng thì dừng mọi nguồn phát. Đóng thì focus về khung bài.
- Tests: đổi phím có hiệu lực ngay và còn sau khi render lại; trùng phím bị chặn kèm tên thao tác; khôi phục mặc định; Esc không lan ra modal cha.
- Verify: cùng lệnh Task 3.2.

### Task 3.4 — Trả bàn phím từ video
- Goal: bấm chuột vào video rồi đưa chuột ra ngoài thì focus về khung bài.
- Steps: nghe `mouseleave` trên iframe trong effect của bộ điều khiển, gọi `returnFocus` sẵn có; người vào video bằng Tab không bị kéo ra.
- Tests: cả hai trường hợp trên.
- Verify: cùng lệnh Task 3.2.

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
