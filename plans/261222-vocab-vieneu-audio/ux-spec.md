# UX Spec — Phát âm từ vựng VieNeu Cloud TTS (giọng Michael) & Chống chồng âm phía học viên

> **Trạng thái:** Bản đặc tả UX — Đợt 1 (viết song song với `tech-spec.md` của Khoa, chờ đối chiếu chốt Đợt 1)  
> **Worktree:** `/data/projects/teacher-os-feat-vocab-vieneu-audio` (branch `feat/vocab-vieneu-audio`, base `origin/develop @ 69b0ed7d`)  
> **Phạm vi dữ liệu:** **Phương án 1 — 0 DB migration** (tái dùng cột `audio_key` / `audio_url` trên `vocab_word`)  
> **Giọng đọc mục tiêu:** VieNeu Cloud TTS, giọng **`Michael`**  
> **Nguyên tắc Zero PII:** Mọi ví dụ tài khoản, domain và học viên trong đặc tả này chỉ dùng dữ liệu giả lập (`teacher@example.com`, `owner@example.com`, `https://example.invalid`, `Nguyễn Minh An`, `Lê Thu Hà`, `Trần Gia Bảo`). Tuyệt đối không đưa email, số điện thoại hay thông tin học viên thật vào tài liệu, code hoặc fixture.

---

## 0. Tổng quan & Căn cứ thiết kế từ codebase

Đợt này giải quyết đồng thời hai nhu cầu cốt lõi trên luồng từ vựng:

1. **Teacher UI (`apps/web`):** Cung cấp trải nghiệm tạo phát âm AI giọng `Michael` tương xứng với pattern **"Tạo ảnh AI"** hiện có (`#1171`) — bao gồm nút tạo/tạo lại từng từ, nút tạo hàng loạt cho các từ thiếu kèm thanh tiến độ tuần tự và nút **"Dừng"**, bảng lỗi tiếng Việt đầy đủ, luồng đồng bộ êm sau khi lưu/import từ mới (`waitUntil`), và nghe thử giáo viên không chồng âm.
2. **Student UI (`apps/student`):** Áp dụng quy tắc **single active playback** (không còn chồng âm giữa các từ hoặc giữa tốc độ `1.0x` và `0.6x`), sửa trạng thái active đang mờ trên Light mode, giữ chỗ khi đang tải để tránh nhảy layout, và loại bỏ giọng novelty rè/robot (như `Albert`) ở nhánh fallback Web Speech API.

### Căn cứ file thực tế đã khảo sát

| File / Worktree | Chi tiết hiện hành được tái sử dụng hoặc cần vá |
| --- | --- |
| `apps/web/src/components/vocab/vocab-word-row.tsx` | Pattern `Tạo ảnh AI` / `Tạo lại AI` (`vocab-generate-image-${row.id}`), trạng thái khóa `rowBusy`, `MediaDropzone` tải file tay. Nút `Nghe thử` (`vocab-preview-audio-${row.id}`) hiện chưa dùng audio coordinator và chưa truyền `cache: "no-store"` khi fetch `/audio`. |
| `apps/web/src/components/vocab/vocab-deck-editor.tsx` | `Modal` `size="xl"` (`max-w-4xl`), nút `Tạo ảnh AI (N từ thiếu)`, thanh tiến độ `BulkImageProgress` (`role="status"`, `aria-live="polite"`) + nút `Dừng`, hàm `generateImageErrorMessage`, cơ chế cập nhật `setWords` tại chỗ giúp bảo toàn `draft-*`. |
| `apps/web/src/components/vocab/vocab-csv-import-dialog.tsx` | Hỗ trợ 2 mode `create-decks` và `append-words`, gọi `onImported` để reload danh sách từ sau khi import thành công. |
| `apps/student/src/components/vocab/vocab-pronunciation-buttons.tsx` | Chứa `VocabPronunciationButtons` và `VocabWordAudioControl` (`variant: "full" \| "compact"`). Ba điểm cần nâng cấp UX trên `origin/develop`: (1) `aria-pressed:text-primary` mờ trên Light vì `--primary === --foreground`; (2) `if (hasAudio && !fetchFailed) return null` gây nhảy layout `44px`; (3) chưa tích hợp coordinator chống chồng âm. |
| `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx` | Hiển thị danh sách từ với `VocabWordAudioControl` (`variant="compact"`, `autoFetch={false}`). |
| Các màn phiên học (`apps/student/src/components/vocab/`) | `vocab-session-view.tsx` (`vocab-intro-audio`), `prompt-meaning-choice.tsx` (`vocab-meaning-audio`), `prompt-self-check.tsx` (`vocab-selfcheck-audio`), `vocab-feedback-panel.tsx` (`vocab-feedback-audio`), `prompt-listening-choice.tsx` (`vocab-audio-player` — hiện chưa truyền `disabled={disabled}` xuống `VocabPronunciationButtons`). |
| `apps/student/src/lib/vocab-speech.ts` & tham khảo read-only `/data/projects/teacher-os-fix-vocab-audio` | Có sẵn mẫu đối chiếu: `packages/ui/src/lib/audio-playback-coordinator.ts`, `packages/ui/src/lib/speech-voice.ts` (denylist `Albert` & chấm điểm 3 tầng), `apps/student/src/lib/repos/vocab.ts` (retry transient `150ms`, chuẩn hóa `audio/mp3` / `audio/x-mp3` → `audio/mpeg`), `apps/student/src/lib/vocab-speech.ts` (giữ `activeUtterance` chống GC Chrome Desktop). |
| `apps/server/src/routes/vocab-teacher.ts` & `packages/api/src/contracts.ts` | Pattern `POST /api/kernel/vocab/words/:wordId/image/generate` (`{ force?: boolean }`), `VOCAB_ERROR_CODES` dùng tiền tố `VOCAB_*` (vd. `VOCAB_IMAGE_GEN_DISABLED`), `GET /api/kernel/vocab/words/:wordId/audio`. |
| `DESIGN.md` & `packages/ui/src/styles/globals.css` | Light là mặc định (`:root`), `.dark` override, token semantic `oklch`, hành động chính/trạng thái chọn đặc dùng `border-primary bg-primary text-primary-foreground`, contrast ≥ 4.5:1 (chữ) / ≥ 3:1 (viền), `tabular-nums`, motion `150ms cubic-bezier(0.28,0,0.22,1)`, không hard-code mã hex. |

---

## 1. Teacher UI (`vocab-word-row.tsx` & `vocab-deck-editor.tsx`)

### 1.1. Đối xứng với pattern Tạo ảnh AI (`#1171`)

Giữ nguyên ngôn ngữ thị giác, phân cấp nút và mô hình khóa chống race từ tính năng tạo ảnh AI để giáo viên không phải học lại thao tác:

| Thành phần | Pattern Ảnh AI hiện có (`#1171`) | Pattern Audio AI giọng `Michael` (mới) |
| --- | --- | --- |
| Nút từng từ — chưa có media | `SparklesIcon` + **`Tạo ảnh AI`** (`force: false`) | `SparklesIcon` + **`Tạo audio AI`** (`force: false`) |
| Nút từng từ — đã có media | `SparklesIcon` + **`Tạo lại AI`** (`force: true`) | `SparklesIcon` + **`Tạo lại audio`** (`force: true`) |
| Nút từng từ — đang sinh | `Loader2Icon` spin + **`Đang tạo...`** (`disabled`) | `Loader2Icon` spin + **`Đang tạo...`** (`disabled`, `aria-busy="true"`) |
| Nút hàng loạt trên toolbar | `SparklesIcon` + **`Tạo ảnh AI (M từ thiếu)`** | `Volume2Icon` + **`Tạo audio (N từ thiếu)`** |
| Thanh tiến độ hàng loạt | `Đang tạo ảnh AI (X/N): <từ>` + **`Dừng`** | `Đang tạo audio giọng Michael (X/N): <từ>` + **`Dừng`** |
| Khóa chống race | `rowBusy = saving \|\| generatingImage \|\| bulkGenerating` | `rowBusy = saving \|\| generatingImage \|\| generatingAudio \|\| bulkGenerating` |
| Cập nhật sau khi sinh | Vá `setWords` tại chỗ (`imageKey`, `imageUrl: null`) | Vá `setWords` tại chỗ (`audioKey`, `audioUrl: null`) — bảo toàn `draft-*` |

**Lý do chọn icon:**
- Trên **`VocabWordRow`**, nút **`Tạo audio AI`** / **`Tạo lại audio`** dùng `SparklesIcon` (`size-3`) để đồng bộ cặp hành động AI với cột bên phải và **phân biệt tức thì** với nút **`Nghe thử`** dùng `Volume2Icon` nằm sát cạnh.
- Trên **toolbar `VocabDeckEditorDialog`**, nút hàng loạt **`Tạo audio (N từ thiếu)`** dùng `Volume2Icon` (`size-3.5`) đặt cạnh **`Tạo ảnh AI (M từ thiếu)`** (`SparklesIcon`, `size-3.5`) để giáo viên nhận diện nhanh 2 loại media mà không cần đọc hết nhãn.

### 1.2. Thiết kế cột `Âm thanh` trong `VocabWordRow`

#### Bố cục header cột `Âm thanh`

Dùng layout 2 cụm linh hoạt `flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5` (tương đồng cột `Hình ảnh minh họa`):

- **Cụm trái** (`flex items-center gap-1.5`):
  - Nhãn tĩnh: **`Âm thanh`** (`font-medium text-muted-foreground text-xs`).
  - Khi `hasAudio === true`: nhãn trạng thái **`Đã có audio`** (`font-medium text-primary text-xs`).
- **Cụm phải** (`flex flex-wrap items-center gap-1.5`):
  1. **Nút tạo / tạo lại audio AI** (`data-testid="vocab-generate-audio-${row.id}"`, `Button type="button" size="sm" variant="outline"`, chỉ hiển thị khi có prop `onGenerateAudio`):
     - `!hasAudio`: `<SparklesIcon className="size-3" aria-hidden="true" /> Tạo audio AI` — gửi `{ force: false }`, `title="Tạo phát âm giọng Michael (VieNeu Cloud TTS)"`.
     - `hasAudio`: `<SparklesIcon className="size-3" aria-hidden="true" /> Tạo lại audio` — gửi `{ force: true }`, `title="Tạo lại phát âm giọng Michael (thay thế audio hiện tại)"`.
     - `generatingAudio === true`: `<Loader2Icon className="size-3 animate-spin" aria-hidden="true" /> Đang tạo...`, `disabled={true}`, `aria-busy="true"`.
     - `isDraft === true`: `disabled={true}`, `title="Lưu từ trước khi tạo audio AI"`.
  2. **Nút nghe thử** (chỉ khi `hasAudio`, `data-testid="vocab-preview-audio-${row.id}"`, `Button type="button" size="sm" variant="outline"`):
     - Nghỉ (`!loadingAudio && !playingAudio`): `<Volume2Icon className="size-3" aria-hidden="true" /> Nghe thử`.
     - Đang tải (`loadingAudio`): `<Loader2Icon className="size-3 animate-spin" aria-hidden="true" /> Đang tải...`, `aria-busy="true"`.
       - **Ràng buộc quan trọng:** **KHÔNG** set `disabled` theo `loadingAudio` (chỉ disable theo `rowBusy`) để lần bấm thứ 2 khi đang tải vẫn huỷ được `AbortController` — bảo toàn hành vi đang được khóa bởi `vocab-word-row.test.tsx`.
     - Đang phát (`playingAudio`): `<SquareIcon className="size-3" aria-hidden="true" /> Dừng`, `aria-pressed={playingAudio}`, thêm class active **`aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90`** để nổi rõ trên cả Light & Dark.
     - Fetch `/api/kernel/vocab/words/${encodeURIComponent(row.id)}/audio` bắt buộc truyền **`cache: "no-store"`** để sau khi `"Tạo lại audio"` phát đúng file giọng `Michael` mới, không phát cache cũ của trình duyệt.
  3. **Nút xoá audio** (chỉ khi `hasAudio && onDeleteAudio`, `data-testid="vocab-delete-audio-${row.id}"`, `Button type="button" size="icon-sm" variant="ghost"`, `aria-label="Xoá audio"`).
- **Vùng kéo-thả thủ công bên dưới (`MediaDropzone`):**
  - Giữ nguyên `accept={VOCAB_AUDIO_ACCEPT}`, `maxBytes={QUIZ_MEDIA_MAX_BYTES}`, `disabled={isDraft || rowBusy}`, `hint={isDraft ? "Lưu từ trước khi tải audio" : "MP3/M4A/WAV · tối đa 50 MB"}`.
  - Đề xuất truyền `variant="compact"` để cân chiều cao với dropzone ảnh bên phải, tránh khoảng trống thừa trong mỗi hàng từ.

#### Hành vi khi bấm `"Tạo lại audio"` lúc đang phát preview

- Nếu hàng hiện tại đang tải hoặc đang phát preview audio (`playingAudio || loadingAudio`), lập tức gọi `stopAudioPreview()` trước khi gửi `POST /api/kernel/vocab/words/:wordId/audio/generate` để không phát âm cũ song song trong lúc ghi đè.

#### Ma trận khóa chống race (`rowBusy`)

Định nghĩa: `rowBusy = saving || generatingImage || generatingAudio || bulkGenerating`.

| Trạng thái | Nút Tạo/Tạo lại audio | Dropzone tải audio | Nghe thử | Xoá audio | Tạo/Tải/Xoá ảnh | Lưu / Xoá từ | Thêm / Xoá paraphrase |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Dòng nháp (`draft-*`) | Disabled (`title` nhắc lưu) | Disabled | Ẩn | Ẩn | Disabled | Theo `dirty` / hợp lệ | Mở |
| Đang sinh audio dòng này (`generatingAudio`) | Disabled (`Đang tạo...`, `aria-busy`) | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled |
| Đang sinh ảnh dòng này (`generatingImage`) | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled |
| Đang lưu / upload / xoá media (`saving`) | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled |
| Hàng khác đang chạy đơn lẻ / bulk (`bulkGenerating`) | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled | Disabled |

#### Kiểm chứng độ rộng thực tế & Wireframe 3 viewport (+ reflow `320px`)

