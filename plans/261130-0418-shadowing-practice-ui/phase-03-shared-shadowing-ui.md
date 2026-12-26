---
phase: 3
title: "Phase 3: Shared Shadowing Lesson Workspace UI & Speech/Recorder Hooks (TDD)"
status: pending
priority: P0
effort: "2h"
dependencies: [1]
---

# Phase 3: Shared Shadowing Lesson Workspace UI & Speech/Recorder Hooks (TDD)

## Goal

Xây dựng `ShadowingLessonWorkspace` trong `@teacher-os/ui` bám sát thiết kế `open-design/shadowing-lesson.html` theo hệ token Design v2, hỗ trợ đầy đủ 3 mode (`take` | `review` | `preview`) và vượt toàn bộ bài test lifecycle phần cứng/trình duyệt/modal/a11y.

## Files to Create / Modify

- Create: `packages/ui/src/components/quiz/use-shadowing-speech.ts`
- Create: `packages/ui/src/components/quiz/shadowing-summary-panel.tsx`
- Create: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`
- Create: `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx`

## Tasks & Steps

### Task 3.1 — Xây dựng hook `useShadowingSpeech` & component `ShadowingSummaryPanel`
- **Goal:** Tách biệt hoàn toàn xử lý Web Speech Synthesis / SpeechRecognition / MediaRecorder và card KPI tổng kết 4 ô khỏi layout chính.
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/use-shadowing-speech.ts` (`useShadowingSpeech`)
  - `packages/ui/src/components/quiz/shadowing-summary-panel.tsx` (`ShadowingSummaryPanel`)
- **Steps:**
  1. Trong `use-shadowing-speech.ts`:
     - Hỗ trợ TTS với `rate` (`0.75 | 1 | 1.25`), `loops` (`1 | 2 | 3`), voice `en-GB`/`en-US`/`en`, `onboundary` cập nhật word index, giữ `utteranceRef.current` tránh Chrome GC, watchdog timeout theo độ dài câu + `rate`, `stopSpeaking()` huỷ timer + `speechSynthesis.cancel()`.
     - Hỗ trợ ghi âm `MediaRecorder` + `SpeechRecognition`/`webkitSpeechRecognition`: tăng `recSeqRef` đơn điệu trước `await navigator.mediaDevices.getUserMedia({ audio: true })`, nếu sau `await` thấy `recSeqRef.current !== mySeq || !mountedRef.current` thì gọi `stream.getTracks().forEach((t) => t.stop())` ngay lập tức (không leak mic).
     - Tạo Blob với `recorder.mimeType || chunks[0]?.type || undefined` (tuyệt đối không fallback `"audio/webm"` gây lỗi Safari), thu hồi Blob URL cũ qua `URL.revokeObjectURL` khi ghi đè, reset hoặc unmount, tự dừng sau 20 giây.
     - Bọc `SpeechRecognition.start()` độc lập trong `try/catch`: nếu SR lỗi hoặc không khả dụng thì vẫn giữ bản ghi âm local và bật `needsSelfAssess` để học viên nghe lại & tự đánh giá.
     - Hỗ trợ `disableMicrophone` trả trạng thái rõ ràng khi portal giáo viên bị `Permissions-Policy: microphone=()`.
  2. Trong `shadowing-summary-panel.tsx`: render lưới KPI 4 ô (`Đạt`, `Điểm TB`, `Cần luyện`, `Lượt đọc`), danh sách câu yếu/chưa đạt (hỗ trợ `sentences?` optional để `AttemptSummaryBody` không cần `stem`, hiển thị `"Câu #N · X%"` khi thiếu `stem`) với nút hành động tuỳ ngữ cảnh (`actions?`).
- **Success criteria:** Hook và panel compile sạch, không dùng màu hex cứng hay class `text-bg`.
- **Verify:** `no verification needed` (được kiểm chứng trực tiếp qua Task 3.2 & 3.3).

