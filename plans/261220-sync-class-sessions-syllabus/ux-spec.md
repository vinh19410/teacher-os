# Đặc tả UX/UI — Đồng bộ buổi học thực tế theo giáo trình mới trên lớp đang học dở

> **Worktree tham chiếu:** `/data/projects/teacher-os-feat-sync-class-sessions-syllabus`  
> **Nhánh:** `feat/sync-class-sessions-syllabus`  
> **Phạm vi file:** Chỉ sở hữu tài liệu đặc tả này (`plans/261220-sync-class-sessions-syllabus/ux-spec.md`). Không chỉnh sửa mã nguồn, không chạy `pnpm install`/`pnpm test`, không commit git.  
> **Bảo mật & dữ liệu mẫu:** Toàn bộ ví dụ trong tài liệu là dữ liệu giả lập (VD: `cl-demo-01`, `IELTS Writing 6.5 (Lớp mẫu)`, `Thứ Ba, 12/01/2027`). Không chứa UUID lớp thật, email, số điện thoại hay PII.  
> **Nguồn tham chiếu đã đối chiếu:**
> - Design System & Rules: `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/web-kit/{button,field}.tsx`, `apps/web/src/components/ui/{modal,badge,alert}.tsx`
> - Màn hình & Modal hiện hữu: `apps/web/src/routes/_auth/classes/$classId.tsx`, `apps/web/src/components/class-detail/{curriculum-management-section,class-sessions-manage-modal,class-sessions-section}.tsx`, `apps/web/src/components/modals/{sync-curriculum-modal,import-syllabus-modal,kernel-submit-notice}.tsx`, `apps/web/src/components/syllabus/{template-picker,lesson-status}.tsx`
> - Data, Contract & Auth: `apps/web/src/lib/{use-kernel-form-submit,class-sessions,class-card-stats}.ts`, `apps/web/src/lib/repos/{syllabus,use-syllabus}.ts`, `packages/api/src/contracts.ts`, `packages/auth/src/role.ts`, `apps/server/src/routes/syllabus.ts`
> - Test hiện hành ghim hành vi `#700`: `apps/web/src/components/modals/sync-curriculum-modal.test.tsx`, `apps/web/src/routes/_auth/classes/$classId.test.tsx`, `apps/e2e/specs/class-sync-curriculum.spec.ts`

---

## Phần 0 — Tổng quan nghiệp vụ, Kiến trúc luồng & Ràng buộc Zero-Regression (`#700`)

### 0.1. Bối cảnh & 2 tình huống sử dụng chính

Hiện tại tính năng đồng bộ giáo trình (`#700`, `POST /api/classes/:id/curriculum/sync`) chỉ cập nhật cây module/bài học trong bản sao giáo trình của lớp (`syllabus`), giữ nguyên số buổi `sessionsTotal` và toàn bộ lịch buổi học thực tế (`lesson`, `session_package`) khi lớp đã phát sinh buổi học (`apps/server/src/routes/syllabus.ts`, `sync-curriculum-modal.tsx`). Hệ quả: khi lớp đang học dở đổi giáo trình hoặc số bài thay đổi (VD: 24 buổi → 18 bài, hoặc các buổi đã qua ngày chưa được đánh dấu **Đã học**), lịch dạy, gói buổi học viên và tiến độ `syllabus_lesson.status` bị lệch nhau.

Đặc tả này thiết kế **2 luồng vào thống nhất** dùng chung một màn hình **Xem trước & Xác nhận (Preview & Confirm)** trước khi ghi dữ liệu:

| Tình huống | Mô tả nghiệp vụ | Điểm vào | Modal sử dụng |
| :--- | :--- | :--- | :--- |
| **Tình huống 1 — Đồng bộ buổi học theo giáo trình hiện tại** | Lớp đã gắn bản sao giáo trình (`sy !== null`), kể cả khi `syncState.kind === "synced"`, nhưng số buổi thực tế / `sessionsTotal` lệch số bài giáo trình, còn buổi đã qua ngày `upcoming`, hoặc `syllabus_lesson.status` chưa khớp số buổi đã học. | 1) Tab **Giáo trình** (`CurriculumManagementSection`)<br>2) Modal **Quản lý buổi của lớp** (`ClassSessionsManageModal`) | `<SyncClassSessionsModal />` (mở thẳng vào màn Preview & Confirm, dùng chung `<SessionSyncPreviewPanel />`) |
| **Tình huống 2 — Đồng bộ từ template gốc hoặc đổi template khác** | Giáo viên muốn đồng bộ lại từ template gốc (`out-of-sync` / `synced`) hoặc đổi sang template khác (**kể cả khi template gốc vẫn còn tồn tại**), kèm tùy chọn đồng bộ luôn lịch buổi học & gói buổi của lớp và tự đánh dấu **Đã học** các buổi đã qua ngày. | 1) Nút **Đồng bộ lại** / **Đổi template** / **Đồng bộ từ template khác** ở Tab **Giáo trình**<br>2) Banner trong `ClassSessionsManageModal` | `<SyncCurriculumModal />` (Bước 1: chọn nguồn + 2 tùy chọn; nếu bật đồng bộ buổi học → Bước 2 dùng chung `<SessionSyncPreviewPanel />`) |

### 0.2. Sơ đồ User Flow tổng thể

```text
[Tình huống 1: Lớp lệch buổi thực tế]             [Tình huống 2: Đồng bộ / đổi template]
  Tab Giáo trình          Modal Quản lý buổi         Tab Giáo trình / Banner Quản lý buổi
  (banner lệch buổi)      (banner lệch buổi)         ("Đồng bộ lại" | "Đổi template" |
         │                        │                   "Đồng bộ từ template khác")
         └───────────┬────────────┘                                  │
                     ▼                                               ▼
       <SyncClassSessionsModal />                         <SyncCurriculumModal />
       (mở thẳng Preview & Confirm)                       Bước 1: Chọn template nguồn
                     │                                    + [ ] Đồng bộ luôn lịch buổi học
                     │                                          & gói buổi của lớp (mặc định TẮT)
                     │                                    + [x] Tự đánh dấu 'Đã học' các buổi
                     │                                          đã qua ngày (mặc định BẬT khi trên BẬT)
                     │                                               │
                     │                              ┌────────────────┴────────────────┐
                     │                              │ Checkbox 1 TẮT                  │ Checkbox 1 BẬT
                     │                              ▼                                 ▼
                     │                    Ghi 1 bước như #700                 Bấm "Xem trước thay đổi"
                     │                    (payload {} / {templateId})                 │
                     └──────────────────────────────┬─────────────────────────────────┘
                                                    ▼
                                    Gọi Preview API (dry-run → trả syncHash)
                                    (AbortController + sequence guard khi toggle)
                                                    │
                                ┌───────────────────┼───────────────────┐
                                ▼                   ▼                   ▼
                         Loading / Lỗi      No-op / Bị chặn        Preview hợp lệ
                         preview + thử lại  (disable Xác nhận)     (<SessionSyncPreviewPanel />)
                                                                        │
                                                       Xem Trước → Sau, danh sách ngày thu gọn (6 ngày),
                                                       lưu ý hóa đơn, cảnh báo Zoom (có thể toggle
                                                       Checkbox 2 để re-preview tại chỗ)
                                                                        │
                                                             Bấm nút Xác nhận đồng bộ
                                                             (gửi kèm syncHash + options)
                                                                        │
                                               ┌────────────────────────┼────────────────────────┐
                                               ▼                        ▼                        ▼
                                      definite-failure    committed / outcome-unknown       refreshed
                                      - Giữ modal & dữ    - Giữ modal, submitBlocked=true   - toast.success(...)
                                        liệu đã chọn      - Hiện <KernelSubmitNotice />     - Đóng modal con
                                      - Lỗi role="alert"  - SYNC_HASH_CONFLICT: nút         - Cha giữ nguyên
                                      - Mở khóa sửa/tải     "Tải lại xem trước"               với dữ liệu mới
                                        lại xem trước     - Chỉ đóng/toast đúng quy tắc
                                                            sau reconcile() thành công
```

### 0.3. Ràng buộc Zero-Regression bắt buộc (`#700`)

Đối chiếu trực tiếp từ `apps/web/src/routes/_auth/classes/$classId.test.tsx:1423-1985`, `apps/web/src/components/modals/sync-curriculum-modal.test.tsx:144-169` và `apps/e2e/specs/class-sync-curriculum.spec.ts:131-341`:

1. **Giữ nguyên trạng thái `synced` khi KHÔNG lệch buổi thực tế:**
   - Khi `syncState.kind === "synced"` và lớp không có lệch buổi học thực tế (`hasSessionDrift === false`, bao gồm lớp `0 HV` chưa phát sinh buổi thật nhưng `cls.sessionsTotal === sy.totalLessons`):
     - Tab **Giáo trình** giữ nguyên dòng `"Đã đồng bộ với template gốc"` và nút `"Đồng bộ lại"` (`exact: true`) ở trạng thái `disabled`.
     - Trong `ClassSessionsManageModal`, **tuyệt đối không** render `data-testid="manage-modal-sync-banner"`.
2. **Bảo toàn hợp đồng mặc định của `SyncCurriculumModal`:**
   - Khi mở qua nút `"Đồng bộ lại"` (template gốc vẫn còn): giữ nguyên tiêu đề `"Đồng bộ lại giáo trình?"`, nhãn nút submit `"Đồng bộ lại"`.
   - Khi template gốc đã bị xóa (`isMissingSource === true`): giữ nguyên tiêu đề `"Đồng bộ giáo trình từ template khác"`, nhãn nút submit `"Đồng bộ giáo trình"`.
   - Checkbox `"Đồng bộ luôn lịch buổi học & gói buổi của lớp"` **mặc định TẮT (`false`)** để mọi lần đồng bộ giáo trình thông thường không bất ngờ thay đổi lịch điểm danh/gói buổi và vẫn phát payload `{}` hoặc `{ templateId }` tương thích ngược 100% với `#700` (`sync-curriculum-modal.test.tsx:144-169`).
3. **Tách bạch banner lệch template vs banner lệch buổi học thực tế:**
   - Giữ nguyên `data-testid="manage-modal-sync-banner"` **chỉ** cho `syncState.kind === "out-of-sync" || syncState.kind === "missing-source-template"`.
   - Banner lệch buổi học thực tế dùng `data-testid` riêng: `curriculum-session-sync-banner` (Tab **Giáo trình**) và `manage-modal-session-sync-banner` (Modal **Quản lý buổi**).
4. **Không bắn banner giả trên lớp chưa có buổi học thực tế:**
   - Trong `apps/e2e/specs/class-sync-curriculum.spec.ts:135-155`, giáo viên đánh dấu `syllabus_lesson.status = "done"` trên lớp chưa có buổi thực tế rồi kiểm tra trạng thái `"Đã đồng bộ với template gốc"` và không hiện banner.
   - Vì vậy `pastUpcomingCount` và `lessonStatusMismatch` **chỉ tính khi `hasRealSessions === true`**. Khi `hasRealSessions === false`, banner lệch buổi học chỉ bật nếu `cls.sessionsTotal !== sy.totalLessons`.

---

## Phần 1 — Thiết kế chi tiết Điểm vào cho cả 2 Tình huống

### 1.1. Tình huống 1 — Nhận diện lệch buổi học thực tế & Banner CTA `"Đồng bộ buổi học theo giáo trình"`

#### Quy tắc nhận diện phía client (`SessionSyncDriftSummary`)