Kích thước tính từ `Modal size="xl"` (`max-w-4xl = 896px`, overlay `p-3 sm:p-6`, body `p-5 sm:p-6`, `VocabWordRow` `p-3` + `2px` border = `26px`, lưới `sm:grid-cols-2 gap-3`):

| Viewport | Rộng modal | Nội dung row | Rộng cột `Âm thanh` | Cách xuống dòng thực tế |
| --- | --- | --- | --- | --- |
| **Desktop `1440×900`** | `896px` | `822px` | `405px` | Cụm 3 nút audio (`~252px`: `Tạo lại audio` ~106px + `Nghe thử` ~92px + icon xoá `32px` + gaps `12px`) nằm gọn 1 hàng cùng cụm phải; khi có nhãn `Đã có audio`, header tách nhẹ 2 tầng sạch sẽ hoặc 1 hàng tùy độ rộng scrollbar. Không cắt chữ, không tràn ngang. |
| **Tablet `768×1024`** | `720px` | `646px` | `317px` | Tầng 1: `Âm thanh` + `Đã có audio`. Tầng 2: `[✨ Tạo lại audio] [🔊 Nghe thử] [🗑]` (`~252px < 317px`) nằm trọn 1 hàng ngay phía trên `MediaDropzone`. |
| **Mobile `375×812`** | `351px` | `285px` | `285px` (1 cột) | Tầng 1: `Âm thanh` + `Đã có audio`. Tầng 2: 3 nút (`~252px < 285px`) nằm trọn 1 hàng; cột `Hình ảnh minh họa` xếp dọc phía dưới. |
| **Reflow `320px`** | `296px` | `230px` | `230px` (1 cột) | `flex-wrap` tự đưa nút thứ 3 xuống hàng kế tiếp, giữ nguyên `scrollWidth <= innerWidth` (0 tràn ngang). |

**Wireframe Desktop `1440×900` (cột `Âm thanh` và `Hình ảnh minh họa` đặt song song):**

```text
┌─ vocab-word-row-w-1 ────────────────────────────────────────────────────────────────────┐
│ [Từ đơn / Cụm từ]  [Từ vựng: resilient            ]  [IPA: /rɪˈzɪl.i.ənt/             ] │
│ [Từ loại: adj.  ]  [Nghĩa: kiên cường             ]  [Ví dụ: She is resilient.        ] │
├──────────────────────────────────────────┬──────────────────────────────────────────────┤
│ Âm thanh  Đã có audio                    │ Hình ảnh minh họa  Đã có ảnh                 │
│ [✨ Tạo lại audio] [🔊 Nghe thử] [🗑]    │ [✨ Tạo lại AI] [🗑]                         │
│ ┌ - - - - - - - - - - - - - - - - - - ┐  │ ┌────────┐ ┌ - - - - - - - - - - - - - - ┐ │
│ │   ↑ Kéo thả hoặc [Chọn file]        │  │ │ [ảnh]  │ │   🖼 Chọn hoặc kéo thả ảnh   │ │
│ │   MP3/M4A/WAV · tối đa 50 MB        │  │ └────────┘ │   PNG/JPG/WEBP · tối đa 5 MB │ │
│ └ - - - - - - - - - - - - - - - - - - ┘  │            └ - - - - - - - - - - - - - - ┘ │
├──────────────────────────────────────────┴──────────────────────────────────────────────┤
│                                                                          [Lưu]   [Xoá]  │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

**Wireframe Mobile `375×812` (trạng thái đang phát `Nghe thử` & chưa có audio ở hàng dưới):**

```text
┌─ vocab-word-row-w-1 ────────────────────┐
│ Âm thanh · Đã có audio                  │
│ [✨ Tạo lại audio] [■ Dừng*] [🗑]        │
│ ┌ - - - - - - - - - - - - - - - - - - ┐ │
│ │  ↑ Kéo thả hoặc [Chọn file]         │ │
│ │  MP3/M4A/WAV · tối đa 50 MB         │ │
│ └ - - - - - - - - - - - - - - - - - - ┘ │
├─────────────────────────────────────────┤
│ Hình ảnh minh họa                       │
│ [✨ Tạo ảnh AI]                         │
│ ...                                     │
└─────────────────────────────────────────┘
  * Nút [■ Dừng]: nền bg-primary, chữ text-primary-foreground (Light & Dark rõ nét)
