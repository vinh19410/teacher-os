---
phase: 2
title: "Tự động dừng và phát liền mạch"
status: completed
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Tự động dừng và phát liền mạch

## Goal
Tắt «Tự động dừng» thì bài chạy liền từ câu đang chọn đến câu cuối, danh sách chuyển theo, lặp đúng số lượt.

## Files
- Modify: `packages/ui/src/lib/youtube-embed.ts` (`createYoutubeEmbed`), `youtube-embed.test.ts`
- Modify: `packages/ui/src/lib/shadowing-playback.ts` (`playAudioSegment`), `shadowing-playback.test.ts`
- Modify: `packages/ui/src/components/quiz/use-shadowing-speech.ts` (`speakSentence` thêm `onEnd`)
- Modify: `packages/ui/src/components/quiz/use-shadowing-segment.ts`
- Modify: `packages/ui/src/components/quiz/shadowing-playback-options.tsx`, `shadowing-lesson-workspace.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-video-lesson.test.tsx`

## Tasks & Steps

### Task 2.1 — Video nối câu
- Goal: `playSegment` nhận `next?: () => YoutubeSegment | null`, gọi khi hết lượt cuối của một câu. Gắn với từng lần phát, nên `stop()` tự bỏ nó.
- Steps:
  1. `finishPass`, khi `passesLeft` về 0: gọi `next`. Trả `null` thì như cũ.
  2. Có câu kế: nếu đang phát, vị trí hiện tại chưa quá mốc cuối của câu kế, `gap = next.startMs - current.endMs` không dưới -100 ms và `gap / rate` không quá 2.000 ms, thì giữ video chạy: `step: "playing"`, hẹn giờ dừng theo mốc cuối mới, không gửi `pauseVideo` hay `seekTo`.
  3. Ngược lại: `pauseAndSettle()` rồi `beginPass()` cho câu mới, trạng thái đi thẳng sang `waiting`.
  4. Câu được nối có `fromMs` = vị trí lúc nối. Các phép kiểm «người học kéo ra ngoài câu» so với `min(startMs, fromMs)`, cho cả nhánh đang phát lẫn đang tạm dừng, để tạm dừng hay tin vị trí tới muộn trong khoảng trống không làm mất câu. `beginPass` đặt lại `fromMs = startMs`.
- Tests: ba câu liền nhau chỉ có một lần `pauseVideo` ở cuối và một `seekTo`; `loops: 2` cho mỗi câu hai lượt rồi mới sang; khoảng trống 5 giây thì tua; hai câu sát nhau ở 2× mà giờ dừng trễ 300 ms thì vẫn không tua; mốc chồng nhau thì tua; tạm dừng trong khoảng trống rồi phát tiếp vẫn dừng đúng cuối câu; `stop()` giữa chừng thì không gọi `next`; tin vị trí tới muộn trong khoảng trống không làm mất câu; trạng thái không về `idle` giữa hai câu.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/youtube-embed.test.ts` thoát 0.

### Task 2.2 — MP3 nối câu
- Goal: `playAudioSegment` nhận `next?: () => { startMs; endMs; loops } | null`, cùng quy tắc 2 giây.
- Steps: `startMs`/`endMs` thành biến trong hàm. Hết lượt cuối thì hỏi `next`; nối liền thì chỉ hẹn lại giờ dừng, không thì chạy `startPass`. File đã `ended` thì coi như không nối liền được. Bị nguồn khác dừng (`onPaused`) thì không hỏi `next`.
- Tests: tương tự Task 2.1.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/shadowing-playback.test.ts` thoát 0.

### Task 2.3 — Giọng máy báo đã đọc xong
- Goal: `speakSentence(text, rate, loops, onEnd?)` gọi `onEnd` một lần sau lượt cuối.
- Steps: đặt `speakingRef.current = false` ngay khi xong, trước `onEnd` (câu kế cũng đọc bằng giọng máy sẽ bị hiểu là «dừng» nếu không đặt). `utterance.onerror` và hết giờ chờ không gọi `onEnd`, để giọng máy hỏng không làm bài lướt qua các câu, và báo «Trình duyệt chưa đọc được câu này.».
- Verify: Task 2.4 phủ.

### Task 2.4 — Hook chọn câu kế
- Goal: `useShadowingSegment` nhận `next: () => ShadowingModelRequest | null` và dùng nó cho cả ba nguồn.
- Steps: ba callback sống lâu đều gọi qua ref (`takeNextRef`, `nextRef`). Cờ tắt video và MP3 có thêm ref ghi đồng bộ, vì video vừa hỏng thì closure cũ vẫn tưởng còn giọng gốc. `takeNext` đặt lại bộ đếm lỗi MP3, vì câu vừa xong là một lần phát tốt. Chỉ cuộn tới video khi người học tự bấm phát, không cuộn khi bài tự sang câu. Giọng máy luôn bắt đầu câu kế trong microtask. Hàm `takeNext(source)` hỏi `next` khi còn giọng gốc; lưu vào `requestRef`; câu kế dùng cùng nguồn thì trả mốc cho bộ phát nối; khác nguồn thì trả `null` và bắt đầu câu kế trong microtask, chỉ khi `requestRef` vẫn là câu đó (bấm dừng hay ghi âm xen giữa thì thôi).
- Verify: Task 2.5 phủ.

### Task 2.5 — Workspace và công tắc
- Goal: công tắc «Tự động dừng» (`aria-pressed`, mặc định bật, được nhớ), chỉ hiện khi bài có mốc và còn giọng gốc.
- Steps:
  1. `currentIdxRef` cập nhật cùng lúc với state ở mọi chỗ đổi câu. `next`, ghi âm, phát, phát lại, câu trước/sau và nghe lại bản ghi đều đọc ref này, để phím bấm đúng lúc chuyển câu không ghi âm vào câu cũ.
  2. `next` trả `null` khi công tắc bật, đang ở câu cuối, đang gõ dở, không ở màn luyện, hoặc có hộp thoại đang mở. Ngược lại đổi câu (bỏ qua câu không có nguồn phát), đóng popover tra từ và ô gõ, gọi `resetSentenceTransient` (không dừng bộ phát), trả yêu cầu mới với tốc độ và số lượt lặp hiện tại.
  3. Vào «Tổng kết» thì dừng cả giọng máy.
  4. Bấm ghi âm dừng mọi nguồn trước khi làm gì khác, kể cả ở bản xem trước (`onRecordAttempt`).
- Tests: tắt công tắc thì chạy hết bài, vị trí câu và `aria-current` chuyển theo, câu cuối thì dừng; bật lại giữa câu thì dừng cuối câu đó; lặp 2 lượt rồi sang; ghi âm giữa chừng thì không sang câu; câu không mốc ở giữa đọc bằng giọng máy rồi video chạy tiếp; bài không mốc hoặc hỏng cả video lẫn MP3 thì không có công tắc; gõ dở rồi bấm «Nghe mẫu» thì dừng cuối câu và chữ còn nguyên; `R` bấm ngay lúc chuyển câu ghi vào câu mới; video hỏng giữa bài không có MP3 thì dừng cuối câu; trình duyệt không có giọng máy thì bỏ qua câu không mốc; hai lần MP3 hỏng cách nhau bởi câu tốt không làm mất công tắc.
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
