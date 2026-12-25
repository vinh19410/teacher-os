---
title: "Reconciliation: Đối chiếu Tech Spec & UX Spec (VieNeu Audio giọng Michael)"
date: "2026-12-22"
status: approved
branch: "feat/vocab-vieneu-audio"
base_commit: "69b0ed7d"
scope: "Phương án 1 (0 DB migration)"
---

# Đối chiếu & Chốt Đặc tả Đợt 1 (`tech-spec.md` ↔ `ux-spec.md`)

> Tài liệu này giải quyết toàn bộ điểm cần đồng bộ giữa [tech-spec.md](./tech-spec.md) (Khoa) và [ux-spec.md](./ux-spec.md) (Linh) trước khi giao Đợt 2A và Đợt 2B. Zero PII — chỉ dùng placeholder (`teacher@example.com`, `owner@example.com`, `https://example.invalid`).

---

## R1 — Endpoint, payload `409 AUDIO_ALREADY_EXISTS` & UX đồng bộ

- **Endpoint:** `POST /api/kernel/vocab/words/:wordId/audio/generate`
  - Request body (strict): `{ force?: boolean }` (mặc định `false`, body rỗng coi là `{}`).
  - Response `200`: `{ id: string, audioKey: string, reused?: true }`.
- **Response `409 AUDIO_ALREADY_EXISTS` (cả hai nhánh):**
  - Nhánh `!force` gặp từ đã có `audioKey` hoặc `audioUrl`, **và** nhánh CAS thất bại do tác vụ auto-audio nền vừa hoàn tất: đều trả kèm trạng thái hiện tại trong DB:
    ```json
    {
      "error": "audio already exists",
      "code": "VOCAB_AUDIO_ALREADY_EXISTS",
      "audioKey": "vocab/.../vieneu-michael-...mp3",
      "audioUrl": null
    }
    ```
    *(Hoặc `audioKey: null, audioUrl: "https://..."` nếu từ đang có URL thư viện.)*
- **Xử lý phía Teacher UI (`VocabDeckEditorDialog` — Đợt 2B):**
  - **Bulk (`force: false`) gặp `409`:** tính `skipped += 1`, reset đếm `429` liên tiếp; nếu response có `audioKey` hoặc `audioUrl` thì vá `setWords` tại chỗ để giảm đúng bộ đếm `N từ thiếu`, bảo toàn 100% dòng `draft-*` và chữ đang gõ dở.
  - **Single-word (`force: false`) gặp `409`:** nếu response có `audioKey` hoặc `audioUrl` thì vá `setWords` tại chỗ và hiện `toast.info("Từ này đã có sẵn audio — đã cập nhật.")` (không bắn toast lỗi đỏ); nếu không có thì hiện `toast.info('Từ này đã có sẵn audio. Bấm "Tạo lại audio" nếu muốn ghi đè.')`.

## R2 — Đủ 7 mã lỗi `VOCAB_ERROR_CODES` & bảng thông điệp tiếng Việt

Đồng bộ đủ **7 mã lỗi** trong `packages/api/src/contracts.ts` (theo `tech-spec.md §2.1`) và ánh xạ đầy đủ trong `generateAudioErrorMessage(status, code)` (Đợt 2B):

