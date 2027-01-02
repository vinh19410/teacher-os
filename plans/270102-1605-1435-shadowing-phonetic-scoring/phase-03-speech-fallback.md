---
phase: 3
title: "Nhận diện dự phòng"
status: pending
priority: P1
effort: "8h"
dependencies: [1, 2]
---

# Phase 3: Nhận diện dự phòng

## Goal
Trình duyệt không nhận diện được giọng nói vẫn ra điểm tự động, xử lý hoàn toàn trên máy học viên.

## Files
- Create: `packages/api/src/lib/speech-models.ts` (danh sách tệp, kích thước, sha256, nguồn)
- Create: `apps/server/src/routes/public-speech-models.ts` và test; modify `apps/server/src/app.ts`
- Create: `packages/db/scripts/sync-speech-models.ts` và test trong `packages/db/src/seed/`; `.github/workflows/sync-speech-models.yml`; modify `deploy-staging.yml`, `scripts/ci-workflow.test.mjs`
- Create: `apps/student/src/lib/speech/whisper-worker.ts`, `whisper-recognizer.ts`, `audio-clip.ts` và test
- Create: `packages/ui/src/lib/shadowing-recognizer.ts` (giao diện), `packages/ui/src/components/quiz/shadowing-recognizer-panel.tsx`
- Modify: `use-shadowing-speech.ts`, `shadowing-lesson-workspace.tsx`, `quiz-take-layout.tsx`, `quiz-take-view.tsx`, `$attemptId.detail.tsx`
- Modify: `apps/student/package.json`, `apps/student/vite.config.ts`, `pnpm-workspace.yaml`, `apps/lms/src/security-headers.ts`, `apps/lms/src/worker.test.ts`

## Tasks

### Task 3.1 — Phục vụ mô hình
- Goal: `GET /public/speech-models/*` trả tệp trong danh sách, tên khác trả 404 mà không chạm R2.
- Steps: CORS theo origin của ứng dụng, không cookie, có `Vary: Origin`, cho phép và phơi `Range`/`Content-Range`; 206 cho `bytes=0-0`; `Cache-Control` bất biến; đường dẫn mang revision. Bỏ qua CORS chung như `/public/library-images/`.
- Verify: test route có 200, 206, 404 cho tên lạ, 404 khi R2 chưa có, preflight, origin lạ. Một test hợp đồng dựng mọi URL worker sẽ gọi và đối chiếu với danh sách.

### Task 3.2 — Đưa mô hình lên R2
- Goal: script tải từ revision đã ghim, kiểm sha256, chỉ đưa lên tệp còn thiếu hoặc sai kích thước.
- Steps: `putR2ObjectBytes` nhận `maxBytes` (mặc định giữ 50 MiB); mọi kích thước trong danh sách phải lọt trần. Bước staging đặt sau smoke check cuối và trước Discord; workflow tay có `dry-run`/`apply`, prod cần gõ `prod`.
- Verify: test script với `fetch` giả (thiếu, đủ, sai sha256) và `node --test scripts/ci-workflow.test.mjs` thoát 0.

### Task 3.3 — Worker Whisper
- Goal: nhận PCM 16 kHz, trả chữ.
- Steps: alias `onnxruntime-web/webgpu` sang `onnxruntime-web/wasm`; `useWasmCache = false`; `wasmPaths` là cặp `{mjs, wasm}` lấy từ `?url`; `env.fetch` từ chối URL ngoài danh sách; ghim đúng `4.4.0`; `numThreads = 1`; `max_new_tokens` 128. Bỏ `onnxruntime-node` và `sharp` bằng override có phạm vi `@huggingface/transformers>…` (Alchemy vẫn cần `sharp`).
- Verify: `pnpm --filter student build` thoát 0; trong `assets/` không tệp nào quá 25 MiB, đúng một `.wasm` của ORT; bundle không tải Whisper khi mở trang thường. Có test giữ trần 25 MiB.

### Task 3.4 — Luồng ghi âm
- Goal: theo mục Nhận diện dự phòng trong `plan.md`.
- Verify: test hook/workspace với recognizer giả: không có SR; SR báo `service-not-allowed`; SR lỗi sau 50 ms mà bản ghi vẫn tiếp tục; SR không bao giờ `onend`; một lỗi `network` chỉ hỏi chứ không tải; mô hình chưa có trên server; tải lại trang khi đang chấm; SR chạy tốt thì recognizer không được gọi; hỏi trước khi tải; hủy; tải lỗi; đổi câu khi đang tải; im lặng; không truyền recognizer thì hành vi như cũ.

### Task 3.5 — CSP
- Goal: `/student` có `'wasm-unsafe-eval'`, khu khác không.
- Verify: `pnpm --filter lms exec vitest run src/worker.test.ts` thoát 0.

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
