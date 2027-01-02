---
phase: 2
title: "Trình phát và CSP"
status: completed
priority: P1
dependencies: [1]
---

# Phase 2: Trình phát và CSP

## Goal
Màn luyện phát đúng đoạn, tự dừng, chỉ một nguồn phát tại một thời điểm, và tự lùi nguồn khi lỗi.

### Task 2.1 — Bộ điều khiển trình nhúng
- Goal: lớp không phụ thuộc React, điều khiển một iframe.
- Target files: `packages/ui/src/lib/youtube-embed.ts`, `packages/ui/src/lib/youtube-embed.test.ts`.
- Steps: chỉ nhận message có đúng `origin` và đúng `source` là `contentWindow` của iframe; `playSegment`, `stop`, `currentMs`, `destroy`; sau khi tua chỉ nhận mẫu gần `startMs`, và nếu vị trí cũ cũng gần đó thì phải thấy chuyển trạng thái; hủy hẹn giờ khi đệm hoặc tạm dừng, đặt lại khi phát; lặp cách nhau 450 ms; iframe có `allow="autoplay; encrypted-media"`, URL có `playsinline=1` và `origin`; đọc tốc độ thật từ trình nhúng; đăng ký `onStateChange`, `onError`; mỗi yêu cầu có token, sau khi bỏ yêu cầu thì mọi PLAYING không còn token bị dừng ngay; tách hạn chờ bắt tay và hạn chờ phát; phân biệt `blocked` (bị chặn tự phát) với `error`.
- Success criteria: test giả lập giao thức chứng minh dừng đúng ở 0.75×, 1×, 1.25× và không dừng nhầm vì mốc cũ: phát lại cùng câu, câu chồng nhau, A→B→A, lặp, đổi tốc độ giữa câu, video phát muộn sau khi đã lùi nguồn.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/youtube-embed.test.ts` exits 0.

### Task 2.2 — Chọn nguồn
- Goal: hàm thuần trả thứ tự nguồn cho một câu.
- Target files: `packages/ui/src/lib/shadowing-playback.ts` và test cùng tên.
- Success criteria: đủ các tổ hợp có/không mốc, video lỗi, MP3 lỗi, không có giọng máy.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/shadowing-playback.test.ts` exits 0.

### Task 2.3 — Màn luyện
- Goal: video ở đầu màn; «Nghe mẫu», `Space`, chọn câu phát đúng đoạn.
- Target files: `packages/ui/src/components/quiz/use-shadowing-segment.ts`, `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`, `packages/ui/src/components/quiz/quiz-take-layout.tsx`, `packages/ui/src/lib/quiz-take-model.ts`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`, `apps/web/src/lib/student-preview.ts`, `apps/web/src/lib/mock-data.ts`, `apps/web/src/lib/repos/assignment-prompts.ts`.
- Steps: đăng ký `claimAudioPlayback`; ghi âm thì video dừng; video phát thì bản ghi, MP3, giọng máy dừng; đang ghi âm (kể cả lúc chờ quyền micro) thì hủy lệnh chờ và mọi PLAYING bị dừng ngay; giữ quyền phát cả khi học viên bấm nút của YouTube; `NotAllowedError` không loại nguồn mà mời bấm lại; hướng dẫn chạm đặt cạnh video, không đè lên; khi phát thì trình phát phải hiện hơn nửa (ở 375 px ghim video hoặc cuộn tới); MP3 theo câu có element riêng luôn sẵn, nhận `onError` và `crossOrigin` như trình phát bài; «Nghe mẫu» chỉ khóa khi không còn nguồn nào; bấm chuột vào video xong trả focus về màn luyện, người dùng bàn phím vẫn vào được nút YouTube; bỏ qua `event.repeat` ở phím mũi tên; sang tab Tổng kết thì video dừng.
- Success criteria: bài không mốc qua hết test cũ mà không sửa test.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz src/lib` exits 0.

### Task 2.4 — CSP
- Goal: chỉ mở đúng một miền cho đúng khu.
- Target files: `apps/lms/src/security-headers.ts` (`buildContentSecurityPolicy`, `PLATFORM_PREFIX`), `apps/lms/src/worker.test.ts`.
- Success criteria: `/student`, `/teacher` và `/platform` có `frame-src https://www.youtube-nocookie.com`; `/staff-invitation`, `/`, `/admin` không có; `script-src` không đổi.
- Verify: `pnpm --filter lms exec vitest run src/worker.test.ts` exits 0.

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