| Key trong `VOCAB_ERROR_CODES` | Giá trị wire | HTTP | Thông báo tiếng Việt chuẩn | Hành vi bulk |
| --- | --- | --- | --- | --- |
| `AUDIO_GEN_DISABLED` | `VOCAB_AUDIO_GEN_DISABLED` | `503` | `Tính năng tạo audio AI chưa được cấu hình trên máy chủ.` | Dừng sớm ngay |
| `AUDIO_GEN_QUOTA_EXCEEDED` | `VOCAB_AUDIO_GEN_QUOTA_EXCEEDED` | `429` | `Tài khoản VieNeu đã hết hạn mức token tạo audio AI. Vui lòng nạp thêm hoặc tải file tay.` | **Dừng sớm ngay từ lần đầu** |
| `AUDIO_GEN_RATE_LIMITED` | `VOCAB_AUDIO_GEN_RATE_LIMITED` | `429` | `Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây.` | Dừng sớm sau **2 lần liên tiếp** |
| `AUDIO_GEN_INVALID_INPUT` | `VOCAB_AUDIO_GEN_INVALID_INPUT` | `422` | `Từ vựng này không có nội dung đọc hợp lệ để tạo audio AI.` | `failed += 1`, tiếp tục |
| `AUDIO_GEN_TIMEOUT` | `VOCAB_AUDIO_GEN_TIMEOUT` | `504` | `Quá thời gian chờ tạo audio AI, vui lòng thử lại.` | `failed += 1`, tiếp tục |
| `AUDIO_ALREADY_EXISTS` | `VOCAB_AUDIO_ALREADY_EXISTS` | `409` | Xem quy tắc R1 | `skipped += 1`, reset đếm `429`, tiếp tục |
| `AUDIO_GEN_FAILED` | `VOCAB_AUDIO_GEN_FAILED` | `502` | `Không tạo được audio phát âm AI. Bạn có thể thử lại hoặc tải file tay.` | `failed += 1`, tiếp tục |

## R3 — Ràng buộc ngôn ngữ deck (`deck.lang`) cho giọng `michael`

- Export helper dùng chung **`isEnglishDeckLang(lang?: string | null): boolean`** tại `packages/api/src/lib/vieneu-vocab-audio.ts` (trả `true` khi rỗng / `"en"` / `"en-*"`) để Server, DB Backfill CLI và Web UI dùng cùng một nguồn chân lý.
- **Server `POST /words/:wordId/audio/generate`:** nếu `!isEnglishDeckLang(wordRow.lang)` trả `422 VOCAB_AUDIO_GEN_INVALID_INPUT` trước khi gọi VieNeu (tránh đốt token và tránh phát âm sai ngôn ngữ).
- **Server `auto-audio.ts` & Backfill CLI:** chỉ xử lý các deck thỏa `isEnglishDeckLang(deck.lang)`.
- **Teacher UI (Đợt 2B):** khi `!isEnglishDeckLang(deck.lang)`:
  - Ẩn nút hàng loạt **`Tạo audio (N từ thiếu)`**.
  - Disable nút **`Tạo audio AI`** / **`Tạo lại audio`** trên từng dòng kèm `title="Giọng đọc Michael hiện chỉ hỗ trợ bộ từ tiếng Anh"`.

## R4 — Nút `"Tạo lại audio"`, sửa text `word` & đồng bộ nền `waitUntil`

- **Nút `"Tạo lại audio"`:** gọi thẳng `{ force: true }` (1 bấm, đối xứng `"Tạo lại AI"`, không thêm dialog xác nhận phụ).
- **Quy tắc 4 trường hợp khi sửa text `word`:** áp dụng đúng `tech-spec.md §3.4` — chỉ tự thay thế nền (`replace-vieneu`) khi đang giữ `isVieneuAudioKey(existing.audioKey)`; bảo toàn tuyệt đối file giáo viên tải thủ công và `audioUrl` thư viện.
- **Polling nền im lặng có giới hạn (Teacher UI — Đợt 2B):** áp dụng theo `ux-spec.md §1.5` (`2.5s / 6s / 12s`, có `AbortController`, **chỉ merge** `audioKey` / `audioUrl`, tự hủy khi đóng modal / unmount / bắt đầu thao tác audio thủ công / hết từ thiếu, **0 toast lỗi**) khi lưu từ mới, sửa `word` của từ đang mang `vieneu-*`, hoặc `append-words` CSV import.
- **Nội dung toast sau CSV import:** nêu rõ audio giọng `Michael` đang được tự sinh nền cho **tối đa 20 từ tiếng Anh đầu tiên** (`AUTO_AUDIO_MAX_WORDS_PER_BATCH = 20`); các từ còn lại có thể bấm **`Tạo audio (N từ thiếu)`**.