Điều kiện tiên quyết để xét lệch: `sy !== null` (lớp đã gắn bản sao giáo trình). Ngày hiện tại tính theo giờ Việt Nam qua `todayISOVietnam()`.

| Phân loại lớp | Điều kiện nhận diện | Hành vi trên banner Tình huống 1 | Hành vi trên `SyncCurriculumModal` (Tình huống 2) |
| :--- | :--- | :--- | :--- |
| **Chế độ thủ công (`manual`)** | `cls.schedulingMode === "manual" \|\| classSessions.length > 0` | Không hiện banner đồng bộ tự động có CTA lỗi. Nếu `cls.sessionsTotal !== sy.totalLessons`, chỉ hiện ghi chú `text-muted-foreground text-xs` read-only: `"Lớp đang dùng lịch thủ công nên không tự đồng bộ buổi học theo giáo trình."` | Checkbox 1 `disabled`, luôn `false`, kèm lý do bên dưới (xem Mục 1.2). |
| **Lịch `legacy` / thiếu lịch hợp lệ** | Có dòng `lesson.date == null`, hoặc `parseStoredSchedule(cls.schedule) === null`, hoặc `parseStartDateStrict(cls.startDate) === null` | Không hiện banner CTA tự động. Nếu `cls.sessionsTotal !== sy.totalLessons`, hiện ghi chú muted: `"Lịch học dạng cũ hoặc chưa đủ ngày khai giảng/khung giờ nên không thể tự đồng bộ buổi học."` | Checkbox 1 `disabled`, luôn `false`, kèm lý do bên dưới. |
| **Lớp `auto` hợp lệ (`v2` dated hoặc chưa có buổi)** | Không thuộc 2 trường hợp trên | Tính 3 tín hiệu lệch bên dưới; hiện banner khi `hasSessionDrift === true`. | Checkbox 1 khả dụng (nếu đủ quyền và lớp không tạm dừng). |

Ba tín hiệu lệch cho lớp `auto` hợp lệ:

1. **`countMismatch`:**
   - Khi `hasRealSessions === true`: `teachingSessionsCount !== sy.totalLessons || cls.sessionsTotal !== sy.totalLessons`.
   - Khi `hasRealSessions === false`: `cls.sessionsTotal !== sy.totalLessons`.
   - *(Quy tắc đếm `teachingSessionsCount`: loại trừ bucket `holiday` và bucket toàn bộ học viên đều `absent + excused_shift`, khớp hoàn toàn `isNonTeachingBucket` trong `apps/web/src/lib/class-sessions.ts`.)*
2. **`pastUpcomingCount` (chỉ khi `hasRealSessions === true`):**
   - Đếm số buổi dạy hợp lệ (`index > 0`, không phải `holiday` / toàn bộ `excused_shift` / `cancelled`) có `dateISO < todayVN` (từ hôm qua trở về trước) nhưng vẫn còn dòng `lesson.status === "upcoming"`.
3. **`lessonStatusMismatch` (chỉ khi `hasRealSessions === true`):**
   - Đếm `completedSessionsCount` (số buổi dạy hợp lệ đã `completed`, không tính buổi `upcoming` quá khứ chưa đánh dấu) và `syllabusDoneCount` (số bài `status === "done"` trong `sy.modules`).
   - Lệch khi `completedSessionsCount !== syllabusDoneCount`, hoặc thứ tự bài `done` trên giáo trình không khớp tiền tố các buổi đã hoàn thành (VD: có bài `done` nằm sau bài `upcoming` trong khi buổi thực tế đánh dấu tuần tự).

`hasSessionDrift = countMismatch || pastUpcomingCount > 0 || lessonStatusMismatch`.

> **Lưu ý nhất quán nhãn trạng thái:** Trong `apps/web/src/components/syllabus/lesson-status.tsx`, badge trên cây giáo trình hiện dùng nhãn `"Đã dạy"` cho `status === "done"`, `"Đang học"` cho `"current"`, `"Sắp tới"` cho `"upcoming"`. Trên luồng đồng bộ buổi học thực tế, giữ cách gọi `"Đã học"` cho buổi học thực tế (khớp bảng thuật ngữ giáo viên & buổi điểm danh) và ghi rõ `"Đã dạy"` khi nhắc trực tiếp badge bài trong giáo trình để không gây nhầm lẫn.

---

#### Điểm vào 1A — Tab Giáo trình (`apps/web/src/components/class-detail/curriculum-management-section.tsx`)

**Props đề xuất bổ sung (tất cả optional trừ khi cần thiết, không phá callsite cũ):**
- `sessionDrift?: SessionSyncDriftSummary` (tính từ `cls`, `lessons`, `classSessions`, `sy` bằng helper dùng chung giữa Tab **Giáo trình** và `ClassSessionsManageModal`).
- `isPaused?: boolean` (truyền từ `cls.status === "paused"`).
- `canSyncSessions?: boolean` (truyền từ `canManageClassStatus(data.viewer?.role ?? "teacher")`, khớp `packages/auth/src/role.ts`).
- `isManual?: boolean`, `isLegacySchedule?: boolean`.
- `lessons?: ClassSessionLesson[]`, `classSessions?: ClassSessionItem[]` (dùng khi tính drift nếu route không truyền sẵn `sessionDrift`).

**Bố cục hàng đầu (giữ nguyên nhận diện `#700`, thêm nút `"Đổi template"` để hỗ trợ đổi template kể cả khi `synced`):**
- Trái: Tên giáo trình (`font-semibold text-sm`), metadata (`level · skills · X buổi`, `tabular-nums`), dòng trạng thái đồng bộ với template gốc (`bg-[var(--success)]` / `bg-[var(--warn)]`).
- Phải (`flex flex-wrap items-center gap-2 sm:shrink-0`):
  - Khi `syncState.kind === "missing-source-template"`:
    - `[Đồng bộ từ template khác]` (`variant="outline" size="sm"`)
    - `[Gỡ giáo trình]` (`variant="secondary" size="sm"`)
  - Khi `syncState.kind === "synced" || syncState.kind === "out-of-sync"`:
    - `[Đồng bộ lại]` (`variant="outline" size="sm"`, **giữ `disabled={busy || syncState.kind === "synced"}`** để bảo toàn `#700`)
    - **`[Đổi template]`** (`variant="outline" size="sm"`, bật khi `!busy && templates.length > 0`, mở `SyncCurriculumModal` với `initialSourceMode="replace"` — giải quyết trực diện Tình huống 2 ngay cả khi template gốc vẫn còn và đang `synced`)
    - `[Gỡ giáo trình]` (`variant="secondary" size="sm"`)

**Banner nhắc nhẹ lệch buổi học (`data-testid="curriculum-session-sync-banner"`):**
- Đặt ngay bên dưới hàng đầu (`mt-3`), chỉ render khi `sy !== null && hasSessionDrift === true` và lớp không thuộc `manual`/`legacy`.
- Class khung:
  `mt-3 flex flex-col gap-2.5 rounded-md border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-3`
- Cấu trúc nội dung:
  - Chấm trạng thái: `<span aria-hidden="true" className="mt-1 size-2 shrink-0 rounded-full bg-[var(--warn)] sm:mt-0" />`
  - Văn bản tóm tắt (`text-xs leading-relaxed tabular-nums min-w-0 flex-1 break-words`): ghép đúng các tín hiệu đang lệch bằng dấu `" · "`:
    - `countMismatch`: `` `Lịch buổi học thực tế (${currentCount} buổi) chưa khớp giáo trình (${sy.totalLessons} bài)` `` *(nếu `hasRealSessions === false`, đổi thành `` `Số buổi dự kiến (${cls.sessionsTotal} buổi) chưa khớp giáo trình (${sy.totalLessons} bài)` ``)*
    - `pastUpcomingCount > 0`: `` `${pastUpcomingCount} buổi đã qua ngày chưa đánh dấu Đã học` ``
    - `lessonStatusMismatch`: `"Tiến độ bài giáo trình chưa khớp số buổi đã học"`
  - CTA: `<Button variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-center sm:shrink-0 sm:whitespace-nowrap" disabled={busy || isPaused || !canSyncSessions} onClick={() => setSyncSessionsOpen(true)}>Đồng bộ buổi học theo giáo trình</Button>`
  - Dòng lý do khi CTA bị khóa (`text-muted-foreground text-xs`, liên kết `aria-describedby` vào nút):
    - Lớp tạm dừng (`isPaused`): `"Lớp đang tạm dừng — mở lại lớp để đồng bộ buổi học."`
    - Thiếu quyền (`!canSyncSessions`): `"Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học."`

**Wireframe ASCII — Tab Giáo trình**

```text
Trường hợp A: Template gốc vẫn synced NHƯNG lịch buổi học thực tế đang lệch
+------------------------------------------------------------------------------+
| IELTS Writing 6.5 (Giáo trình mẫu)      [Đồng bộ lại*] [Đổi template] [Gỡ]  |
| Band 6.5 · Writing · 18 buổi                                                 |
| ● Đã đồng bộ với template gốc                 (*disabled khi synced — #700)  |
|                                                                              |
| +--------------------------------------------------------------------------+ |
| | ● Lịch buổi học thực tế (24 buổi) chưa khớp giáo trình (18 bài) · 3 buổi | |
| |   đã qua ngày chưa đánh dấu Đã học.                                      | |
| |                                    [ Đồng bộ buổi học theo giáo trình ]  | |
| +--------------------------------------------------------------------------+ |
+------------------------------------------------------------------------------+

Trường hợp B: Template gốc out-of-sync VÀ buổi học thực tế đang lệch
+------------------------------------------------------------------------------+
| IELTS Writing 6.5 (Giáo trình mẫu)      [Đồng bộ lại] [Đổi template] [Gỡ]   |
| Band 6.5 · Writing · 18 buổi                                                 |
| ● Có thay đổi so với template gốc                                            |
|                                                                              |
| +--------------------------------------------------------------------------+ |
| | ● Lịch buổi học thực tế (24 buổi) chưa khớp giáo trình (18 bài) · Tiến   | |
| |   độ bài giáo trình chưa khớp số buổi đã học.                            | |
| |                                    [ Đồng bộ buổi học theo giáo trình ]  | |
| +--------------------------------------------------------------------------+ |
+------------------------------------------------------------------------------+
```

---

#### Điểm vào 1B — Modal Quản lý buổi của lớp (`apps/web/src/components/class-detail/class-sessions-manage-modal.tsx`)

**Quy tắc phối hợp 2 banner trong `ClassSessionsManageModal`:**
- **Banner 1 (giữ nguyên `#700`):** `data-testid="manage-modal-sync-banner"` — chỉ hiển thị khi `syncState.kind === "out-of-sync" || syncState.kind === "missing-source-template"`. Nút `"Đồng bộ lại"` hoặc `"Đồng bộ từ template khác"` mở `<SyncCurriculumModal />` (nơi giáo viên có thể đồng thời tick đồng bộ luôn lịch buổi học).
- **Banner 2 (mới):** `data-testid="manage-modal-session-sync-banner"` — chỉ hiển thị khi `hasSessionDrift === true` và lớp không thuộc `manual`/`legacy`:
  - **Khi `syncState.kind === "synced"` và `hasSessionDrift === true`:** hiển thị nổi bật với tone cảnh báo nhẹ (`border-warn/40 bg-warn-soft`, chấm `bg-[var(--warn)]`), CTA `"Đồng bộ buổi học theo giáo trình"` mở `<SyncClassSessionsModal />` (sibling dialog).
  - **Khi `syncState.kind === "out-of-sync" | "missing-source-template"` VÀ `hasSessionDrift === true`:** tránh đặt 2 banner vàng chọi nhau trên mobile `320px`. Banner 1 giữ tone hiện tại ở trên cùng; Banner 2 chuyển sang tone **trung tính** (`border-border bg-muted/50`, chấm `bg-muted-foreground`) ngay bên dưới, kèm gợi ý ngắn nếu giáo viên chỉ muốn khớp buổi học theo giáo trình hiện tại của lớp mà chưa cập nhật từ template gốc.