### Task 3.2 — Viết TDD tests (red phase) cho `ShadowingLessonWorkspace`
- **Goal:** Phủ đủ UI, chế độ fallback, phím tắt, và Invariant #3 (lifecycle mic/audio/TTS/modal).
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx`
- **Steps:**
  1. Viết tests cho: render thẻ câu, ẩn nút nghĩa tiếng Việt khi không có `translation`, kiểm tra bằng gõ câu (`scoreShadowingAttempt` + highlight từ đúng/sai, giữ nguyên dấu câu trung tính), tự đánh giá `Đạt` / `Cần luyện thêm`, chuyển câu trước/sau, xem màn Tổng kết và lọc luyện lại câu yếu.
  2. Viết tests Invariant #3:
     - `getUserMedia` resolve muộn sau khi unmount hoặc đổi câu → kiểm tra `track.stop()` được gọi.
     - Safari `MediaRecorder` có `mimeType === ""` → Blob tạo ra không ép type `"audio/webm"`.
     - `URL.revokeObjectURL` được gọi khi ghi đè hoặc unmount.
     - `speechSynthesis.cancel()` chạy khi đổi câu, khi `shortcutsDisabled` bật `true`, và khi unmount.
     - Phím tắt `Space`, `R`, `ArrowLeft`, `ArrowRight` bị chặn hoàn toàn khi `shortcutsDisabled={true}`, khi DOM có `[aria-modal="true"]`, hoặc khi focus nằm trên `input`/`textarea`/`button`.
     - `disableMicrophone={true}` ẩn/khoá nút ghi âm, hiện gợi ý rõ ràng, vẫn cho gõ & tự đánh giá.
     - Ở `mode="take"`, bấm `"Xóa tiến độ"` mở dialog xác nhận trước khi gọi `onResetProgress`; ở `mode="preview"`, `"Làm lại từ đầu"` reset trực tiếp.
- **Success criteria:** Bộ test fail trước khi tạo `shadowing-lesson-workspace.tsx`.
- **Verify:** `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing-lesson-workspace.test.tsx` exits non-zero.

### Task 3.3 — Hiện thực `ShadowingLessonWorkspace`
- **Goal:** Tạo workspace shadowing khớp thiết kế `open-design/shadowing-lesson.html` với token Design v2, Light/Dark, responsive 320px/375px/768px/1440px và WCAG AA.
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (`ShadowingLessonWorkspace`, `ShadowingLessonWorkspaceProps`)
- **Steps:**
  1. Dựng layout 2 cột `lg:grid-cols-[minmax(0,1fr)_300px]` với `min-w-0` tránh tràn ngang; thẻ câu trung tâm + dải phát audio R2 cả bài (thu gọn được khi `hasAudio`) + dải Nghe mẫu (TTS speed/loops) + dải Thu âm / Gõ câu / Tự đánh giá + thẻ kết quả `aria-live="polite"` + thanh tiến độ + danh sách câu sticky bên phải.
  2. Tôn trọng Design v2: chỉ dùng token semantic từ `globals.css` (`bg-card`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `border-border`, `text-success`, `text-destructive`, `text-warn`, `bg-warn-soft`, `shadow-[var(--focus-ring)]`), input dùng `text-base md:text-sm`, hiệu ứng ghi âm dùng `motion-reduce:animate-none`. Tuyệt đối không dùng class `text-bg`, `text-warning`, hay giá trị `band`.
  3. Khi bấm `Nghe mẫu` hoặc `Thu âm`, tự pause audio MP3 R2 cả bài nếu đang phát; khi `shortcutsDisabled` bật `true`, dừng cả TTS lẫn phiên ghi âm đang mở.
  4. Gắn keyboard listener có guard `!shortcutsDisabled`, `!document.querySelector('[aria-modal="true"]')`, bỏ qua modifier keys và các phần tử tương tác (`input`, `textarea`, `select`, `button`, `a`, `[contenteditable]`).
- **Success criteria:** Tất cả unit test trong `@teacher-os/ui` pass và `tsc --noEmit` đạt 0 lỗi.
- **Verify:** `pnpm --filter @teacher-os/ui test && pnpm --filter @teacher-os/ui check-types` exits 0.

## Verification

- `pnpm --filter @teacher-os/ui test && pnpm --filter @teacher-os/ui check-types` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
