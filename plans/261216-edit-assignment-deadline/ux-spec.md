# Đặc tả UX/UI & Microcopy (UX Spec): Điều chỉnh hạn nộp (Deadline) bài tập đã giao

- **Mã sáng kiến:** `INIT-EAD`
- **Worktree / Nhánh:** `/data/projects/teacher-os-feat-edit-assignment-deadline` (`feat/edit-assignment-deadline`, nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** `2026-12-16`
- **Người lập:** Linh — UX Designer (Teacher OS)
- **Trạng thái:** Sẵn sàng bàn giao cho Developer (`Hải`) và Test Architect (`Trang`)
- **Nguồn đối chiếu:**
  - Tài liệu đặc tả: [`po-spec.md`](./po-spec.md) *(Thảo — Product Owner)*, [`tech-spec.md`](./tech-spec.md) *(Khoa — System Architect)*
  - Hệ thống thiết kế: [`DESIGN.md`](../../DESIGN.md), [`packages/ui/src/styles/globals.css`](../../packages/ui/src/styles/globals.css)
  - Component & route hiện hữu:
    - `apps/web/src/lib/assignment-due-presets.ts`
    - `apps/web/src/components/classes/assign-class-prompt-modal.tsx`
    - `apps/web/src/components/assignments/recall-class-assignment-modal.tsx`
    - `apps/web/src/components/classes/class-assignments-tab.tsx`
    - `apps/web/src/components/assignments/prompt-preview-panel.tsx`
    - `apps/web/src/routes/_auth/assignments/index.tsx`
    - `apps/web/src/components/class-detail/session-materials-modal.tsx`
    - `apps/web/src/components/assignments/due-preset-chips.tsx`, `status-tag.tsx`, `assignment-status.ts`, `prompt-status-badge.tsx`
    - `apps/web/src/components/ui/modal.tsx`, `button.tsx`, `badge.tsx`, `packages/ui/src/components/date-picker-input.tsx`

---

## 1. Tổng quan Trải nghiệm, Luồng người dùng & Phân quyền hiển thị

### 1.1. Mục tiêu trải nghiệm
- **Thao tác nhanh dưới 10 giây:** Giáo viên mở trực tiếp từ 3 màn hình đang quản lý lượt giao bài (Tab Bài tập lớp, Tab Lịch sử giao trong Ngân hàng bài tập, Modal Tài liệu buổi học), chọn preset hoặc gõ `dd/mm/yyyy` + `HH:mm` giờ Việt Nam (`UTC+7`), và lưu trong một lượt bấm.
- **Tâm lý an tâm tuyệt đối (`BR-01`):** Ngay ở mô tả header và cảnh báo rút ngắn hạn, giao diện khẳng định rõ việc đổi hạn **không làm mất** bài làm dở (`in_progress`), bài đã nộp, tệp ghi âm hay điểm đã chấm.
- **Thông báo có kiểm soát, không spam (`ST-EAD-03`):** Mặc định bật checkbox gửi thông báo cho đúng `{U}` học viên đang học chưa nộp bài (đồng bộ bộ lọc `activeStudentIds` của server); cho phép tắt để chỉnh nháp nhiều lần; tự động ẩn checkbox và hiển thị đúng biến thể ghi chú khi `U === 0`.
- **Giữ nguyên ngữ cảnh làm việc (`ST-EAD-05`):** Không làm sập/đóng các accordion đang mở (`userOpenIds`), không đóng slide-over drawer ở `/assignments`, và **giữ nguyên mở `SessionMaterialsModal`** với hạn nộp mới cập nhật ngay tại chỗ.

### 1.2. Sơ đồ luồng người dùng (End-to-End Flow)

```mermaid
flowchart TD
    Entry1["Điểm vào 1: Tab Bài tập lớp\n(class-assignments-tab)"] --> ClickBtn["Bấm nút 'Đổi hạn'"]
    Entry2["Điểm vào 2: Lịch sử giao Ngân hàng đề\n(prompt-preview-panel split / drawer)"] --> ClickBtn
    Entry3["Điểm vào 3: Modal Tài liệu buổi học\n(session-materials-modal)"] --> ClickBtn

    ClickBtn --> OpenModal["Mở EditAssignmentDeadlineModal\nPrefill ngày dd/mm/yyyy & giờ HH:mm\n(Legacy dueAt === null -> mặc định 23:59)"]
    OpenModal --> InputStep["Chọn preset (Hôm nay / Ngày mai / Cuối buổi / Một tuần)\nhoặc nhập/chọn ngày dd/mm/yyyy & giờ HH:mm (UTC+7)"]
    InputStep --> ClientVal{"Validation realtime\n(todayVN, parseStartDateStrict,\nparseTimeHHMM, past-time)"}

    ClientVal -->|"Sai định dạng / quá khứ"| ShowFieldErr["Hiện lỗi tiếng Việt dưới trường\nKhoá nút 'Lưu hạn nộp'"]
    ShowFieldErr --> InputStep

    ClientVal -->|"Hợp lệ & trùng hạn cũ\n(hasValidDueAt)"| DisableNoop["Khoá nút 'Lưu hạn nộp' (No-op)"]
    DisableNoop --> InputStep

    ClientVal -->|"Hợp lệ & có thay đổi\n(hoặc chốt legacy dueAt === null)"| CheckLate{"Có M >= 1 HV đã nộp\nsau mốc hạn mới?"}
    CheckLate -->|"Có"| ShowWarn["Hiện hộp cảnh báo warn-soft (role='note')\nKHÔNG khoá nút 'Lưu hạn nộp'"]
    CheckLate -->|"Không"| CheckNotify
    ShowWarn --> CheckNotify{"U = số HV active chưa nộp"}

    CheckNotify -->|"U > 0"| CheckboxOn["Hiện checkbox mặc định BẬT:\n'Thông báo hạn nộp mới cho {U} học viên chưa nộp'"]
    CheckNotify -->|"U === 0"| EmptyNote["Ẩn checkbox, hiện 1 trong 2 ghi chú\n(Đã nộp hết vs Đều đã nghỉ lớp)"]

    CheckboxOn --> Submit["Bấm 'Lưu hạn nộp' -> Re-sample clickNowMs -> PATCH API"]
    EmptyNote --> Submit

    Submit -->|"200 OK (refreshed)"| PostSync["Invalidate ['kernel', 'grading'] & notificationLogs\nHiện toast thành công -> Đóng Modal\nGiữ nguyên accordion / drawer / SessionMaterialsModal\nTrả focus về nút 'Đổi hạn' vừa bấm"]
    Submit -->|"400 INVALID_DATE / PAST_TIME"| KeepOpenErr["Giữ mở Modal + giữ input\nHiện lỗi role='alert'"]
    Submit -->|"403 FORBIDDEN / 404 NOT_FOUND"| Terminal["Chuyển trạng thái terminalBlocked\nẨn 'Lưu hạn nộp', đổi 'Hủy' -> 'Đóng'\n(404 tự refresh() danh sách)"]
    Submit -->|"committed / unknown / reconcile-failed"| Notice["Khoá submitBlocked\nHiện KernelSubmitNotice + nút Tải lại (reconcile)"]
    Notice -->|"Reconcile thành công"| PostSync
```

### 1.3. Ma trận hiển thị UI theo RBAC & Trạng thái bài tập

Nguồn chân lý quyền: `canPublishGrade(role)` từ `@teacher-os/auth/role` (`owner`, `admin`, `teacher`, `class_teacher`), nhất quán với biến `canManageAssignments = data.viewer?.role === undefined || canPublishGrade(data.viewer.role)` (tại `prompt-preview-panel.tsx` là `canManage`).

| Vai trò / Trạng thái | Điểm vào 1 (`class-assignments-tab`) | Điểm vào 2 (`prompt-preview-panel`) | Điểm vào 3 (`session-materials-modal`) | Ghi chú UX |
| :--- | :--- | :--- | :--- | :--- |
| **`owner` / `admin` / `teacher` / `class_teacher`** | **Hiện** nút `"Đổi hạn"` | **Hiện** nút `"Đổi hạn"` | **Hiện** nút `"Đổi hạn"` | Luôn hiện cho mọi bài tập thường (`classStudyPackId IS NULL`). |
| **`ta` (Trợ giảng) / role ngoài `canPublishGrade`** | **Ẩn hoàn toàn** | **Ẩn hoàn toàn** | **Ẩn hoàn toàn** | Không hiện nút disabled; vẫn xem đầy đủ danh sách và tiến độ nộp bài. |
| **Bài chưa có ai nộp (`0/N`)** | Hiện `"Đổi hạn"` + `"Thu hồi"` | Hiện `"Đổi hạn"` + `"Thu hồi"` | Hiện `"Đổi hạn"` + `"Thu hồi"` | `"Đổi hạn"` đứng trước, `"Thu hồi"` đứng sau ngoài cùng bên phải. |
| **Bài có HV đang làm dở (`in_progress`)** | Hiện `"Đổi hạn"` + `"Thu hồi"` | Hiện `"Đổi hạn"` + `"Thu hồi"` | Hiện `"Đổi hạn"` + `"Thu hồi"` | Khi `doneCount === 0`, giữ cả 2 nút; Modal tóm tắt hiển thị `{inProgress} đang làm dở`. |
| **Bài đã có 1 phần (`0 < done < N`) hoặc toàn bộ (`N/N`) nộp** | **Vẫn hiện `"Đổi hạn"`** *(ẩn `"Thu hồi"`)* | **Vẫn hiện `"Đổi hạn"`** *(ẩn `"Thu hồi"`)* | **Vẫn hiện `"Đổi hạn"`** *(ẩn `"Thu hồi"`)* | Khác biệt cốt lõi với `"Thu hồi"` (`doneCount === 0`). |
| **Bài đã quá hạn / Bài legacy (`dueAt === null`)** | **Vẫn hiện `"Đổi hạn"`** | **Vẫn hiện `"Đổi hạn"`** | **Vẫn hiện `"Đổi hạn"`** | Cho phép gia hạn từ quá khứ hoặc chốt giờ chuẩn hóa legacy. |
| **Lớp đang tạm dừng (`status === "paused"`)** | **Vẫn hiện `"Đổi hạn"`** | **Vẫn hiện `"Đổi hạn"`** | **Vẫn hiện `"Đổi hạn"`** | Đồng nhất `BR-04` (nút `"Giao bổ sung"` ẩn khi lớp tạm dừng nhưng `"Đổi hạn"` & `"Thu hồi"` vẫn mở). |

---

## 2. Bố cục & Hành vi Nút `"Đổi hạn"` tại Đủ 3 Điểm vào

### 2.1. Điểm vào 1 — Chi tiết lớp → Tab Bài tập (`apps/web/src/components/classes/class-assignments-tab.tsx`)

- **Cấu trúc DOM & A11y bắt buộc (chống nested interactive controls):**
  - Mỗi thẻ `<article className="assign-item min-w-0 rounded-lg border">` giữ cấu trúc 2 phần tử anh em trực tiếp bên trong hàng header (`flex w-full min-w-0 items-start transition-colors hover:bg-muted/50`):
    1. Trái: `<button type="button" aria-expanded={open} onClick={() => toggleItem(ca.id)} className={...}>` chứa icon kỹ năng, tiêu đề, meta (`Hạn ... · X/Y đã nộp`), chevron, `StatusTag`, tag buổi, và thanh tiến độ.
    2. Phải (**nằm hoàn toàn ngoài `<button aria-expanded>`**): `<div className="flex shrink-0 items-center gap-1 pt-2.5 @sm:pr-3 pr-2">` chứa nút `"Đổi hạn"` (luôn render khi `canManageAssignments`) và nút `"Thu hồi"` (chỉ render khi `canRecallItem`, tức `canManageAssignments && doneCount === 0`).
  - **Cập nhật bo góc `<button aria-expanded>` (dòng `380`):** Thay điều kiện `canRecallItem` bằng `hasRowActions = canManageAssignments` để khi `doneCount > 0` (chỉ có nút `"Đổi hạn"`, ẩn `"Thu hồi"`), phần bo góc trái vẫn là `rounded-l-lg` khi đóng và `rounded-tl-lg` khi mở.
- **Đặc tả nút `"Đổi hạn"`:**
  - Component: `<Button ref={...} type="button" variant="ghost" size="sm" disabled={busy}>`
  - Icon: `<CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />` (`lucide-react`)
  - Nhãn responsive theo container query `@container` của `<Section>`:
    `<span className="sr-only @sm:not-sr-only">Đổi hạn</span>`
    *(Khi độ rộng `<Section>` `< 384px` / mobile `320px`–`375px`: hiển thị icon-only gọn không ép dòng tiêu đề bài; khi `>= 384px` / lưới desktop `xl:grid-cols-2`: hiển thị `[icon] Đổi hạn` — khớp 100% cơ chế của nút `"Thu hồi"` bên cạnh).*
  - Class: `"h-8 gap-1 px-2 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)]"` *(KHÔNG dùng màu `destructive` cho thao tác đổi hạn).*
  - Thuộc tính A11y & QA:
    - `data-testid={`edit-deadline-btn-${ca.id}`}`
    - `aria-label={`Đổi hạn nộp bài ${ca.title}`}`
    - `aria-describedby={metaId}` *(đọc nối tiếp thông tin hạn hiện tại & số lượng đã nộp)*
    - `title="Đổi hạn nộp"`

- **ASCII Wireframe (so sánh khi `doneCount === 0` vs `doneCount > 0`):**

```text
Trạng thái A: Chưa có HV nộp (0/10) — Container >= 384px (@sm)
+---------------------------------------------------------------------------------+
| [<button aria-expanded>                                  ] | <div anh em phải>  |
|  [Pen] Writing Task 2 — Climate Change            [v]    |  [Cal] Đổi hạn       |
|        Hạn 23:59 16/12/2026 · 0/10 đã nộp                |  [Undo] Thu hồi      |
|  [● Đang mở] [Buổi 16/12]                 [========    ] |                      |
+---------------------------------------------------------------------------------+

Trạng thái B: Đã có HV nộp (4/10) hoặc Quá hạn — Container >= 384px (@sm)
+---------------------------------------------------------------------------------+
| [<button aria-expanded>                                  ] | <div anh em phải>  |
|  [Pen] Writing Task 2 — Climate Change            [v]    |  [Cal] Đổi hạn       |
|        Hạn 23:59 10/12/2026 · 4/10 đã nộp                |                      |
|  [● Quá hạn] [Buổi 10/12]                 [====        ] |  (ẩn nút Thu hồi)    |
+---------------------------------------------------------------------------------+

Trạng thái C: Viewport hẹp < 384px (320px–375px)
+----------------------------------------------------------+
| [Pen] Writing Task 2 — Climate       [v] | [Cal] [Undo?] |
|       Hạn 23:59 10/12/2026               | (icon-only,   |
|       4/10 đã nộp                        |  sr-only text)|
| [● Quá hạn] [Buổi 10/12]                 |               |
| [====                                  ] |               |
+----------------------------------------------------------+
```

- **Giữ trạng thái & Focus Return:**
  - Props truyền vào `<EditAssignmentDeadlineModal>`: `assignment={editingAssignment}`, `className={classGroup.name}`, `classSchedule={classGroup.schedule}`, `activeStudentIds={classGroup.studentIds}`.
  - Khi lưu thành công hoặc đóng modal: **TUYỆT ĐỐI KHÔNG** reset hoặc sửa `userOpenIds` (giữ nguyên các accordion đang mở/đóng).
  - Focus return qua `requestAnimationFrame`: ưu tiên focus lại `editBtnRefs.current.get(lastEditedTriggerIdRef.current)`. Nếu bài không còn trong DOM (vừa bị thu hồi gây lỗi `404`), fallback gọi `focusFirstAssignmentOrTrigger()` (nút toggle accordion đầu tiên, hoặc `emptyAssignBtnRef` / `headerAssignBtnRef`).

---

### 2.2. Điểm vào 2 — Ngân hàng bài tập → Tab `"Lịch sử giao"` (`apps/web/src/components/assignments/prompt-preview-panel.tsx` & `apps/web/src/routes/_auth/assignments/index.tsx`)

- **Áp dụng đồng nhất trên cả 2 chế độ trình bày của `PromptPreviewPanel`:**
  - **Split pane (`>= 1360px`):** `<aside aria-label="Xem trước đề">` chiều rộng `360px` (`min-[1360px]`) hoặc `392px` (`2xl`).
  - **Slide-over drawer (`< 1360px`):** `<div role="dialog" aria-modal="true" data-preview-drawer="true">` rộng `min(440px, 100vw)`, `z-50`. Vì `<Modal>` dùng chung nằm ở `z-100` và listener của drawer tại `prompt-preview-panel.tsx:119` tự nhường khi phát hiện `[role="dialog"]:not([data-preview-drawer])`, `EditAssignmentDeadlineModal` mở đè lên trên drawer sẽ tự giữ focus trap & `Escape` mà không đóng nhầm drawer.
- **Vị trí trên từng thẻ lớp trong `historyItems` (`prompt-preview-panel.tsx:384–418`):**
  - Cập nhật điều kiện render hàng footer dưới cùng của thẻ `<li>`:
    `item.assignment.sessionDate || (canManage && (onEditDeadline || (item.submittedCount === 0 && onRecallAssignment)))`
  - Bố cục hàng footer:
    - Trái: `<span className="text-muted-foreground text-xs">{item.assignment.sessionDate ? \`Buổi ${formatSessionDate(item.assignment.sessionDate)}\` : ""}</span>`
    - Phải: `<div className="ml-auto flex flex-wrap items-center justify-end gap-1">` chứa nút `"Đổi hạn"` (khi `canManage && onEditDeadline`) đứng trước, nút `"Thu hồi"` (khi `canManage && item.submittedCount === 0 && onRecallAssignment`) đứng sau.
- **Đặc tả nút `"Đổi hạn"`:**
  - Component: `<Button ref={...} type="button" variant="ghost" size="sm">`
  - Icon + nhãn chữ (luôn hiện chữ vì đặt ở hàng footer riêng của thẻ, không tranh chiều rộng với tên lớp):
    `<CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />` + `<span>Đổi hạn</span>`
  - Class: `"h-8 gap-1 px-2 text-muted-foreground hover:bg-accent hover:text-foreground sm:h-7"`
    *(Trên mobile `< 640px` cao `32px` dễ chạm; trên desktop `>= 640px` cao `28px` đồng bộ với `history-recall-btn-*` ở dòng `411`).*
  - Thuộc tính A11y & QA:
    - `data-testid={`history-edit-deadline-btn-${item.assignment.id}`}`
    - `aria-label={`Đổi hạn nộp ${item.className} · Hạn ${item.dueDisplay}${item.assignment.sessionDate ? \` · Buổi ${formatSessionDate(item.assignment.sessionDate)}\` : ""}`}`
    - `title="Đổi hạn nộp"`

- **ASCII Wireframe thẻ `historyItems` trong `PromptPreviewPanel`:**

```text
+---------------------------------------------------+
| IELTS 6.0 (Link tới lớp)              [● Quá hạn] |
| [===========                       ]              |
| Đã nộp 4/10                  Hạn 23:59 10/12/2026 |
| Buổi 10/12                          [Cal] Đổi hạn |
+---------------------------------------------------+
*(Nếu Đã nộp 0/10: hàng đáy hiển thị [Cal] Đổi hạn  [Undo] Thu hồi)*
*(Nếu sessionDate === null: bên trái trống, cụm nút vẫn neo phải nhờ ml-auto)*
```

- **Tích hợp & Giữ ngữ cảnh tại `assignments/index.tsx`:**
  - State `deadlineTarget`: lưu `{ assignment, className, classSchedule, activeStudentIds }` lấy từ `classes.find((c) => c.id === assignment.classId)`.
  - Render `<EditAssignmentDeadlineModal>` ngang hàng với `<RecallClassAssignmentModal>`.
  - Sau khi lưu thành công hoặc đóng:
    - Giữ nguyên `selectedId` (kể cả khi đề không lọc biến mất).
    - Giữ nguyên `previewTab === "history"` và giữ nguyên `drawerOpen` (trên `< 1360px` không đóng drawer).
    - Focus return qua `requestAnimationFrame`: trả focus về chính nút `editDeadlineBtnRefs.current.get(assignmentId)`; nếu nút không còn (404 bài bị xóa), fallback `historyTabRef.current ?? searchInputRef.current`.

---

### 2.3. Điểm vào 3 — Modal Tài liệu buổi học → Section `"Bài tập đã giao cho buổi này"` (`apps/web/src/components/class-detail/session-materials-modal.tsx`)

- **Quyền & Điều kiện hiển thị:**
  - Dùng `canManageAssignments = data.viewer?.role === undefined || canPublishGrade(data.viewer.role)`.
  - Hiển thị nút `"Đổi hạn"` cho **mọi dòng** trong `sessionAssignments` bất kể `doneCount > 0` và lớp `paused`; ẩn hoàn toàn với `ta`.
- **Vị trí trên từng dòng bài tập `<li>` (`session-materials-modal.tsx:936–971`):**
  - Cột trái giữ tiêu đề bài + dòng meta `Hạn {fmtDueDisplay(ca.due, ca.dueAt)} · {doneCount}/{ca.targets.length} đã nộp`.
  - Nhóm bên phải (`flex flex-wrap items-center justify-between gap-1.5 sm:shrink-0 sm:justify-end`):
    1. `<Badge variant="secondary">Làm trên hệ thống</Badge>`
    2. Bọc cụm nút thao tác vào `<div className="flex flex-wrap items-center gap-1">` gồm `"Đổi hạn"` trước và `"Thu hồi"` sau (chỉ hiện khi `canRecallItem`), đảm bảo trên mobile `< 640px` badge nằm bên trái và cụm `[Đổi hạn] [Thu hồi]` nằm gọn cạnh nhau bên phải.
- **Đặc tả nút `"Đổi hạn"`:**
  - Component: `<Button ref={...} type="button" variant="ghost" size="sm" disabled={busy}>`
  - Icon + nhãn: `<CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />` + `<span>Đổi hạn</span>`
  - Class: `"relative h-8 gap-1 px-2 text-muted-foreground hover:bg-accent hover:text-foreground sm:h-7"`
  - Thuộc tính A11y & QA:
    - `data-testid={`session-edit-deadline-btn-${ca.id}`}`
    - `aria-label={`Đổi hạn nộp ${ca.title}`}`
    - `title="Đổi hạn nộp"`

- **ASCII Wireframe dòng bài tập trong `SessionMaterialsModal`:**

```text
Desktop (>= 640px):
+-----------------------------------------------------------------------------------+
| Writing Task 2 — Climate Change            [Làm trên hệ thống] [Cal] Đổi hạn [Undo] Thu hồi |
| Hạn 23:59 16/12/2026 · 0/10 đã nộp                                                |
+-----------------------------------------------------------------------------------+

Mobile (< 640px):
+-----------------------------------------------+
| Writing Task 2 — Climate Change               |
| Hạn 23:59 16/12/2026 · 4/10 đã nộp            |
| [Làm trên hệ thống]             [Cal] Đổi hạn |
+-----------------------------------------------+
```

- **Stacked Modal, Giữ nguyên mở & Focus Return:**
  - Mount `{editingAssignment && <EditAssignmentDeadlineModal ... />}` là **sibling bên ngoài `<Modal>` của `SessionMaterialsModal`** (cùng cấp với `<RecallClassAssignmentModal>` ở dòng `992`).
  - Tra `currentClass = data.classes.find((c) => c.id === classId)` để truyền `className={className ?? currentClass?.name}`, `classSchedule={currentClass?.schedule}`, `activeStudentIds={currentClass?.studentIds}`.
  - Khi bấm `"Lưu hạn nộp"` thành công hoặc bấm `"Hủy"` / `Escape`: chỉ `setEditingAssignment(null)`, **TUYỆT ĐỐI GIỮ NGUYÊN MỞ `SessionMaterialsModal`** (`materialsDateISO`). Nhờ `DataProvider` refetch `['kernel']`, prop `sessionAssignments` tự động cập nhật `Hạn {mới}` ngay trong dòng bài tập phía dưới.
  - Focus return: lưu ref nút `"Đổi hạn"` theo `ca.id`; khi đóng/lưu `EditAssignmentDeadlineModal`, trả focus về đúng nút `"Đổi hạn"` vừa bấm (fallback `closeBtnRef.current?.focus()` nếu bài không còn do 404).

---

### 2.4. Bảng tổng hợp so sánh 3 điểm vào

| Tiêu chí | Điểm vào 1: Tab Bài tập lớp | Điểm vào 2: Lịch sử giao (Ngân hàng đề) | Điểm vào 3: Modal Tài liệu buổi học |
| :--- | :--- | :--- | :--- |
| **File nguồn** | `class-assignments-tab.tsx` | `prompt-preview-panel.tsx` + `assignments/index.tsx` | `session-materials-modal.tsx` |
| **Biến phân quyền** | `canManageAssignments` (`canPublishGrade`) | `canManage` (`canPublishGrade`) | `canManageAssignments` (`canPublishGrade`) |
| **Hiện khi `doneCount > 0` / Quá hạn / Lớp `paused`** | Có | Có | Có |
| **Ẩn với `ta`** | Ẩn hoàn toàn | Ẩn hoàn toàn | Ẩn hoàn toàn |
| **Vị trí DOM** | Ngoài `<button aria-expanded>`, bên trái `"Thu hồi"` | Footer cuối thẻ `historyItems`, bên trái `"Thu hồi"` | Nhóm action phải mỗi dòng `<li>`, bên trái `"Thu hồi"` |
| **Hiển thị nhãn chữ** | `<span className="sr-only @sm:not-sr-only">Đổi hạn</span>` | `<span>Đổi hạn</span>` (luôn hiện) | `<span>Đổi hạn</span>` (luôn hiện) |
| **`data-testid`** | `edit-deadline-btn-${ca.id}` | `history-edit-deadline-btn-${item.assignment.id}` | `session-edit-deadline-btn-${ca.id}` |
| **`aria-label`** | `Đổi hạn nộp bài ${ca.title}` (+ `aria-describedby={metaId}`) | `Đổi hạn nộp ${item.className} · Hạn ${item.dueDisplay}` *(+ ` · Buổi ${dd/mm}` nếu có)* | `Đổi hạn nộp ${ca.title}` |
| **Props ngữ cảnh Modal** | `classGroup.name`, `.schedule`, `.studentIds` | `classGroup?.name`, `.schedule`, `.studentIds` | `className ?? currentClass?.name`, `.schedule`, `.studentIds` |
| **Ngữ cảnh giữ nguyên** | Giữ nguyên `userOpenIds` accordion | Giữ nguyên `selectedId`, `previewTab="history"`, `drawerOpen` | Giữ nguyên mở `SessionMaterialsModal`, cập nhật tại chỗ |
| **Focus return & Fallback** | Nút `"Đổi hạn"` `ca.id` → `focusFirstAssignmentOrTrigger()` | Nút `"Đổi hạn"` `assignment.id` → `historyTabRef ?? searchInputRef` | Nút `"Đổi hạn"` `ca.id` → `closeBtnRef` |

---

## 3. Thiết kế Chi tiết `EditAssignmentDeadlineModal` Dùng chung

Đường dẫn file: `apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx`

### 3.1. Bố cục tổng thể (Desktop `480px` & Mobile `320px`)

```text
Desktop (max-w-[480px], scrollableBody)
+-------------------------------------------------------------------+
| Đổi hạn nộp bài tập                                           [✕] |
| Thay đổi ngày giờ hạn nộp mà không ảnh hưởng đến bài làm hay     |
| điểm đã chấm của học viên.                                        |
+-------------------------------------------------------------------+
| [1. Khối tóm tắt bài tập · bg-muted/40 border]                    |
|   Writing Task 2 — Climate Change                   [● Quá hạn]*  |
|   Lớp IELTS 6.0 · Buổi 10/12 · Hạn hiện tại: 23:59 10/12/2026     |
|   · 4/10 đã nộp · 2 đang làm dở*                                  |
+-------------------------------------------------------------------+
| [2. Chọn nhanh hạn nộp · DuePresetChips]                          |
|   [Hôm nay]  [Ngày mai]  [Cuối buổi]  [Một tuần]                  |
|                                                                   |
|   Ngày hạn nộp mới *             Giờ hạn nộp mới *                |
|   [ 20/12/2026       [Cal] ]     [ 21:00          ]               |
|                                  [17:00] [21:00] [23:59]          |
|                                  Giờ Việt Nam (UTC+7)             |
|   Đã hiểu: Chủ nhật, 20/12/2026 lúc 21:00 (giờ Việt Nam)          |
|   *(hoặc thông báo lỗi validation màu destructive nếu không hợp)* |
+-------------------------------------------------------------------+
| [3. Hộp cảnh báo rút ngắn hạn · chỉ hiện khi M >= 1]*             |
|   [!] Có M học viên đã nộp bài sau mốc hạn mới. Sau khi lưu,      |
|       trạng thái của các học viên này sẽ hiển thị là              |
|       “Đã nộp · trễ hạn”; bài làm và điểm chấm vẫn giữ nguyên.    |
+-------------------------------------------------------------------+
| [4. Tuỳ chọn thông báo học viên]                                  |
|   Khi U > 0:                                                      |
|     [✓] Thông báo hạn nộp mới cho {U} học viên chưa nộp           |
|         Gửi thông báo trong ứng dụng và email (nếu có).           |
|         Học viên đã nộp sẽ không nhận thông báo.                  |
|   Khi U === 0:                                                    |
|     Tất cả học viên đã nộp bài — sẽ không gửi thông báo.          |
|     (hoặc: Không còn học viên đang học nào chưa nộp — sẽ không    |
|      gửi thông báo.)                                              |
+-------------------------------------------------------------------+
| [5. Lỗi API role="alert" / KernelSubmitNotice nếu có]*            |
+-------------------------------------------------------------------+
|                                        [ Hủy ]  [ Lưu hạn nộp ]   |
+-------------------------------------------------------------------+
* Các phần tử có điều kiện chỉ render khi điều kiện thỏa.

Mobile hẹp (320px — p-3 = 12px/bên, bề rộng modal = 296px, scrollableBody)
+-----------------------------------------+
| Đổi hạn nộp bài tập                 [✕] |
| Thay đổi ngày giờ hạn nộp mà không ảnh  |
| hưởng đến bài làm hay điểm đã chấm...   |
+-----------------------------------------+
| [Khối tóm tắt]                          |
| Writing Task 2 — Climate Change         |
| [● Quá hạn]*                            |
| Lớp IELTS 6.0 · Buổi 10/12              |
| Hạn hiện tại: 23:59 10/12/2026          |
| 4/10 đã nộp · 2 đang làm dở*            |
+-----------------------------------------+
| [Hôm nay] [Ngày mai] [Cuối buổi]        |
| [Một tuần]                              |
|                                         |
| Ngày hạn nộp mới *                      |
| [ 20/12/2026                   [Cal] ]  |
| Giờ hạn nộp mới *                       |
| [ 21:00                              ]  |
| [17:00] [21:00] [23:59]                 |
| Giờ Việt Nam (UTC+7)                    |
| Đã hiểu: Chủ nhật, 20/12/2026 lúc 21:00 |
| (giờ Việt Nam)                          |
+-----------------------------------------+
| [✓] Thông báo hạn nộp mới cho 6 học     |
|     viên chưa nộp                       |
|     Gửi thông báo trong ứng dụng và...  |
+-----------------------------------------+
|                    [ Hủy ] [Lưu hạn nộp]|
+-----------------------------------------+
```

### 3.2. Cấu trúc Vỏ Modal & Form
- Sử dụng `<Modal>` chuẩn tại `apps/web/src/components/ui/modal.tsx`:
  - `open={open}`
  - `size="md"` (`max-w-[480px]`)
  - `scrollableBody={true}`: cố định Header + Footer, thân giữa cuộn mượt ở viewport chiều cao thấp (ví dụ `320×568` hoặc `375×667`), trong khi popover lịch `DatePickerInput` dùng `Popover.Portal` với `z-[110]` nên luôn nổi lên trên `z-100` không bị cắt bởi `overflow-y-auto`.
  - `onClose={submit.saving ? noopClose : handleRequestClose}`: khóa backdrop click, nút `✕` và `Escape` trong lúc đang gửi API.
  - `title="Đổi hạn nộp bài tập"`
  - `description="Thay đổi ngày giờ hạn nộp mà không ảnh hưởng đến bài làm hay điểm đã chấm của học viên."`
- Bọc phần thân trong `<form id={formId} onSubmit={(e) => { e.preventDefault(); void handleSubmit(); }} noValidate>` để `<Modal>` tự áp `[&>form]:flex [&>form]:flex-col [&>form]:gap-4` (nhịp `16px`) và nút `"Lưu hạn nộp"` trong `footer` gắn `type="submit" form={formId}`.

### 3.3. Khối Tóm tắt Bài tập (`data-testid="edit-deadline-summary"`)
- **Container:** `space-y-1.5 rounded-md border border-border bg-muted/40 p-3 text-sm`.
- **Hàng tiêu đề:** `flex flex-wrap items-start justify-between gap-2`:
  - Tên bài: `<p className="min-w-0 flex-1 break-words font-medium text-foreground">{assignment.title}</p>`.
  - Badge `Quá hạn` (hiện khi `rollupStatus(assignment, todayVN, effectiveNowMs).label === "Quá hạn"`):
    ```tsx
    <span
      data-testid="edit-deadline-overdue-badge"
      className="inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-destructive/40 bg-destructive-soft px-2 py-0.5 font-medium text-foreground text-xs"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
      Quá hạn
    </span>
    ```
    *(Bắt buộc dùng nền `bg-destructive-soft` + chữ `text-foreground` + chấm `bg-destructive` thay vì `StatusTag tone="danger"` để đạt WCAG AA trên Dark mode — xem Mục 4.3).*
- **Dòng meta phụ (`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs tabular-nums`):**
  - Ghép tuần tự bằng dấu phân tách `<span aria-hidden="true">·</span>`:
    1. Nếu có `className`: `<span>{`Lớp ${className}`}</span>`
    2. Nếu `assignment.sessionDate`: `<span>{`Buổi ${formatSessionDate(assignment.sessionDate)}`}</span>`
    3. Luôn có: `<span>{`Hạn hiện tại: ${fmtDueDisplay(assignment.due, assignment.dueAt)}`}</span>`
    4. Luôn có: `<span>{`${submittedCount}/${totalTargets} đã nộp`}</span>`
    5. Chỉ khi `inProgressCount > 0`: `<span data-testid="edit-deadline-in-progress-count">{`${inProgressCount} đang làm dở`}</span>`

### 3.4. Quy tắc Prefill, Reset & Preset chọn nhanh
- **Khởi tạo giá trị từ `assignment`:**
  - `parsedDueAtMs = assignment.dueAt ? Date.parse(assignment.dueAt) : Number.NaN`
  - `hasValidDueAt = Number.isFinite(parsedDueAtMs)`
  - `initialDue = hasValidDueAt ? vietnamDateKeyOf(new Date(parsedDueAtMs)) : assignment.due`
  - `initialDueTime = hasValidDueAt ? formatVietnamTimeHHMM(parsedDueAtMs) : "23:59"`
- **Reset đồng bộ:** Khi `open` chuyển `false → true` hoặc `assignment?.id` thay đổi:
  - Reset `due = initialDue`, `dueTime = initialDueTime`, `duePreset = null`, `dueDateInvalid = false`, `dueTimeInvalid = false`, `dueTouched = false`, `dueTimeTouched = false`, `notifyStudents = true`, `validationNowMs = Date.now()`, `formResetKey += 1`, và gọi `submit.reset()`.
  - Gắn `key={`due-date-${formResetKey}`}` và `key={`due-time-${formResetKey}`}` cho `DatePickerInput` và `TimeInput24h` (và tăng `formResetKey` mỗi khi bấm preset chip) để ép 2 input xóa `draftText` nội bộ theo chuẩn `AssignClassPromptModal`.
- **Preset chọn nhanh (`DuePresetChips`):**
  - Tái sử dụng `<DuePresetChips active={duePreset} sessionAvailable={sessionDueAvailable} disabled={submit.saving || submit.submitBlocked || terminalBlocked} onSelect={applyDuePreset} />`:
    - `Hôm nay`: `{ date: todayVN, time: "23:59" }`
    - `Ngày mai`: `{ date: addDaysISO(todayVN, 1), time: "21:00" }`
    - `Cuối buổi`: gọi `nextSessionDue(schedule ? [schedule] : [], freshTodayVN, freshNowMs)` từ `classSchedule`; tự disable + tooltip `"Chọn lớp có lịch học để lấy giờ cuối buổi."` nếu không có lịch hợp lệ hoặc không có buổi tương lai trong 14 ngày.
    - `Một tuần`: `{ date: addDaysISO(todayVN, 7), time: "21:00" }`
  - Khi giáo viên tự gõ ngày hoặc giờ → `setDuePreset(null)`.

### 3.5. Cặp Input Ngày & Giờ (`UTC+7`) & Validation Realtime
- **Layout:** `<div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">`
  - **Cột 1 — Ngày hạn nộp mới (`DatePickerInput`):**
    - `<label htmlFor="edit-deadline-date-input" className="font-medium text-foreground text-xs">Ngày hạn nộp mới <span aria-hidden="true" className="text-destructive">*</span></label>`
    - `id="edit-deadline-date-input"`, `data-testid="edit-deadline-date-input"`, `placeholder="dd/mm/yyyy"`, `required`, `minDateISO={todayVN}`, `todayISO={todayVN}`, `disabled={submit.saving || submit.submitBlocked || terminalBlocked}`.
    - `aria-invalid={dueDateInvalid || dueDateMissing || (dueValidDate && !dueDateNotPast)}`
    - `aria-describedby={dueErrorMsg || dueOk ? "edit-deadline-due-feedback" : undefined}`
  - **Cột 2 — Giờ hạn nộp mới (`TimeInput24h`):**
    - `<label htmlFor="edit-deadline-time-input" className="font-medium text-foreground text-xs">Giờ hạn nộp mới <span aria-hidden="true" className="text-destructive">*</span></label>`
    - `id="edit-deadline-time-input"`, `data-testid="edit-deadline-time-input"`, `placeholder="HH:mm"`, `required`, `minTimeHHMM={due === todayVN ? formatVietnamTimeHHMM(effectiveNowMs) : undefined}`, `disabled={submit.saving || submit.submitBlocked || terminalBlocked}`.
    - `aria-invalid={dueTimeInvalid || dueTimeMissing || (dueDateNotPast && dueTimeValid && !dueTimeNotPast)}`
    - `aria-describedby` kết hợp `edit-deadline-due-timezone` và (`edit-deadline-due-feedback` nếu có).
    - Phụ đề cố định ngay dưới `TimeInput24h`:
      `<span id="edit-deadline-due-timezone" className="text-muted-foreground text-xs">Giờ Việt Nam (UTC+7)</span>`
- **Thứ tự ưu tiên thông báo dưới cụm ngày/giờ (`id="edit-deadline-due-feedback"`):**
  1. `dueDateInvalid || dueDateMissing`:
     `"Ngày không hợp lệ — nhập theo định dạng dd/mm/yyyy (ví dụ 06/11/2026)."` (`role="alert"`, `text-destructive text-xs font-medium`)
  2. `dueTimeInvalid || dueTimeMissing`:
     `"Giờ không hợp lệ — nhập theo định dạng 24h HH:mm (ví dụ 23:59)."`
  3. `dueValidDate && !dueDateNotPast` *(kể cả vừa mở modal cho bài quá hạn)*:
     `"Chọn hạn nộp từ hôm nay trở đi."`
  4. `dueDateNotPast && dueTimeValid && !dueTimeNotPast` *(giờ `<= now` hôm nay trừ `23:59`)*:
     `"Giờ hạn nộp hôm nay phải sau thời điểm hiện tại."`
  5. Khi `dueOk === true`:
     `<p id="edit-deadline-due-feedback" data-testid="edit-deadline-due-preview" className="text-muted-foreground text-xs">Đã hiểu: <strong className="font-medium text-foreground">{formatViWeekdayDate(due)} lúc {normalizedDueTime}</strong> (giờ Việt Nam)</p>`

### 3.6. Hộp Cảnh báo Rút ngắn Hạn (`data-testid="edit-deadline-shorten-warning"`)
- **Điều kiện hiển thị:** `dueOk && Number.isFinite(dueAtMs)` và `newlyLateCount >= 1`, với:
  `newlyLateCount = assignment.targets.filter((t) => t.submittedAt !== null && Number.isFinite(Date.parse(t.submittedAt)) && Date.parse(t.submittedAt) > dueAtMs).length`
- **Hành vi:** **Non-blocking** — chỉ cung cấp thông tin, **KHÔNG** khóa nút `"Lưu hạn nộp"`.
- **Markup & Token Contrast-safe (khớp `RecallClassAssignmentModal:172-184`):**
  ```tsx
  <div
    role="note"
    data-testid="edit-deadline-shorten-warning"
    className="flex items-start gap-2.5 rounded-md border border-warn/60 bg-warn-soft px-3 py-2.5 text-foreground text-xs leading-relaxed"
  >
    <AlertTriangle
      aria-hidden="true"
      className="mt-0.5 size-4 shrink-0 text-warn"
    />
    <p>
      {`Có ${newlyLateCount} học viên đã nộp bài sau mốc hạn mới. Sau khi lưu, trạng thái của các học viên này sẽ hiển thị là “Đã nộp · trễ hạn”; bài làm và điểm chấm vẫn giữ nguyên.`}
    </p>
  </div>
  ```
- **Lưu ý triển khai/QA (`tech-spec.md` Pitfall #7):** Do ngày hạn mới phải `>= todayVN` và giờ phải sau `now` (trừ `23:59` hôm nay), trong thực tế cảnh báo xuất hiện ở cửa sổ `todayVN 23:59:xx` (HV nộp `23:59:10`, chỉnh/chốt `23:59:00`), lệch đồng hồ client/server, hoặc dữ liệu kiểm thử. UI luôn thực thi đúng công thức so sánh trên và không chặn lưu.

### 3.7. Khối Tùy chọn Thông báo Học viên (`U = activeUnsubmittedCount`)
- **Công thức tính `{U}` khớp 100% Server (`tech-spec.md` §0.2.3):**
  - `totalTargets = assignment.targets.length`
  - `submittedCount = assignment.targets.filter((t) => isSubmissionTargetSubmitted(t)).length`
  - `activeSet = activeStudentIds ? new Set(activeStudentIds) : null`
  - `activeUnsubmittedCount = assignment.targets.filter((t) => !isSubmissionTargetSubmitted(t) && (activeSet === null || activeSet.has(t.studentId))).length`
- **Trường hợp 1 — Còn học viên đang học chưa nộp (`U > 0`):**
  - Hiển thị checkbox tùy chỉnh chuẩn Design System v2 (vùng chạm `min-h-11`, hỗ trợ `forced-colors:appearance-auto`, `data-testid="edit-deadline-notify-checkbox"`), mặc định **`checked={true}`**:
    - Nhãn chính: `Thông báo hạn nộp mới cho {U} học viên chưa nộp`
    - Phụ đề (`id="edit-deadline-notify-help"`, gắn `aria-describedby` vào `<input type="checkbox">`): `Gửi thông báo trong ứng dụng và email (nếu có). Học viên đã nộp sẽ không nhận thông báo.`
- **Trường hợp 2 — Không còn học viên đang học chưa nộp (`U === 0`):**
  - **Ẩn hoàn toàn** checkbox (API nhận `notifyStudents` từ state nhưng server cũng bỏ qua vì không có recipient hợp lệ).
  - Hiển thị khung ghi chú (`data-testid="edit-deadline-notify-empty"`, `rounded-md border border-border bg-muted/30 px-3 py-2 text-muted-foreground text-xs leading-relaxed`) theo **2 biến thể chính xác của `tech-spec.md` §0.2.3:**
    - Nếu `submittedCount === totalTargets`:
      `Tất cả học viên đã nộp bài — sẽ không gửi thông báo.`
    - Nếu `submittedCount < totalTargets` *(tất cả học viên chưa nộp còn lại trong `targets` đều đã nghỉ hoặc chuyển lớp, không nằm trong `activeStudentIds`)*:
      `Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo.`

### 3.8. Ma trận Trạng thái Nút Lưu, Xử lý Lỗi API, Reconcile & Toast

- **Công thức khóa nút `"Lưu hạn nộp"`:**
  - `isUnchanged = hasValidDueAt && due === initialDue && normalizedDueTime === initialDueTime`
  - `terminalBlocked = failureStatus === 403 || failureStatus === 404 || failureCode === CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND`
  - `saveDisabled = submit.saving || submit.submitBlocked || terminalBlocked || !dueOk || isUnchanged`
- **Re-sample thời gian khi Submit:** Trong `handleSubmit()`, lấy lại `clickNowMs = Date.now()`, cập nhật `validationNowMs = clickNowMs` và kiểm tra lại `clickTimeOk` với `clickNowMs` trước khi gọi `submit.run(...)` để xử lý trường hợp giáo viên mở modal để qua phút.

| Tình huống / Trạng thái | Nút phụ (Trái) | Nút chính `"Lưu hạn nộp"` | Thông báo trên Modal / Toast |
| :--- | :--- | :--- | :--- |
| **1. Vừa mở bài có `dueAt`, chưa sửa gì (`isUnchanged`)** | `Hủy` (bấm được) | **Disabled** (`Lưu hạn nộp`) | Không hiện lỗi nếu hạn hiện tại còn ở tương lai; nếu đang quá hạn hiện dòng `"Chọn hạn nộp từ hôm nay trở đi."` |
| **2. Vừa mở bài legacy `dueAt === null`, ngày cũ `>= todayVN`** | `Hủy` | **Enabled** (`Lưu hạn nộp`) | Giờ prefill `"23:59"`, `isUnchanged = false` để giáo viên bấm 1 lần chốt `dueAt` |
| **3. Ngày/giờ sai định dạng hoặc ở quá khứ** | `Hủy` | **Disabled** | Dòng lỗi màu `--destructive` ngay dưới cụm ngày/giờ |
| **4. Đã đổi sang mốc hợp lệ (hoặc rút ngắn hạn `M >= 1`)** | `Hủy` | **Enabled** | Hiện dòng preview `"Đã hiểu: ..."` (+ hộp cảnh báo `warn-soft` nếu `M >= 1`) |
| **5. Đang gửi (`submit.saving === true`)** | `Hủy` (**Disabled**) | **Disabled** (`Đang lưu…`) | Khóa `onClose` (backdrop, `✕`, `Escape`) và khóa thay đổi input |
| **6. API trả `400 INVALID_DATE` / `PAST_TIME`** | `Hủy` | Tùy trạng thái input (nếu giờ vừa trôi qua, nút tự khóa sau re-sample `clickNowMs`) | Giữ mở modal + giữ input + `role="alert"` hiển thị lỗi tiếng Việt từ `lockFailureMessage` |
| **7. API trả `403 FORBIDDEN`** | Đổi nhãn → **`Đóng`** | **Ẩn hoàn toàn** (`terminalBlocked`) | `role="alert"`: `"Bạn không có quyền điều chỉnh hạn nộp bài tập này."` |
| **8. API trả `404 ASSIGNMENT_NOT_FOUND`** | Đổi nhãn → **`Đóng`** | **Ẩn hoàn toàn** (`terminalBlocked`) | `role="alert"`: `"Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại."` + tự `refresh()` |
| **9. Lỗi mạng / Refresh fail (`committed` / `unknown` / `reconcile-failed`)** | `Hủy` | **Disabled** (`submitBlocked`) | Hiện `<KernelSubmitNotice>` với nút `"Tải lại"` / `"Tải lại & kiểm tra"` / `"Thử tải lại"` |
| **10. Lưu thành công (`res.kind === "refreshed"`)** | — (đóng Modal) | — (đóng Modal) | Đóng Modal, invalidate `["kernel", "grading"]` (nếu `changed !== false`) và `notificationLogsAllQueryKey` (nếu `notifiedStudentCount > 0`), gọi `toast.success(...)` |

- **Quy tắc Toast sau thành công:**
  - Nếu `res.notifiedStudentCount > 0`:
    `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy} và gửi thông báo cho {N} học viên chưa nộp.`
  - Nếu `res.notifiedStudentCount === 0` (hoặc không có field):
    `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy}.`
  - Nếu hoàn tất qua luồng `handleReconcile()` (khôi phục sau `committed`/`unknown`):
    `Đã đồng bộ danh sách bài đã giao.`

---

## 4. Audit Design System v2 & Kiểm định Contrast Light / Dark Mode

### 4.1. Rà soát Token (100% từ `packages/ui/src/styles/globals.css`)
- **Tuân thủ tuyệt đối:** Không sử dụng mã hex cứng, không sử dụng token cũ của v1 (`--accent-on`, `--text-hot`, `--accent-soft`, `--radius-pill`).
- **Danh sách token dùng trong toàn tính năng:**
  - Bề mặt & viền: `--card`, `--background`, `--foreground`, `--muted`, `--muted-foreground`, `--border`, `--input`, `--accent`, `--accent-foreground`.
  - Hành động chính & Focus: `--primary`, `--primary-foreground`, `--ring`, `--focus-ring`.
  - Trạng thái: `--warn`, `--warn-soft`, `--destructive`, `--destructive-soft`, `--danger`.
  - Typography: `Be Vietnam Pro` (`--font-sans`), `tabular-nums` cho mọi chuỗi ngày/giờ và tỷ lệ nộp, `text-base md:text-sm` trên `inputCls` của `DatePickerInput` & `TimeInput24h` (16px trên mobile chặn iOS Safari auto-zoom).

### 4.2. Bảng đo Contrast thực tế (OKLCH → sRGB gamma compositing)

| Cặp Thành phần / Bề mặt | Token Chữ / Icon & Nền | Light Mode | Dark Mode | Ngưỡng WCAG | Kết quả |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Văn bản chính thân Modal** (`scrollableBody`) | `--foreground` trên `--card` | **19.79:1** | **17.16:1** | ≥ 4.5:1 | **PASS (AAA)** |
| **Mô tả header & nhãn phụ** | `--muted-foreground` trên `--card` | **7.44:1** | **6.91:1** | ≥ 4.5:1 | **PASS (AA+)** |
| **Tên bài trong khối tóm tắt** | `--foreground` trên `bg-muted/40` | **19.12:1** | **17.45:1** | ≥ 4.5:1 | **PASS (AAA)** |
| **Metadata trong khối tóm tắt** | `--muted-foreground` trên `bg-muted/40` | **7.19:1** | **6.43:1** *(card)* / **7.03:1** *(bg)* | ≥ 4.5:1 | **PASS (AA+)** |
| **Nút `"Lưu hạn nộp"`, chip chọn, checkbox tick** | `--primary-foreground` trên `--primary` | **17.16:1** | **14.22:1** | ≥ 4.5:1 | **PASS (AAA)** |
| **Hover nút `"Đổi hạn"` & chip chưa chọn** | `--accent-foreground` trên `--accent` | **16.42:1** | **14.48:1** | ≥ 4.5:1 | **PASS (AAA)** |
| **Chữ cảnh báo rút ngắn hạn** | `--foreground` trên `--warn-soft` | **16.26:1** | **12.86:1** *(card)* / **14.92:1** *(bg)* | ≥ 4.5:1 | **PASS (AAA)** |
| **Icon `<AlertTriangle>` cảnh báo** | `--warn` trên `--warn-soft` | **4.15:1** | **7.82:1** *(card)* / **9.07:1** *(bg)* | ≥ 3.0:1 *(Non-text)* | **PASS** |
| **Thông báo lỗi validation & API `role="alert"`** | `--destructive` trên `--card` | **4.76:1** | **6.19:1** | ≥ 4.5:1 | **PASS (AA)** |
| **Badge `Quá hạn` trong khối tóm tắt** | `--foreground` trên `--destructive-soft` *(trên `muted/40`)* | **15.46:1** | **14.96:1** *(bg)* | ≥ 4.5:1 | **PASS (AAA)** |
| **Chấm tròn badge `Quá hạn`** | `--destructive` trên `--destructive-soft` *(trên `muted/40`)* | **3.72:1** | **5.40:1** | ≥ 3.0:1 *(Non-text)* | **PASS** |
| **Viền `DatePickerInput`, `TimeInput24h`, checkbox chưa tick** | `--input` trên `--card` | **4.73:1** | **6.91:1** | ≥ 3.0:1 *(Non-text)* | **PASS** |
| **Chữ trong input & nút outline Dark mode** | `--foreground` trên `bg-input/30` | **19.79:1** | **9.87:1** *(card)* / **11.36:1** *(bg)* | ≥ 4.5:1 | **PASS (AAA)** |

### 4.3. Các Anti-pattern Contrast đã Audit & Bắt buộc tránh
1. **KHÔNG dùng `StatusTag tone="danger"` hoặc `Badge variant="destructive"` (`bg-destructive text-white`) cho badge `Quá hạn` trong Modal:** Trên Dark mode, `--destructive` là `oklch(0.704 0.191 22.216)` nên chữ trắng trên nền đỏ sáng chỉ đạt **`2.89:1` (TRƯỢT WCAG AA)**. Bắt buộc dùng pill `border-destructive/40 bg-destructive-soft text-foreground` kèm chấm `bg-destructive`.
2. **KHÔNG dùng `text-warn` cho văn bản bên trong `bg-warn-soft`:** Trên Light mode, `--warn` trên `--warn-soft` chỉ đạt **`4.15:1` (TRƯỢT AA 4.5:1 cho chữ thường)**. Chỉ dùng `text-warn` cho icon `<AlertTriangle aria-hidden="true" />`; văn bản bắt buộc là `text-foreground` (`16.26:1`).
3. **KHÔNG đặt `text-destructive` lên nền `bg-destructive-soft`:** Tương phản chữ đỏ trên nền hồng nhạt chỉ đạt **`4.31:1` (Light) / `4.02:1` (Dark)** — đều trượt ngưỡng `4.5:1`. Toàn bộ text lỗi `role="alert"` phải đặt trực tiếp trên `bg-card` / `bg-background`.

---

## 5. Ma trận Responsive 4 Viewports (`1440×900`, `768×1024`, `375×812`, `320px`)

| Thành phần | `1440×900` (Desktop rộng) | `768×1024` (Tablet) | `375×812` (Mobile chuẩn) | `320px` (Mobile hẹp tối thiểu) |
| :--- | :--- | :--- | :--- | :--- |
| **Điểm vào 1 (`ClassAssignmentsTab`)** | Cột lưới `@container` `~436–503px` (`>= @sm`): nút `"Đổi hạn"` hiện icon + chữ `"Đổi hạn"` cạnh `"Thu hồi"`. | Toàn chiều rộng container `~640px` (`>= @sm`): hiện icon + chữ `"Đổi hạn"`. | Container `~343px` (`< @sm`): chỉ hiện icon `<CalendarClock>` `size-8`, chữ ẩn bằng `sr-only`. | Container `~288px` (`< @sm`): icon-only `size-8`, tiêu đề `break-words`, `0px` tràn ngang. |
| **Điểm vào 2 (`PromptPreviewPanel`)** | Chế độ Split pane `<aside>` (`360px` hoặc `392px` ở `2xl`): hàng footer thẻ hiện `Buổi ...` bên trái + `[Cal] Đổi hạn` bên phải. | Chế độ Slide-over drawer (`440px`, `z-50`): giữ nguyên mở khi Modal (`z-100`) bật lên trên. | Slide-over drawer rộng `100vw` (`375px`): cụm nút wrap `flex-wrap`, nút `"Đổi hạn"` cao `h-8` (`32px`). | Slide-over drawer rộng `100vw` (`320px`): footer `flex-wrap justify-between`, `Buổi ...` và nút tự xuống hàng gọn khi tên dài. |
| **Điểm vào 3 (`SessionMaterialsModal`)** | Row ngang `sm:flex-row sm:items-center`: badge `"Làm trên hệ thống"` + `[Cal] Đổi hạn` (+ `[Undo] Thu hồi`) nằm thẳng hàng phải. | Row ngang `sm:flex-row`: đủ chỗ trên 1 hàng (`max-w-2xl` / `max-w-4xl`). | Xếp dọc `flex-col`: dòng 1 tên bài, dòng 2 hạn + nộp, dòng 3 badge trái & cụm nút phải (`h-8`). | Xếp dọc `flex-col`: badge + nút tự wrap `flex-wrap`, không đè chữ, `0px` tràn ngang. |
| **`EditAssignmentDeadlineModal`** | `max-w-[480px]`, padding overlay `sm:p-6`, lưới Ngày/Giờ 2 cột `sm:grid-cols-[1fr_auto]` (TimeInput `sm:w-28`), popover lịch `276px` `align="end"`. | `max-w-[480px]`, 2 cột Ngày/Giờ, `scrollableBody` giữ header/footer cố định khi bàn phím/popover mở. | Rộng `calc(100vw - 24px)` (`351px`), input xếp 1 cột `grid-cols-1`, chữ input `text-base` (`16px`) chặn iOS zoom, checkbox `min-h-11`. | Rộng `calc(100vw - 24px)` (`296px`), preset chip wrap 2 hàng không tràn, popover lịch tự co `max-w-[calc(100vw-16px)]` (`276px` lọt vừa), footer 2 nút vừa 1 hàng. |

---

## 6. Bàn phím (Keyboard), Focus Return & Accessibility (WCAG 2.1 AA)

### 6.1. Thứ tự Focus (Tab Order) trong `EditAssignmentDeadlineModal`
1. Nút đóng `✕` (`aria-label="Đóng"`) ở góc trên phải Header *(theo cơ chế auto-focus phần tử focusable đầu tiên của `Modal.tsx:99`)*.
2. 4 nút preset trong `<fieldset aria-label="Chọn nhanh hạn nộp">` (`Hôm nay` → `Ngày mai` → `Cuối buổi` [bỏ qua nếu disabled] → `Một tuần`).
3. Ô nhập `Ngày hạn nộp mới` (`#edit-deadline-date-input`) → nút trigger mở lịch (`aria-label="Chọn ngày"`).
4. Ô nhập `Giờ hạn nộp mới` (`#edit-deadline-time-input`) → các nút mốc giờ gợi ý (`17:00`, `21:00`, `23:59` trong `<fieldset aria-label="Mốc giờ gợi ý">`).
5. Checkbox `"Thông báo hạn nộp mới cho {U} học viên chưa nộp"` *(khi `U > 0`)*.
6. Nút phụ `Tải lại` trong `<KernelSubmitNotice>` *(chỉ khi đang có notice)*.
7. Footer: nút `Hủy` (hoặc `Đóng` khi terminal) → nút `Lưu hạn nộp` *(nếu enabled và chưa terminal)*.

### 6.2. Hành vi phím `Escape` & `Enter` phân tầng
- **`Escape` phân tầng (`openModalStack`):**
  1. Nếu popover lịch `DatePickerInput` đang mở → `Popover.Popup` chặn nổi bọt (`e.stopPropagation()`), chỉ đóng popover lịch và giữ nguyên Modal.
  2. Nếu không có popover và Modal đang không `saving` → `Modal` trên cùng (`openModalStack`) gọi `onClose()`, **không** đóng `SessionMaterialsModal` hay slide-over drawer `PromptPreviewPanel` phía dưới.
  3. Nếu đang `saving === true` → bỏ qua `Escape` để tránh bỏ dở request đang chạy.
- **`Enter`:**
  - Nếu đang gõ ngày/giờ chưa hợp lệ trong `DatePickerInput` / `TimeInput24h`, chính component đó gọi `event.preventDefault()` để không submit nhầm dữ liệu dở dang.
  - Khi đang focus trên input hợp lệ hoặc checkbox và điều kiện `saveDisabled === false` → bấm `Enter` submit `<form>`.

### 6.3. Bảng Focus Return & Fallback

| Điểm vào | Lưu ref trước khi mở | Focus trả về khi Đóng / Lưu thành công | Fallback khi nút gốc không còn (lỗi `404` + `refresh()`) |
| :--- | :--- | :--- | :--- |
| **1. `ClassAssignmentsTab`** | `editBtnRefs.current.get(ca.id)` | `requestAnimationFrame(() => editBtnRefs.current.get(triggerId)?.focus())` | `focusFirstAssignmentOrTrigger()` (nút toggle đầu → empty/header assign button) |
| **2. `PromptPreviewPanel` + `/assignments`** | `editDeadlineBtnRefs.current.get(assignment.id)` | `requestAnimationFrame(() => editDeadlineBtnRefs.current.get(assignmentId)?.focus())` | `historyTabRef.current ?? searchInputRef.current` |
| **3. `SessionMaterialsModal`** | `sessionEditBtnRefs.current.get(ca.id)` | `requestAnimationFrame(() => sessionEditBtnRefs.current.get(assignmentId)?.focus())` | `closeBtnRef.current?.focus()` |

### 6.4. Checklist WCAG 2.1 AA
- [x] **Không nested interactive controls (4.1.2):** Nút `"Đổi hạn"` trong `ClassAssignmentsTab` nằm trong `<div>` anh em ngoài `<button aria-expanded>`.
- [x] **Tên truy cập phân biệt (2.4.4 / 2.4.6):** Mỗi nút `"Đổi hạn"` mang `aria-label` kèm tên bài tập hoặc tên lớp + hạn + buổi; trên `ClassAssignmentsTab` gắn thêm `aria-describedby={metaId}` và giữ chữ `sr-only` khi thu gọn icon-only.
- [x] **Liên kết trường & lỗi (3.3.1 / 3.3.2):** `DatePickerInput` & `TimeInput24h` dùng `<label htmlFor>`, `aria-invalid`, `aria-describedby` nối tới thông báo lỗi / preview / múi giờ `UTC+7`.
- [x] **Live regions đúng mức độ (4.1.3):** Lỗi API dùng `role="alert"`, cảnh báo rút ngắn hạn không chặn dùng `role="note"`, `KernelSubmitNotice` dùng `role="status"` / `role="alert"`.
- [x] **Icon & ký tự trang trí:** Tất cả `<CalendarClock>`, `<AlertTriangle>`, `<Check>`, dấu `*`, chấm tròn màu và dấu `·` đều gắn `aria-hidden="true"`.
- [x] **High Contrast & Motion:** Checkbox tùy chỉnh dùng `forced-colors:appearance-auto` & `forced-colors:hidden` trên icon check; không có hiệu ứng nhấp nháy hay animation dài (`--motion-fast: 150ms`).

---

## 7. Bảng Microcopy tiếng Việt Đối soát 100% (`po-spec.md` & `tech-spec.md`)

| Thành phần / Ngữ cảnh | Copy tiếng Việt chuẩn | Nguồn đối soát |
| :--- | :--- | :--- |
| **Nhãn nút (3 điểm vào) & Tooltip** | Nhãn: `Đổi hạn` · Tooltip: `Đổi hạn nộp` | `po-spec.md` §6 |
| **`aria-label` nút (Tab Bài tập lớp)** | `Đổi hạn nộp bài {title}` | `po-spec.md` §6, `tech-spec.md` §5.4 |
| **`aria-label` nút (Lịch sử giao)** | `Đổi hạn nộp {className} · Hạn {dueDisplay}` *(+ ` · Buổi {dd/mm}` nếu có)* | `po-spec.md` §6, `tech-spec.md` §5.4 |
| **`aria-label` nút (Modal buổi học)** | `Đổi hạn nộp {title}` | `tech-spec.md` §5.4 |
| **Header Modal — Tiêu đề** | `Đổi hạn nộp bài tập` | `po-spec.md` §6 |
| **Header Modal — Mô tả** | `Thay đổi ngày giờ hạn nộp mà không ảnh hưởng đến bài làm hay điểm đã chấm của học viên.` | `po-spec.md` §6 |
| **Badge trạng thái quá hạn** | `Quá hạn` | `po-spec.md` §6 |
| **Tóm tắt bài tập — Meta** | `Lớp {className} · Buổi {dd/mm} · Hạn hiện tại: {HH:mm dd/mm/yyyy} · {submitted}/{total} đã nộp` *(bỏ `Buổi ...` nếu null; thêm ` · {inProgress} đang làm dở` nếu `> 0`)* | `po-spec.md` §6 |
| **Preset chọn nhanh (`DuePresetChips`)** | `Hôm nay`, `Ngày mai`, `Cuối buổi`, `Một tuần` *(tooltip disabled: `Chọn lớp có lịch học để lấy giờ cuối buổi.`)* | `assignment-due-presets.ts`, `due-preset-chips.tsx` |
| **Trường Ngày hạn nộp mới** | Label: `Ngày hạn nộp mới` `*` · Placeholder: `dd/mm/yyyy` | `po-spec.md` §6 |
| **Trường Giờ hạn nộp mới** | Label: `Giờ hạn nộp mới` `*` · Placeholder: `HH:mm` · Phụ đề: `Giờ Việt Nam (UTC+7)` | `po-spec.md` §6 |
| **Dòng xác nhận hợp lệ** | `Đã hiểu: {formatViWeekdayDate(due)} lúc {HH:mm} (giờ Việt Nam)` | `assign-class-prompt-modal.tsx:1169` |
| **Lỗi Validation — Ngày sai / trống** | `Ngày không hợp lệ — nhập theo định dạng dd/mm/yyyy (ví dụ 06/11/2026).` | `po-spec.md` §6, `assign-class-prompt-modal.tsx:396` |
| **Lỗi Validation — Giờ sai / trống** | `Giờ không hợp lệ — nhập theo định dạng 24h HH:mm (ví dụ 23:59).` | `po-spec.md` §6, `assign-class-prompt-modal.tsx:398` |
| **Lỗi Validation — Ngày ở quá khứ** | `Chọn hạn nộp từ hôm nay trở đi.` | `po-spec.md` §6, `tech-spec.md` §5.1 |
| **Lỗi Validation — Giờ đã qua hôm nay** | `Giờ hạn nộp hôm nay phải sau thời điểm hiện tại.` | `po-spec.md` §6, `tech-spec.md` §5.1 |
| **Cảnh báo rút ngắn hạn (`M >= 1`)** | `Có {M} học viên đã nộp bài sau mốc hạn mới. Sau khi lưu, trạng thái của các học viên này sẽ hiển thị là “Đã nộp · trễ hạn”; bài làm và điểm chấm vẫn giữ nguyên.` | `po-spec.md` §6 |
| **Checkbox thông báo (`U > 0`)** | Nhãn: `Thông báo hạn nộp mới cho {U} học viên chưa nộp`<br>Phụ đề: `Gửi thông báo trong ứng dụng và email (nếu có). Học viên đã nộp sẽ không nhận thông báo.` | `po-spec.md` §6 |
| **Ghi chú thông báo (`U === 0`, nộp hết)** | `Tất cả học viên đã nộp bài — sẽ không gửi thông báo.` | `po-spec.md` §6, `tech-spec.md` §0.2.3 |
| **Ghi chú thông báo (`U === 0`, còn target đều đã nghỉ lớp)** | `Không còn học viên đang học nào chưa nộp — sẽ không gửi thông báo.` | `tech-spec.md` §0.2.3 |
| **Footer Modal** | Nút phụ: `Hủy` *(khi terminal: `Đóng`)* · Nút chính: `Lưu hạn nộp` / `Đang lưu…` | `po-spec.md` §6, `tech-spec.md` §5.3 |
| **Lỗi API `403 FORBIDDEN`** | `Bạn không có quyền điều chỉnh hạn nộp bài tập này.` | `po-spec.md` §6, `tech-spec.md` §5.3 |
| **Lỗi API `404 ASSIGNMENT_NOT_FOUND`** | `Bài tập đã được thu hồi trước đó hoặc không còn tồn tại. Dữ liệu đã được tải lại.` | `po-spec.md` §6, `use-kernel-form-submit.ts:47` |
| **Lỗi chung (`useKernelFormSubmit`)** | `Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.` | `use-kernel-form-submit.ts:15` |
| **`KernelSubmitNotice`** | Dùng nguyên bản văn chuẩn `committed` / `unknown` / `reconcile-failed` từ `kernel-submit-notice.tsx` | `tech-spec.md` §5.3 |
| **Toast thành công (`N > 0`)** | `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy} và gửi thông báo cho {N} học viên chưa nộp.` | `po-spec.md` §6 |
| **Toast thành công (`N === 0`)** | `Đã cập nhật hạn nộp thành {HH:mm dd/mm/yyyy}.` | `po-spec.md` §6 |
| **Toast sau `reconcile` thành công** | `Đã đồng bộ danh sách bài đã giao.` | `recall-class-assignment-modal.tsx:93` |
| **Nhật ký thông báo (`/notifications`)** | `Đổi hạn nộp` *(cho event `assignment_deadline_updated`)* | `po-spec.md` §6, `tech-spec.md` §4.1 |
| **Thông báo học viên (Email & In-app)** | Tiêu đề: `Cập nhật hạn nộp bài tập`<br>Nội dung: `Hạn nộp bài tập “{title}” đã được giáo viên điều chỉnh từ {oldDueLabel} sang {newDueLabel}.` | `po-spec.md` §6, `tech-spec.md` §4.2 |

---

## 8. Bảng `data-testid` Đầy đủ cho Dev & QA

### 8.1. `data-testid` mới cần triển khai

| Thành phần | `data-testid` | File / Vị trí | Điều kiện hiển thị |
| :--- | :--- | :--- | :--- |
| **Nút Đổi hạn (Điểm vào 1)** | `edit-deadline-btn-${ca.id}` | `class-assignments-tab.tsx` | `canManageAssignments === true` (kể cả `doneCount > 0`) |
| **Nút Đổi hạn (Điểm vào 2)** | `history-edit-deadline-btn-${item.assignment.id}` | `prompt-preview-panel.tsx` | `canManage && Boolean(onEditDeadline)` |
| **Nút Đổi hạn (Điểm vào 3)** | `session-edit-deadline-btn-${ca.id}` | `session-materials-modal.tsx` | `canManageAssignments === true` (kể cả `doneCount > 0`) |
| **Khối tóm tắt Modal** | `edit-deadline-summary` | `edit-assignment-deadline-modal.tsx` | Luôn có khi modal mở |
| **Badge Quá hạn trong tóm tắt** | `edit-deadline-overdue-badge` | `edit-assignment-deadline-modal.tsx` | Khi `rollupStatus === "Quá hạn"` |
| **Số lượng đang làm dở** | `edit-deadline-in-progress-count` | `edit-assignment-deadline-modal.tsx` | Khi `inProgressCount > 0` |
| **Input ngày hạn nộp mới** | `edit-deadline-date-input` | `edit-assignment-deadline-modal.tsx` | Luôn có |
| **Input giờ hạn nộp mới** | `edit-deadline-time-input` | `edit-assignment-deadline-modal.tsx` | Luôn có |
| **Dòng xem trước ngày/giờ VN** | `edit-deadline-due-preview` | `edit-assignment-deadline-modal.tsx` | Khi `dueOk && !dueErrorMsg` |
| **Dòng lỗi validation ngày/giờ** | `edit-deadline-due-error` | `edit-assignment-deadline-modal.tsx` | Khi có `dueErrorMsg` |
| **Hộp cảnh báo rút ngắn hạn** | `edit-deadline-shorten-warning` | `edit-assignment-deadline-modal.tsx` | Khi `dueOk && newlyLateCount >= 1` |
| **Checkbox thông báo học viên** | `edit-deadline-notify-checkbox` | `edit-assignment-deadline-modal.tsx` | Khi `activeUnsubmittedCount > 0` |
| **Ghi chú không gửi thông báo** | `edit-deadline-notify-empty` | `edit-assignment-deadline-modal.tsx` | Khi `activeUnsubmittedCount === 0` |
| **Thông báo lỗi API** | `edit-deadline-api-error` | `edit-assignment-deadline-modal.tsx` | Khi có `errorMessage` |
| **Nút Hủy / Đóng** | `edit-deadline-cancel-btn` | `edit-assignment-deadline-modal.tsx` | Luôn có |
| **Nút Lưu hạn nộp** | `edit-deadline-submit-btn` | `edit-assignment-deadline-modal.tsx` | Ẩn khi `terminalBlocked === true` |

### 8.2. `data-testid` hiện hữu có liên quan để kiểm thử đồng bộ
- Điểm vào 1: `assign-title-${ca.id}`, `assign-meta-${ca.id}`, `assign-footer-${ca.id}`, `assign-tags-${ca.id}`, `recall-assignment-btn-${ca.id}`.
- Điểm vào 2: `history-recall-btn-${item.assignment.id}`.
- Điểm vào 3: `session-assigned-section`, `session-recall-btn-${ca.id}`.

---

## 9. Checklist Nghiệm thu UX/UI cho Dev (`Hải`) & QA (`Trang`)

1. **Đủ 3 điểm vào & RBAC:** Nút `"Đổi hạn"` xuất hiện ở Tab Bài tập lớp, Tab Lịch sử giao (cả split pane lẫn drawer) và Modal Tài liệu buổi học cho `owner`/`admin`/`teacher`/`class_teacher` kể cả khi `doneCount > 0`, quá hạn hoặc lớp `paused`; ẩn hoàn toàn với `ta`.
2. **A11y cấu trúc Tab Bài tập lớp:** `edit-deadline-btn-${ca.id}` nằm hoàn toàn ngoài `<button aria-expanded>`, và bo góc trái `<button aria-expanded>` dùng `canManageAssignments` thay cho `canRecallItem`.
3. **Prefill & Legacy `dueAt === null`:** Mở bài thường prefill đúng `dd/mm/yyyy` + `HH:mm` VN (nút `"Lưu hạn nộp"` disabled khi chưa sửa); mở bài legacy `dueAt === null` prefill giờ `"23:59"` và cho phép bấm lưu chốt `dueAt` nếu ngày `>= todayVN`.
4. **Reset `DatePickerInput` / `TimeInput24h`:** Bấm preset chip hoặc đóng mở sang bài khác luôn làm mới giá trị hiển thị nhờ tăng `formResetKey`.
5. **Chính xác số đếm `{U}` & 2 biến thể `U === 0`:** Lọc bằng `activeStudentIds` (`classGroup.studentIds`), ẩn checkbox và hiển thị đúng câu khi nộp hết vs khi học viên chưa nộp đều đã nghỉ lớp.
6. **Cảnh báo rút ngắn hạn non-blocking:** Hiển thị hộp `warn-soft` (`role="note"`, chữ `text-foreground`, icon `text-warn`) khi `M >= 1` nhưng vẫn cho bấm `"Lưu hạn nộp"`.
7. **Audit Contrast Light & Dark mode:** Badge `Quá hạn` dùng `bg-destructive-soft text-foreground` + chấm `bg-destructive` (không dùng `StatusTag tone="danger"` để tránh `2.89:1` trên Dark mode); lỗi text đặt trực tiếp trên `--card`.
8. **Xử lý lỗi & Reconcile:** `400 INVALID_DATE`/`PAST_TIME` giữ mở form; `403`/`404` chuyển sang `terminalBlocked` (`Đóng` + tự `refresh()` ở 404); `committed`/`unknown` hiện `<KernelSubmitNotice>`.
9. **Giữ ngữ cảnh & Focus Return:** Lưu xong giữ nguyên `userOpenIds` accordion, giữ nguyên drawer/tab `"history"`, giữ nguyên mở `SessionMaterialsModal` với hạn mới cập nhật ngay tại chỗ, và trả focus về đúng nút `"Đổi hạn"` (hoặc fallback khi 404).
10. **Responsive 320px:** Kiểm tra trên viewport `320×568` & `375×812` — không tràn ngang (`scrollWidth <= clientWidth`), popover lịch không bị cắt, input không gây auto-zoom trên iOS.