**Wireframe ASCII — `ClassSessionsManageModal` (chỉ có lệch buổi học, `synced`)**

```text
+-------------------------------------------------------------------+
| Quản lý buổi của lớp                                           ✕  |
+-------------------------------------------------------------------+
| +---------------------------------------------------------------+ |
| | ● Lịch buổi học thực tế (24 buổi) chưa khớp giáo trình        | |
| |   (18 bài) · 3 buổi đã qua ngày chưa đánh dấu Đã học.         | |
| |                         [ Đồng bộ buổi học theo giáo trình ]  | |
| +---------------------------------------------------------------+ |
| Thứ tự buổi quyết định chủ đề hiển thị trên lịch lớp.             |
| [ ... cây module & bài học cuộn dọc ... ]                         |
| ----------------------------------------------------------------- |
|                                                  [ + Thêm module ]|
+-------------------------------------------------------------------+
   (Sibling dialog mở đè khi bấm CTA: <SyncClassSessionsModal />)
```

**Wireframe ASCII — `ClassSessionsManageModal` (vừa lệch template vừa lệch buổi học)**

```text
+-------------------------------------------------------------------+
| Quản lý buổi của lớp                                           ✕  |
+-------------------------------------------------------------------+
| +---------------------------------------------------------------+ |
| | ● Template gốc "Template Gốc Mẫu" đã có thay đổi so với giáo  | |  ← manage-modal-sync-banner
| |   trình của lớp.                              [ Đồng bộ lại ] | |    (vàng nhẹ, #700)
| +---------------------------------------------------------------+ |
| +---------------------------------------------------------------+ |
| | ● Buổi học thực tế đang lệch giáo trình hiện tại (24 buổi /   | |  ← manage-modal-session-sync-banner
| |   18 bài). Chỉ muốn khớp lịch?                                | |    (trung tính, tránh 2 banner vàng)
| |                         [ Đồng bộ buổi học theo giáo trình ]  | |
| +---------------------------------------------------------------+ |
| Thứ tự buổi quyết định chủ đề hiển thị trên lịch lớp.             |
+-------------------------------------------------------------------+
```

> **Lưu ý bố cục modal cha:** `ClassSessionsManageModal` hiện chưa bật `scrollableBody` trên `<Modal>` (xem Phần 5 về phép tính `320px`). Khuyến nghị truyền thêm `scrollableBody` cho `<Modal title="Quản lý buổi của lớp">` để header/footer ổn định trên mobile thấp, **hoặc** tối thiểu bắt buộc áp dụng `whitespace-normal` + `flex-wrap` trên cả 2 banner và nút CTA để không tràn ngang ở `320px`.

---

### 1.2. Tình huống 2 — Nâng cấp `SyncCurriculumModal` (đồng bộ gốc / đổi template khác + 2 tùy chọn buổi học)

**Props đề xuất bổ sung vào `SyncCurriculumModal` (`apps/web/src/components/modals/sync-curriculum-modal.tsx`):**
- `initialSourceMode?: "source" | "replace"` (mặc định `"source"` khi mở từ `"Đồng bộ lại"`; `"replace"` khi mở từ `"Đổi template"` hoặc khi `isMissingSource`).
- `hasSessionDrift?: boolean` (để hiển thị dòng khuyến nghị ngữ cảnh chính xác).
- `isPaused?: boolean`, `canSyncSessions?: boolean`, `isManual?: boolean`, `isLegacySchedule?: boolean`.
- `currentSessionsTotal?: number` (fallback `cls?.sessionsTotal`).

#### Chế độ chọn template nguồn

| Trạng thái `syncState.kind` | Mở từ nút | `sourceMode` mặc định | Tiêu đề Modal (Bước 1) | Điều khiển chuyển nguồn |
| :--- | :--- | :--- | :--- | :--- |
| `"synced"` / `"out-of-sync"` | **Đồng bộ lại** | `"source"` | `"Đồng bộ lại giáo trình?"` *(giữ nguyên `#700`)* | Khi `templates.length > 1`, hiển thị `fieldset` radio gọn hoặc nút ghost/link `"Đổi sang template khác"` dưới đoạn mô tả nguồn. |
| `"synced"` / `"out-of-sync"` | **Đổi template** | `"replace"` | `"Đổi giáo trình từ template khác"` | Hiển thị `<TemplatePicker />` (đánh dấu hậu tố `" (Template gốc)"` cho template đang liên kết; khi mở lần đầu chọn sẵn template đầu tiên khác template gốc nếu có). Có nút link quay lại `"Dùng template gốc"` nếu muốn đổi ý. |
| `"missing-source-template"` | **Đồng bộ từ template khác** | `"replace"` *(khóa)* | `"Đồng bộ giáo trình từ template khác"` *(giữ nguyên `#700`)* | Chỉ hiển thị `<TemplatePicker />` như hiện tại. |

> **Trường hợp biên:** Nếu lớp chỉ còn đúng 1 template trong org (chính là template gốc) và mở qua `"Đổi template"`, `<TemplatePicker />` vẫn hiển thị template đó kèm ghi chú muted: `"Chưa có template khác trong hệ thống — bạn vẫn có thể đồng bộ lại từ template gốc hoặc tạo template mới ở trang Giáo trình."`

#### 2 tùy chọn đồng bộ buổi học (bọc trong `<fieldset>` riêng)

Container: `rounded-lg border border-border bg-muted/30 p-3.5 space-y-2.5` với `<legend className="px-1 font-medium text-foreground text-xs">Tùy chọn lịch buổi học</legend>`.

| Tùy chọn | State | Mặc định | Điều kiện hiển thị & Disable | Nội dung giải thích (`help` / `aria-describedby`) |
| :--- | :--- | :--- | :--- | :--- |
| **Checkbox 1:** `"Đồng bộ luôn lịch buổi học & gói buổi của lớp"` | `syncSessions` | **`false` (TẮT)** — giữ tương thích ngược `#700` và payload `{}` / `{ templateId }` | Luôn hiển thị ở Bước 1. `disabled` (và ép `false`) khi: `!canSyncSessions`, `isPaused`, `isManual`, hoặc `isLegacySchedule`. | - **Khi khả dụng & có lệch** (`targetTotalLessons !== cls.sessionsTotal \|\| hasSessionDrift`): hiện dòng nhấn nhẹ `text-xs text-muted-foreground` (cụm `"Khuyến nghị bật:"` dùng `font-medium text-foreground`): `` `Khuyến nghị bật: template đích có ${targetTotalLessons} bài (lớp đang có ${cls.sessionsTotal} buổi). Bạn sẽ xem trước mọi thay đổi trước khi áp dụng.` ``<br>- **Khi khả dụng & không lệch:** `"Cập nhật lịch buổi học và tổng gói buổi học viên theo đúng số bài của giáo trình (có bước xem trước)."`<br>- **Khi bị khóa:** hiện đúng 1 lý do cụ thể (`isPaused` / `!canSyncSessions` / `isManual` / `isLegacySchedule`) — xem Mục 3.1. |
| **Checkbox 2:** `"Tự đánh dấu 'Đã học' các buổi đã qua ngày"` | `markPastSessionsDone` | **`true` (BẬT)** mỗi khi Checkbox 1 chuyển `false → true` | **Chỉ hiển thị khi `syncSessions === true`**, lồng thụt lề (`ml-6 border-border border-l-2 pl-3 pt-0.5`). | `"Các buổi từ hôm qua trở về trước đang ở trạng thái Sắp tới sẽ chuyển thành Đã học để giữ lịch sử dạy và khớp tiến độ giáo trình."` |

*(Dùng `<input type="checkbox">` native kèm `<label>` đồng bộ pattern `enroll-student-modal.tsx` & `add-student-modal.tsx`, nhưng dùng `border-input` thay `border-border` và `size-4 shrink-0 accent-primary` để đạt tương phản ranh giới ≥ 3:1 theo `DESIGN.md` WCAG 1.4.11.)*

#### Hành vi Footer Bước 1
- Khi `syncSessions === false`:
  - `[Hủy]` (`variant="secondary" size="sm"`)
  - `[Đồng bộ lại]` hoặc `[Đồng bộ giáo trình]` (`type="submit" variant="primary" size="sm"`) → gửi trực tiếp `POST /api/classes/:id/curriculum/sync` như `#700`.
- Khi `syncSessions === true`:
  - `[Hủy]` (`variant="secondary" size="sm"`)
  - **`[Xem trước thay đổi]`** (`type="button" variant="primary" size="sm"`) → chuyển sang Bước 2 (Preview & Confirm), mở rộng modal lên `size="lg"`, gọi Preview API (không ghi dữ liệu!).
  - Nút `"Xem trước thay đổi"` bị `disabled` khi `saving || submitBlocked || (isReplaceMode && templates.length === 0) || !syncSessionsAllowed`.

**Wireframe ASCII — `SyncCurriculumModal` Bước 1**

```text
Trường hợp 1: Mặc định (Checkbox 1 TẮT — tương thích ngược #700)
+-----------------------------------------------------------+
| Đồng bộ lại giáo trình?                                ✕  |
+-----------------------------------------------------------+
| Lớp "IELTS Writing 6.5 (Lớp mẫu)" sẽ đồng bộ lại theo     |
| template "Template Gốc Mẫu" (24 buổi → 18 buổi).          |
| [Đổi sang template khác]                                  |
|                                                           |
| • Toàn bộ module, bài học, mục tiêu và tài liệu...        |
| • Tiến độ bài học (Đã học / Đang học / Sắp tới) giữ...    |
| • Lưu ý: Lớp đã có lịch buổi học thực tế (24 buổi)...     |
|                                                           |
| +-- Tùy chọn lịch buổi học -----------------------------+ |
| | [ ] Đồng bộ luôn lịch buổi học & gói buổi của lớp     | |
| |     Khuyến nghị bật: template đích có 18 bài (lớp     | |
| |     đang có 24 buổi). Bạn sẽ xem trước mọi thay đổi   | |
| |     trước khi áp dụng.                                | |
| +-------------------------------------------------------+ |
+-----------------------------------------------------------+
|                                    [ Hủy ] [ Đồng bộ lại ]|
+-----------------------------------------------------------+

Trường hợp 2: Bật Checkbox 1 (tự mở Checkbox 2 mặc định BẬT)
+-----------------------------------------------------------+
| Đổi giáo trình từ template khác                        ✕  |
+-----------------------------------------------------------+
| Mẫu giáo trình                                            |
| [ IELTS Writing Cấp tốc · 18 buổi                     v ] |
| [Dùng lại template gốc]                                   |
|                                                           |
| +-- Tùy chọn lịch buổi học -----------------------------+ |
| | [x] Đồng bộ luôn lịch buổi học & gói buổi của lớp     | |
| |  | [x] Tự đánh dấu 'Đã học' các buổi đã qua ngày      | |
| |  |     Các buổi từ hôm qua trở về trước đang ở trạng  | |
| |  |     thái Sắp tới sẽ chuyển thành Đã học để giữ     | |
| |  |     lịch sử dạy và khớp tiến độ giáo trình.        | |
| +-------------------------------------------------------+ |
+-----------------------------------------------------------+
|                             [ Hủy ] [ Xem trước thay đổi ]|
+-----------------------------------------------------------+
```