```

**Light & Dark theme:** Toàn bộ viền, nền card, nút outline, nút active và nhãn trạng thái dùng token semantic của `DESIGN.md` (`bg-card`, `border-border`, `border-input`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `text-primary`, `bg-primary text-primary-foreground`). Tuyệt đối 0 hex cứng.

### 1.3. Nút hàng loạt, Tiến độ tuần tự & Nút `Dừng` (`VocabDeckEditorDialog`)

#### Vị trí trên toolbar header của modal

Đặt hài hòa bên phải dòng mô tả hướng dẫn (`flex flex-wrap items-center gap-2`), thứ tự từ trái sang phải:

```text
[🔊 Tạo audio (N từ thiếu)]   [✨ Tạo ảnh AI (M từ thiếu)]   [Import CSV]
```

- **Điều kiện hiển thị nút bulk audio:** `savedWordsMissingAudio.length > 0 && !bulkAudioProgress?.active`
  - Với `savedWordsMissingAudio = words.filter((w) => !w.id.startsWith("draft-") && !w.audioKey && !w.audioUrl)`.
- **Trạng thái disable:** `Boolean(savingId || uploadingWordId || generatingWordId || generatingAudioWordId || bulkProgress?.active)`.
- **Loại trừ lẫn nhau (Mutual exclusion):** Không cho phép chạy đồng thời **tạo audio hàng loạt** và **tạo ảnh hàng loạt**. Khi 1 tiến trình bulk đang chạy:
  - Ẩn nút kích hoạt bulk của tiến trình đang chạy (thay bằng hộp tiến độ bên dưới).
  - Disable nút bulk còn lại và nút **`Import CSV`**.
  - `handleCloseDialog()` và `useEffect` cleanup (khi unmount) lập tức kích hoạt `abort` trên `bulkAudioAbortRef` và dừng mọi preview audio.

#### Thanh tiến độ tuần tự (`vocab-bulk-audio-progress`)

Hiển thị ngay bên dưới thanh header toolbar (cùng vị trí `vocab-bulk-image-progress`):

```text
┌─ vocab-bulk-audio-progress (role="status", aria-live="polite") ────────────────────────┐
│ Đang tạo audio giọng Michael (3/8): sustainable                                [Dừng] │
│ Thành công 2 · Bỏ qua 0 · Lỗi 0                                                       │
│ [████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  (38% · role="progressbar")                │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

- **Chuỗi chính:** `Đang tạo audio giọng Michael ({current}/{total}): {currentWord}` (`text-foreground text-xs tabular-nums`, từ vựng `font-medium`).
- **Dòng đếm phụ:** Chỉ render khi `succeeded + skipped + failed > 0`:
  `Thành công {succeeded} · Bỏ qua {skipped} · Lỗi {failed}` (`text-muted-foreground text-xs tabular-nums`).
- **Nút dừng:** `data-testid="vocab-bulk-audio-stop-btn"`, `Button type="button" size="sm" variant="outline"`, nhãn **`Dừng`**.
- **Thanh tiến độ:** `role="progressbar"`, `aria-valuenow={bulkAudioProgress.current}`, `aria-valuemin={0}`, `aria-valuemax={bulkAudioProgress.total}`, `aria-label="Tiến độ tạo audio hàng loạt"`, thanh fill `bg-primary transition-all`.
- **Single `aria-live="polite"`:** Do bulk audio và bulk image loại trừ nhau, tại mọi thời điểm chỉ gắn **duy nhất 1** vùng `aria-live="polite"` trong modal.

#### Bảo toàn tuyệt đối dòng nháp `draft-*` và chỉnh sửa chưa lưu

- Khi mỗi request đơn lẻ hoặc từng bước tuần tự `idx` thành công, cập nhật **tại chỗ** bằng:
  ```ts
  setWords((prev) =>
    prev.map((w) =>
      w.id === wordId ? { ...w, audioKey: nextAudioKey, audioUrl: null } : w,
    ),
  );
  ```
- **TUYỆT ĐỐI KHÔNG** gọi `loadWords()` trong lúc hoặc sau khi tạo audio đơn lẻ/hàng loạt (tránh xóa mất các dòng `draft-*` chưa lưu hoặc reset nội dung giáo viên đang gõ dở trên các input khác).
- Với `409 AUDIO_ALREADY_EXISTS` trong bulk: tính vào `skipped += 1`; nếu response trả kèm `audioKey` hiện có thì cập nhật tại chỗ để giảm đúng bộ đếm `N từ thiếu`, còn nếu không có `audioKey` thì không gọi `loadWords()` ngay trong vòng lặp (chỉ bỏ qua êm và ghi nhận vào số từ bỏ qua).

#### Thông báo Toast tóm tắt sau khi chạy hàng loạt

| Kịch bản kết thúc | Loại Toast | Nội dung tiếng Việt chuẩn |
| --- | --- | --- |
| Thành công toàn bộ (`succeeded === total`, `skipped === 0`, `failed === 0`) | `toast.success` | `Đã tạo xong {succeeded}/{total} audio giọng Michael.` |
| Bỏ qua toàn bộ (`skipped === total`, `succeeded === 0`, `failed === 0`) | `toast.info` | `Tất cả {skipped} từ đã có sẵn audio — không cần tạo thêm.` |
| Hoàn tất có hỗn hợp (thành công + bỏ qua/lỗi) | `toast.warning` (nếu `failed > 0`), ngược lại `toast.success` | `Hoàn tất tạo audio: {succeeded} thành công, {skipped} bỏ qua, {failed} thất bại (trên {total} từ).` |
| Người dùng bấm **`Dừng`** | `toast.info` | `Đã dừng tạo audio ({succeeded} thành công, {skipped} bỏ qua, {failed} thất bại / {total} từ).` |
| Dừng sớm do `503 AUDIO_GEN_DISABLED` hoặc `2` lần `429` liên tiếp | `toast.error` | Thông báo mã lỗi gốc + hậu tố tóm tắt nếu đã xử lý được ≥ 1 từ: ` (đã xong {succeeded} thành công, {skipped} bỏ qua, {failed} thất bại).` |

#### Wireframe `VocabDeckEditorDialog` trên 3 viewport

```text
Desktop 1440×900 (Modal max-w-4xl = 896px)
┌─ Soạn từ vựng · IELTS Environment ────────────────────────────────────────────── [✕] ─┐
│ Thêm, sửa hoặc xoá từng từ/cụm từ...   [🔊 Tạo audio (5 từ thiếu)] [✨ Tạo ảnh AI (2)] │
│                                        [Import CSV]                                   │
│ ┌─ Đang tạo audio giọng Michael (2/5): habitat ──────────────────────────── [Dừng] ─┐ │
│ │  Thành công 1 · Bỏ qua 0 · Lỗi 0                                                  │ │
│ │  ████████████████░░░░░░░░░░░░░░░░░░░░░░░░                                         │ │
│ └───────────────────────────────────────────────────────────────────────────────────┘ │
│ [VocabWordRow w-1 ...]                                                                │
│ [VocabWordRow w-2 ...]                                                                │
│ [+ Thêm từ]                                                                           │
├───────────────────────────────────────────────────────────────────────────────────────┤
│                                                                           [Hoàn tất]  │
└───────────────────────────────────────────────────────────────────────────────────────┘

Tablet 768×1024 (Modal 720px) & Mobile 375×812 (Modal 351px)
┌─ Soạn từ vựng · IELTS Environment ─── [✕] ─┐
│ Thêm, sửa hoặc xoá từng từ/cụm từ...       │
│ [🔊 Tạo audio (5 từ thiếu)]                │
│ [✨ Tạo ảnh AI (2 từ thiếu)] [Import CSV]  │
│ ┌─ Đang tạo audio giọng Michael (2/5): ──┐ │
│ │  habitat                        [Dừng] │ │
│ │  Thành công 1 · Bỏ qua 0 · Lỗi 0       │ │
│ │  ██████████░░░░░░░░░░░░░░░░░░░░        │ │
│ └────────────────────────────────────────┘ │
```

*(Mô tả dòng dẫn trên toolbar cập nhật nhẹ: `"Thêm, sửa hoặc xoá từng từ/cụm từ, từ đồng nghĩa, âm thanh (upload hoặc tạo AI giọng Michael) và ảnh minh họa (PNG/JPG/WEBP ≤ 5 MB)."`)*

### 1.4. Bảng thông báo lỗi tiếng Việt (mọi mã lỗi dự kiến)

Áp dụng cho hàm `generateAudioErrorMessage(status, code)` trong `vocab-deck-editor.tsx`:

| Mã lỗi (`VOCAB_ERROR_CODES`) | HTTP Status | Toast tiếng Việt (tạo đơn lẻ) | Hành vi trong tạo hàng loạt (bulk) |
| --- | --- | --- | --- |
| `AUDIO_GEN_DISABLED` | `503` | `Tính năng tạo audio AI chưa được cấu hình trên máy chủ.` | **Dừng sớm toàn bộ batch**, báo `toast.error` kèm tóm tắt nếu đã xử lý ≥ 1 từ. |
| `AUDIO_GEN_RATE_LIMITED` | `429` | `Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây.` | `failed += 1`, tăng đếm `429` liên tiếp. Đủ **2 lần `429` liên tiếp** → dừng sớm batch để tránh nghẽn quota. |
| `AUDIO_GEN_TIMEOUT` | `504` | `Quá thời gian chờ tạo audio AI, vui lòng thử lại.` | `failed += 1`, reset đếm `429` liên tiếp, tiếp tục từ tiếp theo. |
| `AUDIO_ALREADY_EXISTS` | `409` | `Từ này đã có sẵn audio. Bấm "Tạo lại audio" nếu muốn ghi đè.` | **Không tính lỗi:** `skipped += 1`, reset đếm `429`, tiếp tục êm sang từ tiếp theo (vá `audioKey` nếu server trả về). |
| `AUDIO_GEN_FAILED` | `502` | `Không tạo được audio phát âm AI. Bạn có thể thử lại hoặc tải file tay.` | `failed += 1`, reset đếm `429`, tiếp tục từ tiếp theo. |
| `WORD_NOT_FOUND` | `404` | `Không tìm thấy từ vựng. Vui lòng tải lại danh sách.` | `failed += 1`, reset đếm `429`, tiếp tục từ tiếp theo. |
| Lỗi mạng / không xác định | `0` / khác | `Không tạo được audio phát âm AI.` | `failed += 1`, reset đếm `429`, tiếp tục từ tiếp theo. |

### 1.5. Luồng sau khi lưu / import từ mới (`waitUntil` nền) & Nghe thử không chồng tiếng

1. **Khi giáo viên lưu từ mới (`handleSaveRow`) hoặc import CSV (`VocabCsvImportDialog` cả 2 mode `create-decks` và `append-words`):**
   - Server trả phản hồi thành công ngay lập tức; việc sinh audio giọng `Michael` chạy nền qua `waitUntil` không làm chậm hay treo nút **`Thêm`** / **`Lưu`** / **`Import CSV`**.
   - **Kỳ vọng minh bạch trên UI:**
     - Sau khi import CSV thành công, cập nhật toast: *"Đã thêm {N} từ/cụm vào \"{deckTitle}\". Audio giọng Michael đang được tạo ở nền."* (và tương tự cho `create-decks`).
     - Sau khi lưu 1 từ mới (`isDraft → saved`), hàng vừa lưu xuất hiện ngay với nút **`Tạo audio AI`** sẵn sàng (không khóa ô nhập hay nút lưu của các dòng khác).
   - **Đồng bộ nền im lặng có giới hạn (chỉ trong lúc `VocabDeckEditorDialog` đang mở):**
     - Khi còn ít nhất 1 từ đã lưu thiếu audio ngay sau hành động lưu từ mới hoặc `append-words` CSV import, kích hoạt tối đa 3 lần `fetch` nền có `AbortController` tại các mốc **`2.5s`**, **`6s`**, **`12s`**.
     - **Chỉ merge trường `audioKey` / `audioUrl`** cho các `wordId` đã có audio mới từ server — **tuyệt đối không** ghi đè `word`, `ipa`, `translation`, `example`, `synonyms`, `paraphrasePairs` đang gõ dở và **không** chạm vào dòng `draft-*`.
     - Hủy ngay lập tức khi: (a) đóng modal / unmount, (b) không còn từ thiếu audio, (c) giáo viên bắt đầu thao tác upload/xóa/tạo audio đơn lẻ hoặc bulk.
     - Nếu nền chưa kịp xong sau 12s hoặc VieNeu đang tắt (`503`), **không bắn toast lỗi** làm phiền; nút **`Tạo audio AI`** và **`Tạo audio (N từ thiếu)`** vẫn sẵn sàng để giáo viên chủ động bấm hoặc tải file tay.
2. **Nghe thử phía giáo viên không chồng tiếng:**
   - Gắn `installGlobalAudioExclusivity()` tại `apps/web/src/main.tsx` (dùng chung từ `@teacher-os/ui/lib/audio-playback-coordinator`).
   - Trong `VocabWordRow.handleTogglePreviewAudio`, gọi `claimAudioPlayback()` **trước** `fetch` để bấm **`Nghe thử`** ở từ B lập tức dừng playback và huỷ request tải mạng của từ A.
   - Luôn gọi `fetch` với `cache: "no-store"` để ngay sau `"Tạo lại audio"` giáo viên nghe đúng bản thu `Michael` mới nhất.

---

## 2. Student UI (`vocab-pronunciation-buttons.tsx`, `$deckId.tsx` & màn phiên học)

### 2.1. Bản đồ 6 bề mặt phát âm phía học viên

| Màn hình / Component | `variant` | `autoFetch` | `testIdPrefix` hiện có | Ghi chú UX đợt này |
| --- | --- | --- | --- | --- |
| `$deckId.tsx` (danh sách từ trong bộ) | `compact` | `false` | `vocab-deck-word-audio-${card.wordId}` | Single active playback giữa mọi dòng; spinner khi tải, icon `Square` + nền đặc khi phát. |
| `vocab-session-view.tsx` (`LearnIntroCard`) | `full` | `true` | `vocab-intro-audio` | Giữ chỗ `min-h-11` khi loading; active nền đặc; fallback sạch không `Albert`. |
| `prompt-meaning-choice.tsx` | `full` | `true` | `vocab-meaning-audio` | Dừng sạch ngay khi `disabled` (học viên vừa chọn đáp án). |
| `prompt-self-check.tsx` | `full` | `true` | `vocab-selfcheck-audio` | Dừng sạch khi chuyển câu / lật xong và chọn Nhớ/Quên. |
| `vocab-feedback-panel.tsx` | `full` | `true` | `vocab-feedback-audio` | Dừng sạch khi bấm **`Tiếp tục`**. |
| `prompt-listening-choice.tsx` | `VocabPronunciationButtons` trực tiếp | tự fetch | `vocab-audio-player` | Truyền thêm **`disabled={disabled}`** xuống `VocabPronunciationButtons` để audio tự ngắt ngay khi học viên chọn đáp án. |

### 2.2. Quy tắc Single Active Playback (Tuyệt đối không chồng âm)

Triển khai bằng `@teacher-os/ui/lib/audio-playback-coordinator` (port từ mẫu read-only `teacher-os-fix-vocab-audio`) và gọi `installGlobalAudioExclusivity()` trong `apps/student/src/main.tsx`.

| # | Tình huống tương tác của học viên | Hành vi bắt buộc |
| --- | --- | --- |
| 1 | Đang nghe từ **A**, bấm nghe từ **B** (trên `$deckId.tsx`) | Từ A lập tức `pause()`, giải phóng claim, nút A về `aria-pressed="false"`; chỉ từ B phát. |
| 2 | Đang **tải mạng** audio từ **A**, bấm nghe từ **B** | `claimAudioPlayback()` gọi **TRƯỚC** `fetchVocabAudioObjectUrl` → huỷ `AbortController` của A ngay lập tức, reset spinner A; không bao giờ phát muộn tiếng A. |
| 3 | Đang nghe **`Nghe` (`1.0x`)**, bấm **`Nghe chậm` (`0.6x`)** và ngược lại | Dừng nguồn đang chạy (dù `<audio>` hay Web Speech TTS), đặt `currentTime = 0`, `defaultPlaybackRate = playbackRate = rate`, `preservesPitch = webkitPreservesPitch = true`; re-assert rate ở sự kiện `playing`; bảo vệ bằng `playTokenRef` để `AbortError` của lần bấm cũ không tắt nhầm nút mới. |
| 4 | Bấm lại chính nút đang phát | Chế độ **`compact`**: toggle **dừng** (`stopAll()`). Chế độ **`full`**: **phát lại từ đầu** (`currentTime = 0`) phục vụ nhu cầu nghe lặp luyện phát âm. |
| 5 | Đổi thẻ (`wordId` / `src` đổi) hoặc `disabled` chuyển sang `true` | Dừng sạch `<audio>`, huỷ fetch đang chờ, huỷ TTS, gọi `releasePlaybackClaim()`, reset `aria-pressed="false"`. |
| 6 | Đóng thẻ / quay lại / rời route (unmount) | Gọi `stopAll()`, thu hồi `URL.revokeObjectURL`, dừng sạch cả `<audio>` lẫn `window.speechSynthesis`. |

### 2.3. Ma trận Trạng thái & Loại bỏ giọng novelty `Albert`

#### Chuẩn hóa tải audio (chống lỗi thoáng qua)
- `fetchVocabAudioObjectUrl`: thử lại **1 lần** sau `150ms` với lỗi mạng hoặc HTTP `5xx` thoáng qua (tôn trọng tuyệt đối `AbortSignal`); chuẩn hóa `audio/mp3` và `audio/x-mp3` → `audio/mpeg`.
- Thẻ `<audio>` trong `VocabPronunciationButtons` và `new Audio(url)` ở chế độ `compact` đặt `preload="auto"` để giảm độ trễ giữa lúc bấm và lúc ra tiếng.

#### Bảng 5 trạng thái hiển thị rõ ràng

| Trạng thái | `variant="full"` (trong phiên học) | `variant="compact"` (trong `$deckId.tsx`) |
| --- | --- | --- |
| **Idle (sẵn sàng)** | 2 nút outline `min-h-11`: `Nghe` (`Volume2Icon`) & `Nghe chậm` (`SnailIcon`), `aria-pressed="false"`. | Nút icon outline `size-9 sm:size-8` (`Volume2Icon`), `aria-pressed="false"`, `aria-label="Nghe phát âm {word}"`. |
| **Loading (đang tải file)** | **Khối giữ chỗ `min-h-11`** (`data-testid="${testIdPrefix}-loading"`, `role="status"`): `<Loader2Icon className="size-4 animate-spin" /> Đang tải âm thanh…` (chống nhảy layout `44px`; **chưa** gắn `data-testid={testIdPrefix}` cho tới khi 2 nút sẵn sàng để giữ nguyên kỳ vọng test `vocab-session-view.test.tsx`). | `<Loader2Icon className="size-4 animate-spin" />`, `disabled={true}`, `aria-busy="true"`, `aria-label="Đang tải phát âm {word}"`. |
| **Playing (đang phát)** | Nút đang phát chuyển sang **nền đặc độ tương phản cao**: `aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90` (sửa lỗi mờ của `aria-pressed:text-primary` trên Light mode). | Nút chuyển nền đặc `aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground`, đổi icon sang `<SquareIcon className="size-3.5 fill-current" aria-hidden="true" />`, `aria-label="Dừng phát âm {word}"`. |
| **Fallback TTS sạch** | Chạy `speakVocabWord` qua bộ chọn giọng sạch (tuyệt đối không chọn `Albert`). Gắn `data-audio-source="tts"` trên container `${testIdPrefix}`. Nếu rơi sang TTS **do tải audio thật bị lỗi** (`hasAudio && fetchFailed && speechSupported`), hiển thị dòng phụ `data-testid="${testIdPrefix}-fallback-hint"`: *"Đang phát bằng giọng đọc dự phòng của trình duyệt"* (`text-muted-foreground text-xs`). | Tự fallback sang `speakVocabWord` (`rate: 1.0`) nếu `!hasAudio` hoặc tải audio lỗi; gắn `data-audio-source="tts"` trên nút `${testIdPrefix}-compact`. Không hiện text phụ trên từng dòng để tránh rối bảng từ. |
| **Unavailable** | Trả `null` khi `!hasAudio && !speechSupported` (riêng `PromptListeningChoice` giữ *"Không tải được âm thanh phát âm"* + nút **`Bỏ qua`** `vocab-audio-skip-btn`). | Trả `null` khi `!hasAudio && !speechSupported`. |

*(Khi phát bằng file audio thật, gắn `data-audio-source="file"` trên container `${testIdPrefix}` và nút `${testIdPrefix}-compact` để QA/E2E phân biệt rõ nguồn phát.)*

#### Quy tắc lọc bỏ giọng novelty `Albert` (Web Speech fallback)

- Dùng chung module `@teacher-os/ui/lib/speech-voice` (`isNoveltyOrLowQualityVoice`, `selectBestSpeechVoice`, `warmSpeechVoices`) trong `apps/student/src/lib/vocab-speech.ts`.
- Giữ tham chiếu `activeUtterance` ở module scope tránh GC thu hồi sớm trên Chrome Desktop làm mất `onend`.
- **Denylist giọng novelty / chất lượng thấp (bị loại tuyệt đối):** `Albert`, `Bad News`, `Bahh`, `Bells`, `Boing`, `Bubbles`, `Cellos`, `Deranged`, `Good News`, `Hysterical`, `Jester`, `Junior`, `Pipe Organ`, `Organ`, `Princess`, `Ralph`, `Superstar`, `Trinoids`, `Whisper`, `Wobble`, `Zarvox`, `Eddy`, `Flo`, `Grandma`, `Grandpa`, `Reed`, `Rocko`, `Sandy`, `Shelley`, `Kathy`, `Fred`, `Bruce`, `Agnes`, `Vicki`, `eSpeak`, `MBROLA`.
- **Thứ bậc chấm điểm chọn giọng sạch:** Ưu tiên khớp exact BCP-47 (`en-US`) hơn base (`en-*`) → **Tầng 1:** `Natural` / `Neural` / `Enhanced` / `Premium` / `Siri` / `Google US/UK English` / giọng rõ tiếng (`Samantha`, `Ava`, `Allison`, `Daniel`, `Karen`, `Moira`, `Tessa`, `Aria`, `Jenny`, `Guy`) → **Tầng 2:** giọng `default: true` hợp lệ (không nằm trong denylist) → **Tầng 3:** giọng sạch khác (ưu tiên `Alex`, `Microsoft Zira/Mark` trước `Microsoft David`) → nếu không có giọng sạch phù hợp, trả `null` để OS dùng giọng mặc định an toàn.

### 2.4. Accessibility (A11y)

| Thành phần | Thuộc tính & Hành vi bắt buộc |
| --- | --- |
| Nhóm `full` (`VocabPronunciationButtons` / TTS fallback) | `role="group"`, `aria-label="Phát âm"`; nút `normal` có `aria-label="Nghe phát âm tốc độ bình thường"`, nút `slow` có `aria-label="Nghe phát âm tốc độ chậm"`; cả hai có `aria-pressed={true \| false}`. |
| Nút `compact` (`$deckId.tsx`) | `aria-pressed={compactPlaying}`, `aria-busy={loadingCompact \|\| undefined}`; `aria-label` đổi theo ngữ cảnh: `"Nghe phát âm ${word}"` (nghỉ) / `"Đang tải phát âm ${word}"` (loading) / `"Dừng phát âm ${word}"` (đang phát). |
| Focus & Bàn phím | Giữ `focus-visible:ring-[3px] focus-visible:ring-ring/50`; thao tác được hoàn toàn bằng `Tab`, `Enter`, `Space`. |
| Vùng thông báo `aria-live` | **Không** gắn `aria-live="polite"` lên hàng chục nút `compact` trong `$deckId.tsx` (tránh trình đọc màn hình đọc dồn dập khi lướt nhanh). Chỉ `role="status"` trên khối loading `full` của thẻ hiện hành. |
| Contrast Light & Dark | Active state `bg-primary text-primary-foreground`: `oklch(0.145 0 0)` vs `oklch(0.985 0 0)` (cả Light & Dark đảo chiều) đều đạt **> 15:1** (vượt xa WCAG AA 4.5:1). Chú thích fallback `text-muted-foreground` Light `0.45` đạt **6.8–7.4:1**. |

### 2.5. Responsive (`1440×900`, `768×1024`, `375×812` + reflow `320px`) & Wireframe

- **Vùng chạm (Touch target):**
  - Chế độ `full`: giữ nguyên `min-h-11` (`44px`) trên cả 3 viewport.
  - Chế độ `compact` trên `$deckId.tsx`: nâng kích thước vùng chạm lên **`size-9 sm:size-8`** (`36px` mobile / `32px` desktop) giúp học viên dễ bấm chính xác bằng ngón tay mà không làm vỡ độ cao dòng từ.
- **Chống tràn ngang:** Tiêu đề từ và metadata đặt trong `min-w-0 flex-1` + `flex-wrap`, nút compact giữ `shrink-0`; đảm bảo `scrollWidth <= innerWidth` trên `1440×900`, `768×1024`, `375×812` và reflow `320px`.

**Wireframe `$deckId.tsx` (minh họa 3 trạng thái trên 3 dòng liên tiếp):**

```text
Desktop 1440×900 / Tablet 768×1024
┌─ Danh sách từ (3) ────────────────────────────────────────────────────────────┐
│ resilient  [■*]  Word  (adj.)  /rɪˈzɪl.i.ənt/                        [Level 2]│
│ kiên cường · "She is resilient."                                              │
├───────────────────────────────────────────────────────────────────────────────┤
│ sustainable  [⟳]  Word  (adj.)  /səˈsteɪ.nə.bəl/                         [Mới]│
│ bền vững                                                                      │
├───────────────────────────────────────────────────────────────────────────────┤
│ habitat  [🔊]  Word  (n.)  /ˈhæb.ɪ.tæt/                                  [Mới]│
│ môi trường sống                                                               │
└───────────────────────────────────────────────────────────────────────────────┘

Mobile 375×812
┌─ Danh sách từ (3) ───────────────────────┐
│ resilient  [■*]  Word       [Level 2]    │
│ (adj.) /rɪˈzɪl.i.ənt/                    │
│ kiên cường                               │
├──────────────────────────────────────────┤
│ carbon footprint  [🔊]  Chunk     [Mới]  │
│ /ˌkɑː.bən ˈfʊt.prɪnt/                    │
│ dấu chân carbon                          │
└──────────────────────────────────────────┘
  * [■]: nền đặc bg-primary, chữ/icon text-primary-foreground (đang phát duy nhất)
    [⟳]: đang tải mạng (disabled, aria-busy="true")
    [🔊]: sẵn sàng phát (outline border-border)
```

**Wireframe Thẻ học SRS (`LearnIntroCard` / `VocabPronunciationButtons`):**

```text
Trạng thái Loading (giữ nguyên min-h-11, không giật layout)
┌──────────────────────────────────────────┐
│                resilient                 │
│           Word  (adj.)  /rɪ.../          │
│         ⟳ Đang tải âm thanh…             │  ← vocab-intro-audio-loading (min-h-11)
└──────────────────────────────────────────┘

Trạng thái Đang phát "Nghe chậm" (Light & Dark rõ nét)
┌──────────────────────────────────────────┐
│                resilient                 │
│           Word  (adj.)  /rɪ.../          │
│     [🔊 Nghe]      [🐌 Nghe chậm*]       │  ← bg-primary text-primary-foreground
└──────────────────────────────────────────┘

Trạng thái Fallback do tải audio lỗi
┌──────────────────────────────────────────┐
│                resilient                 │
│           Word  (adj.)  /rɪ.../          │
│     [🔊 Nghe]      [🐌 Nghe chậm]        │  ← data-audio-source="tts"
│ Đang phát bằng giọng đọc dự phòng của    │  ← vocab-intro-audio-fallback-hint
│ trình duyệt                              │
└──────────────────────────────────────────┘
```

---

## 3. Hợp đồng `data-testid`

### 3.1. Bảo toàn 100% `data-testid` hiện có (0 đổi tên, 0 xóa)

#### `apps/web/src/components/vocab/vocab-word-row.tsx` (24 mục + input con `MediaDropzone`)
- `vocab-word-row-${row.id}`
- `vocab-type-${row.id}`
- `vocab-pos-${row.id}`
- `vocab-example-${row.id}`
- `vocab-synonyms-chips-${row.id}`
- `vocab-remove-synonym-${row.id}-${syn}`
- `vocab-synonyms-${row.id}`
- `vocab-paraphrase-section-${row.id}`
- `vocab-add-paraphrase-${row.id}`
- `vocab-paraphrase-row-${row.id}-${idx}`
- `vocab-paraphrase-source-${row.id}-${idx}`
- `vocab-paraphrase-target-${row.id}-${idx}`
- `vocab-paraphrase-note-${row.id}-${idx}`
- `vocab-remove-paraphrase-${row.id}-${idx}`
- `vocab-paraphrase-error-${row.id}-${idx}`
- `vocab-preview-audio-${row.id}`
- `vocab-delete-audio-${row.id}`
- `vocab-generate-image-${row.id}`
- `vocab-delete-image-${row.id}`
- `vocab-image-preview-${row.id}`
- `vocab-image-dropzone-${row.id}`
- `vocab-image-input-${row.id}`
- `vocab-save-word-${row.id}`
- `vocab-remove-word-${row.id}`
- *(Con từ `MediaDropzone`)* `media-dropzone-input`

#### `apps/web/src/components/vocab/vocab-deck-editor.tsx` (5 mục)
- `vocab-editor-generate-all-images-btn`
- `vocab-editor-import-csv-btn`
- `vocab-bulk-image-progress`
- `vocab-bulk-image-stop-btn`
- `vocab-add-word-btn`

#### `apps/student/src/components/vocab/vocab-pronunciation-buttons.tsx` (4 pattern + 6 consumer prefix)
- `${testIdPrefix}`
- `${testIdPrefix}-normal`
- `${testIdPrefix}-slow`
- `${testIdPrefix}-compact`
- Consumer prefixes được giữ nguyên: `vocab-deck-word-audio-${card.wordId}`, `vocab-intro-audio`, `vocab-meaning-audio`, `vocab-selfcheck-audio`, `vocab-feedback-audio`, `vocab-audio-player`.

#### `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx` (12 mục + 4 prefix con)
- `vocab-deck-not-found`, `vocab-deck-back-link`, `vocab-deck-detail`, `vocab-deck-title`, `vocab-deck-meta`, `vocab-next-review-hint`, `vocab-start-review-btn`, `vocab-start-learn-btn`, `vocab-deck-word-row`, `vocab-card-entry-type`, `vocab-card-pos`, `vocab-card-example`.
- Prefix truyền xuống component con: `vocab-deck-word-image-${card.wordId}`, `vocab-deck-word-audio-${card.wordId}`, `vocab-deck-word-synonyms-${card.wordId}`, `vocab-deck-word-paraphrase-pairs-${card.wordId}`.

### 3.2. `data-testid` mới dự kiến & thuộc tính dữ liệu bổ trợ

| `data-testid` / Attribute | Bề mặt | Component | Mô tả |
| --- | --- | --- | --- |
| `vocab-generate-audio-${row.id}` | Teacher | `VocabWordRow` | Nút **`Tạo audio AI`** / **`Tạo lại audio`** / **`Đang tạo...`**. |
| `vocab-editor-generate-all-audio-btn` | Teacher | `VocabDeckEditorDialog` | Nút hàng loạt **`Tạo audio (N từ thiếu)`**. |
| `vocab-bulk-audio-progress` | Teacher | `VocabDeckEditorDialog` | Hộp tiến độ tuần tự `X/N` (`role="status"`, `aria-live="polite"`). |
| `vocab-bulk-audio-stop-btn` | Teacher | `VocabDeckEditorDialog` | Nút **`Dừng`** trong hộp tiến độ tạo audio hàng loạt. |
| `${testIdPrefix}-loading` | Student | `VocabWordAudioControl` (`full`) | Khối giữ chỗ `min-h-11` (`role="status"`) trong lúc đang fetch audio thật. |
| `${testIdPrefix}-fallback-hint` | Student | `VocabWordAudioControl` (`full`) | Chú thích nhỏ khi phải dùng giọng đọc dự phòng do tải audio thật thất bại. |
| `data-audio-source="file" \| "tts"` | Student | `VocabPronunciationButtons`, `VocabWordAudioControl` | Data-attribute gắn trên container `${testIdPrefix}` hoặc nút `${testIdPrefix}-compact` để phân biệt nguồn phát audio thật hay TTS dự phòng. |

---

## 4. Điểm cần đối chiếu với `tech-spec.md` của Khoa

- **Endpoint & hợp đồng API:** Xác nhận đường dẫn `POST /api/kernel/vocab/words/:wordId/audio/generate`, request body `{ force?: boolean }`, response thành công `{ id, audioKey }`.
- **Tên hằng mã lỗi & payload `409`:** Xác nhận key/giá trị trong `VOCAB_ERROR_CODES` (`AUDIO_GEN_DISABLED` `503` → `"VOCAB_AUDIO_GEN_DISABLED"` theo quy ước `VOCAB_IMAGE_*`, `AUDIO_GEN_RATE_LIMITED` `429`, `AUDIO_GEN_TIMEOUT` `504`, `AUDIO_ALREADY_EXISTS` `409`, `AUDIO_GEN_FAILED` `502`) và liệu response `409` có trả kèm `audioKey` hiện có để FE vá state tại chỗ giảm bộ đếm `N từ thiếu` hay không.
- **Điều kiện & giới hạn `waitUntil` nền:** Chốt việc server tự sinh audio nền chỉ khi tạo từ mới hay cả khi giáo viên sửa chính tả cột `word`, cùng giới hạn số từ tối đa mỗi lần import CSV để điều chỉnh các mốc polling nền (`2.5s / 6s / 12s`) và câu chữ toast cho khớp thực tế.
- **Chính sách `Cache-Control` cho route audio:** Chốt header trên `GET /api/kernel/vocab/words/:wordId/audio` và `GET /api/student/vocab/audio/:wordId` (đảm bảo phối hợp tốt với `cache: "no-store"` phía giáo viên và tránh học viên bị phát lại cache cũ sau khi giáo viên `"Tạo lại audio"`).
- **Phạm vi port từ `teacher-os-fix-vocab-audio`:** Chốt việc port nguyên khối `packages/ui/src/lib/audio-playback-coordinator.ts`, `packages/ui/src/lib/speech-voice.ts`, lời gọi `installGlobalAudioExclusivity()` trong cả `apps/web/src/main.tsx` lẫn `apps/student/src/main.tsx`, và retry `150ms` + chuẩn hóa MIME `audio/mp3` trong `apps/student/src/lib/repos/vocab.ts`.
- **Ràng buộc ngôn ngữ deck (`deck.lang`) cho giọng `Michael`:** Chốt giọng `Michael` chỉ áp dụng cho deck tiếng Anh (`en*`) hay mọi ngôn ngữ; nếu chỉ `en*` thì UX cần disable kèm tooltip hoặc ẩn nút `Tạo audio AI` / `Tạo audio (N từ thiếu)` trên các deck ngôn ngữ khác.
- **Định dạng audio VieNeu thực tế:** Chốt `Content-Type` (`audio/mpeg` vs `audio/wav`) và tên file trong `mediaObjectResponse` để đồng bộ với preview `<audio>`, validate MIME phía client (`resolveMimeType`) và hint hiển thị.

---

## 5. Checklist nghiệm thu UX & Ma trận kiểm thử (DoD cho Dev/QA)

| Hạng mục | Điều kiện đạt |
| --- | --- |
| **Responsive & Không tràn ngang** | Kiểm tra `1440×900`, `768×1024`, `375×812` và reflow `320px` trên cả `VocabDeckEditorDialog`, `VocabWordRow`, `$deckId.tsx`, `LearnIntroCard`: `scrollWidth <= innerWidth`, không cắt chữ, không đè nút. |
| **Light & Dark Theme** | Nút active `Nghe`/`Nghe chậm`/`Nghe thử`/`Dừng` hiển thị nền đặc `bg-primary text-primary-foreground` rõ nét trên cả 2 theme (contrast > 15:1); 0 hard-code mã hex. |
| **Teacher Single & Bulk** | Đúng nhãn **`Tạo audio AI`** / **`Tạo lại audio`** / **`Tạo audio (N từ thiếu)`**; khóa đủ control trong `rowBusy`; bấm **`Dừng`** abort sạch; cập nhật tại chỗ giữ nguyên 100% `draft-*` và chữ đang gõ dở; `waitUntil` đồng bộ nền không spam lỗi và không ghi đè input. |
| **5 Mã lỗi tiếng Việt** | Hiển thị đúng thông điệp cho `503`, `429` (dừng sớm sau 2 lần liên tiếp trong bulk), `504`, `409` (bỏ qua êm trong bulk), `502`. |
| **Single Active Playback** | Nghe từ B ngắt ngay từ A (cả khi A đang tải mạng); `0.6x` ngắt `1.0x` và ngược lại (file & TTS); đóng thẻ/rời trang/chuyển sang `disabled` tắt sạch âm thanh; preview giáo viên từ B ngắt từ A và luôn phát bản mới sau `"Tạo lại audio"`. |
| **Loading & Fallback sạch** | Khối giữ chỗ `min-h-11` (`${testIdPrefix}-loading`) chống nhảy layout; nhánh fallback TTS không chọn `Albert` hay giọng novelty trong denylist; hiện `${testIdPrefix}-fallback-hint` khi lỗi tải file audio thật. |
| **Hợp đồng `data-testid` & Zero PII** | 100% `data-testid` cũ được bảo toàn; đủ 6 `data-testid` mới + `data-audio-source`; toàn bộ fixture/test/ảnh POT chỉ dùng dữ liệu mẫu (`teacher@example.com`, `owner@example.com`, `Nguyễn Minh An`, `Lê Thu Hà`, `Trần Gia Bảo`). |
