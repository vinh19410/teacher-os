---
phase: 2
title: "Hiển thị và công tắc"
status: completed
priority: P1
dependencies: [1]
---

# Phase 2: Hiển thị và công tắc

## Goal

Câu đang luyện hiện phiên âm dưới từng từ; danh sách câu hiện phiên âm khi bật.

## Files

- Create: `packages/ui/src/hooks/use-stored-flag.ts`, `packages/ui/src/hooks/use-english-ipa.ts`, `packages/ui/src/components/quiz/shadowing-sentence.tsx`, `packages/ui/src/components/quiz/shadowing-ipa.test.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`, `packages/ui/src/components/quiz/use-shadowing-speech.ts`

## Tasks

### Task 2.1 — Công tắc được nhớ
- Khóa `shadowing-ipa-sentence` (mặc định bật) và `shadowing-ipa-list` (mặc định tắt). Chỉ ghi khi người dùng bấm. Trình duyệt chặn lưu thì công tắc vẫn chạy trong phiên.

### Task 2.2 — Câu theo cặp từ và phiên âm
- Tách phần vẽ câu ra `ShadowingSentence`. Mỗi từ là một cặp dọc; câu dài xuống dòng theo cặp. Khi bật IPA, từ thiếu phiên âm và lúc đang tải vẫn chừa dòng trống để chữ thẳng hàng.
- Phần phiên âm có `aria-hidden` và không bị chọn khi bôi đen. Giữ nguyên các lớp màu đúng/sai và viền từ đang đọc trên phần chữ.
- Ghi «Phiên âm giọng Mỹ (CMUdict)» khi đang bật.

### Task 2.3 — Danh sách câu
- Nút «IPA» ở đầu danh sách. Khi bật, mỗi câu hiện đủ chữ và một dòng phiên âm; từ thiếu hiện «…».

### Task 2.4 — Một giọng
- `use-shadowing-speech.ts`: giọng máy và `recog.lang` dùng `en-US`.

### Verify
- `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz` exit 0. Test mới phủ: phiên âm đúng từ, tắt rồi dựng lại vẫn tắt, hai công tắc độc lập, tắt cả hai thì không tải dữ liệu, tải lỗi thì bài vẫn dùng được, màu đúng/sai còn nguyên.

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