> **Lưu ý khi chuyển `sourceMode` hoặc chọn `templateId` khác:** Mọi `error` tạm thời và bản preview cũ (`syncHash` cũ) phải bị xóa sạch; riêng `notice` (`submitBlocked`) từ `useKernelFormSubmit` **tuyệt đối không xóa** cho tới khi `reconcile()` thành công.

---

## Phần 2 — Thiết kế màn hình Xem trước & Xác nhận (`<SessionSyncPreviewPanel />`)

Dùng chung một component `<SessionSyncPreviewPanel />` cho:
- **Tình huống 1:** `<SyncClassSessionsModal />` (`size="lg"`, `scrollableBody={true}`, tiêu đề: `"Đồng bộ buổi học theo giáo trình"`).
- **Tình huống 2:** Bước 2 bên trong `<SyncCurriculumModal />` (tự chuyển từ `size="md"` sang `size="lg"`, `scrollableBody={true}`, tiêu đề: `"Xem trước đồng bộ giáo trình & buổi học"`).

### 2.1. Wireframe ASCII — Màn hình Preview & Confirm đầy đủ

```text
+----------------------------------------------------------------------+
| Xem trước đồng bộ giáo trình & buổi học                           ✕  |
| Kiểm tra các thay đổi Trước → Sau trước khi áp dụng cho lớp.         |
+----------------------------------------------------------------------+
| Nguồn áp dụng: Template "IELTS Writing Cấp tốc" (18 bài học)         |
| [x] Tự đánh dấu 'Đã học' các buổi đã qua ngày                        |
|     (Bỏ chọn sẽ giữ các buổi quá khứ chưa điểm danh ở 'Sắp tới'.)    |
|                                                                      |
| +--------------------------------+ +-------------------------------+ |
| | Tổng số buổi của lớp           | | Gói buổi học viên             | |
| | 24  →  18 buổi       (-6 buổi) | | 24  →  18 buổi                | |
| |                                | | Áp dụng cho 8 học viên        | |
| +--------------------------------+ +-------------------------------+ |
| +--------------------------------+ +-------------------------------+ |
| | Tiến độ bài trên giáo trình    | | Phân loại buổi học thực tế    | |
| | Đã dạy:  0  →  6 bài           | | ● Đã học/giữ nguyên: 3 buổi   | |
| | Sắp tới: 18 →  12 bài          | | ● Quá khứ → Đã học:  3 buổi   | |
| |                                | | ● Sắp tới thêm mới:  0 buổi   | |
| |                                | | ● Sắp tới cắt bỏ:   -6 buổi   | |
| +--------------------------------+ +-------------------------------+ |
|                                                                      |
| Buổi đã qua ngày sẽ đánh dấu Đã học (3 buổi)                         |
| • Thứ Ba, 05/01/2027                                                 |
| • Thứ Năm, 07/01/2027                                                |
| • Thứ Ba, 12/01/2027                                                 |
|                                                                      |
| +------------------------------------------------------------------+ |
| | ⚠ 6 buổi 'Sắp tới' sẽ bị cắt bỏ khỏi lịch lớp & lịch học viên    | |
| | • Thứ Ba, 02/03/2027                                             | |
| | • Thứ Năm, 04/03/2027                                            | |
| | • Thứ Ba, 09/03/2027                                             | |
| | • Thứ Năm, 11/03/2027                                            | |
| | • Thứ Ba, 16/03/2027                                             | |
| | • Thứ Năm, 18/03/2027                                            | |
| | (Nếu > 6 ngày: +N buổi khác · [Xem tất cả M ngày])               | |
| +------------------------------------------------------------------+ |
|                                                                      |
| +------------------------------------------------------------------+ |
| | ⚠ 2 buổi bị cắt đã có link Zoom (chưa có video recording)        | |
| | • Thứ Ba, 02/03/2027                                             | |
| | • Thứ Năm, 04/03/2027                                            | |
| | Link Zoom của các buổi này sẽ bị gỡ khỏi lịch lớp sau khi áp     | |
| | dụng. (Ghi chú: không tự gửi email hủy lịch nếu chưa xác nhận.)  | |
| +------------------------------------------------------------------+ |
|                                                                      |
| +------------------------------------------------------------------+ |
| | Không ảnh hưởng hóa đơn đã phát hành: Học phí đã chốt, công nợ   | |
| | và hóa đơn đã xuất của học viên giữ nguyên; thao tác chỉ điều    | |
| | chỉnh lịch buổi học và tổng số buổi trong gói.                   | |
| +------------------------------------------------------------------+ |
+----------------------------------------------------------------------+
|                [ Quay lại ]  [ Hủy ]  [ Xác nhận cắt buổi & đồng bộ ]|
+----------------------------------------------------------------------+
```

*(Lưu ý: ở Tình huống 1 — `<SyncClassSessionsModal />` — không có nút `[Quay lại]` vì mở thẳng vào Preview; chỉ hiện `[Hủy]` và nút Xác nhận.)*

### 2.2. Chi tiết từng khối dữ liệu

#### 1. Thanh ngữ cảnh nguồn & Toggle Checkbox 2 trực tiếp
- Dòng trên (`text-sm text-muted-foreground`):
  - Tình huống 1: `` `Áp dụng theo giáo trình hiện tại của lớp: ` `` + `<strong className="font-medium text-foreground">{sy.name}</strong>` + `` ` (${sy.totalLessons} bài học)` ``.
  - Tình huống 2: `` `Áp dụng từ template: ` `` + `<strong className="font-medium text-foreground">{targetTemplate.name}</strong>` + `` ` (${targetTemplate.totalLessons} bài học)` ``.
- Checkbox `"Tự đánh dấu 'Đã học' các buổi đã qua ngày"` đặt ngay dưới (`disabled={saving || submitBlocked}` — **KHÔNG** disable khi đang tải lại preview để người dùng có thể đổi ý mượt mà và giữ nguyên focus trên checkbox!).
- Khi toggle Checkbox 2:
  1. Hủy request preview cũ qua `AbortController`.
  2. Tăng `previewReqSeqRef.current` (bỏ qua kết quả response cũ về muộn).
  3. Giữ nguyên layout cũ nhưng làm mờ nhẹ (`opacity-60 transition-opacity duration-150`) và hiện status inline `"Đang cập nhật xem trước…"` — **không** thay thế toàn bộ bằng skeleton để tránh nhảy layout và mất focus.
  4. Khóa tạm nút Xác nhận cho tới khi `syncHash` mới trả về thành công.

#### 2. Lưới so sánh Trước → Sau (`grid-cols-1 min-[440px]:grid-cols-2 gap-3`)
Mọi số liệu và ngày tháng đều bắt buộc gắn `tabular-nums`. Mũi tên `→` gắn `aria-hidden="true"` (đọc cho screen reader bằng cụm `"từ X thành Y"` qua `sr-only` nếu cần):

| Thẻ | Nội dung Trước → Sau | Xử lý trường hợp biên |
| :--- | :--- | :--- |
| **Tổng số buổi của lớp** | `{beforeTotal}` → `{afterTotal} buổi` kèm nhãn delta (`-6 buổi`, `+4 buổi`, hoặc `Không đổi`). | Khi tăng buổi: `text-success`; khi giảm buổi: `text-destructive`; khi bằng nhau: `text-muted-foreground`. |
| **Gói buổi học viên** | `{beforePackageTotal}` → `{afterPackageTotal} buổi` · `"Áp dụng cho {studentCount} học viên"`. | - `0 HV`: hiện `"Chưa có học viên đăng ký (chỉ cập nhật số buổi của lớp)"`.<br>- Nếu các học viên đang có `session_package.total` không đồng đều: hiện khoảng `min–max buổi` (VD: `"18–24 buổi → 18 buổi"`) và ghi chú `"Kiểm tra gói buổi của từng học viên nếu có học viên học ghép."` |
| **Tiến độ bài trên giáo trình** | `Đã dạy: {doneBefore} → {doneAfter} bài` · `Sắp tới: {upcomingBefore} → {upcomingAfter} bài` (thêm `Đang học: {currentBefore} → {currentAfter}` nếu `> 0`). | Ghi chú rõ `"Đã dạy"` khớp badge của tab/cây giáo trình (`LessonStatusBadge`). |
| **Phân loại buổi học thực tế** | 4 dòng có chấm màu `aria-hidden="true"`:<br>- `bg-success`: Đã học / đã điểm danh (giữ nguyên): `{keptCompletedCount} buổi`<br>- `bg-warn` (khi `> 0`, else `bg-muted-foreground`): Quá khứ sẽ đánh dấu **Đã học**: `{markDoneCount} buổi`<br>- `bg-success` (khi `> 0`, else `bg-muted-foreground`): `Sắp tới` sẽ thêm mới: `+{addedCount} buổi`<br>- `bg-destructive` (khi `> 0`, else `bg-muted-foreground`): `Sắp tới` sẽ cắt bỏ: `-{removedCount} buổi` | Nếu lớp có buổi `holiday` hoặc toàn bộ `excused_shift` (dời buổi cá nhân), ghi chú 1 dòng muted bên dưới: `"{nonTeachingCount} buổi nghỉ lễ/dời cá nhân được giữ nguyên, không tính vào số buổi giáo trình."` |

#### 3. Danh sách ngày chi tiết (chuẩn thu gọn `MAX_PREVIEW_DATES_SHOWN = 6`)
Kế thừa trực tiếp mẫu `MAX_CONFLICT_DATES_SHOWN = 6` và `formatConflictDate` từ `apps/web/src/components/modals/import-syllabus-modal.tsx`:
- Định dạng ngày chuẩn: `"{Thứ viết hoa}, dd/mm/yyyy"` (UTC-anchored, gắn `tabular-nums`). VD: `"Thứ Ba, 12/01/2027"`.
- Mỗi danh sách chỉ render khi có `> 0` ngày, hiển thị tối đa **6 ngày** đầu tiên, phần dư gom thành `"+{hiddenCount} buổi khác"` (`text-muted-foreground`) kèm `<details>` tùy chọn `"Xem tất cả {total} ngày"` (mặc định đóng) để giáo viên cần soi kỹ vẫn xem được hết mà không kéo dài modal.
  - **Khối A — Buổi đã qua ngày sẽ đánh dấu `Đã học`:** khung trung tính `border-border bg-muted/40`, tiêu đề `font-medium text-foreground text-xs`.
  - **Khối B — Buổi `Sắp tới` sẽ thêm mới:** khung `border-border bg-muted/40`, chấm `bg-success`, tiêu đề `font-medium text-foreground text-xs`.
  - **Khối C — Buổi `Sắp tới` sẽ cắt bỏ:** khung cảnh báo `border-warn/50 bg-warn-soft text-foreground`, tiêu đề `font-semibold text-warn text-xs`, ghi rõ: `"Các buổi này sẽ bị gỡ khỏi lịch lớp và lịch học viên. Hành động không thể hoàn tác."`

#### 4. Lưu ý hóa đơn & Cảnh báo Zoom / Recording
- **Lưu ý hóa đơn (LUÔN hiển thị):** `rounded-md border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground` với đoạn đầu nhấn mạnh `font-medium text-foreground`:
  `"Không ảnh hưởng hóa đơn đã phát hành:"` `"Học phí đã chốt, công nợ và hóa đơn đã xuất của học viên giữ nguyên; thao tác chỉ điều chỉnh lịch buổi học và tổng số buổi trong gói."`
