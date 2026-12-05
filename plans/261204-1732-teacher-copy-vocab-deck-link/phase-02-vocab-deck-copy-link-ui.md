# Phase 2 — Copy Link Button in `VocabDeckList` / `DeckListRow` (TDD)

## Goal
Thêm nút **"Sao chép link"** trên `DeckListRow` cho các bộ từ thuộc lớp (`deck.classId` không rỗng) với state tập trung tại `VocabDeckList`, đồng bộ WCAG 2.5.3, single `aria-live="polite"`, và xử lý lỗi clipboard an toàn.

## Files to Create or Modify
- `apps/web/src/components/vocab/vocab-hub.test.tsx` (modify)
- `apps/web/src/components/vocab/vocab-deck-list.tsx` (modify)

## Tasks & Steps

### Task 2.1 — Red phase: bổ sung component test trong `apps/web/src/components/vocab/vocab-hub.test.tsx`
- **Goal:** Viết test kiểm chứng đầy đủ hành vi copy link, phân quyền hiển thị theo `classId`, chuyển đổi nhãn/a11y, timer 2000ms, race/unmount/delete cleanup, và lỗi clipboard.
- **Target files and symbols:** `apps/web/src/components/vocab/vocab-hub.test.tsx`.
- **Steps:**
  1. Thêm test class mode (`<VocabDeckList classId="cl-1" />`): kiểm tra hiển thị nút `vocab-copy-link-deck-<id>` text `"Sao chép link"`, `aria-label="Sao chép link bộ từ <title>"` (kể cả khi `wordCount: 0`), bấm copy gọi `navigator.clipboard.writeText` (giữ nguyên `this` binding với `navigator.clipboard`) với `${window.location.origin}/student/practice/vocabulary/${deckId}`, đổi text thành `"Đã sao chép"` và `aria-label` thành `"Đã sao chép link bộ từ <title>"`, cập nhật `[data-testid="vocab-copy-live-status"]`, và reset về ban đầu sau 2000ms (dùng `try { ... } finally { vi.useRealTimers(); }`).
  2. Thêm test bấm deck B khi deck A đang `"Đã sao chép"` → deck A reset ngay, chỉ deck B ở trạng thái `"Đã sao chép"`.
  3. Thêm test hub mode (`<VocabHubRoute />`): ẩn nút trên deck `classId: null`, chỉ hiện trên deck có `classId` khi đổi source filter sang `"all"` / `"all-classes"` / `"class:cl-1"`.
  4. Thêm test lỗi clipboard (thiếu `navigator.clipboard` hoặc `writeText` reject): không bật `"Đã sao chép"` (và xoá trạng thái đã copy trước đó nếu có), hiển thị toast lỗi.
  5. Thêm test unmount khi timer đang chạy và test xoá deck đang `"Đã sao chép"`.
- **Success criteria:** Các test mới thất bại vì nút `vocab-copy-link-deck-*` chưa tồn tại.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-hub.test.tsx` exits non-zero on the newly added assertions.

### Task 2.2 — Green phase: cập nhật `apps/web/src/components/vocab/vocab-deck-list.tsx`
- **Goal:** Cài đặt nút `"Sao chép link"` trên `DeckListRow` và quản lý trạng thái copy tập trung tại `VocabDeckList`.
- **Target files and symbols:** `apps/web/src/components/vocab/vocab-deck-list.tsx` (`DeckListRow`, `VocabDeckList`, `COPY_FEEDBACK_DURATION_MS`).
- **Steps:**
  1. Import `Check, Link2` từ `"lucide-react"`, bổ sung `useEffect, useRef` từ `"react"`, import `buildStudentVocabDeckUrl` từ `"@/lib/student-portal-url"`, khai báo `const COPY_FEEDBACK_DURATION_MS = 2000;`.
  2. Trong `DeckListRow`, nhận props `copied: boolean` và `onCopyLink?: (deck: { id: string; title: string }) => void`; thêm `max-w-full` vào `<div className="min-w-0 max-w-full">` bên trái để chống tràn ở 320px.
  3. Khi `onCopyLink && typeof deck.classId === "string" && deck.classId.trim().length > 0`, render nút đầu tiên trong cụm nút hành động:
     `<Button type="button" size="sm" variant="secondary" data-testid={\`vocab-copy-link-deck-\${deck.id}\`} aria-label={copied ? \`Đã sao chép link bộ từ \${deck.title}\` : \`Sao chép link bộ từ \${deck.title}\`} onClick={() => onCopyLink({ id: deck.id, title: deck.title })}>` kèm `<Check>`/`<Link2>` (`aria-hidden="true" className="size-3.5"`) và text `"Đã sao chép"` / `"Sao chép link"`.
  4. Trong `VocabDeckList`, thêm `copiedDeckId`, `copyLiveStatus`, `copyResetTimerRef`, `copySeqRef`, `mountedRef` cùng cleanup khi unmount.
  5. Triển khai `handleCopyDeckLink` gọi `buildStudentVocabDeckUrl(deck.id)`, kiểm tra `navigator.clipboard?.writeText`, gọi `await clipboard.writeText(url)` giữ nguyên receiver `clipboard`, kiểm tra `mountedRef.current && seq === copySeqRef.current`, cập nhật `copiedDeckId`, `copyLiveStatus`, `toast.success`, đặt timer 2000ms reset state; khi lỗi/bị chặn gọi `clearCopyFeedback()` và `toast.error("Trình duyệt không cho phép sao chép tự động.")`.
  6. Trong `handleDeleteConfirm`, nếu `deletingDeck.id === copiedDeckId` và kết quả `refreshed` hoặc `committed`, gọi `clearCopyFeedback()`.
  7. Render một `<div aria-live="polite" className="sr-only" data-testid="vocab-copy-live-status">{copyLiveStatus}</div>` duy nhất trong `VocabDeckList`.
- **Success criteria:** Toàn bộ test trong `student-portal-url.test.ts`, `vocab-hub.test.tsx`, và `vocab-library-dialog.test.tsx` pass.
- **Verify:** `pnpm --filter web exec vitest run src/lib/student-portal-url.test.ts src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-library-dialog.test.tsx` exits 0 with all tests passing.

## Verification
- `pnpm --filter web exec vitest run src/lib/student-portal-url.test.ts src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-library-dialog.test.tsx` exits 0.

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
