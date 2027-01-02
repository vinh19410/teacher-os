---
phase: 1
title: "Cài đặt được nhớ và 8 mức tốc độ"
status: completed
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Cài đặt được nhớ và 8 mức tốc độ

## Goal
Học viên chọn một trong 8 tốc độ, áp dụng đúng cho video, MP3 và giọng máy, và lựa chọn còn nguyên sau khi tải lại.

## Files
- Create: `packages/ui/src/lib/shadowing-settings.ts`, `packages/ui/src/lib/shadowing-settings.test.ts`
- Create: `packages/ui/src/components/quiz/use-shadowing-settings.ts`
- Create: `packages/ui/src/components/quiz/shadowing-playback-options.tsx`
- Modify: `packages/ui/src/lib/shadowing-playback.ts` (`playAudioSegment`), `shadowing-playback.test.ts`
- Modify: `packages/ui/src/lib/youtube-embed.test.ts` (thêm mức tốc độ)
- Modify: `packages/ui/src/components/quiz/use-shadowing-speech.ts` (`speakSentence`)
- Modify: `packages/ui/src/components/quiz/use-shadowing-segment.ts` (`setRate`)
- Modify: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-video-lesson.test.tsx` (nút `0.75×` thành menu)

## Tasks & Steps

### Task 1.1 — Module cài đặt
- Goal: `parseShadowingSettings(raw: string | null)` luôn trả cài đặt hợp lệ.
- Target: `lib/shadowing-settings.ts`. Xuất `SHADOWING_SPEEDS`, `SHADOWING_LOOPS`, `ShadowingSettings`, `DEFAULT_SHADOWING_SETTINGS`, `parseShadowingSettings`, `SHADOWING_SETTINGS_KEY`. Phần phím (`ShadowingAction`, `DEFAULT_SHADOWING_KEYS`, `normalizeShortcutKey`, `assignShortcut`) cũng nằm ở đây, dùng ở Phase 3.
- Steps: viết test trước: `null`, JSON hỏng, mảng, `rate: 3`, `rate: "1"`, `loops: 0`, `autoStop: "no"`, `keys` thiếu một thao tác, `keys` trùng phím, `keys` chứa `Tab`. Trường hỏng về mặc định, trường tốt giữ nguyên. `keys` có lỗi (phím không hợp lệ hoặc trùng) thì cả bộ phím về mặc định; thiếu thao tác thì điền mặc định rồi kiểm trùng.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/shadowing-settings.test.ts` thoát 0.

### Task 1.2 — Hook nhớ cài đặt
- Goal: `useShadowingSettings()` trả `[settings, update(patch)]`; đọc hoặc ghi localStorage lỗi thì cài đặt vẫn chạy trong lần mở này.
- Steps: khởi tạo từ localStorage; `update` đổi state rồi ghi `{ ...bản đang lưu, ...patch }`.
- Verify: no verification needed (Task 1.5 phủ).

### Task 1.3 — Giọng máy
- Goal: 0.25×, 0.5×, 1× gửi ba giá trị `utterance.rate` khác nhau: 0.2375, 0.475, 0.95.
- Target: `speakSentence` trong `use-shadowing-speech.ts`.
- Steps: bỏ sàn 0.5, chặn còn `[0.1, 2]`. Lưu tốc độ trong ref; thêm `setSpeechRate(rate)` để lượt lặp kế tiếp dùng tốc độ mới. Mỗi lượt tính lại bộ đếm phòng treo theo tốc độ của lượt đó (công thức hiện có đã chia cho tốc độ). Hết giờ chờ thì gọi `speechSynthesis.cancel()`, để lượt sau không xếp hàng sau câu kẹt. Dưới 0.75× thì bỏ các giọng mạng của Google (`localService === false` và tên bắt đầu bằng «Google») khi chọn giọng, nếu còn giọng tiếng Anh khác.
- Success: câu 111 ký tự ở 0.25× có bộ đếm trên 60 giây; không lượt nào bị kết thúc trước đó khi chưa có `onend`.
- Verify: test trong `shadowing-video-lesson.test.tsx`.

### Task 1.4 — Video và MP3
- Goal: đổi tốc độ giữa câu, hoặc trong khoảng nghỉ giữa hai lượt lặp, có hiệu lực ngay và giữ cho các lượt sau.
- Steps: trong `playAudioSegment`, chỉ lượt đầu đặt `playbackRate = rate`; các lượt sau giữ tốc độ đang có trên thẻ (đọc trước `load()`, vì `load()` đặt lại tốc độ). `segment.setRate` cập nhật luôn `requestRef.current.rate`, và khi MP3 hỏng thì nguồn dự phòng dùng yêu cầu mới nhất.
- Tests: mở rộng `test.each` ở `shadowing-playback.test.ts` và `youtube-embed.test.ts` thành đủ 8 mức; thêm test đổi tốc độ trong khoảng nghỉ. Test ở 2× và 0.25× phải dừng cách mốc cuối dưới 50 ms media.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/shadowing-playback.test.ts src/lib/youtube-embed.test.ts` thoát 0.

### Task 1.5 — Thanh điều khiển
- Goal: dãy nút tốc độ thành `<select aria-label="Tốc độ đọc mẫu">` với 8 mức `0.25×`…`2×`; số lượt lặp chuyển sang cùng component và được nhớ.
- Steps: tạo `ShadowingPlaybackOptions`; trong workspace thay `useState` của `rate`/`loops` bằng `useShadowingSettings`. Bấm chuột (`event.detail > 0`) vào nút trên thanh, hoặc chọn tốc độ bằng chuột, thì focus về khung bài; cờ «mở bằng chuột» của `<select>` xóa khi có `keydown` hoặc `blur`. `Esc` trên thanh đưa focus về khung bài và không lan ra modal «Làm thử». Thêm `window.localStorage.clear()` vào `beforeEach` của `shadowing-video-lesson.test.tsx`.
- Tests: bấm chuột chọn lặp rồi `Space` phát; chọn tốc độ bằng bàn phím, `Esc`, rồi `Space` phát; chọn 0.5× rồi unmount và render lại thì vẫn 0.5×; localStorage chứa `{"rate":9` thì hiện 1×.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing` thoát 0.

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