- **Cảnh báo Zoom (khi có buổi bị cắt gắn link Zoom, chưa có recording):**
  - Khung `border-warn/50 bg-warn-soft text-foreground`, tiêu đề `font-semibold text-warn text-xs`, liệt kê tối đa 6 ngày (`+{n} buổi khác`), ghi rõ: `"Link Zoom của các buổi bị cắt sẽ bị gỡ khỏi lịch lớp sau khi áp dụng."` *(Câu chữ cụ thể việc giữ/hủy meeting trên Zoom sẽ chốt theo quyết định của Khoa ở Mục 7.4.)*
- **Lưu ý tạo Zoom cho buổi thêm mới (chỉ hiện khi `cls.mode === "Trực tuyến"` và `addedDates.length > 0`):**
  - Dòng `text-muted-foreground text-xs`: `"Các buổi thêm mới chưa có link Zoom — bạn có thể bấm \"Tạo link Zoom tự động\" ở tab Buổi học sau khi đồng bộ."`
- **Recording còn hạn trên buổi bị cắt:** **KHÔNG** phải cảnh báo mềm — hiển thị như **lỗi chặn cứng** (`RECORDING_LOCKED`), khóa nút Xác nhận.

### 2.3. Các trạng thái đặc biệt của Preview & Quy tắc nút Footer

| Trạng thái | Giao diện trong `<SessionSyncPreviewPanel />` | Nút Xác nhận ở Footer |
| :--- | :--- | :--- |
| **Loading (lần đầu mở)** | 4 khối skeleton `rounded-lg bg-muted animate-pulse motion-reduce:animate-none` (cao `h-20`), kèm 1 vùng `role="status" aria-live="polite"` chữ `"Đang tính toán thay đổi buổi học…"`. | `disabled` (nhãn `"Đang tải…"`). |
| **Preview Error (lỗi mạng/5xx khi dry-run)** | Khối lỗi `role="alert" rounded-md border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs` + nút `<Button variant="outline" size="sm">Thử tải lại xem trước</Button>`. | `disabled`. |
| **No-op (0 thay đổi)** | Khối trung tính `border-border bg-muted/40` kèm chấm `bg-success`: `"Lịch buổi học, gói buổi và giáo trình đã khớp — không có thay đổi nào cần áp dụng."` *(Riêng Tình huống 2: nếu nội dung template có thay đổi dù số buổi/trạng thái buổi khớp 100%, vẫn cho bấm `"Xác nhận đồng bộ"` để cập nhật cây giáo trình!)* | Tình huống 1: `disabled`.<br>Tình huống 2: bật nếu có thay đổi cây giáo trình. |
| **Blocked Preview (dry-run trả lỗi chặn)** | Khung `role="alert" border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs`, tiêu đề tiếng Việt theo mã lỗi (Phần 3) + danh sách ngày vướng (tối đa 6 ngày + `+{n} buổi khác`). Vẫn hiện nút `"Quay lại"` (Tình huống 2) và `"Tải lại xem trước"` nếu phù hợp. | `disabled`. |
| **Ready — không cắt buổi (`removedCount === 0`)** | Hiển thị đầy đủ Trước → Sau & lưu ý hóa đơn. | `Button variant="primary"` nhãn `"Xác nhận đồng bộ"` (đang gửi: `"Đang đồng bộ…"`, `aria-busy={saving}`). |
| **Ready — có cắt buổi (`removedCount > 0`)** | Hiển thị đầy đủ Trước → Sau, cảnh báo vàng danh sách ngày bị cắt, cảnh báo Zoom (nếu có) & lưu ý hóa đơn. | `Button variant="danger"` (`bg-destructive text-white`) nhãn `"Xác nhận cắt buổi & đồng bộ"` (đang gửi: `"Đang đồng bộ…"`, `aria-busy={saving}`). |

---

## Phần 3 — Bảng thông báo lỗi tiếng Việt & Luồng `useKernelFormSubmit`

### 3.1. Ma trận thông báo lỗi (đầy đủ ca nghiệp vụ & mã lỗi `#700`)

> **Quy ước đặt mã lỗi:** Các mã gắn dấu `(*)` là mã đề xuất mới để chốt cùng Khoa (`tech-spec.md`); các mã không dấu đã tồn tại trong `packages/api/src/contracts.ts` và `apps/server/src/routes/syllabus.ts`.

| # | Tình huống lỗi | Mã lỗi / HTTP | Thông báo tiếng Việt chuẩn (`role="alert"`) | Hành động phục hồi trên UI |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Thiếu quyền** | `FORBIDDEN` (403) | `"Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học của lớp."` | Disable CTA trên banner / Checkbox 1 (Tình huống 2); nếu xảy ra do đổi quyền giữa chừng → khóa xác nhận, giữ modal mở. |
| 2 | **Lớp đang tạm dừng** | `CLASS_PAUSED` (409) | `"Lớp đang tạm dừng — mở lại lớp trước khi đồng bộ buổi học."` | Tự gọi `refresh()` (theo `use-kernel-form-submit.ts`), disable nút Xác nhận. |
| 3 | **Lớp chế độ thủ công (`manual`)** | `MANUAL_SESSIONS_EXIST` / `CLASS_MANUAL_MODE_UNSUPPORTED (*)` (409) | `"Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình. Vui lòng chỉnh sửa từng buổi hoặc xóa buổi thủ công trước."` | Không hiện banner CTA lỗi; disable Checkbox 1 ở Bước 1 kèm giải thích; ở Preview khóa xác nhận. |
| 4 | **Lớp lịch legacy / thiếu lịch** | `CLASS_LEGACY_SCHEDULE_UNSUPPORTED (*)` / `CURRICULUM_INVALID_CLASS_SCHEDULE` (422) | `"Lớp có lịch học dạng cũ (thiếu ngày từng buổi) hoặc chưa đủ ngày khai giảng/khung giờ hợp lệ nên không thể tự động tính lịch buổi học."` | Disable Checkbox 1; hướng dẫn kiểm tra lịch học của lớp. |
| 5 | **Số bài mới < số buổi đã học/đã điểm danh** | `SYNC_TARGET_LESS_THAN_COMPLETED (*)` (422) | - **Do buổi đã điểm danh thật:** `` `Giáo trình đích có ${target} bài nhưng lớp đã học/đã điểm danh ${completed} buổi. Hãy chọn giáo trình có ít nhất ${completed} bài hoặc giữ nguyên lịch buổi học.` ``<br>- **Do bật tự đánh dấu quá khứ (`pastUpcomingCount > 0` khiến `completed + pastUpcoming > target`):** `` `Nếu đánh dấu ${pastUpcoming} buổi đã qua ngày là Đã học, tổng số buổi đã học (${completed + pastUpcoming}) vượt quá số bài giáo trình đích (${target} bài). Bỏ chọn "Tự đánh dấu 'Đã học' các buổi đã qua ngày" nếu các buổi đó chưa diễn ra, hoặc chọn giáo trình dài hơn.` `` | Khóa nút Xác nhận. Ở nhánh thứ 2, giữ nguyên **checkbox 2 đang bật thao tác được** để giáo viên bỏ tick ngay và xem lại preview! |
| 6 | **Ngày bị cắt có bài tập giao gắn buổi** | `SYNC_REMOVED_SESSIONS_HAVE_ASSIGNMENTS (*)` (409) | `` `Không thể cắt buổi vì ${dates.length} buổi bị cắt đã có bài tập giao gắn kèm (${shown}${extra}). Vui lòng thu hồi hoặc chuyển bài tập sang buổi khác trước khi đồng bộ.` `` | Hiển thị danh sách tối đa 6 ngày (`+N buổi khác`), khóa nút Xác nhận. |
| 7 | **Ngày bị cắt có tài liệu riêng gắn buổi** | `SYNC_REMOVED_SESSIONS_HAVE_MATERIALS (*)` (409) | `` `Không thể cắt buổi vì ${dates.length} buổi bị cắt đã có tài liệu gắn riêng (${shown}${extra}). Vui lòng gỡ hoặc chuyển tài liệu sang buổi khác trước khi đồng bộ.` `` | Hiển thị danh sách tối đa 6 ngày (`+N buổi khác`), khóa nút Xác nhận. |
| 8 | **Ngày bị cắt có dời buổi cá nhân / nghỉ lễ** | `SYNC_REMOVED_SESSIONS_HAVE_SHIFTS (*)` (409) | `` `Không thể cắt buổi vì ${dates.length} buổi bị cắt đang liên quan đến lịch dời buổi cá nhân hoặc nghỉ lễ (${shown}${extra}). Vui lòng kiểm tra lại lịch lớp trước khi đồng bộ.` `` | Hiển thị danh sách tối đa 6 ngày (`+N buổi khác`), khóa nút Xác nhận. |
| 9 | **Ngày bị cắt có video recording còn hạn** | `RECORDING_LOCKED` (409) | `` `Không thể cắt buổi vì ${dates.length} buổi bị cắt đang có video recording còn hạn lưu trữ (${shown}${extra}). Vui lòng đợi hết hạn hoặc chọn giáo trình không cắt các buổi này.` `` | Tự gọi `refresh()`, hiển thị tối đa 6 ngày, khóa nút Xác nhận. |
| 10 | **Xung đột `syncHash` / dữ liệu vừa thay đổi** | `SYNC_HASH_CONFLICT (*)` / `CLASS_STATE_CHANGED` (409) | `"Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi ở nơi khác. Vui lòng tải lại xem trước để kiểm tra lại trước khi xác nhận."` | Hiển thị ngay nút **`[Tải lại xem trước]`** trong khối alert, **khóa cứng nút Xác nhận** cho tới khi preview mới trả về `syncHash` mới! Không tự retry ghi ngầm. |
| 11 | **Nghỉ lễ phủ kín không sinh được buổi mới** | `CURRICULUM_HOLIDAY_SCAN_CAP` (422) | `"Kỳ nghỉ lễ hiện tại phủ kín lịch học nên không thể tự động tính ngày cho buổi mới. Vui lòng kiểm tra lại lịch nghỉ lễ."` | Khóa nút Xác nhận. |
| 12 | **Template rỗng** | `CURRICULUM_EMPTY_TEMPLATE` (422) | `"Template chưa có bài học nào. Vui lòng thêm ít nhất 1 bài học trước khi đồng bộ."` | Giữ nguyên message `#700`, khóa xác nhận / cho quay lại chọn template khác. |
| 13 | **Quá 52 buổi** | `CURRICULUM_TOO_MANY_LESSONS` (422) | `"Template vượt quá giới hạn 52 buổi học của lớp."` | Giữ nguyên message `#700`. |
| 14 | **Template quá lớn** | `CURRICULUM_TEMPLATE_TOO_LARGE` (422) | `"Template quá lớn để đồng bộ."` | Giữ nguyên message `#700`. |
| 15 | **Tài liệu trong template đã xóa** | `CURRICULUM_MATERIAL_NOT_FOUND` (422) | `"Một số tài liệu gắn trong template không còn tồn tại trong ngân hàng tài liệu."` | Giữ nguyên message `#700`. |
| 16 | **Lớp chưa có giáo trình** | `CURRICULUM_NOT_FOUND` (409) | `"Lớp chưa có giáo trình để đồng bộ."` | Giữ nguyên message `#700`. |
| 17 | **Template gốc đã bị xóa** | `CURRICULUM_SOURCE_TEMPLATE_MISSING` (422) | `"Template gốc đã bị xóa. Vui lòng chọn template khác để đồng bộ."` | Giữ nguyên message `#700`; ở Tình huống 2 tự chuyển `sourceMode` về `"replace"` sau khi `refresh()`. |
| 18 | **Lỗi mạng / 5xx mặc định** | Khác | `"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại."` | Dùng `GENERIC_FAILURE_MESSAGE` của `useKernelFormSubmit`, giữ nguyên lựa chọn để thử lại. |