## R5 — `Cache-Control` & `Content-Type`

- VieNeu luôn trả **`audio/mpeg`** (MP3 `48 kHz`, `128 kbps`, mono), xác thực qua `matchesLibraryAudioMagic("audio/mpeg", head, byteLength)`.
- Trên `GET /api/kernel/vocab/words/:wordId/audio` và `GET /api/student/vocab/audio/:wordId`: kiểm tra header trả về từ `mediaObjectResponse` cho object đọc từ R2, đảm bảo **không** cache cứng dài hạn làm học viên/giáo viên nghe lại bản cũ sau khi `"Tạo lại audio"` (giữ `private, no-cache` hoặc `private, no-store` cho nhánh đọc R2).
- Phía Teacher UI (`VocabWordRow`), giữ bắt buộc **`cache: "no-store"`** khi fetch preview audio.

## R6 — Phạm vi tích hợp từ `/data/projects/teacher-os-fix-vocab-audio` (chốt 19/29 file)

- **Lấy vào PR này — 19 file:**
  - **17 file** theo `tech-spec.md §6.1` (Đợt 2A: 2 file `vocab-media.ts`/test chỉ trích magic bytes; Đợt 2B: 15 file `speech-voice*`, `audio-playback-coordinator*`, `use-shadowing-speech.ts`, `vocab-speech*`, `vocab-pronunciation-buttons*`, `prompt-listening-choice.tsx`, `vocab-word-row*`, `main.tsx` của `web`/`student`/`admin`).
  - **Cộng thêm 2 file không drift (Đợt 2B):** `apps/student/src/lib/repos/vocab.ts` và `apps/student/src/lib/repos/vocab.test.ts` (retry `150ms` cho lỗi mạng/HTTP `5xx` thoáng qua + chuẩn hóa `audio/mp3` / `audio/x-mp3` → `audio/mpeg`).
- **Giữ ngoài phạm vi PR này — 10 file:** `app.ts` (phần CORP dictionary), `media-response.test.ts`, `student-dictionary.ts`/test, `vocab.ts`/test (Range 206), `vocab-teacher.ts` (Range 206), `quick-dictionary-popover.tsx`/test, `placement-speaking-step.tsx`.

## R7 — Nâng cấp Student UI (Đợt 2B)

Áp dụng đầy đủ theo `ux-spec.md §2`:
- Active state nền đặc `bg-primary text-primary-foreground` (tương phản rõ cả Light & Dark).
- Khối giữ chỗ `min-h-11` (`${testIdPrefix}-loading`) khi đang tải audio thật ở `variant="full"`; **chưa** gắn `data-testid={testIdPrefix}` trước khi 2 nút sẵn sàng.
- Hiện `${testIdPrefix}-fallback-hint` khi rơi sang TTS do tải file audio thật lỗi.
- Gắn `data-audio-source="file" | "tts"` trên `${testIdPrefix}` và `${testIdPrefix}-compact`.
- Touch target compact `size-9 sm:size-8` + `SquareIcon` khi phát, single active playback qua `audio-playback-coordinator`, truyền `disabled={disabled}` trong `prompt-listening-choice.tsx`, và gọi `sanitizeVocabSpeechText` trong `speakVocabWord`.

## R8 — Hợp đồng `data-testid` chốt

- Bảo toàn **100%** `data-testid` hiện có của `vocab-word-row`, `vocab-deck-editor`, `vocab-pronunciation-buttons`, `$deckId.tsx`.
- Bổ sung đúng **6 `data-testid` mới** + 1 data-attribute:
  1. `vocab-generate-audio-${row.id}`
  2. `vocab-editor-generate-all-audio-btn`
  3. `vocab-bulk-audio-progress`
  4. `vocab-bulk-audio-stop-btn`
  5. `${testIdPrefix}-loading`
  6. `${testIdPrefix}-fallback-hint`
  7. `data-audio-source="file" | "tts"`