### 3.2. Luồng `useKernelFormSubmit` chống replay mù

Cả `<SyncClassSessionsModal />` và `<SyncCurriculumModal />` **bắt buộc** đi qua `useKernelFormSubmit` (`apps/web/src/lib/use-kernel-form-submit.ts`) và render `<KernelSubmitNotice />` (`apps/web/src/components/modals/kernel-submit-notice.tsx`):

| Kết quả từ `run(action)` | `submitBlocked` | Thông báo UI | Toast & Đóng modal | Chống replay mù |
| :--- | :--- | :--- | :--- | :--- |
| **`refreshed`** | `false` | Ẩn alert lỗi cũ. | `toast.success(...)` đúng 1 lần (VD: `"Đã đồng bộ buổi học theo giáo trình."` hoặc `"Đã đồng bộ giáo trình và buổi học."`), đóng modal con (modal cha `ClassSessionsManageModal` vẫn mở với snapshot mới!). | — |
| **`committed`** *(server đã ghi nhưng GET snapshot lỗi 503)* | **`true`** | `<KernelSubmitNotice />` (`role="status"`): `"Đã lưu trên máy chủ nhưng chưa tải lại được dữ liệu."` + nút `"Tải lại"`. | **Chưa** đóng modal, **chưa** `toast.success`. Lưu thông điệp toast vào `committedToastMessageRef`. Khi giáo viên bấm `"Tải lại"` và `reconcile()` trả `true` → phát toast đúng 1 lần rồi đóng modal. | Nút Xác nhận / `"Xem trước thay đổi"` / `"Quay lại"` / Checkbox đều bị khóa cho tới khi `reconcile()` thành công. |
| **`outcome-unknown`** *(mất phản hồi mạng giữa chừng)* | **`true`** | `<KernelSubmitNotice />` (`role="alert"`): `"Không xác định được kết quả — dữ liệu có thể đã lưu. Tải lại để kiểm tra trước khi thử lại, tránh tạo trùng."` + nút `"Tải lại & kiểm tra"`. | **Chưa** đóng modal, **không** gán `committedToastMessageRef`. Khi `reconcile()` trả `true` → **KHÔNG** phát `toast.success` (vì không chắc lệnh trước đã chạy), đóng modal để giáo viên nhìn trạng thái mới nhất của lớp. | Tuyệt đối không cho bấm gửi lại hoặc tự retry tự động khi chưa reconcile. |
| **`reconcile-failed`** | **`true`** | `<KernelSubmitNotice />` (`role="alert"`): `"Không tải lại được dữ liệu — kiểm tra kết nối rồi tải lại."` + nút `"Thử tải lại"`. | Giữ nguyên modal mở, giữ nguyên `committedToastMessageRef` nếu trước đó là `committed`. | Tiếp tục khóa submit. |
| **`definite-failure`** *(4xx/409/422 xác định chưa ghi)* | `false` | `<p role="alert" className="text-destructive text-xs">` theo bảng 3.1. Riêng `SYNC_HASH_CONFLICT` kèm nút `"Tải lại xem trước"` và khóa nút Xác nhận cho tới khi preview mới hoàn tất. | Giữ nguyên modal và toàn bộ tùy chọn giáo viên đã chọn. | Cho phép sửa / tải lại preview / thử lại an toàn. |

**Re-open guard (bắt buộc):**
- Khi modal mở lại (`open` từ `false → true`) cho cùng `classId`: xóa `error` tạm thời và dữ liệu preview cũ để tải mới, nhưng **TUYỆT ĐỐI KHÔNG** gọi `reset()` xóa `notice`/`submitBlocked` (theo đúng `sync-curriculum-modal.tsx:86-94` và `sync-curriculum-modal.test.tsx:351-416`). Chỉ gọi `reset()` khi `classId` thực sự thay đổi (hoặc dùng `key={\`sync-${cls.id}\`}`).
- **Double-submit guard:** Chặn trong `submit` nếu `saving || submitBlocked || !previewData || previewLoading || previewBlocked`.

---

## Phần 4 — Chuẩn Design v2 (Light / Dark Mode) & Bảng Token

Nguồn chân lý: `packages/ui/src/styles/globals.css`. **Không hard-code hex, không `bg-white`, không thêm màu trạng thái thứ tư.**

| Thành phần UI | Class semantic (Tailwind v4) | Light Mode (`:root`) | Dark Mode (`.dark`) | Ghi chú tương phản WCAG AA / 1.4.11 |
| :--- | :--- | :--- | :--- | :--- |
| Overlay modal | `bg-black/50` | Đen mờ 50% | Đen mờ 50% | Chuẩn `<Modal>` (`z-100`). |
| Vỏ panel modal (`scrollableBody`) | `rounded-xl border border-border bg-card text-card-foreground shadow-lg` | Trắng + viền `0.922` | `0.205` + viền `10%` | Rõ ranh giới nổi trên overlay ở cả 2 theme. |
| Header / Footer modal | `border-border bg-card` | Ngăn cách 1px | Ngăn cách 1px | Cố định `shrink-0`, nội dung giữa cuộn dọc. |
| Banner nhắc nhẹ (Tình huống 1) | `border-warn/40 bg-warn-soft text-foreground` + dot `bg-[var(--warn)]` | Chữ mực `0.145` trên nền amber pha loãng | Chữ trắng ngà `0.985` trên nền amber pha tối | Chữ nội dung **luôn dùng `text-foreground`** (không dùng `text-warn` cho cả đoạn dài trên nền tint) để giữ tương phản ≥ 4.5:1. |
| Banner trung tính phụ (khi đã có banner `#700`) | `border-border bg-muted/50 text-foreground` + dot `bg-muted-foreground` | Nền xám rất nhẹ | Nền `0.269` mờ | Tránh 2 khối vàng chồng nhau trên 1 modal. |
| Ô tóm tắt Trước → Sau | `rounded-lg border border-border bg-card p-3` (hoặc `bg-muted/30`) | Rõ ranh giới từng chỉ số | Rõ ranh giới từng chỉ số | Mọi con số dùng `tabular-nums`, phụ đề `text-muted-foreground` (`0.45` light = 7.44:1 trên nền trắng; `0.708` dark). |
| Khối cảnh báo cắt buổi / Zoom | `border-warn/50 bg-warn-soft text-foreground`, tiêu đề ngắn `font-semibold text-warn` | `--warn` `oklch(0.555 0.163 48.998)` | `--warn` `oklch(0.828 0.189 84.429)` | Chuẩn `curriculum-overwrite-warning` trong `import-syllabus-modal.tsx`. |
| Khối lỗi chặn / `role="alert"` | `border-destructive/40 bg-destructive-soft text-foreground` (hoặc `text-destructive` cho dòng lỗi đơn) | `--destructive` `oklch(0.577 0.245 27.325)` | `--destructive` `oklch(0.704 0.191 22.216)` | Chỉ dùng đỏ cho hành động cắt/xóa & lỗi chặn. |
| Khối lưu ý hóa đơn | `border-border bg-muted/50 text-muted-foreground`, mở đầu `font-medium text-foreground` | Nền chìm trung tính | Nền chìm tối | Không gây hoảng loạn nhầm là lỗi. |
| Checkbox native | `size-4 shrink-0 rounded border-input accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50` | `--input` `0.556` (4.73:1) | `--input` `0.708` (7.63:1) | Đạt ≥ 3:1 (WCAG 1.4.11) ở cả 2 theme. |
| Nút CTA banner / Hủy / Quay lại | `Button variant="outline"` / `"secondary"` | Viền `--input` / nền `--secondary` | `dark:border-input dark:bg-input/30` | Theo `packages/ui/src/components/web-kit/button.tsx`. |
| Nút Xác nhận (không cắt buổi) | `Button variant="primary"` | `bg-primary text-primary-foreground` (mực đậm) | Trắng ngà + chữ tối | Hành động chính trung tính theo v2. |
| Nút Xác nhận (có cắt buổi) | `Button variant="danger"` | `bg-destructive text-white` | `bg-destructive text-white` | Đúng quy tắc `DESIGN.md`: đỏ chỉ dùng cho phá hủy. |
| Focus ring | `--focus-ring` / `focus-visible:ring-[3px] focus-visible:ring-ring/50` | Rõ trên trắng | Rõ trên tối | Kiểm tra trực quan cả 2 theme khi QA. |
| Motion | `duration-[150ms]` (`--motion-fast`), `--ease-standard`, `motion-reduce:animate-none` | Mượt, không chặn input | Mượt, không chặn input | Chỉ animate `opacity` / `color` / `border-color`. |

**Typography & Số liệu:**
- Font gốc Be Vietnam Pro (`1rem = 16px`), thang chữ Tailwind mặc định (`text-sm` = 14px, `text-xs` = 12px).
- **`tabular-nums` bắt buộc** trên: số buổi Trước/Sau, delta `-6`/`+4`, đếm học viên, đếm bài `Đã dạy`/`Sắp tới`, số lượng trên banner, toàn bộ ngày tháng `"Thứ Ba, 12/01/2027"`, và `+{n} buổi khác`.

---

## Phần 5 — Ma trận Responsive (3 Viewport chuẩn + Reflow `320px`)

Lưu ý hệ thống: `--breakpoint-app: 921px` trong `packages/ui/src/styles/globals.css`.

### 5.1. Phép tính thực tế chống tràn ngang tại `320px` (BẮT BUỘC xử lý)

Bên trong `ClassSessionsManageModal` hiện tại (`apps/web/src/components/ui/modal.tsx` khi không bật `scrollableBody`):
- Viewport: `320px`
- Trừ đệm overlay `px-4`: `-32px` → còn `288px`
- Trừ đệm thân modal `p-6`: `-48px` → còn `240px`
- Trừ đệm banner `px-3.5` + viền `2px`: `-30px` → **chỉ còn `~210px` khả dụng cho nội dung banner**!

Component `Button` dùng chung (`packages/ui/src/components/web-kit/button.tsx`) mặc định mang **`whitespace-nowrap`**. Nhãn `"Đồng bộ buổi học theo giáo trình"` rộng khoảng `~255px` → **sẽ tràn ngang chắc chắn ở `320px` nếu giữ mặc định!**

**Quy tắc bắt buộc để đạt 0 tràn ngang tại `320px`:**
1. Mọi nút CTA nhãn dài ở banner và footer modal bắt buộc override:
   `h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-center sm:shrink-0 sm:whitespace-nowrap`
   *(Không sửa `buttonVariants` dùng chung; override cục bộ tại callsite.)*
2. Footer của `<Modal>` khi dùng cho 2 modal này: truyền thêm hoặc bổ sung `flex-wrap` (hiện `apps/web/src/components/ui/modal.tsx:218` chỉ có `flex shrink-0 justify-end gap-2` thiếu `flex-wrap` — cần lưu ý để ở `320px`, 3 nút `[Quay lại] [Hủy] [Xác nhận cắt buổi & đồng bộ]` tự xuống hàng thay vì tràn mép phải).
3. Mọi khối `flex` và `grid` chứa text/badge/ngày phải gắn `min-w-0`, chữ dài gắn `break-words`.
4. Lưới Trước → Sau dùng `grid-cols-1 min-[440px]:grid-cols-2 gap-3` (1 cột ở `320px` và `375px`, 2 cột từ `440px` trở lên).
5. Cả `<SyncClassSessionsModal />` và `<SyncCurriculumModal />` bật **`scrollableBody={true}`** (`p-3 sm:p-6`, `max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-3rem)]`) để ở `320px` chiều rộng thân modal mở rộng lên `~254px` (`320 - 24 - 40 - 2`), header & footer ghim cố định và chỉ thân preview cuộn dọc.

### 5.2. Bảng hành vi theo 4 mốc màn hình

| Bề mặt | Desktop `1440×900` | Tablet `768×1024` | Mobile `375×812` | Reflow `320px` |
| :--- | :--- | :--- | :--- | :--- |
| **Tab Giáo trình + Banner lệch buổi** | Hàng đầu 1 dòng: info trái, `[Đồng bộ lại] [Đổi template] [Gỡ giáo trình]` áp phải. Banner 1 dòng: text trái, CTA 1 dòng phải. | Hàng đầu vẫn đủ 1 dòng (tự wrap nếu tên giáo trình dài). Banner 1 dòng. | Hàng đầu xếp dọc (`flex-col`), nút wrap gọn. Banner xếp dọc (`flex-col`), CTA trải hoặc căn trái, `w-auto max-w-full`. | 0 tràn ngang. Tên giáo trình `break-words`, nút CTA `"Đồng bộ buổi học theo giáo trình"` tự xuống 2 dòng sạch sẽ. |
| **`ClassSessionsManageModal` + Banner** | Panel `max-w-[480px]` (hoặc nâng `size="lg"` nếu cần đọc thoáng danh sách bài), banner 1 dòng ngang. | Giữ bố cục desktop; danh sách module cuộn dọc trong `max-h-[60vh]`. | Banner xếp dọc; nút `Sửa`/di chuyển đã có `max-app:col-start-2`. | Chiều rộng nội dung banner `~210px` (hoặc `~254px` nếu bật `scrollableBody`). CTA override `whitespace-normal` xuống 2 dòng; 0 `scrollWidth > clientWidth`. |
| **`SyncCurriculumModal` (Bước 1)** | `size="md"` (`max-w-[480px]`). `<TemplatePicker />` 1 cột gọn, `<fieldset>` 2 tùy chọn rõ ràng, footer 1 dòng phải. | Giữ `max-w-[480px]`, đệm overlay `p-6`. | `w-full`, đệm overlay `p-3`, `Select` chữ `text-base` (16px chặn iOS auto-zoom). | Checkbox 2 thụt lề giảm nhẹ trên màn hẹp (`ml-4 sm:ml-6`), label checkbox cho phép wrap nhiều dòng, footer `flex-wrap`. |
| **Preview & Confirm (`<SessionSyncPreviewPanel />`)** | `size="lg"` (`max-w-2xl` ≈ 672px). Lưới Trước → Sau **2×2**, danh sách ngày và cảnh báo gọn trên 1 màn hình cuộn ngắn, footer 1 dòng phải. | Vẫn `max-w-2xl`, lưới Trước → Sau **2×2**, `scrollableBody` giữ header/footer ghim. | `w-full`, lưới Trước → Sau **1 cột** (4 thẻ xếp dọc dễ quét), header/footer ghim, thân cuộn dọc. | Lưới Trước → Sau **1 cột**, không có `whitespace-nowrap` trên nhãn nút dài; 3 nút footer tự xếp 2 dòng gọn gàng (`flex-wrap justify-end gap-2`); 0 tràn ngang toàn trang lẫn trong dialog. |

---

## Phần 6 — Escape Stack, Focus Management & A11y Checklist

### 6.1. Escape Stack an toàn khi mở nested modal từ `ClassSessionsManageModal`

Cơ chế hiện tại của `Modal` (`apps/web/src/components/ui/modal.tsx`) sử dụng mảng `openModalStack: symbol[]` (cấp module) để chỉ dialog **trên cùng** xử lý `Escape` và `Tab`:

1. **Bắt buộc render dạng Sibling Dialog (không lồng DOM):**
   - Trong `ClassSessionsManageModal`, đặt `<SyncClassSessionsModal open={open && syncSessionsOpen} ... />` và `<SyncCurriculumModal open={open && syncOpen} ... />` **ngang hàng** với `<Modal title="Quản lý buổi của lớp">`, **tuyệt đối không** nhúng vào `children` của `<Modal>` cha (theo đúng kiểm thử `manageDialog.contains(syncDialog) === false` trong `apps/web/src/routes/_auth/classes/$classId.test.tsx`).
2. **Tự đóng theo cha:**
   - Truyền `open={open && syncSessionsOpen}` để nếu cha đóng cưỡng bức (VD: class đổi route hoặc bị gỡ giáo trình), modal con tự rời `openModalStack` đồng bộ.
3. **Kịch bản phím `Escape` bắt buộc đảm bảo:**
   - **Mở cha → Mở con → Nhấn `Escape` (khi rảnh):** Chỉ đóng modal con (`SyncClassSessionsModal` / `SyncCurriculumModal`), `ClassSessionsManageModal` **vẫn mở** và focus được trả về đúng nút trigger trong banner (`previouslyFocused.current` của `Modal`).
   - **Mở cha → Mở con → Đang `saving === true` → Nhấn `Escape`:** Modal con truyền `onClose={saving ? () => undefined : onClose}` → `Escape` bị nuốt ở phần tử trên cùng của `openModalStack`, **KHÔNG** đóng modal con và **KHÔNG** rò rỉ xuống đóng modal cha!
   - **Lưu thành công (hoặc sau `reconcile() === true`) → Đóng modal con:** `ClassSessionsManageModal` vẫn mở với dữ liệu đã cập nhật; nhấn `Escape` thêm 1 lần nữa mới đóng `ClassSessionsManageModal`.
   - **Đang ở Bước 2 Preview của `SyncCurriculumModal` → Nhấn `Escape`:** Đóng hẳn `SyncCurriculumModal` về cha (nếu muốn quay lại Bước 1 để đổi template thì bấm nút `"Quay lại"`). Khi `saving === true` vẫn chặn đóng.
4. **Click backdrop:** Kế thừa cơ chế guard `pointerdown` của `Modal` — không đóng modal khi kéo chuột chọn text ngày từ trong ra ngoài.

### 6.2. Focus Trap, ARIA & Screen Reader Checklist

- [ ] **Role & Accessible Name cho mỗi dialog:**
  - `ClassSessionsManageModal`: `role="dialog"`, `aria-modal="true"`, `aria-label="Quản lý buổi của lớp"`.
  - `SyncClassSessionsModal`: `role="dialog"`, `aria-modal="true"`, `aria-label="Đồng bộ buổi học theo giáo trình"`.
  - `SyncCurriculumModal`: `role="dialog"`, `aria-modal="true"`, `aria-label` động theo mode/bước (`"Đồng bộ lại giáo trình?"`, `"Đổi giáo trình từ template khác"`, `"Đồng bộ giáo trình từ template khác"`, `"Xem trước đồng bộ giáo trình & buổi học"`).
- [ ] **Focus trap & trả focus:** Kế thừa `trapFocus` trong `Modal` (`Tab` / `Shift+Tab` xoay vòng kín trong modal trên cùng). Khi chuyển **Bước 1 → Bước 2** trong `SyncCurriculumModal`, di chuyển focus sang vùng tiêu đề phụ/heading bước 2 (`tabIndex={-1}`, `.focus()`) để người dùng bàn phím và screen reader biết đã sang bước xem trước.
- [ ] **Giữ nguyên focus khi toggle Checkbox 2 trên Preview:** Khi giáo viên bấm Space/Click trên checkbox `"Tự đánh dấu 'Đã học' các buổi đã qua ngày"` ngay trong Preview, **không** unmount checkbox và **không** disable checkbox khi đang re-preview — focus phải nằm nguyên tại checkbox.
- [ ] **Live region duy nhất (tránh đọc lặp):**
  - Đúng **1** vùng `role="status" aria-live="polite"` bên trong `<SessionSyncPreviewPanel />` báo `"Đang tính toán thay đổi buổi học…"`, `"Đang cập nhật xem trước…"`, hoặc `"Đã cập nhật xem trước."` (chỉ cập nhật câu ngắn, không bọc cả lưới số liệu trong `aria-live`).
  - Lỗi server / lỗi preview / lỗi chặn / `SYNC_HASH_CONFLICT` / `outcome-unknown` dùng `role="alert"`.
  - Trạng thái `committed` dùng `role="status"` (kế thừa `KernelSubmitNotice`).
- [ ] **Disable nhất quán khi `saving` hoặc `submitBlocked`:**
  - Khi `saving === true`: toàn bộ checkbox, select, nút `"Quay lại"`, nút `"Hủy"`, nút `"Tải lại xem trước"` và nút Xác nhận đều `disabled`; nút Xác nhận gắn `aria-busy="true"`; `onClose` chuyển thành no-op.
  - Khi `submitBlocked === true`: chỉ **duy nhất** nút reconcile trong `<KernelSubmitNotice />` và nút đóng/Hủy (tùy giữ mở để nhắc người dùng) còn khả dụng — mọi control gửi lệnh ghi đều `disabled`.
- [ ] **Ẩn yếu tố trang trí:** Tất cả icon Lucide, chấm màu trạng thái (`size-2 rounded-full`), dấu mũi tên `→` trong Trước → Sau đều gắn `aria-hidden="true"`.
- [ ] **Không nhét số đếm vào accessible name của nút CTA chính:** Nút vẫn là `"Đồng bộ buổi học theo giáo trình"` / `"Xác nhận đồng bộ"` / `"Xác nhận cắt buổi & đồng bộ"` (số liệu nằm ở vùng nội dung bên cạnh).

---

## Phần 7 — Copy Tiếng Việt, Hợp đồng `data-testid`, Kịch bản QA & Điểm cần đồng thuận

### 7.1. Bảng Copy Tiếng Việt Chuẩn (Single Source of Truth)

| Ngữ cảnh | Vị trí | Chuỗi tiếng Việt chính xác |
| :--- | :--- | :--- |
| Tab Giáo trình | Nút mới cạnh `"Đồng bộ lại"` | `Đổi template` |
| Banner lệch buổi | Nút CTA chính | `Đồng bộ buổi học theo giáo trình` |
| Banner lệch buổi | Ghép mô tả lệch số buổi (có buổi thật) | `` `Lịch buổi học thực tế (${currentCount} buổi) chưa khớp giáo trình (${sy.totalLessons} bài)` `` |
| Banner lệch buổi | Ghép mô tả lệch số buổi (0 buổi thật) | `` `Số buổi dự kiến (${cls.sessionsTotal} buổi) chưa khớp giáo trình (${sy.totalLessons} bài)` `` |
| Banner lệch buổi | Ghép mô tả buổi quá khứ | `` `${pastUpcomingCount} buổi đã qua ngày chưa đánh dấu Đã học` `` |
| Banner lệch buổi | Ghép mô tả tiến độ bài | `Tiến độ bài giáo trình chưa khớp số buổi đã học` |
| `SyncCurriculumModal` Bước 1 | Tiêu đề (đồng bộ gốc) | `Đồng bộ lại giáo trình?` |
| `SyncCurriculumModal` Bước 1 | Tiêu đề (đổi template khi gốc còn) | `Đổi giáo trình từ template khác` |
| `SyncCurriculumModal` Bước 1 | Tiêu đề (gốc đã xóa) | `Đồng bộ giáo trình từ template khác` |
| `SyncCurriculumModal` Bước 1 | Link chuyển nguồn | `Đổi sang template khác` / `Dùng lại template gốc` |
| `SyncCurriculumModal` Bước 1 | Legend nhóm tùy chọn | `Tùy chọn lịch buổi học` |
| `SyncCurriculumModal` Bước 1 | Checkbox 1 | `Đồng bộ luôn lịch buổi học & gói buổi của lớp` |
| `SyncCurriculumModal` Bước 1 | Checkbox 2 | `Tự đánh dấu 'Đã học' các buổi đã qua ngày` |
| `SyncCurriculumModal` Bước 1 | Gợi ý khuyến nghị Checkbox 1 | `` `Khuyến nghị bật: template đích có ${targetTotalLessons} bài (lớp đang có ${cls.sessionsTotal} buổi). Bạn sẽ xem trước mọi thay đổi trước khi áp dụng.` `` |
| `SyncCurriculumModal` Bước 1 | Nút tiến bước (Checkbox 1 BẬT) | `Xem trước thay đổi` |
| `SyncClassSessionsModal` | Tiêu đề modal | `Đồng bộ buổi học theo giáo trình` |
| `SyncCurriculumModal` Bước 2 | Tiêu đề modal | `Xem trước đồng bộ giáo trình & buổi học` |
| Preview | Phụ đề | `Kiểm tra các thay đổi Trước → Sau trước khi áp dụng cho lớp.` |
| Preview | Ô 1 / 2 / 3 / 4 | `Tổng số buổi của lớp` / `Gói buổi học viên` / `Tiến độ bài trên giáo trình` / `Phân loại buổi học thực tế` |
| Preview | 4 dòng phân loại | `Đã học / đã điểm danh (giữ nguyên)` · `Quá khứ sẽ đánh dấu Đã học` · `Sắp tới sẽ thêm mới` · `Sắp tới sẽ cắt bỏ` |
| Preview | Dòng thu gọn ngày | `` `+${hiddenCount} buổi khác` `` · nút `<summary>`: `` `Xem tất cả ${total} ngày` `` |
| Preview | Lưu ý hóa đơn | `Không ảnh hưởng hóa đơn đã phát hành:` `Học phí đã chốt, công nợ và hóa đơn đã xuất của học viên giữ nguyên; thao tác chỉ điều chỉnh lịch buổi học và tổng số buổi trong gói.` |
| Preview | Cảnh báo Zoom cắt buổi | `` `${zoomDates.length} buổi bị cắt đã có link Zoom (chưa có video recording)` `` |
| Preview | Trạng thái trống/khớp | `Lịch buổi học, gói buổi và giáo trình đã khớp — không có thay đổi nào cần áp dụng.` |
| Preview | Footer nút | `Quay lại` · `Hủy` · `Xác nhận đồng bộ` *(khi không cắt buổi)* · `Xác nhận cắt buổi & đồng bộ` *(khi có cắt buổi)* · `Đang đồng bộ…` |
| Xung đột `syncHash` | Nút phục hồi | `Tải lại xem trước` |
| Lỗi Preview | Nút phục hồi | `Thử tải lại xem trước` |
| Toast thành công | Tình huống 1 | `Đã đồng bộ buổi học theo giáo trình.` |
| Toast thành công | Tình huống 2 (kèm buổi học) | `Đã đồng bộ giáo trình và buổi học.` |
| Toast thành công | Tình huống 2 (chỉ giáo trình `#700`) | `Đã đồng bộ giáo trình.` |

### 7.2. Hợp đồng `data-testid` & Locator khuyến nghị (Hải & Trang)

Không đổi `data-testid="manage-modal-sync-banner"` và các nút `#700` đã tồn tại.

| Phần tử UI | `data-testid` khuyến nghị | Role + Accessible Name | Ghi chú |
| :--- | :--- | :--- | :--- |
| Nút đổi template (Tab Giáo trình) | `curriculum-change-template-btn` | `button`, `"Đổi template"` | Bật cả khi `syncState.kind === "synced"` |
| Banner lệch buổi (Tab Giáo trình) | `curriculum-session-sync-banner` | — | Chỉ hiện khi `hasSessionDrift` và lớp `auto` |
| Banner lệch buổi (Modal Quản lý buổi) | `manage-modal-session-sync-banner` | — | Tách biệt khỏi `manage-modal-sync-banner` |
| Checkbox 1 (`SyncCurriculumModal`) | `sync-sessions-toggle` | `checkbox`, `"Đồng bộ luôn lịch buổi học & gói buổi của lớp"` | Mặc định `checked === false` |
| Checkbox 2 (Bước 1 & Preview) | `sync-mark-past-done-toggle` | `checkbox`, `"Tự đánh dấu 'Đã học' các buổi đã qua ngày"` | Mặc định `checked === true` khi Checkbox 1 bật |
| Khối Preview dùng chung | `session-sync-preview-panel` | — | Dùng chung giữa 2 modal |
| 3 khối danh sách ngày | `sync-preview-mark-done-dates`, `sync-preview-added-dates`, `sync-preview-removed-dates` | — | Tối đa 6 item mặc định + `+N buổi khác` |
| Cảnh báo Zoom | `sync-preview-zoom-warning` | — | Chỉ hiện khi có buổi bị cắt gắn link Zoom |
| Lưu ý hóa đơn | `sync-preview-invoice-notice` | — | Luôn hiện trong Preview hợp lệ |
| Nút tải lại xem trước | `sync-preview-reload-btn` | `button`, `"Tải lại xem trước"` / `"Thử tải lại xem trước"` | Dùng khi `SYNC_HASH_CONFLICT` hoặc lỗi dry-run |
| Nút xác nhận đồng bộ | `sync-sessions-confirm-btn` | `button`, `"Xác nhận đồng bộ"` / `"Xác nhận cắt buổi & đồng bộ"` | `disabled` khi loading, blocked, `saving`, `submitBlocked`, hoặc `syncHash` stale |

### 7.3. Danh sách kịch bản kiểm thử QA / E2E trọng yếu

1. **Zero-regression `#700`:** Lớp `synced` không lệch buổi → `"Đồng bộ lại"` disabled, không hiện bất kỳ banner nào trong `ClassSessionsManageModal`; lớp `out-of-sync` mở `"Đồng bộ lại"` mặc định Checkbox 1 TẮT và gửi body `{}` y hệt trước đây; lớp chưa có buổi thật tự đổi `syllabus_lesson.status = "done"` không bắn banner giả.
2. **Tình huống 1 (`synced` nhưng lệch buổi):** Tab **Giáo trình** và `ClassSessionsManageModal` cùng hiện banner lệch buổi; bấm CTA mở thẳng `<SyncClassSessionsModal />` (sibling dialog), hiện đúng Trước → Sau, thu gọn 6 ngày + `+N buổi khác`, lưu ý hóa đơn, confirm thành công đóng modal con và banner biến mất.
3. **Tình huống 2 (đổi template khi gốc vẫn còn):** Bấm `"Đổi template"` (hoặc `"Đổi sang template khác"`), chọn template ngắn hơn (VD: 24 → 18 buổi), bật Checkbox 1 (Checkbox 2 tự bật mặc định), bấm `"Xem trước thay đổi"`, xác nhận nút danger `"Xác nhận cắt buổi & đồng bộ"`, toggle bỏ Checkbox 2 ngay trên Preview kiểm tra focus không mất và `syncHash` cập nhật lại.
4. **Lỗi chặn & xung đột `syncHash`:** Kiểm tra hiển thị đủ copy tiếng Việt và khóa nút Xác nhận cho `FORBIDDEN`, `CLASS_PAUSED`, lớp `manual`, lớp `legacy`, số bài < số buổi đã học (cả 2 nhánh do điểm danh thật vs do bật đánh dấu quá khứ), ngày bị cắt có bài tập/tài liệu/dời buổi/recording còn hạn, và `SYNC_HASH_CONFLICT` (phải bấm `"Tải lại xem trước"` mới bật lại nút Xác nhận).
5. **`useKernelFormSubmit`:** Giả lập `committed` (503 khi refresh) → giữ modal, khóa submit, hiện `<KernelSubmitNotice />`, chỉ toast & đóng sau `"Tải lại"`; giả lập `outcome-unknown` → không replay mù, không toast giả sau `"Tải lại & kiểm tra"`.
6. **Escape stack & Focus trap:** `ClassSessionsManageModal` → mở modal sync → `Escape` khi rảnh chỉ đóng con & trả focus về CTA trong banner; `Escape` khi `saving === true` không đóng cả con lẫn cha; `Tab`/`Shift+Tab` xoay vòng kín trong dialog trên cùng.
7. **Theme & Responsive:** Screenshot Light + Dark mode tại `1440×900`, `768×1024`, `375×812` và reflow **`320px`** cho cả Tab **Giáo trình**, `ClassSessionsManageModal` kèm 2 banner, và màn Preview & Confirm (`scrollWidth <= clientWidth`, nút CTA wrap sạch, tương phản AA, `tabular-nums`).

### 7.4. 5 điểm cần đồng thuận với Thảo (PO) & Khoa (Architect)

| # | Vấn đề | Đề xuất UX hiện tại | Cần xác nhận |
| :-: | :--- | :--- | :--- |
| 1 | **Thiết kế API Preview & Confirm + bộ mã lỗi** | Tách dry-run Preview (trả `before/after`, `markDoneDates`, `addedDates`, `removedDates`, `zoomAffectedDates`, `nonTeachingCount`, `packageRange`, `blockers`, `syncHash`) và Confirm (nhận `syncHash`, `syncSessions`, `markPastSessionsDone`, `templateId?`). | **Khoa** chốt path endpoint, schema JSON và tên các mã lỗi đánh dấu `(*)` trong Mục 3.1. |
| 2 | **Chính sách Zoom trên buổi bị cắt** | Recording còn hạn → chặn cứng (`RECORDING_LOCKED`). Link Zoom chưa có recording → cảnh báo mềm trên Preview và gỡ link khỏi lịch lớp. | **Thảo & Khoa** xác nhận có gọi hủy Zoom meeting trên API Zoom hay chỉ gỡ khỏi `class_session_meeting`, để chốt đúng câu chữ cảnh báo ở Mục 2.2. |
| 3 | **Cập nhật `session_package.total` khi học viên có gói buổi lệch nhau** | Preview hiển thị khoảng `min–max → newSessionsTotal` khi gói học viên không đồng đều. | **Thảo & Khoa** chốt quy tắc ghi gói buổi: gán thẳng bằng `newSessionsTotal` cho mọi enrollment trong lớp, hay cộng/trừ theo `delta` (`new - old`). |
| 4 | **Phân quyền đồng bộ buổi học** | Tái dùng `canManageClassStatus(role)` (`teacher`, `owner`, `admin`, `class_teacher` được phép; `ta` bị chặn `403`). | **Thảo & Khoa** xác nhận `class_teacher` có được phép cắt buổi học viên hay chỉ `teacher`/`owner`/`admin`. |
| 5 | **Mặc định Checkbox 1 trong `SyncCurriculumModal`** | Mặc định **TẮT (`false`)** để bảo toàn 100% tương thích ngược `#700`, kèm dòng `"Khuyến nghị bật:"` khi số bài hoặc buổi học thực tế đang lệch. | **Thảo** xác nhận ưu tiên giữ mặc định TẮT kèm gợi ý ngữ cảnh, hay chấp nhận sửa hợp đồng test `#700` để tự bật theo ngữ cảnh. |
