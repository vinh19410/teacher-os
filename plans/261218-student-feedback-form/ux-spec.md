# Đặc tả UX/UI — Hệ thống Form Feedback Học viên & Popup Trigger (Auto + Manual)

> **Worktree:** `/data/projects/teacher-os-feat-student-feedback-form` (nhánh `feat/student-feedback-form`, commit nền `22edc9c1`)  
> **Phạm vi tài liệu:** Đặc tả thiết kế trải nghiệm, kiến trúc thông tin, wireframe, luồng tương tác, trạng thái rỗng/lỗi, copy tiếng Việt, Light/Dark tokens WCAG AA, responsive (`1440px` / `768px` / `375px` / `320px`), accessibility và hợp đồng `data-testid` cho **1 mục điều hướng Admin (`AdminShell`) + 5 bề mặt Quản trị (`apps/admin`, `/admin/feedback*`) + 1 bề mặt Popup Học viên (`apps/student`)**.  
> **Ranh giới tuyệt đối:** Không sửa code sản phẩm (`apps/*`, `packages/*`), không tạo/sửa `po-spec.md` hay `tech-spec.md`.  
> **Nguồn tham chiếu hệ thống đã khảo sát:**
> - Design system & quy chuẩn: `DESIGN.md`, `REVIEW.md`, `AGENTS.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/web-kit/{button,card,chip-filter,field}.tsx`, `packages/ui/src/components/{back-button,dropdown-menu,theme-toggle}.tsx`
> - Cổng Admin (`apps/admin`): `apps/admin/index.html`, `apps/admin/src/components/layout/admin-shell.tsx` (+ `admin-shell.test.tsx`), `apps/admin/src/routes/__root.tsx`, `apps/admin/src/routes/_auth/route.tsx`, `apps/admin/src/routes/_auth/zoom.tsx`, `apps/admin/src/components/zoom/zoom-account-form-dialog.tsx`, `apps/admin/src/routes/_auth/library/tests/{index,$testId}.tsx`, `apps/admin/src/routes/_auth/library/packs/index.tsx`, `apps/admin/src/components/library/card-tabs.tsx`
> - Cổng Học viên (`apps/student`): `apps/student/src/components/layout/{student-shell,org-switcher,student-nav}.tsx`, `apps/student/src/routes/_auth/{route,index}.tsx`, `apps/student/src/components/placement/placement-prompt-modal.tsx`
> - Hợp đồng & schema: `packages/db/src/schema/class.ts`, `packages/api/src/contracts.ts` (`CLASS_TYPES = ["ielts", "communication"]`), chuẩn mẫu `plans/261216-grading-audio-feedback/ux-spec.md`

---

## 0. Tổng quan, Kiến trúc thông tin (IA) & Ràng buộc tương thích

### 0.1. Ranh giới cổng & Vận hành Đa tổ chức (Multi-org)
- **Cổng Quản trị Admin (`apps/admin`, TanStack Router `basepath: "/admin"`):**
  - Toàn bộ tính năng soạn form khảo sát, thiết lập quy tắc tự động, kích hoạt gửi thủ công và xem thống kê phản hồi nằm hoàn toàn tại Cổng Admin (`apps/admin`), **tách biệt khỏi Cổng Giáo viên (`apps/web`)**.
  - Lưu ý kỹ thuật quan trọng về định tuyến: vì `apps/admin` cấu hình `basepath: "/admin"`, tên route nội bộ trong TanStack Router (`<Link to="...">` và thư mục `apps/admin/src/routes/_auth/`) là `/feedback`, `/feedback/new`, `/feedback/$formId` — tương ứng URL trình duyệt `/admin/feedback`, `/admin/feedback/new`, `/admin/feedback/$formId`. Tuyệt đối không đặt lồng thành `/admin/admin/feedback`.
  - **Hiển thị Tổ chức (Multi-org Safety):** Admin quản lý xuyên nhiều tổ chức (`organization`). Ở **mọi điểm** chọn hoặc hiển thị Lớp học và Học viên (phạm vi quy tắc tự động, modal Trigger thủ công, bảng Lịch sử đợt gửi, bộ lọc và bảng Kết quả phản hồi), giao diện **bắt buộc hiển thị tên tổ chức (`orgName`)** kèm tên lớp / email để tránh Admin chọn nhầm các lớp hoặc học viên trùng tên giữa các tổ chức.
- **Cổng Học viên (`apps/student`):**
  - Render popup `StudentFeedbackModal` khi học viên đăng nhập ở các màn hình học tập an toàn.
  - Đồng bộ theo `activeOrgId` từ `org-switcher` (`useStudentOrgs` / `getActiveStudentOrgId`): khi học viên chuyển tổ chức trong `StudentShell`, hàng đợi khảo sát chờ làm tự động refetch theo tổ chức đang chọn; khi học viên thuộc `> 1` tổ chức, thẻ ngữ cảnh trong popup hiển thị kèm `orgName` để học viên biết mình đang góp ý cho cơ sở/tổ chức nào.

### 0.2. Sơ đồ tuyến đường (Route Map) & Luồng chuyển đổi trạng thái

```text
AdminShell Nav: "Khảo sát học viên" (to="/feedback" -> URL /admin/feedback)
   │
   ├── /admin/feedback (Danh sách Form khảo sát)
   │      ├── [+ Tạo form khảo sát] ─────────► /admin/feedback/new (Tạo mới)
   │      ├── [Gửi khảo sát ngay] ────────────► ManualTriggerModal (chọn form Active)
   │      └── Click tiêu đề / [Sửa] / [Xem] ──► /admin/feedback/$formId?tab=...
   │
   └── /admin/feedback/$formId (4 Tab qua CardTabs, đồng bộ URL ?tab=)
          ├── ?tab=builder   : Nội dung form (Form Builder + Live Preview)
          ├── ?tab=rules     : Quy tắc tự động (Auto-trigger Rules)
          ├── ?tab=triggers  : Gửi thủ công & Lịch sử đợt gửi
          └── ?tab=results   : Kết quả & Phân tích phản hồi
```

#### Vòng đời trạng thái Form (`status`)

| Trạng thái | Nhãn hiển thị | Điều kiện chuyển & Hành vi hệ thống | Hành động hợp lệ |
| :--- | :--- | :--- | :--- |
| **`draft`** | **Nháp** | Form mới tạo hoặc đang soạn. Không chạy auto-trigger, không hiện trong danh sách chọn gửi thủ công. | Sửa, Kích hoạt (`draft` → `active`), Nhân bản, Xóa nháp (nếu chưa có dữ liệu gửi/phản hồi). |
| **`active`** | **Đang hoạt động** | Chuyển từ `draft` yêu cầu: tiêu đề khác rỗng và có `>= 1` câu hỏi hợp lệ (mọi câu `single_choice`/`multiple_choice` phải có `>= 2` lựa chọn khác rỗng, không trùng nhau). Nhận cả Auto-trigger lẫn Manual Trigger. | Sửa (kèm guardrail cảnh báo nếu đã có phản hồi), Trigger ngay, Lưu trữ (`active` → `archived`), Nhân bản. |
| **`archived`** | **Lưu trữ** | Chuyển từ `active`. Ngừng kích hoạt mọi auto-trigger mới và ẩn khỏi danh sách gửi thủ công; toàn bộ dữ liệu phản hồi & lịch sử đợt gửi vẫn giữ nguyên để tra cứu. Trong modal xác nhận Lưu trữ nêu rõ ảnh hưởng tới các lượt chờ chưa nộp (chỉ áp dụng hoặc huỷ/giữ theo chính sách BE, mặc định ngừng phát sinh lượt mới và giữ nguyên thống kê lịch sử). | Xem nội dung (chỉ đọc hoặc sửa nhẹ mô tả), Xem phản hồi, Kích hoạt lại (`archived` → `active`), Nhân bản. |

### 0.3. Bốn loại câu hỏi chuẩn hóa

| Mã loại (`type`) | Nhãn tiếng Việt | Cách học viên tương tác | Cấu hình Admin hỗ trợ |
| :--- | :--- | :--- | :--- |
| **`single_choice`** | **Chọn 1 đáp án** | Nhóm thẻ chọn radio (`1` lựa chọn). | Nội dung câu, Bắt buộc (`required`), `2..12` lựa chọn văn bản. |
| **`multiple_choice`** | **Chọn nhiều đáp án** | Nhóm thẻ chọn checkbox (`>= 1` lựa chọn khi bắt buộc). | Nội dung câu, Bắt buộc, `2..12` lựa chọn văn bản. |
| **`rating`** | **Đánh giá 1–5 sao** | 5 nút sao (`1..5`), kèm nhãn mức 1 & mức 5. | Nội dung câu, Bắt buộc, nhãn neo mức 1 và mức 5 (tuỳ chọn). |
| **`textarea`** | **Trả lời tự luận** | Ô văn bản nhiều dòng có bộ đếm ký tự. | Nội dung câu, Bắt buộc, placeholder tuỳ chỉnh, giới hạn ký tự (`500` / `1000` / `2000`). |

### 0.4. Ràng buộc Zero-Regression (đã kiểm từ mã nguồn & test hiện hữu)
1. **Bảo toàn hợp đồng test của `AdminShell` (`apps/admin/src/components/layout/admin-shell.test.tsx`):**
   - Giữ nguyên `<aside aria-label="Điều hướng quản trị">` với các lớp `md:w-64 md:items-stretch shrink-0 bg-sidebar border-sidebar-border`.
   - Giữ nguyên `<nav className="flex min-w-0 max-w-full flex-row flex-wrap gap-1 md:grid md:w-full">` (**tuyệt đối không** thêm `shrink-0` vào `<nav>`).
   - Giữ nguyên `<header>` có `gap-3`, khối tên admin `min-w-0 truncate`, và nút `Đăng xuất` giữ `shrink-0`.
   - Bảo toàn 3 mục nav sẵn có (`/library/tests`, `/library/packs`, `/zoom`) cùng hành vi `activeProps={{ "data-active": true }}`.
2. **Bảo toàn luồng Cổng Học viên (`apps/student`):**
   - Không làm ảnh hưởng `PlacementPromptModal`, `OnboardingWizard` (`/onboarding`), `OnboardingChecklistCard`, `WrongRoleNotice`, `NotificationBell` và `org-switcher` (`org-switcher-trigger`, `org-switcher-menu`, `org-switcher-single`).
3. **Làm sạch token (không lặp nợ legacy):**
   - Dù một số file cũ trong `apps/admin` (`test-table.tsx`, `zoom-account-card.tsx`) còn dùng lớp màu Tailwind cứng kiểu legacy, toàn bộ các màn hình mới của **Khảo sát học viên** và **Popup Học viên** bắt buộc dùng 100% token ngữ nghĩa trong `packages/ui/src/styles/globals.css` (`bg-card`, `bg-muted`, `border-input`, `bg-success-soft`, `bg-warn-soft`, `bg-destructive-soft`, `text-foreground`, `text-muted-foreground`), đạt chuẩn tương phản WCAG AA trên cả Light và `.dark`.

---

## 1. Điều hướng Admin (`AdminShell`)

### 1.1. Thay đổi trong `apps/admin/src/components/layout/admin-shell.tsx`
- Bổ sung mục thứ 4 vào mảng `NAV_ITEMS`:
  - `to`: `"/feedback"`
  - `label`: `"Khảo sát học viên"`
  - `icon`: `MessageSquareText` (`lucide-react`)
  - `data-testid`: `"admin-nav-feedback"` (đặt trên `<Link>`)
- **Trạng thái active:**
  - Dùng `activeProps={{ "data-active": true }}` mặc định (prefix match của TanStack Router, không đặt `activeOptions={{ exact: true }}`) để khi admin ở `/admin/feedback`, `/admin/feedback/new`, hoặc `/admin/feedback/$formId` thì mục **"Khảo sát học viên"** luôn được tô sáng (`data-[active]:bg-sidebar-accent data-[active]:font-medium data-[active]:text-sidebar-accent-foreground`).
- **Hỗ trợ đổi Light/Dark trên Admin Header:**
  - `apps/admin/index.html` đã nhúng sẵn `<script src="/theme-init.js"></script>` và `<meta name="color-scheme" content="dark light" />`, nên hệ thống token `.dark` sẵn sàng chạy.
  - Khuyến nghị đặt `<ThemeToggle />` (`@teacher-os/ui/components/theme-toggle`, `size-9`, `aria-label="Giao diện tối"`) bên cạnh nút `Đăng xuất` trong `<header>`, bọc cả hai trong `<div className="flex shrink-0 items-center gap-2">` (nút `Đăng xuất` vẫn giữ nguyên `shrink-0` để khớp `admin-shell.test.tsx`).

### 1.2. Wireframe ASCII — `AdminShell`

```text
Desktop (>= 768px, sidebar w-64):
+------------------------+---------------------------------------------------------+
| [Book] Cô Mỹ Dạy Tiếng | Admin (admin@msmy.io.vn)          [🌙] [↪ Đăng xuất] |
|        Anh · Quản trị  |---------------------------------------------------------|
|------------------------|                                                         |
|  📖 Thư viện đề        |   <Outlet />                                            |
|  🖼 Self Study Plan    |   (Danh sách / Soạn thảo / Quy tắc / Trigger / Kết quả) |
|  🎥 Tài khoản Zoom     |                                                         |
| [💬 Khảo sát học viên] | <-- data-active="true" (bg-sidebar-accent font-medium) |
+------------------------+---------------------------------------------------------+

Mobile (375×812, topbar gập gọn flex-wrap):
+---------------------------------------+
| [Book] Cô Mỹ Dạy Tiếng Anh · Quản trị |
| [📖 Thư viện đề] [🖼 Self Study Plan] |
| [🎥 Tài khoản Zoom]                   |
| [💬 Khảo sát học viên]                |
|---------------------------------------|
| admin@msmy.io.vn      [🌙] [Đăng xuất]|
|---------------------------------------|
| <Outlet />                            |
+---------------------------------------+
```

---

## 2. Bề mặt 1 — Danh sách Form Feedback (`/admin/feedback`)

- **File route:** `apps/admin/src/routes/_auth/feedback/index.tsx`
- **Container:** `<section aria-label="Khảo sát học viên" className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6">`

### 2.1. Header, Thanh lọc URL & Trạng thái đồng bộ
1. **PageHead (`flex flex-wrap items-start justify-between gap-3`):**
   - Trái: `<h1 className="font-semibold text-2xl tracking-tight md:text-3xl">Khảo sát học viên</h1>` + mô tả `text-muted-foreground text-sm`: *"Soạn biểu mẫu khảo sát, thiết lập tự động theo buổi học và gửi popup đến học viên."*
   - Phải (`flex flex-wrap items-center gap-2`):
     - Nút phụ `variant="outline"`: **`Gửi khảo sát ngay`** (`data-testid="admin-feedback-open-trigger-btn"`). Mở `ManualTriggerModal` ở chế độ chọn form tự do. Nếu hiện chưa có form nào ở trạng thái `Đang hoạt động`, nút ở trạng thái `disabled` kèm mô tả `aria-describedby` / tooltip ngắn: *"Cần ít nhất 1 form đang hoạt động để gửi khảo sát."*
     - Nút chính `<Link to="/feedback/new" className={buttonVariants({ variant: "default" })} data-testid="admin-feedback-create-btn">`: `<Plus aria-hidden="true" />` + **`Tạo form khảo sát`**.
2. **Thanh Tìm kiếm & Bộ lọc (đồng bộ URL `?status=all|draft|active|archived&q=&page=`):**
   - Khối Card lọc (`rounded-xl border bg-card p-4 shadow-sm`):
     - **Mobile (`< lg`):** Hiển thị hàng tóm tắt lọc gọn có nút **`Bộ lọc`** (`aria-expanded`) kèm badge số bộ lọc đang bật (`aria-hidden="true"`) — luôn mở trên `>= lg`, có thể thu gọn trên `< lg` theo `REVIEW.md`.
     - Ô tìm kiếm `<Input type="search">` (`placeholder="Tìm theo tiêu đề hoặc mô tả form…"`, `maxLength={120}`, debounce **300ms** trước khi đẩy `?q=` lên URL).
     - `ChipFilter` (`role="group" aria-label="Lọc theo trạng thái form"`): `Tất cả`, `Nháp`, `Đang hoạt động`, `Lưu trữ` — mỗi chip có badge đếm số form `aria-hidden="true"`.
     - Khi có bất kỳ filter nào khác mặc định: hiện nút **`Xóa bộ lọc`** (`variant="ghost"` / `"outline"`, `size="sm"`). Bấm xong xoá sạch input + reset URL về `/feedback`.
   - **Live Region duy nhất:** `<p className="sr-only" aria-live="polite" data-testid="feedback-list-live-status">` thông báo tổng số kết quả (ví dụ: *"Hiển thị 6 biểu mẫu khảo sát."* hoặc *"Không tìm thấy biểu mẫu phù hợp."*).

### 2.2. Cấu trúc Bảng Desktop (`>= 1024px`) & Danh sách Thẻ (`< 1024px`)

#### Các cột trong bảng Desktop (`rounded-xl border bg-card shadow-sm overflow-x-auto`)
1. **Tiêu đề & cấu hình:**
   - Dòng 1: `<Link to="/feedback/$formId">` tên form (`font-medium text-foreground hover:underline`).
   - Dòng 2 (nếu có): mô tả cắt gọn 1 dòng (`line-clamp-1 text-muted-foreground text-xs`).
   - Dòng 3: nhãn cấu hình nhỏ `text-muted-foreground text-xs` (`Cho phép bỏ qua` hoặc `Không cho bỏ qua` · cập nhật lần cuối `dd/MM/yyyy HH:mm`).
2. **Trạng thái:** Badge outline dùng token semantic v2 (chấm màu + chữ `text-foreground`, `whitespace-nowrap`):
   - `active`: `border-success/40 bg-success-soft text-foreground` + chấm `bg-success` + **`Đang hoạt động`**.
   - `draft`: `border-warn/50 bg-warn-soft text-foreground` + chấm `bg-warn` + **`Nháp`**.
   - `archived`: `border-border bg-muted text-muted-foreground` + chấm `bg-muted-foreground` + **`Lưu trữ`**.
3. **Câu hỏi:** `{questionCount} câu` (`tabular-nums whitespace-nowrap`).
4. **Quy tắc tự động:**
   - Tóm tắt ngắn các rule đang bật (tối đa 2 dòng), ví dụ:
     - `Sau buổi 3, 20 · Tất cả lớp`
     - `Cuối khóa · Lớp IELTS (+1 quy tắc)`
   - Nếu không có rule nào đang bật: chữ `text-muted-foreground text-xs` **`Chỉ gửi thủ công`**.
5. **Phản hồi:**
   - Link đi thẳng tới `/feedback/$formId?tab=results`:
     - Khi `sentCount > 0`: **`{respondedCount}/{sentCount}`** (`font-medium tabular-nums`) + phụ đề `({completionRate}%)`.
     - Khi `sentCount === 0`: `0 phản hồi` (`text-muted-foreground text-xs`).
6. **Thao tác nhanh:** (Giữ tối đa 2–3 nút chính ngoài hàng + menu `DropdownMenu` `⋮` `aria-label="Thao tác khác cho {form.title}"` để tránh vỡ bảng):
   - Khi **`Nháp`**: nút **`Sửa`** (Link `/feedback/$formId?tab=builder`), nút **`Kích hoạt`** (`variant="outline"`), menu `⋮` (`Nhân bản`, `Xóa nháp` — màu `variant="destructive"`).
   - Khi **`Đang hoạt động`**: nút **`Trigger ngay`** (mở `ManualTriggerModal` chọn sẵn form này), nút **`Xem phản hồi`** (Link `/feedback/$formId?tab=results`), menu `⋮` (`Sửa nội dung`, `Quy tắc tự động`, `Nhân bản`, `Lưu trữ`).
   - Khi **`Lưu trữ`**: nút **`Xem phản hồi`**, nút **`Kích hoạt lại`**, menu `⋮` (`Xem nội dung`, `Nhân bản`).

#### Thẻ danh sách trên Tablet/Mobile (`< 1024px`)
- Mỗi form là 1 `<Card className="flex flex-col gap-3 p-4">`:
  - Hàng 1: Badge trạng thái + số câu hỏi + nút menu `⋮` (`min-h-11 min-w-11` trên mobile).
  - Hàng 2: Tên form (`font-semibold text-base`) + mô tả ngắn.
  - Hàng 3: Tóm tắt quy tắc tự động + tỷ lệ phản hồi.
  - Hàng 4: Cụm nút hành động chính full-width hoặc `flex-wrap gap-2` (`min-h-11` trên mobile).

### 2.3. Các Dialog xác nhận & Trạng thái Loading / Error / Empty
- **Dialog Kích hoạt (`activate`):** Nếu form chưa đủ điều kiện (thiếu tiêu đề / 0 câu hỏi / câu chọn thiếu `< 2` đáp án), không gửi request kích hoạt mù mà mở dialog hoặc banner inline liệt kê cụ thể các lỗi + nút **`Đi tới trình soạn thảo`**.
- **Dialog Lưu trữ (`archive`):** Giải thích rõ: *"Form sẽ ngừng tự động kích hoạt và không thể chọn để gửi thủ công. Toàn bộ phản hồi và lịch sử đã thu thập vẫn được giữ nguyên. Bạn có thể kích hoạt lại bất cứ lúc nào."* Nút: **`Giữ nguyên`** / **`Xác nhận lưu trữ`**.
- **Dialog Xóa nháp (`delete`):** Chỉ mở được cho bản `draft` chưa phát sinh lượt gửi. Nút **`Hủy`** / **`Xóa bản nháp`** (`variant="destructive"`). Nếu API báo đã phát sinh dữ liệu (`409`), thông báo rõ và gợi ý chuyển sang **`Lưu trữ`**.
- **Loading:** 4 hàng skeleton (`animate-pulse bg-muted rounded-lg`) giữ ổn định chiều cao.
- **Error:** Card `border-destructive/40 bg-destructive-soft text-foreground` + thông báo tiếng Việt + nút **`Thử lại`**.
- **Empty states:**
  - *Chưa có form nào trong hệ thống:* Icon `MessageSquareText`, tiêu đề **"Chưa có form khảo sát học viên nào"**, mô tả *"Tạo biểu mẫu khảo sát đầu tiên để thu thập đánh giá từ học viên sau các buổi học hoặc cuối khóa."*, CTA **`+ Tạo form khảo sát`**.
  - *Không khớp bộ lọc/tìm kiếm:* Tiêu đề **"Không tìm thấy biểu mẫu phù hợp"**, mô tả *"Thử đổi từ khóa hoặc chọn lại trạng thái hiển thị."*, CTA **`Xóa bộ lọc`**.

### 2.4. Wireframe ASCII — `/admin/feedback`

#### Desktop `1440×900`
```text
+---------------------------------------------------------------------------------------------------+
| Khảo sát học viên                                     [ 📤 Gửi khảo sát ngay ] [ + Tạo form ]     |
| Soạn biểu mẫu khảo sát, thiết lập tự động theo buổi học và gửi popup đến học viên.                |
|---------------------------------------------------------------------------------------------------|
| [ 🔍 Tìm theo tiêu đề hoặc mô tả form…                                                          ] |
| Trạng thái: [ Tất cả 8 ]  [ Nháp 2 ]  [ Đang hoạt động 4 ]  [ Lưu trữ 2 ]        [ Xóa bộ lọc ]  |
|---------------------------------------------------------------------------------------------------|
| Tiêu đề & cấu hình         | Trạng thái      | Câu hỏi | Quy tắc tự động      | Phản hồi | Thao tác |
|----------------------------|-----------------|---------|----------------------|----------|----------|
| Khảo sát giữa khóa IELTS   | [● Đang hoạt    |  5 câu  | Sau buổi 10, 20 ·    | 42/50    | [Trigger |
| Đánh giá tiến độ & GV...   |    động]        |         | Tất cả lớp           | (84%)    |  ngay]   |
| Cho phép bỏ qua · 18/12    |                 |         |                      |          | [Xem] [⋮]|
|----------------------------|-----------------|---------|----------------------|----------|----------|
| Feedback sau buổi 3        | [● Đang hoạt    |  4 câu  | Sau buổi 3 ·         | 18/24    | [Trigger |
| Làm quen lớp & tài liệu    |    động]        |         | Loại lớp: Giao tiếp  | (75%)    |  ngay]   |
| Không cho bỏ qua · 15/12   |                 |         |                      |          | [Xem] [⋮]|
|----------------------------|-----------------|---------|----------------------|----------|----------|
| Đánh giá khóa tháng 12     | [● Nháp]        |  3 câu  | Chỉ gửi thủ công     | 0 phản   | [Sửa]    |
|                            |                 |         |                      | hồi      | [Kích    |
| Cho phép bỏ qua · 18/12    |                 |         |                      |          | hoạt][⋮] |
+---------------------------------------------------------------------------------------------------+
```

#### Mobile `375×812`
```text
+-------------------------------------+
| Khảo sát học viên                   |
| Soạn biểu mẫu, tự động & gửi popup. |
| [ + Tạo form khảo sát (44px)      ] |
| [ 📤 Gửi khảo sát ngay (44px)     ] |
|-------------------------------------|
| [ 🔍 Tìm theo tiêu đề...          ] |
| [ ▾ Bộ lọc (1) ]                    |
|-------------------------------------|
| +---------------------------------+ |
| | [● Đang hoạt động]  5 câu   [⋮] | |
| | Khảo sát giữa khóa IELTS        | |
| | Tự động: Sau buổi 10, 20        | |
| | Phản hồi: 42/50 (84%)           | |
| | [ Trigger ngay ] [ Xem phản hồi]| |
| +---------------------------------+ |
+-------------------------------------+
```

---

## 3. Bề mặt 2 — Trình soạn thảo Form (Form Builder + Live Preview)

- **Files route:**
  - Tạo mới: `apps/admin/src/routes/_auth/feedback/new.tsx` (URL `/admin/feedback/new`)
  - Chi tiết & Chỉnh sửa: `apps/admin/src/routes/_auth/feedback/$formId.tsx` (URL `/admin/feedback/$formId?tab=builder`)

### 3.1. Thanh Header & Điều hướng Tab trong Chi tiết Form
- **Dòng điều hướng trên cùng:** `<Link to="/feedback" className={backButtonVariants({ size: "compact" })}><BackButtonIcon />Danh sách khảo sát</Link>`.
- **Hàng tiêu đề:**
  - Trái: Tiêu đề form (`"Tạo form khảo sát mới"` hoặc `{form.title}`), badge trạng thái (`Nháp` / `Đang hoạt động` / `Lưu trữ`), và chỉ báo lưu (`"Có thay đổi chưa lưu"` với chấm `bg-warn`, `"Đang lưu…"`, hoặc `"Đã lưu lúc 14:22"`).
  - Phải:
    - Trên `< 1280px`: nút **`Xem trước popup`** (`variant="outline"`, `<Eye aria-hidden="true" />`) mở Drawer/Modal Live Preview toàn phần.
    - Nút **`Lưu bản nháp`** / **`Lưu thay đổi`** (`variant="outline"` khi có nút Kích hoạt bên cạnh, hoặc `variant="default"` khi form đang `active`).
    - Theo trạng thái:
      - `draft`: **`Kích hoạt form`** (`variant="default"`, bấm xong kiểm tra hợp lệ → xác nhận ngắn → chuyển `active`).
      - `active`: **`Trigger ngay`** (`variant="outline"`, mở `ManualTriggerModal`) và **`Lưu trữ`** (trong menu hoặc nút phụ).
      - `archived`: **`Kích hoạt lại`** (`variant="outline"`).
- **Thanh Tab (`CardTabs`, chỉ hiển thị trên `/admin/feedback/$formId`):**
  - 4 tab (`role="tablist" aria-label="Quản lý biểu mẫu khảo sát"`, đồng bộ URL `?tab=builder|rules|triggers|results`):
    1. `builder` — **`Nội dung form`** (chấm đỏ `hasError` nếu có lỗi validation chưa lưu)
    2. `rules` — **`Quy tắc tự động`** (`count`: số rule đang bật, `aria-hidden="true"`)
    3. `triggers` — **`Gửi thủ công & Lịch sử`** (`count`: tổng đợt gửi, `aria-hidden="true"`)
    4. `results` — **`Kết quả & Phân tích`** (`count`: số phản hồi đã nộp, `aria-hidden="true"`)
  - Khi chuyển tab mà tab `builder` đang có thay đổi chưa lưu (`isDirty`), giữ state nháp trong parent hoặc nhắc lưu nhẹ để admin không bị mất câu hỏi vừa sửa.

### 3.2. Guardrail khi sửa Form đang hoạt động
- Nếu `form.status === "active"` và `respondedCount > 0`, hiển thị banner cảnh báo phía trên Form Builder (`border-warn/60 bg-warn-soft text-foreground text-sm`):
  - *"Form này đang hoạt động và đã có {respondedCount} phản hồi. Việc thêm, xóa hoặc đổi lựa chọn sẽ áp dụng cho các lượt hiển thị mới; dữ liệu đã nộp trước đó vẫn giữ nguyên. Nếu muốn thay đổi cấu trúc lớn, hãy dùng **Nhân bản** thành form mới."* kèm nút nhỏ **`Nhân bản thành bản nháp`**.

### 3.3. Bố cục 2 cột: Trình soạn thảo (Trái) + Live Preview (Phải)
- Grid: `grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px] xl:items-start`.

#### Cột trái — Trình soạn thảo
1. **Card Thông tin chung (`rounded-xl border bg-card p-5 shadow-sm flex flex-col gap-4`):**
   - **`Tiêu đề form *`** (`Field` + `Input`, `maxLength={150}`): placeholder *"Ví dụ: Khảo sát chất lượng sau buổi học thứ 3"*, kèm bộ đếm `{len}/150` (`tabular-nums`).
   - **`Mô tả mở đầu`** (`Field` + `Textarea`, `maxLength={500}`): placeholder *"Lời nhắn ngắn gửi học viên trước khi trả lời các câu hỏi (tuỳ chọn)…"* + bộ đếm `{len}/500`.
   - **Khối công tắc `Cho phép học viên bỏ qua hoàn toàn` (`allowSkip`):**
     - Nút `<button type="button" role="switch" aria-checked={allowSkip} id="feedback-allow-skip-switch">` bọc trong hàng thẻ `rounded-lg border bg-muted/30 p-3.5`.
     - Nhãn chính: **`Cho phép học viên bỏ qua hoàn toàn`**.
     - Giải thích trực quan ngay dưới nhãn: *"Khi bật: ngoài nút “Để sau” (nhắc lại vào lần đăng nhập kế tiếp), popup sẽ có thêm nút “Bỏ qua” để học viên đóng hẳn đợt khảo sát này."*
2. **Danh sách câu hỏi (`Câu hỏi ({questions.length})`):**
   - Mỗi câu hỏi là 1 `<Card data-testid="feedback-builder-question-item-{index}">` có:
     - **Thanh đầu thẻ (`flex flex-wrap items-center justify-between gap-2 border-b pb-3`):**
       - Trái: huy hiệu số thứ tự **`Câu {index + 1}`** (`font-mono text-xs rounded-md bg-muted px-2 py-1`), `<Select aria-label="Loại câu hỏi {index + 1}">` chọn 1 trong 4 loại (`Chọn 1 đáp án`, `Chọn nhiều đáp án`, `Đánh giá 1–5 sao`, `Trả lời tự luận`).
       - Giữa/Phải:
         - Công tắc/checkbox **`Bắt buộc`** (`aria-label="Câu {index + 1} bắt buộc"`).
         - Nút **`Di chuyển lên`** (`↑`, `aria-label="Di chuyển câu {index + 1} lên"`, `disabled={index === 0}`).
         - Nút **`Di chuyển xuống`** (`↓`, `aria-label="Di chuyển câu {index + 1} xuống"`, `disabled={index === questions.length - 1}`).
         - Nút **`Nhân bản câu`** (`Copy`, `aria-label="Nhân bản câu {index + 1}"`).
         - Nút **`Xóa câu`** (`Trash2`, `aria-label="Xóa câu {index + 1}"`).
       - **Xác nhận xóa câu an toàn (không dùng `window.confirm`):** nếu câu trống hoàn toàn thì xóa ngay và chuyển focus sang câu liền kề (hoặc nút thêm câu nếu hết); nếu câu đã có tiêu đề hoặc lựa chọn đã nhập, mở thanh xác nhận inline ngay trên card (`role="alertdialog"`, `bg-destructive-soft border-destructive/40`): *"Xóa câu hỏi {index + 1}?"* + nút **`Xóa câu`** / **`Giữ lại`**.
       - **Bảo toàn dữ liệu khi đổi loại câu hỏi:** Đổi giữa `single_choice` ↔ `multiple_choice` giữ nguyên mảng `options` đã nhập; đổi sang `rating`/`textarea` giữ tạm `options` trong state phiên để nếu admin bấm đổi nhầm và chuyển lại thì không mất lựa chọn.
     - **Trường `Nội dung câu hỏi *`:** `Input` (hoặc `Textarea` tự dãn tối thiểu 2 dòng), `maxLength={300}`, placeholder *"Nhập câu hỏi dành cho học viên…"*.
     - **Cấu hình riêng theo từng loại:**
       - **`single_choice` & `multiple_choice`:**
         - Danh sách `2..12` lựa chọn (`options`). Mỗi dòng có: biểu tượng chỉ báo tĩnh bên trái (`Circle` cho `single_choice`, `Square` cho `multiple_choice`, `aria-hidden="true"`), `<Input placeholder="Lựa chọn {optIndex + 1}" maxLength={150}>`, nút **`↑` / `↓`** hoặc nút **`✕ Xóa lựa chọn`** (`aria-label="Xóa lựa chọn {optIndex + 1}"`, `disabled={options.length <= 2}` kèm ghi chú *"Tối thiểu 2 lựa chọn"*).
         - Gõ `Enter` khi đang focus ô lựa chọn cuối cùng (chưa đạt 12 mục) sẽ tự thêm lựa chọn mới và focus vào ô đó.
         - Nút **`+ Thêm lựa chọn`** (`variant="outline"`, `size="sm"`), ẩn/disable khi đạt tối đa `12` lựa chọn.
         - Với `multiple_choice`, hiển thị dòng ghi chú nhỏ: *"Học viên được chọn nhiều hơn một đáp án."*
       - **`rating`:**
         - Hàng xem trước tĩnh 5 ngôi sao (`1..5`, `aria-hidden="true"`).
         - Lưới 2 cột (`grid-cols-1 sm:grid-cols-2 gap-3`):
           - `Nhãn mức 1 sao (tuỳ chọn)`: `Input`, `maxLength={40}`, placeholder *"Rất chưa hài lòng"*.
           - `Nhãn mức 5 sao (tuỳ chọn)`: `Input`, `maxLength={40}`, placeholder *"Rất hài lòng"*.
       - **`textarea`:**
         - Lưới 2 cột (`grid-cols-1 sm:grid-cols-[minmax(0,1fr)_160px] gap-3`):
           - `Gợi ý trong ô trả lời (placeholder)`: `Input`, `maxLength={120}`, placeholder *"Chia sẻ thêm cảm nhận hoặc góp ý của bạn…"*.
           - `Giới hạn ký tự`: `<Select>` chọn `500 ký tự` / `1.000 ký tự` (mặc định) / `2.000 ký tự`.
3. **Thanh thêm câu hỏi nhanh (đáy danh sách):**
   - Khung dashed (`rounded-xl border border-dashed border-input bg-muted/20 p-4`):
     - Nhãn: **`Thêm câu hỏi mới:`**
     - 4 nút `variant="outline"` `size="sm"` (xếp wrap): **`+ Chọn 1 đáp án`**, **`+ Chọn nhiều`**, **`+ Đánh giá 1–5 sao`**, **`+ Tự luận`**.
     - Khi bấm: thêm câu hỏi tương ứng vào cuối danh sách và tự động focus vào ô **`Nội dung câu hỏi`** của câu vừa tạo.
4. **Bảo vệ rời trang (`useBlocker` + `beforeunload`):**
   - Khi `isDirty === true`, cảnh báo trước khi rời route hoặc đóng tab: *"Bạn có thay đổi chưa lưu trên biểu mẫu khảo sát. Rời trang sẽ làm mất các chỉnh sửa này."*

#### Cột phải (`xl:sticky xl:top-6`) — Live Preview dạng Popup Học viên
- Dùng chung component hiển thị câu hỏi (`FeedbackFormFields`) với Cổng Học viên ở chế độ tương tác thử (`mode="preview"`):
  - **Thanh điều khiển Preview:**
    - Tiêu đề nhỏ: **`Xem trước popup học viên`**
    - Segmented toggle: **`Desktop`** | **`Mobile`** (thu hẹp khung mô phỏng về `345px` ngay trong cột phải để admin kiểm tra ngắt dòng).
    - Nút **`Đặt lại`** (`size="sm" variant="ghost"`): xoá các câu trả lời admin vừa bấm thử + reset trạng thái validate preview.
  - **Khung mô phỏng Modal (`rounded-xl border bg-card shadow-lg overflow-hidden`):**
    - Mô phỏng nguyên vẹn bố cục `StudentFeedbackModal` (Mục 7):
      - Thẻ ngữ cảnh mẫu (`bg-muted/60 text-xs`): *"Lớp IELTS Foundation K12 · Sau buổi học thứ 3"*
      - Tiêu đề & mô tả lấy qua `useDeferredValue` để gõ không giật lag (nếu chưa nhập tiêu đề hiện placeholder mờ *"Tiêu đề khảo sát sẽ hiển thị tại đây"*).
      - Render đầy đủ câu hỏi hiện tại theo đúng thứ tự; Admin có thể chọn thử radio/checkbox/sao, gõ text, và bấm nút **`Gửi phản hồi`** trong preview để kiểm tra thử lỗi validate inline tiếng Việt (hiện toast preview *"Đây là chế độ xem trước — phản hồi chưa được gửi thật."* khi hợp lệ, **tuyệt đối không** gọi API nộp bài).
      - Footer mô phỏng hiển thị **`Gửi phản hồi`**, **`Để sau`**, và tự động ẩn/hiện nút **`Bỏ qua`** theo thời gian thực khi Admin bật/tắt công tắc `allowSkip`!

### 3.4. Wireframe ASCII — Form Builder + Live Preview

#### Desktop `1440×900` (2 cột song song)
```text
+---------------------------------------------------------------------------------------------------+
| [ ← Danh sách khảo sát ]                                                                          |
| Khảo sát giữa khóa IELTS    [● Nháp]   Chưa lưu        [ Lưu bản nháp ] [ ✓ Kích hoạt form ]     |
| [ Nội dung form ]  [ Quy tắc tự động (0) ]  [ Gửi thủ công & Lịch sử ]  [ Kết quả & Phân tích ] |
|---------------------------------------------------------------+-----------------------------------|
| CỘT TRÁI — TRÌNH SOẠN THẢO                                    | CỘT PHẢI (sticky) — LIVE PREVIEW  |
|                                                               |                                   |
| +-----------------------------------------------------------+ | +-------------------------------+ |
| | Thông tin chung                                           | | | Xem trước popup [Desktop|Mob] | |
| | Tiêu đề form *                                            | | |-------------------------------| |
| | [ Khảo sát chất lượng giữa khóa IELTS              ] 38/150| | | [💬]                    [✕]   | |
| | Mô tả mở đầu                                              | | | Lớp IELTS K12 · Sau buổi 3    | |
| | [ Ý kiến của bạn giúp lớp học tốt hơn...          ] 41/500| | |                               | |
| | +-------------------------------------------------------+ | | | Khảo sát chất lượng giữa khóa | |
| | | Cho phép học viên bỏ qua hoàn toàn           [Switch] | | | | Ý kiến của bạn giúp lớp...    | |
| | | Hiện thêm nút "Bỏ qua" bên cạnh nút "Để sau".         | | | |                               | |
| | +-------------------------------------------------------+ | | | 1. Bạn đánh giá buổi học? *   | |
| +-----------------------------------------------------------+ | |   ☆ ☆ ☆ ☆ ☆                  | |
|                                                               | |   Rất chưa hài lòng  Rất hài  | |
| +-----------------------------------------------------------+ | |                               | |
| | [Câu 1] [Đánh giá 1–5 sao ▾]  [✓ Bắt buộc] [↑][↓][📋][🗑] | | | 2. Điểm bạn thích nhất? *     | |
| | Nội dung câu hỏi *                                        | | |   ( ) Giáo viên nhiệt tình    | |
| | [ Bạn đánh giá mức độ hài lòng về buổi học thế nào?     ] | | |   ( ) Tài liệu dễ hiểu        | |
| | ★ ★ ★ ★ ★                                                 | | |                               | |
| | Nhãn mức 1: [ Rất chưa hài lòng ]  Mức 5: [ Rất hài lòng ]| | | 3. Góp ý thêm cho trung tâm   | |
| +-----------------------------------------------------------+ | |   +---------------------------+ | |
|                                                               | |   | Chia sẻ thêm cảm nhận...  | | |
| +-----------------------------------------------------------+ | |   +---------------------------+ | |
| | [Câu 2] [Chọn 1 đáp án ▾]     [✓ Bắt buộc] [↑][↓][📋][🗑] | | |-------------------------------| |
| | Nội dung câu hỏi *                                        | | | [Bỏ qua]  [Để sau] [Gửi phản  | |
| | [ Điều bạn hài lòng nhất trong lớp học là gì?           ] | | |                       hồi]      | |
| |   ( ) [ Giáo viên giảng dễ hiểu, nhiệt tình          ] [✕]| | +-------------------------------+ |
| |   ( ) [ Tài liệu sát thực tế                         ] [✕]| |                                   |
| |   [ + Thêm lựa chọn ]                                     | |                                   |
| +-----------------------------------------------------------+ |                                   |
|                                                               |                                   |
| +-----------------------------------------------------------+ |                                   |
| | Thêm câu hỏi mới:                                         | |                                   |
| | [+ Chọn 1 đáp án] [+ Chọn nhiều] [+ Đánh giá 1–5] [+ Tự luận]|                                   |
| +-----------------------------------------------------------+ |                                   |
+---------------------------------------------------------------+-----------------------------------+
```

#### Mobile `375×812` (1 cột + nút mở Modal Preview)
```text
+-------------------------------------+
| [ ← Danh sách khảo sát ]            |
| Khảo sát giữa khóa IELTS  [● Nháp]  |
| [👁 Xem trước popup] [Lưu] [Kích hoạt]|
| [Nội dung] [Quy tắc] [Gửi] [Kết quả]|
|-------------------------------------|
| Thông tin chung                     |
| Tiêu đề form *                      |
| [ Khảo sát chất lượng giữa khóa... ]|
| Cho phép bỏ qua hoàn toàn  [Switch] |
|-------------------------------------|
| [Câu 1] [Đánh giá 1–5 sao ▾]        |
| [✓ Bắt buộc]  [↑] [↓] [📋] [🗑]     |
| Nội dung câu hỏi *                  |
| [ Bạn đánh giá mức độ hài lòng... ] |
| ...                                 |
|-------------------------------------|
| Thêm câu hỏi mới:                   |
| [ + Chọn 1 đáp án (44px)          ] |
| [ + Chọn nhiều (44px)             ] |
| [ + Đánh giá 1–5 sao (44px)       ] |
| [ + Tự luận (44px)                ] |
+-------------------------------------+
```

---

## 4. Bề mặt 3 — Cấu hình Quy tắc Tự động (Auto-trigger Rules)

- **Vị trí:** Tab **`Quy tắc tự động`** tại `/admin/feedback/$formId?tab=rules`.
- Nếu Admin mở trang `/admin/feedback/new` chưa lưu lần đầu, quy tắc tự động chỉ kích hoạt sau khi tạo form (hiển thị hướng dẫn lưu bản nháp trước hoặc chuyển thẳng sang tab `rules` ngay sau thao tác Lưu đầu tiên).

### 4.1. Banner Giải thích Cơ chế Kích hoạt & Trạng thái Form
- **Banner thông tin (`rounded-xl border bg-card px-4 py-3 text-sm` với `<Info aria-hidden="true" />`):**
  - Giải thích rõ quy trình hoạt động:
    1. Quy tắc chỉ tự động chạy khi **Form đang `Đang hoạt động`** và **quy tắc đang `Bật`**.
    2. Khi lớp học chạm mốc đã cấu hình (hoàn thành buổi học thứ N hoặc kết thúc khóa), hệ thống tự động tạo lượt khảo sát chờ cho các học viên đang theo học trong lớp.
    3. Học viên sẽ thấy popup khảo sát vào **lần đăng nhập kế tiếp** (cổng Học viên).
    4. Mỗi học viên chỉ nhận **tối đa 1 lần** cho cùng cặp `(form, lớp, mốc)` — tránh gửi trùng lặp.
- **Cảnh báo trạng thái form (khi `status !== "active"`):**
  - Hộp `border-warn/60 bg-warn-soft text-foreground px-4 py-3 rounded-xl text-sm`:
    - Khi `draft`: *"Form đang ở trạng thái **Nháp** — bạn có thể cấu hình sẵn quy tắc bên dưới, nhưng hệ thống chỉ tự động gửi sau khi bạn bấm **Kích hoạt form**."*
    - Khi `archived`: *"Form đang ở trạng thái **Lưu trữ** — mọi quy tắc tự động đều tạm ngừng chạy."*

### 4.2. Danh sách Quy tắc Hiện có & Thao tác Nhanh
- Header khối: **`Quy tắc tự động ({rules.length})`** + nút **`+ Thêm quy tắc tự động`** (`variant="default"`, `data-testid="feedback-rule-add-btn"`).
- Mỗi quy tắc hiển thị trong 1 `<Card data-testid="feedback-rule-card-{ruleId}">`:
  - Trái:
    - Tiêu đề mốc nổi bật (`font-semibold text-base`):
      - `after_session`: **`Sau buổi học thứ 3, 20`** (liệt kê đầy đủ các mốc đã sắp xếp tăng dần).
      - `course_end`: **`Cuối khóa học`**.
    - Badge loại trigger (`Theo buổi học` / `Cuối khóa`) + Badge phạm vi:
      - `Tất cả lớp · Tất cả tổ chức` (hoặc `Tất cả lớp · {orgName}`)
      - `Loại lớp: IELTS` / `Loại lớp: Giao tiếp` / `Loại lớp: IELTS, Giao tiếp`
      - `{K} lớp cụ thể`: liệt kê tên từng lớp kèm **`({orgName})`**, ví dụ: `IELTS 6.5 K14 (Cô Mỹ IELTS), Giao tiếp Cơ bản 02 (English Hub)`.
    - Số lượt đã tự động tạo từ rule này (nếu có): `Đã tạo {N} lượt gửi`.
  - Phải:
    - Công tắc **`Bật / Tắt`** (`role="switch"`, `aria-checked={rule.enabled}`, nhãn trạng thái `Đang bật` / `Đang tắt`).
    - Nút **`Sửa`** (`variant="outline" size="sm"`).
    - Nút **`Xóa`** (`variant="ghost" size="sm"` `text-destructive hover:text-destructive`) → mở xác nhận inline ngay trên card: *"Xóa quy tắc tự động này? Các lượt khảo sát đã tạo trước đó vẫn giữ nguyên."* + **`Xóa quy tắc`** / **`Giữ lại`**.
- **Empty state khi chưa có quy tắc:** *"Chưa có quy tắc tự động nào. Thêm quy tắc theo mốc buổi học (ví dụ buổi 3, 20) hoặc cuối khóa, hoặc dùng tab Gửi thủ công để kích hoạt ngay."* + nút **`+ Thêm quy tắc tự động`**.

### 4.3. Modal / Drawer Thêm & Sửa Quy tắc (`AutoTriggerRuleDialog`)
Mở từ nút `+ Thêm quy tắc tự động` hoặc `Sửa` (`max-w-xl`, `max-h-[90svh]`, header/footer cố định, thân cuộn, focus trap + `Escape`):

1. **Bước 1 — Chọn loại mốc kích hoạt (`<fieldset>` + `<legend>Loại mốc kích hoạt *</legend>`):**
   - Hai thẻ radio lớn (`border-primary bg-muted ring-1 ring-primary` + `<Check />` khi chọn):
     - **Lựa chọn A — `Sau buổi học thứ N` (`after_session`):**
       - Phụ đề: *"Kích hoạt khi lớp hoàn thành các mốc buổi học bạn chỉ định (ví dụ: buổi 3, buổi 20)."*
       - Khi chọn mục này, mở **Milestone Chip Input** ngay bên dưới:
         - Danh sách chip các mốc đã thêm (tự sắp xếp tăng dần & loại trùng): `[ Buổi 3  ✕ ] [ Buổi 20  ✕ ]` (`aria-label="Xóa mốc buổi 3"`).
         - Ô nhập số (`type="number" min={1} max={200} inputMode="numeric"`, placeholder *"Nhập số buổi (vd: 3, 20) rồi nhấn Enter"*) + nút **`Thêm mốc`**. Hỗ trợ nhập phân cách dấu phẩy (gõ `3, 20` hoặc dán `3, 10, 20` rồi `Enter` tự tách thành nhiều chip hợp lệ).
         - Hàng nút gợi ý nhanh 1 chạm (`+ Buổi 3`, `+ Buổi 10`, `+ Buổi 20`, `+ Buổi 30` — chuyển trạng thái đã chọn/disable nếu đã có trong danh sách).
         - Ghi chú giải thích rõ bên dưới: *"Hệ thống đối chiếu theo số buổi học thực tế đã diễn ra của lớp."*
     - **Lựa chọn B — `Cuối khóa học` (`course_end`):**
       - Phụ đề: *"Kích hoạt khi lớp hoàn thành buổi cuối cùng của lộ trình hoặc chuyển sang trạng thái Hoàn thành."*

2. **Bước 2 — Chọn phạm vi áp dụng (`<fieldset>` + `<legend>Phạm vi áp dụng *</legend>`):**
   - Ba lựa chọn radio:
     - **`Tất cả lớp` (`all_classes`):** áp dụng cho mọi lớp đang hoạt động. Kèm `<Select>` **`Tổ chức áp dụng`**: mặc định `Tất cả tổ chức` (hoặc chọn 1 tổ chức cụ thể khi hệ thống có `> 1` tổ chức).
     - **`Theo loại lớp / khóa` (`class_type`):** nhóm checkbox chọn `IELTS` (`ielts`) và/hoặc `Giao tiếp` (`communication`) — đồng bộ `CLASS_TYPES` trong `packages/api/src/contracts.ts`, kèm bộ lọc `Tổ chức áp dụng` (tuỳ chọn).
     - **`Theo lớp cụ thể` (`specific_classes`):**
       - Ô tìm kiếm theo tên lớp / tên tổ chức (debounce 250ms) + `<Select>` lọc theo Tổ chức.
       - Danh sách đa chọn lớp (chiều cao giới hạn `max-h-52 overflow-y-auto`): mỗi dòng hiển thị **Tên lớp**, badge loại (`IELTS` / `Giao tiếp`), **Tên tổ chức (`orgName`)**, và `{studentCount} HV`.
       - Hàng chip các lớp đã chọn có nút `✕` bỏ nhanh.

3. **Bước 3 — Trạng thái & Khối Tóm tắt Quy tắc (Live Summary):**
   - Checkbox: `[✓] Bật quy tắc này ngay sau khi lưu` (mặc định bật khi tạo mới).
   - Khung tóm tắt đọc hiểu (`rounded-lg border bg-muted/40 p-3 text-sm`): tự động sinh câu hoàn chỉnh, ví dụ:
     - *"Tự động gửi khảo sát **sau buổi học thứ 3 và 20** cho **tất cả các lớp IELTS** (thuộc tất cả tổ chức)."*
     - *"Tự động gửi khảo sát **vào cuối khóa học** cho **2 lớp đã chọn**: IELTS 6.5 K14 (Cô Mỹ IELTS), IELTS 5.5 K18 (Cô Mỹ IELTS)."*

4. **Validation trước khi lưu:**
   - Chọn `after_session` nhưng chưa có mốc nào → báo lỗi inline: *"Vui lòng nhập ít nhất 1 mốc buổi học (từ 1 đến 200)."*
   - Nhập số `<= 0`, `> 200` hoặc không phải số nguyên → báo lỗi inline ngay dưới ô nhập.
   - Chọn `class_type` nhưng chưa tick loại lớp nào → *"Vui lòng chọn ít nhất 1 loại lớp."*
   - Chọn `specific_classes` nhưng chưa chọn lớp nào → *"Vui lòng chọn ít nhất 1 lớp học."*
   - Quy tắc trùng hoàn toàn (cùng loại mốc + cùng tập giá trị + cùng phạm vi) → cảnh báo/chặn lưu kèm thông báo *"Quy tắc này bị trùng với một quy tắc đã tồn tại."*

### 4.4. Wireframe ASCII — Tab Quy tắc Tự động & Modal Cấu hình Rule

```text
Tab ?tab=rules:
+---------------------------------------------------------------------------------------------------+
| ℹ Quy tắc chỉ tự động kích hoạt khi form ở trạng thái "Đang hoạt động" và quy tắc đang bật.       |
|   Mỗi học viên chỉ nhận tối đa 1 lần cho cùng một cặp form, lớp học và mốc.                       |
|---------------------------------------------------------------------------------------------------|
| Quy tắc tự động (2)                                                     [ + Thêm quy tắc tự động ]|
|---------------------------------------------------------------------------------------------------|
| +-----------------------------------------------------------------------------------------------+ |
| | Sau buổi học thứ 3, 20            [Theo buổi học]                           [Switch: Đang bật]| |
| | Phạm vi: Loại lớp IELTS · Tất cả tổ chức · Đã tạo 64 lượt gửi               [ Sửa ] [ Xóa ]   | |
| +-----------------------------------------------------------------------------------------------+ |
| +-----------------------------------------------------------------------------------------------+ |
| | Cuối khóa học                     [Cuối khóa]                               [Switch: Đang bật]| |
| | Phạm vi: 2 lớp · IELTS 6.5 K14 (Cô Mỹ IELTS), Giao tiếp B1 (English Hub)    [ Sửa ] [ Xóa ]   | |
| +-----------------------------------------------------------------------------------------------+ |
+---------------------------------------------------------------------------------------------------+

Modal Thêm quy tắc tự động:
+---------------------------------------------------------------+
| Thêm quy tắc tự động                                      [✕] |
|---------------------------------------------------------------|
| 1. Loại mốc kích hoạt *                                       |
| +-----------------------------------------------------------+ |
| | (●) Sau buổi học thứ N                                    | |
| |     [ Buổi 3 ✕ ] [ Buổi 20 ✕ ]                            | |
| |     [ Nhập số buổi (vd: 3, 20)        ] [ Thêm mốc ]      | |
| |     Gợi ý nhanh: [+ Buổi 3] [+ Buổi 10] [+ Buổi 20]       | |
| +-----------------------------------------------------------+ |
| | ( ) Cuối khóa học                                         | |
| +-----------------------------------------------------------+ |
|                                                               |
| 2. Phạm vi áp dụng *                                          |
| ( ) Tất cả lớp   (●) Theo loại lớp   ( ) Theo lớp cụ thể     |
| Loại lớp: [✓] IELTS   [ ] Giao tiếp                           |
| Tổ chức:  [ Tất cả tổ chức                              ▾ ]   |
|                                                               |
| [✓] Bật quy tắc ngay sau khi lưu                              |
| +-----------------------------------------------------------+ |
| | Tóm tắt: Tự động gửi sau buổi học thứ 3, 20 cho các lớp   | |
| | loại IELTS (Tất cả tổ chức).                              | |
| +-----------------------------------------------------------+ |
|---------------------------------------------------------------|
|                                    [ Hủy ]  [ Lưu quy tắc ]   |
+---------------------------------------------------------------+
```

---

## 5. Bề mặt 4 — Modal Trigger Thủ công (Manual Trigger) & Lịch sử đợt gửi

### 5.1. Điểm mở `ManualTriggerModal`
Modal có thể được mở từ **3 vị trí**:
1. Nút **`Gửi khảo sát ngay`** trên header `/admin/feedback` (chọn form từ dropdown trong modal).
2. Hành động **`Trigger ngay`** trên dòng form `Đang hoạt động` ở `/admin/feedback` (chọn sẵn form đó).
3. Nút **`Gửi khảo sát ngay`** ở tab **`Gửi thủ công & Lịch sử`** (`/admin/feedback/$formId?tab=triggers`, chọn sẵn form đó; bị vô hiệu hóa kèm giải thích nếu form đang là `Nháp` hoặc `Lưu trữ`).

### 5.2. Thiết kế `ManualTriggerModal`
- Khung modal: `fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4`, panel `w-full max-w-2xl max-h-[90svh] flex flex-col rounded-xl border bg-card text-card-foreground shadow-lg`. Header và Footer cố định, phần thân `overflow-y-auto`. Hỗ trợ focus trap `Tab`/`Shift+Tab` và phím `Escape` đóng modal (khi không đang gửi).
- **Phần 1 — Chọn Form khảo sát (`Đang hoạt động`):**
  - Nếu mở chưa chọn sẵn form: `<Select>` hoặc combobox chỉ liệt kê các form có `status === "active"`, hiển thị `{title} ({questionCount} câu)`. Nếu chưa có form `active` nào, hiển thị trạng thái hướng dẫn + Link tới `/feedback`.
  - Nếu đã pre-select form: hiển thị thẻ tóm tắt gọn (`border bg-muted/40 rounded-lg px-3.5 py-2.5`): tên form, badge `Đang hoạt động`, số câu hỏi, có/không cho bỏ qua; kèm nút nhỏ **`Đổi form`** nếu mở từ trang danh sách.
- **Phần 2 — Chọn đối tượng nhận (`role="tablist"` với 2 tab rõ ràng):**
  - **Tab 1: `Cả lớp` (`class`):**
    - Thanh công cụ: ô tìm kiếm lớp (`placeholder="Tìm tên lớp hoặc tổ chức…"`, debounce 250ms) + `<Select>` lọc theo Tổ chức (`Tất cả tổ chức` hoặc từng tổ chức khi multi-org).
    - Vùng pill đã chọn (chỉ hiện khi `selectedClasses.length > 0`): hiển thị các tag `{className} ({orgName}) · {studentCount} HV [✕]` + nút **`Bỏ chọn tất cả`**.
    - Danh sách đa chọn (`max-h-60 overflow-y-auto divide-y rounded-lg border`):
      - Mỗi hàng (`min-h-12 cursor-pointer px-3 py-2.5`): checkbox bên trái, giữa là **Tên lớp** + badge loại (`IELTS` / `Giao tiếp`) + **Tên tổ chức** (`text-muted-foreground text-xs`), phải là **`{studentCount} học viên`** (`tabular-nums`).
      - Hàng đang chọn dùng `bg-muted ring-1 ring-inset ring-primary`.
      - Lớp chưa có học viên (`studentCount === 0`) vẫn hiện để admin biết lớp tồn tại nhưng `disabled`, hiển thị nhãn `Chưa có học viên`.
  - **Tab 2: `Cá nhân` (`student`):**
    - Thanh công cụ: ô tìm kiếm học viên (`placeholder="Tìm theo tên học viên, email, tên lớp hoặc tổ chức…"`, debounce 250ms) + `<Select>` lọc Tổ chức (khi multi-org) / Lớp.
    - Vùng pill đã chọn (chỉ hiện khi `selectedStudents.length > 0`): tag `{studentName} ({orgName}) [✕]` + nút **`Bỏ chọn tất cả`**.
    - Danh sách đa chọn (`max-h-60 overflow-y-auto divide-y rounded-lg border`):
      - Mỗi hàng (`min-h-12 cursor-pointer px-3 py-2.5`): checkbox bên trái, thông tin gồm **Họ tên học viên** (`font-medium text-sm`), **Email** (`font-mono text-xs text-muted-foreground`), và dòng ngữ cảnh **Lớp đang học · Tên tổ chức** (hoặc `Chưa xếp lớp · Tên tổ chức`).
  - **Quy tắc chuyển tab:** Dữ liệu chọn của mỗi tab được giữ tạm trong modal nếu admin lỡ bấm qua tab kia rồi quay lại; tuy nhiên mỗi lần bấm xác nhận chỉ gửi theo đối tượng của **tab đang chọn (`Cả lớp` hoặc `Cá nhân`)** để tránh nhầm lẫn số liệu.
- **Phần 3 — Khung Tóm tắt Lượt gửi (Recipient Summary Box):**
  - Hộp `rounded-lg border bg-muted/40 p-3.5`:
    - Dòng chính (`font-medium text-sm text-foreground`):
      - Tab `Cả lớp`: **`Sẽ gửi tới {uniqueStudentCount} học viên thuộc {selectedClassCount} lớp đã chọn`** (kèm ghi chú nhỏ nếu có học viên học cùng lúc 2 lớp được chọn: *"Đã tự động gộp {dedupedCount} học viên trùng lớp"*).
      - Tab `Cá nhân`: **`Sẽ gửi tới {selectedStudentCount} học viên đã chọn`**.
    - Dòng giải thích hành vi hiển thị (luôn hiện): *"Popup sẽ tự động hiển thị vào lần đăng nhập kế tiếp của các học viên được chọn."*
    - **Cảnh báo chống trùng/chờ sẵn (nếu có):** nếu có `{alreadyPendingCount}` học viên trong danh sách đã có lượt chờ chưa hoàn thành cho cùng form này, hiển thị dải cảnh báo `border-warn/50 bg-warn-soft text-foreground text-xs px-3 py-2 rounded-md`: *"{alreadyPendingCount} học viên hiện đã có popup chờ cho form này nên sẽ không tạo trùng; {netNewCount} học viên sẽ nhận lượt mới."*
- **Phần 4 — Footer & Phản hồi sau gửi:**
  - Nếu lỗi API khi gửi: banner `role="alert"` ngay trên footer (`border-destructive/40 bg-destructive-soft text-foreground`), giữ nguyên các lựa chọn.
  - Nút **`Hủy`** (`variant="outline"`, `min-h-11 sm:min-h-9`) + nút **`Xác nhận gửi khảo sát`** (`variant="default"`, `min-h-11 sm:min-h-9`, nhãn sạch **không** nhúng số đếm vào accessible name, `disabled` khi `netNewCount === 0` hoặc đang submit).
  - Thành công: đóng modal, hiển thị `toast.success("Đã gửi khảo sát cho {count} học viên. Popup sẽ hiện ở lần đăng nhập kế tiếp.")`, làm mới cache tab Lịch sử đợt gửi và Kết quả.

### 5.3. Tab Lịch sử đợt gửi (`/admin/feedback/$formId?tab=triggers`)
- **Header tab:** Mô tả ngắn + nút **`Gửi khảo sát ngay`** (bật khi `status === "active"`, khóa có lý do khi `draft`/`archived`).
- **Bộ lọc:** `ChipFilter` nguồn (`Tất cả`, `Thủ công`, `Tự động`) + ô tìm kiếm tên lớp / học viên / tổ chức / người gửi.
- **Bảng Lịch sử đợt gửi (Desktop) / Danh sách Thẻ (Mobile):**
  - Cột 1 — **Thời điểm gửi:** `dd/MM/yyyy HH:mm` (`tabular-nums`).
  - Cột 2 — **Loại đợt:** Badge phân biệt rõ:
    - `Thủ công · Cả lớp`
    - `Thủ công · Cá nhân`
    - `Tự động · Sau buổi {N}`
    - `Tự động · Cuối khóa`
  - Cột 3 — **Đối tượng & Tổ chức:** tên lớp (kèm `orgName`) hoặc danh sách tóm tắt học viên (vd `Nguyễn Minh Anh, Trần Gia Huy và 3 người khác · Cô Mỹ IELTS`).
  - Cột 4 — **Người tạo:** tên Admin (với thủ công) hoặc **`Hệ thống (tự động)`**.
  - Cột 5 — **Tiến độ phản hồi:** `{submitted}/{total} đã nộp` · `{pending} chờ nộp` (và `{skipped} bỏ qua` nếu có) kèm thanh progress ngang nhỏ (`bg-muted` + `bg-success`).
  - Cột 6 — **Chi tiết:** nút **`Xem danh sách`** (`aria-expanded`) mở panel/drawer danh sách học viên thuộc đợt gửi đó:
    - Mỗi dòng học viên: Họ tên, Email, Tổ chức, Trạng thái (`Đã nộp` chấm `bg-success`, `Chờ nộp` chấm `bg-warn`, `Đã bỏ qua` chấm `bg-muted-foreground`), Thời điểm phản hồi, và nút **`Xem bài trả lời`** (nếu đã nộp, nhảy sang đúng phản hồi ở tab `results`).

### 5.4. Wireframe ASCII — `ManualTriggerModal` & Bảng Lịch sử đợt gửi

```text
Modal Trigger Thủ công:
+-----------------------------------------------------------------------+
| Gửi khảo sát đến học viên                                         [✕] |
| Chọn lớp hoặc từng học viên để hiển thị popup vào lần đăng nhập tới.  |
|-----------------------------------------------------------------------|
| Form khảo sát:                                                        |
| +-------------------------------------------------------------------+ |
| | Khảo sát giữa khóa IELTS    [● Đang hoạt động]  5 câu · Cho bỏ qua| |
| +-------------------------------------------------------------------+ |
|                                                                       |
| Đối tượng nhận:                                                       |
| [ Cả lớp ]   [ Cá nhân ]   (role="tablist")                           |
|-----------------------------------------------------------------------|
| (Khi chọn tab "Cả lớp"):                                              |
| [ 🔍 Tìm tên lớp hoặc tổ chức...       ] [ Tổ chức: Tất cả       ▾ ]  |
| Đã chọn: [ IELTS 6.5 K14 (Cô Mỹ IELTS) · 18 HV ✕ ]   [Bỏ chọn tất cả] |
| +-------------------------------------------------------------------+ |
| | [✓] IELTS 6.5 K14       [IELTS]     Cô Mỹ IELTS             18 HV | |
| | [ ] IELTS 5.5 K18       [IELTS]     Cô Mỹ IELTS             14 HV | |
| | [ ] Giao tiếp B1        [Giao tiếp] English Hub             12 HV | |
| | [ ] Lớp mới chưa xếp HV [IELTS]     Cô Mỹ IELTS   Chưa có học viên| |
| +-------------------------------------------------------------------+ |
|                                                                       |
| (Hoặc khi chọn tab "Cá nhân"):                                        |
| [ 🔍 Tìm tên, email, lớp, tổ chức...   ] [ Tổ chức: Tất cả       ▾ ]  |
| +-------------------------------------------------------------------+ |
| | [✓] Nguyễn Minh Anh · minhanh@gmail.com                           | |
| |     Lớp IELTS 6.5 K14 · Cô Mỹ IELTS                               | |
| | [ ] Trần Quốc Bảo · bao.tq@gmail.com                              | |
| |     Lớp Giao tiếp B1 · English Hub                                | |
| +-------------------------------------------------------------------+ |
|                                                                       |
| +-------------------------------------------------------------------+ |
| | Sẽ gửi tới 18 học viên thuộc 1 lớp đã chọn.                       | |
| | Popup sẽ tự động hiển thị vào lần đăng nhập kế tiếp của học viên. | |
| +-------------------------------------------------------------------+ |
|-----------------------------------------------------------------------|
|                                [ Hủy ]  [ Xác nhận gửi khảo sát ]     |
+-----------------------------------------------------------------------+

Tab ?tab=triggers (Bảng Lịch sử đợt gửi):
+---------------------------------------------------------------------------------------------------+
| Lịch sử đợt gửi khảo sát                                               [ 📤 Gửi khảo sát ngay ]   |
| Nguồn: [ Tất cả 6 ]  [ Thủ công 3 ]  [ Tự động 3 ]         [ 🔍 Tìm theo lớp / học viên / tổ chức]|
|---------------------------------------------------------------------------------------------------|
| Thời điểm     | Loại đợt            | Đối tượng & Tổ chức        | Người tạo | Tiến độ      |    |
|---------------|---------------------|----------------------------|-----------|--------------|----|
| 18/12 10:15   | Thủ công · Cả lớp   | IELTS 6.5 K14 (Cô Mỹ IELTS)| Admin Mỹ  | 12/18 đã nộp |Xem |
|               |                     |                            |           | 6 chờ nộp    |    |
|---------------|---------------------|----------------------------|-----------|--------------|----|
| 16/12 20:00   | Tự động · Sau buổi 3| Giao tiếp B1 (English Hub) | Hệ thống  | 10/12 đã nộp |Xem |
|               |                     |                            |           | 1 bỏ qua · 1 chờ| |
+---------------------------------------------------------------------------------------------------+
```

---

## 6. Bề mặt 5 — Tab Kết quả & Phân tích Phản hồi (`/admin/feedback/$formId?tab=results`)

### 6.1. Hàng thẻ KPI (`StatCard`)
Lưới `grid grid-cols-2 gap-4 lg:grid-cols-4` tái dùng `<StatCard>` từ `@teacher-os/ui/components/web-kit/card`:
1. **`Tổng đã gửi`**: `{totalSent}` (`tabular-nums`), phụ đề `{autoCount} tự động · {manualCount} thủ công`.
2. **`Đã phản hồi`**: `{respondedCount}` (`tabular-nums`), phụ đề `{skippedCount} đã bỏ qua` (hoặc `"Chưa có lượt bỏ qua"`).
3. **`Tỷ lệ hoàn thành`**: `{completionRate}%` (`tabular-nums`), phụ đề `{respondedCount}/{totalSent} lượt`.
4. **`Chờ phản hồi`**: `{pendingCount}` (`tabular-nums`), phụ đề `"Hiện ở lần đăng nhập kế tiếp"`.

### 6.2. Bộ lọc Kết quả (đồng bộ URL `?tab=results&org=&classId=&trigger=&q=`)
- Khối lọc gọn (`rounded-xl border bg-card p-4 shadow-sm`):
  - `<Select>` **Tổ chức** (hiển thị khi hệ thống có `> 1` tổ chức).
  - `<Select>` **Lớp học** (mỗi option hiển thị `{className} · {orgName}`; tự lọc theo Tổ chức đã chọn).
  - `ChipFilter` **Nguồn trigger**: `Tất cả`, `Tự động`, `Thủ công`.
  - Ô tìm kiếm **Học viên** (`Input type="search"`, debounce 300ms theo tên / email).
  - Nút **`Xóa bộ lọc`** khi có filter.
- Khi đang tải lại theo bộ lọc (`isFetching && isPlaceholderData`), giữ nguyên nội dung cũ và làm mờ nhẹ (`opacity-70 transition-opacity`) thay vì xóa trắng màn hình.

### 6.3. Khối A — Phân tích Tổng hợp theo từng Câu hỏi (Question Breakdown)
Hiển thị danh sách thẻ theo đúng thứ tự `Câu 1..N`:
- **Header chung mỗi thẻ:** số thứ tự `Câu {i}`, nội dung câu hỏi, badge loại câu hỏi, và `{answeredCount} lượt trả lời` (`tabular-nums`). Nếu bộ lọc hiện tại có `0` phản hồi cho câu đó, hiện empty state ngắn gọn trong thẻ.
- **1. `single_choice` & `multiple_choice`:**
  - Danh sách thanh phân bố phần trăm ngang (thuần HTML/CSS responsive, không cần thư viện biểu đồ nặng, mỗi thanh gắn `aria-label="{optionLabel}: {count} lượt, {percent}%"`):
    - Hàng nhãn trên: text đáp án (`break-words`) bên trái, **`{count} lượt · {percent}%`** (`tabular-nums shrink-0`) bên phải.
    - Hàng thanh dưới: track `h-2.5 w-full rounded-full bg-muted overflow-hidden`; thanh bên trong dùng `bg-primary` cho phương án cao nhất và `bg-foreground/45` cho các phương án còn lại (rõ ràng ở cả Light & Dark, không thêm màu cầu vồng theo `DESIGN.md`).
  - Với `multiple_choice`, hiển thị dòng chú thích nhỏ bên dưới: *"Học viên có thể chọn nhiều phương án; tỷ lệ % tính trên tổng số học viên đã trả lời câu này."*
- **2. `rating` (Thang 1–5 sao):**
  - Bố cục 2 cột trên `sm:grid-cols-[180px_minmax(0,1fr)] gap-5`:
    - Trái: Điểm trung bình lớn **`{avg}`** `/ 5` (`text-3xl font-semibold tabular-nums`, định dạng dấu phẩy kiểu Việt Nam hoặc `.toFixed(1)` đồng nhất), hàng 5 ngôi sao minh họa (`aria-hidden="true"`, kèm text `sr-only`: *"Điểm trung bình {avg} trên 5"*), tổng **`{count} lượt đánh giá`**.
    - Phải: 5 hàng phân bố từ **`5 sao`** xuống **`1 sao`**, mỗi hàng gồm nhãn `5 ★` (`w-12 shrink-0`), thanh ngang (`bg-muted` + `bg-primary`), và `{count} ({percent}%)` (`tabular-nums w-20 text-right`).
- **3. `textarea` (Tự luận):**
  - Hiển thị tối đa **5 ý kiến mới nhất** (có nội dung khác rỗng) ngay trong thẻ phân tích để admin đọc nhanh xu hướng:
    - Mỗi trích dẫn nằm trong khối `rounded-lg border bg-muted/25 p-3`: nội dung (`line-clamp-3`, nếu dài hơn có nút **`Xem đầy đủ` / `Thu gọn`** với `aria-expanded` mở toàn bộ đoạn văn), kèm dòng meta `Học viên · Lớp · Tổ chức · Thời điểm nộp`.
  - Nếu tổng số ý kiến tự luận `> 5`: nút **`Xem tất cả {count} ý kiến tự luận`** mở rộng danh sách hoặc lọc thẳng xuống phần chi tiết bên dưới.

### 6.4. Khối B — Danh sách từng Phản hồi Chi tiết (Individual Responses)
- **Bảng Desktop / Thẻ Mobile:**
  - Các cột:
    1. **Học viên:** Họ tên + email (`text-xs text-muted-foreground`) + **Tên tổ chức** (`orgName`).
    2. **Lớp học:** `{className}` (hoặc `"Gửi trực tiếp (Cá nhân)"` nếu không gắn lớp).
    3. **Nguồn trigger:** Badge rõ ràng (`Sau buổi 3`, `Cuối khóa`, `Thủ công · Cả lớp`, `Thủ công · Cá nhân`).
    4. **Điểm TB:** hiển thị `{avgRating} ★` (`tabular-nums`, chỉ hiện cột nếu form có ít nhất 1 câu `rating`).
    5. **Thời điểm nộp:** `dd/MM/yyyy HH:mm` (`tabular-nums`).
    6. **Chi tiết:** nút **`Xem chi tiết` / `Thu gọn`** (`variant="outline" size="sm"`, `aria-expanded`, `aria-controls="response-detail-{id}"`).
- **Panel mở rộng chi tiết (Accordion inline ngay dưới dòng/thẻ):**
  - Hiển thị toàn bộ câu `1..N` cùng đáp án cụ thể học viên đã chọn/nhập:
    - `single_choice`: chữ đáp án đã chọn.
    - `multiple_choice`: danh sách các pill đáp án đã chọn.
    - `rating`: `{score}/5 sao` kèm sao + nhãn nếu có.
    - `textarea`: khung text `whitespace-pre-wrap break-words rounded-md border bg-card p-3 text-sm leading-relaxed` — **cam kết hiển thị 100% nguyên văn, không bao giờ cắt dấu `...`**. Nếu học viên bỏ trống câu không bắt buộc, hiện chữ muted italic *"Không trả lời"*.

### 6.5. Wireframe ASCII — Tab Kết quả & Phân tích

```text
Desktop 1440×900:
+---------------------------------------------------------------------------------------------------+
| +--------------------+ +--------------------+ +--------------------+ +--------------------+       |
| | 64                 | | 52                 | | 81,3%              | | 8                  |       |
| | Tổng đã gửi        | | Đã phản hồi        | | Tỷ lệ hoàn thành   | | Chờ phản hồi       |       |
| | 46 tự động · 18 TC | | 4 đã bỏ qua        | | 52/64 lượt         | | Hiện lần đăng nhập |       |
| +--------------------+ +--------------------+ +--------------------+ +--------------------+       |
|---------------------------------------------------------------------------------------------------|
| Tổ chức: [ Tất cả ▾ ]   Lớp: [ Tất cả lớp ▾ ]   Nguồn: [ Tất cả ] [ Tự động ] [ Thủ công ]        |
| [ 🔍 Tìm học viên theo tên hoặc email...                                        ]  [ Xóa bộ lọc ] |
|---------------------------------------------------------------------------------------------------|
| PHÂN TÍCH THEO CÂU HỎI                                                                            |
| +-----------------------------------------------------------------------------------------------+ |
| | Câu 1 · Đánh giá 1–5 sao                                                      52 lượt trả lời | |
| | Bạn đánh giá mức độ hài lòng về buổi học thế nào?                                             | |
| |   4,6 / 5           | 5 ★ [====================================----] 38 (73%)               | |
| |   ★ ★ ★ ★ ★         | 4 ★ [========--------------------------------] 10 (19%)               | |
| |   52 lượt đánh giá  | 3 ★ [==--------------------------------------]  3  (6%)               | |
| |                     | 2 ★ [=---------------------------------------]  1  (2%)               | |
| |                     | 1 ★ [----------------------------------------]  0  (0%)               | |
| +-----------------------------------------------------------------------------------------------+ |
| +-----------------------------------------------------------------------------------------------+ |
| | Câu 2 · Chọn nhiều đáp án                                                     50 lượt trả lời | |
| | Điều bạn hài lòng nhất trong lớp học là gì?                                                   | |
| | Giáo viên giảng dễ hiểu, nhiệt tình                                          42 lượt · 84%    | |
| | [==================================================================--------]                  | |
| | Tài liệu bám sát mục tiêu thi                                                31 lượt · 62%    | |
| | [================================================--------------------------]                  | |
| | ℹ Học viên có thể chọn nhiều phương án; tỷ lệ tính trên số người đã trả lời câu này.          | |
| +-----------------------------------------------------------------------------------------------+ |
| +-----------------------------------------------------------------------------------------------+ |
| | Câu 3 · Trả lời tự luận                                                       34 lượt trả lời | |
| | Góp ý thêm để lớp học hiệu quả hơn                                                            | |
| | "Cô giảng phần Writing Task 2 rất dễ hiểu, mong có thêm bài mẫu Band 7.5+ kèm phân tích       | |
| | chi tiết từng đoạn..." [ Xem đầy đủ ]                                                         | |
| | — Nguyễn Minh Anh · IELTS 6.5 K14 · Cô Mỹ IELTS · 18/12/2026 09:42                            | |
| +-----------------------------------------------------------------------------------------------+ |
|---------------------------------------------------------------------------------------------------|
| PHẢN HỒI CHI TIẾT (52)                                                                            |
| Học viên                   | Lớp           | Nguồn      | Điểm TB | Thời điểm      |          |
|----------------------------|---------------|------------|---------|----------------|----------|
| Nguyễn Minh Anh            | IELTS 6.5 K14 | Sau buổi 3 |  5,0 ★  | 18/12 09:42    |[Thu gọn] |
| minhanh@gmail.com · Cô Mỹ  |               |            |         |                |          |
|   +-------------------------------------------------------------------------------------------+   |
|   | Câu 1 (Đánh giá): 5/5 sao                                                                 |   |
|   | Câu 2 (Chọn nhiều): [Giáo viên giảng dễ hiểu, nhiệt tình] [Tài liệu bám sát mục tiêu thi] |   |
|   | Câu 3 (Tự luận):                                                                          |   |
|   | Cô giảng phần Writing Task 2 rất dễ hiểu, mong có thêm bài mẫu Band 7.5+ kèm phân tích... |   |
|   +-------------------------------------------------------------------------------------------+   |
+---------------------------------------------------------------------------------------------------+
```

---

## 7. Bề mặt 6 — Popup Feedback trên Cổng Học viên (`apps/student`)

### 7.1. Ma trận Ưu tiên, Điều kiện Ức chế (Suppression) & Hàng đợi
- **Vị trí gắn:** Trong nhánh học viên đã xác thực & hoàn tất onboarding của `apps/student` (gắn ở layout hoặc các route tổng quan/lớp học sau khi `meQuery` đã có `onboardingCompletedAt != null` và `isOrgAligned === true`).
- **Tuyến an toàn ĐƯỢC PHÉP tự động mở popup:** `/`, `/classes`, `/classes/$classId`, `/schedule`, `/assignments`, `/tuition`, `/practice/vocabulary` (và các màn danh sách không phải làm bài).
- **5 Điều kiện ỨC CHẾ tuyệt đối (KHÔNG mở popup chồng chéo):**
  1. **Chưa hoàn tất onboarding:** `meQuery.data?.student.onboardingCompletedAt == null` (đang ở `/onboarding`).
  2. **Tài khoản lỗi / sai vai trò:** `NOT_LINKED`, đang hiển thị `WrongRoleNotice` hoặc lỗi phiên `TEACHER_ON_STUDENT_PORTAL`.
  3. **Ưu tiên `PlacementPromptModal` (`apps/student/src/routes/_auth/index.tsx`):** Nếu `showPlacementModal === true` (học viên mới chưa làm Placement Test và chưa tắt prompt), **bắt buộc hiển thị `PlacementPromptModal` trước**. Tuyệt đối không chồng hai dialog `z-50`. Chỉ kích hoạt `StudentFeedbackModal` sau khi `PlacementPromptModal` đã đóng/không hiển thị.
  4. **Đang trong phiên làm bài / kiểm tra tập trung:** Tuyệt đối **không** bật popup chen ngang khi URL thuộc `/placement-test`, `/learn/quizzes/$assignmentId`, `/learn/quizzes/practice/$testId`, `/practice/vocabulary/$deckId/session`.
  5. **Đang có modal khác mở sẵn:** Không chồng lên `RecordingPlayerModal` hoặc `StudentPreviewDialog` (`z-100`).
- **Cơ chế Hàng đợi (`1/2`) & Trạng thái Phiên (`sessionStorage`):**
  - Khi API `GET /api/student/feedback/pending` trả về danh sách `items` (độ dài `total >= 1`):
    - Nếu `total > 1`: hiển thị huy hiệu hàng đợi **`Khảo sát 1/{total}`** (`data-testid="student-feedback-queue-badge"`) ở header modal.
    - **Bấm `Để sau` / nút `✕` / phím `Escape` / click backdrop:**
      - Lưu đánh dấu tạm hoãn theo `(userId, orgId)` vào `sessionStorage` cho phiên đăng nhập hiện tại và **đóng toàn bộ modal ngay lập tức** (không tự bật tiếp form thứ 2 gây phiền học viên).
      - Ở **lần đăng nhập kế tiếp** (hoặc phiên mới), hệ thống tiếp tục hiển thị lại các form chưa hoàn thành.
    - **Bấm `Bỏ qua` (chỉ có khi `allowSkip === true`):**
      - Nếu học viên chưa chọn/nhập gì: gọi API đánh dấu bỏ qua (`skip`) cho lượt khảo sát hiện tại ngay.
      - Nếu học viên đã nhập dở dữ liệu: hiện dòng xác nhận 1 chạm inline ở footer modal (`"Bạn đã nhập một số câu trả lời. Xác nhận bỏ qua khảo sát này?"` + **`Xác nhận bỏ qua`** / **`Quay lại`**) tránh bấm nhầm mất nội dung.
      - Khi bỏ qua xong: xóa item khỏi hàng đợi cục bộ; nếu còn form kế tiếp thì chuyển sang form tiếp theo (cập nhật huy hiệu `1/{remaining}` hoặc `2/2` rõ ràng), nếu hết thì đóng modal kèm `toast.success("Đã bỏ qua khảo sát.")`.

### 7.2. Cấu trúc & Trải nghiệm Popup (`StudentFeedbackModal`)
- **Overlay & Panel (đồng bộ chuẩn `PlacementPromptModal`):**
  - Overlay: `fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4`
  - Backdrop button: `fixed inset-0 bg-black/50` (`tabIndex={-1}`, `aria-label="Để sau và đóng hộp thoại"`)
  - Panel: `relative z-10 flex max-h-[90svh] w-full max-w-lg flex-col rounded-xl border bg-card text-card-foreground shadow-lg focus-visible:outline-none`
- **1. Header Modal cố định (`shrink-0 border-b px-5 py-4 sm:px-6`):**
  - Hàng trên: Icon `<MessageSquareText />` trong ô `size-9 rounded-lg bg-primary/10 text-primary` + huy hiệu hàng đợi `Khảo sát {idx}/{total}` (nếu `total > 1`) + nút đóng `✕` (`min-h-11 min-w-11 sm:min-h-8 sm:min-w-8`, `aria-label="Để sau và đóng hộp thoại"`).
  - **Thẻ ngữ cảnh (`data-testid="student-feedback-context"`):** `mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground`:
    - Hiển thị đầy đủ ngữ cảnh không mơ hồ:
      - Auto theo buổi: `Lớp {className} · Sau buổi học thứ {sessionNumber}` (kèm `· {orgName}` nếu học viên thuộc `> 1` tổ chức).
      - Auto cuối khóa: `Lớp {className} · Cuối khóa học`.
      - Manual cả lớp: `Lớp {className} · Khảo sát từ trung tâm`.
      - Manual cá nhân: `Khảo sát từ {orgName}` (hoặc `Khảo sát từ trung tâm`).
  - Tiêu đề `<h2 id={titleId} className="mt-2.5 pr-6 font-semibold text-lg tracking-tight text-foreground">`
  - Mô tả `<p id={descId} className="mt-1 text-muted-foreground text-sm leading-relaxed">` (ẩn nếu rỗng).
  - Nếu có ít nhất 1 câu bắt buộc: ghi chú nhỏ `* Câu hỏi bắt buộc` (`text-xs text-muted-foreground mt-1.5`).
- **2. Thân Form cuộn mượt (`flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-5`):**
  - Render lần lượt từng câu hỏi (`Câu {i}`):
    - **`single_choice`:**
      - `<fieldset>` + `<legend className="font-medium text-sm text-foreground">{index + 1}. {q.prompt} {q.required && <span className="text-destructive" aria-hidden="true">*</span>}</legend>`
      - Mỗi đáp án là nút/label `role="radio"` (hoặc `<input type="radio" className="sr-only">` bọc trong `<label>`) cao tối thiểu `min-h-11` (`44px`):
        - Chưa chọn: `rounded-lg border border-input bg-background px-3.5 py-2.5 text-sm text-foreground hover:bg-accent dark:bg-input/30`.
        - Đã chọn (đúng quy tắc Selection trong `DESIGN.md`): `border-primary bg-muted text-foreground ring-1 ring-primary` kèm chấm radio đặc / icon `<Check aria-hidden="true" className="size-4 text-primary shrink-0" />`.
    - **`multiple_choice`:**
      - `<fieldset>` + `<legend>` kèm dòng gợi ý `text-xs text-muted-foreground`: *"Chọn một hoặc nhiều đáp án"*.
      - Danh sách `<label>` chứa checkbox chuẩn `min-h-11`: trạng thái chọn dùng `border-primary bg-muted text-foreground ring-1 ring-primary` + ô checkbox tick `bg-primary text-primary-foreground`.
    - **`rating` (1–5 sao):**
      - `<fieldset>` + `<legend>`
      - Nhóm `role="radiogroup" aria-label="{q.prompt}"` gồm 5 nút bấm sao kích thước chạm `min-h-11 min-w-11 flex-1 rounded-lg border` (`gap-2`):
        - Hỗ trợ đầy đủ bàn phím: `ArrowRight`/`ArrowUp` tăng sao, `ArrowLeft`/`ArrowDown` giảm sao, `Home` = 1, `End` = 5, phím số `1..5`.
        - Trạng thái mỗi sao `k <= value`: viền/nền nút `border-primary/40 bg-warn-soft` (nút đúng giá trị `k === value` nhấn mạnh `border-primary ring-1 ring-primary`), icon `<Star className="size-5 fill-warn text-warn" />`. Sao chưa chọn: `border-input bg-background text-muted-foreground` + icon rỗng.
        - Nhãn trạng thái số ngay cạnh hoặc bên dưới (`tabular-nums font-medium text-xs text-foreground`): `"Chưa chọn"` hoặc `"{value}/5 sao"`.
        - Hàng 2 đầu dưới thanh sao (`flex justify-between text-xs text-muted-foreground`): trái hiện `minLabel` (mặc định *"Rất chưa hài lòng"* nếu cấu hình), phải hiện `maxLabel` (mặc định *"Rất hài lòng"*).
    - **`textarea`:**
      - `<label htmlFor="feedback-q-{q.id}">` + `<Textarea>` (`text-base md:text-sm` chặn zoom iOS, `min-h-24`, `maxLength={q.maxLength ?? 1000}`, placeholder theo form hoặc *"Nhập câu trả lời của bạn…"*).
      - Bộ đếm `{len}/{maxLength}` (`tabular-nums text-xs text-muted-foreground text-right`).
  - **Validate Inline tiếng Việt (khi bấm `Gửi phản hồi`):**
    - Nếu thiếu câu bắt buộc:
      - Không gọi API nộp bài.
      - Gắn `aria-invalid="true"` và hiện thông báo lỗi `role="alert"` (`text-destructive text-xs mt-1.5`) ngay dưới từng câu còn thiếu:
        - `single_choice`: *"Vui lòng chọn một đáp án cho câu hỏi này."*
        - `multiple_choice`: *"Vui lòng chọn ít nhất một đáp án cho câu hỏi này."*
        - `rating`: *"Vui lòng chọn mức đánh giá từ 1 đến 5 sao."*
        - `textarea`: *"Vui lòng nhập nội dung trả lời cho câu hỏi này."*
      - Hiện banner tóm tắt gọn ở đầu footer hoặc đầu thân (`role="alert"`, `bg-destructive-soft border-destructive/40 text-foreground text-xs px-3 py-2 rounded-md`): *"Vui lòng hoàn thành {missingCount} câu hỏi bắt buộc còn thiếu."*
      - Tự động cuộn mượt (`scrollIntoView({ block: "center" })`) và đưa focus vào control đầu tiên bị thiếu.
      - Ngay khi học viên chọn/nhập câu đó, lỗi inline biến mất tức thì.
- **3. Footer Modal cố định (`shrink-0 border-t px-5 py-3.5 sm:px-6`):**
  - Nếu lỗi mạng/server khi bấm Gửi: hiện banner `role="alert"` (`bg-destructive-soft border-destructive/40 text-foreground text-xs`) ngay trên nút: *"Không gửi được phản hồi. Vui lòng kiểm tra kết nối và thử lại."* — **giữ nguyên 100% đáp án đã chọn/gõ**.
  - **Bố cục nút:**
    - Desktop (`sm:flex sm:items-center sm:justify-between`):
      - Trái: nếu `form.allowSkip === true` hiện nút **`Bỏ qua`** (`variant="ghost" size="sm" className="text-muted-foreground"`).
      - Phải (`flex items-center gap-2`): nút **`Để sau`** (`variant="outline"`) + nút **`Gửi phản hồi`** (`variant="default"`, trạng thái đang gửi `"Đang gửi…"`).
    - Mobile (`flex flex-col-reverse gap-2 sm:hidden`):
      - Trên cùng: **`Gửi phản hồi`** full-width (`min-h-11`).
      - Hàng dưới (`grid gap-2` 2 cột nếu có `Bỏ qua`, 1 cột nếu không): **`Để sau`** (`min-h-11`) và **`Bỏ qua`** (`min-h-11`).
- **4. Màn Cảm ơn sau khi gửi thành công (Thank-you State):**
  - Thay thế nội dung thân & footer trong cùng khung modal (giữ ổn định chiều rộng/overlay):
    - Vòng tròn `size-12 rounded-full bg-success-soft flex items-center justify-center` chứa `<CheckCircle2 aria-hidden="true" className="size-6 text-success" />`.
    - Tiêu đề: **`Cảm ơn bạn đã chia sẻ!`** (`font-semibold text-lg text-foreground`).
    - Mô tả: *"Ý kiến của bạn đã được ghi nhận để trung tâm và giáo viên cải thiện chất lượng buổi học tốt hơn."*
    - **Nếu KHÔNG còn form khác trong hàng đợi:**
      - Nút **`Đóng`** (`variant="default"`, tự động nhận focus).
      - Tự động đóng sau `2,5 giây` (hiển thị bộ đếm/chú thích nhẹ, hủy timer ngay nếu người dùng bấm `Đóng` hoặc `Escape`).
    - **Nếu CÒN form khác trong hàng đợi (`remaining > 0`):**
      - Thông báo nhỏ: *"Bạn còn {remaining} khảo sát ngắn khác đang chờ."*
      - Cụm nút: **`Để sau`** (`variant="outline"`) và **`Tiếp tục khảo sát`** (`variant="default"`, tự động nhận focus — không tự chuyển form đột ngột trước khi học viên bấm).

### 7.3. Quản lý Focus & Bàn phím của `StudentFeedbackModal`
- Khi `open` chuyển `true`: lưu `previousFocusRef.current = document.activeElement`, đặt focus vào `panelRef.current` (`tabIndex={-1}`).
- Trap `Tab` và `Shift+Tab` trong danh sách phần tử focus được bên trong panel (tái dùng đúng pattern đã kiểm chứng của `PlacementPromptModal`).
- Phím `Escape`: nếu không đang submit thì gọi `onDefer()` (**Để sau**).
- Khi modal đóng: trả focus về `previousFocusRef.current` (nếu phần tử vẫn `isConnected`).

### 7.4. Wireframe ASCII — Popup Học viên (`apps/student`)

#### Desktop `1440×900` (Chuẩn & Validate lỗi)
```text
+-------------------------------------------------------------------+
| [💬]  [Khảo sát 1/2]                                          [✕] |
| [ Lớp IELTS Foundation K12 · Sau buổi học thứ 3 ]                 |
| Khảo sát chất lượng đầu khóa                                      |
| Dành 1 phút chia sẻ cảm nhận của bạn về 3 buổi học vừa qua nhé.   |
| * Câu hỏi bắt buộc                                                |
|-------------------------------------------------------------------|
| 1. Bạn đánh giá mức độ hài lòng về buổi học thế nào? *            |
|   [ ★ 1 ]  [ ★ 2 ]  [ ★ 3 ]  [ ★ 4 ]  [ ☆ 5 ]           4/5 sao   |
|   Rất chưa hài lòng                              Rất hài lòng     |
|                                                                   |
| 2. Tốc độ giảng bài của giáo viên có phù hợp với bạn? *           |
|   +-----------------------------------------------------------+   |
|   | (✓) Rất phù hợp, dễ theo kịp                              |   |  <-- border-primary bg-muted ring-1
|   +-----------------------------------------------------------+   |
|   +-----------------------------------------------------------+   |
|   | ( ) Hơi nhanh, cần giải thích chậm hơn                    |   |
|   +-----------------------------------------------------------+   |
|                                                                   |
| 3. Bạn thích những phần nào nhất? (Chọn một hoặc nhiều đáp án)    |
|   [✓] Chữa bài Speaking chi tiết                                  |
|   [ ] Tài liệu đọc hiểu                                           |
|                                                                   |
| 4. Góp ý thêm cho giáo viên hoặc trung tâm *                      |
|   +-----------------------------------------------------------+   |
|   |                                                           |   |
|   +-----------------------------------------------------------+   |
|   ! Vui lòng nhập nội dung trả lời cho câu hỏi này.      0/1000   |  <-- Validate inline đỏ
|-------------------------------------------------------------------|
| [ Bỏ qua ]                              [ Để sau ] [ Gửi phản hồi]|
+-------------------------------------------------------------------+
```

#### Mobile `375×812` & Màn Cảm ơn
```text
Mobile Popup (375×812):                 Màn Cảm ơn (có hàng đợi tiếp):
+-----------------------------------+   +-----------------------------------+
| [💬] [Khảo sát 1/2]           [✕] |   |                               [✕] |
| [Lớp IELTS K12 · Sau buổi thứ 3]  |   |             ( ✓ )                 |
| Khảo sát chất lượng đầu khóa      |   |                                   |
| * Câu hỏi bắt buộc                |   |     Cảm ơn bạn đã chia sẻ!        |
|-----------------------------------|   | Ý kiến của bạn đã được ghi nhận   |
| 1. Mức độ hài lòng? *             |   | để cải thiện lớp học tốt hơn.     |
| [★1] [★2] [★3] [★4] [☆5]          |   |                                   |
| Rất chưa hài lòng    Rất hài lòng |   | Còn 1 khảo sát ngắn khác đang chờ.|
|                                   |   |                                   |
| 2. Tốc độ giảng bài? *            |   | [   Tiếp tục khảo sát (44px)    ] |
| +-------------------------------+ |   | [        Để sau (44px)          ] |
| | (✓) Rất phù hợp, dễ theo kịp  | |   +-----------------------------------+
| +-------------------------------+ |
| ...                               |
|-----------------------------------|
| [      Gửi phản hồi (44px)      ] |
| [  Để sau (44px)  ] [Bỏ qua(44px)]|
+-----------------------------------+
```

---

## 8. Quy chuẩn Design System (Light/Dark WCAG AA), Responsive, Accessibility, Microcopy & Hợp đồng `data-testid`

### 8.1. Bảng Token Light & Dark Mode WCAG 2.1 AA / 1.4.11
Nguồn chân lý duy nhất: `packages/ui/src/styles/globals.css`.

| Thành phần giao diện | Lớp Token sử dụng | Đảm bảo tương phản Light & `.dark` |
| :--- | :--- | :--- |
| Nền Modal / Card / Bảng | `bg-card text-card-foreground border-border shadow-sm` | `--foreground` trên `--card` đạt > 12:1 ở cả Light và `.dark` |
| Ngữ cảnh / Vùng phụ / Empty card | `bg-muted/40 text-foreground` hoặc `text-muted-foreground` | `--muted-foreground` (0.45 Light / 0.708 Dark) đạt **6.82:1+** trên `--muted` |
| Viền Input / Textarea / Select / Card chọn | `border-input bg-background dark:bg-input/30` | `--input` đạt **4.73:1** (Light) / **7.63:1** (Dark) — vượt chuẩn WCAG 1.4.11 (`>= 3:1`) |
| Trạng thái chọn (`single_choice`, `multiple_choice`, chọn lớp/HV) | `border-primary bg-muted text-foreground ring-1 ring-primary` + icon `<Check />` | Đạt yêu cầu `DESIGN.md` không phụ thuộc màu xám đơn độc |
| Chip lọc chọn (`ChipFilter`) | Chọn: `border-primary bg-primary text-primary-foreground`; Chưa chọn: `border-input bg-background text-foreground` | Tương phản cao đảo mực trên cả 2 theme |
| Badge `Đang hoạt động` / `Đã nộp` / Thank-you | `border-success/40 bg-success-soft text-foreground` (chấm/icon dùng `bg-success` / `text-success`) | Chữ dùng `--foreground`, chấm emerald đạt `>= 3:1` |
| Badge `Nháp` / `Chờ nộp` / Guardrail | `border-warn/50 bg-warn-soft text-foreground` (chấm/icon dùng `bg-warn` / `text-warn`) | **Không** đặt `text-warn` cho chữ nhỏ trên `bg-warn-soft`; giữ `text-foreground` |
| Lỗi validate / Xoá nháp | `border-destructive/40 bg-destructive-soft text-foreground` (icon `text-destructive`) hoặc `text-destructive` trực tiếp trên `bg-card` | Đạt `>= 4.5:1` ở cả Light và `.dark` |
| Thanh phân bố phần trăm (`Results`) | Track `bg-muted`; thanh nổi bật `bg-primary`; thanh phụ `bg-foreground/45` | Phân biệt sắc độ rõ ràng trên mọi màn hình và mode mù màu |
| Đánh giá 1–5 sao (`Rating`) | Sao chọn `fill-warn text-warn` đặt trong khung `border-primary bg-warn-soft` + nhãn chữ `4/5 sao` | Không chỉ dựa vào màu sắc; tương phản hình học đạt AA |
| Focus ring mọi control | `focus-visible:shadow-[var(--focus-ring)]` hoặc `focus-visible:ring-[3px] focus-visible:ring-ring/50` | Rõ nét trên cả nền sáng và nền tối |

> **Danh mục CẤM tuyệt đối trong mọi component mới của tính năng này:**  
> Không sử dụng `bg-white`, `text-black`, `bg-amber-*`, `bg-emerald-*`, `bg-red-*`, hay bất kỳ mã màu hex cứng nào (trừ whitelist QR/SVG logo trong `DESIGN.md`). Không đặt chữ `text-warn` hay `text-destructive` lên nền `bg-warn-soft`/`bg-destructive-soft` — luôn giữ chữ `text-foreground`.

### 8.2. Ma trận Responsive (4 ngưỡng chuẩn theo `REVIEW.md`)

| Bề mặt | `1440×900` (Desktop) | `768×1024` (Tablet) | `375×812` (Mobile) | `320px` Reflow |
| :--- | :--- | :--- | :--- | :--- |
| **`AdminShell`** | Sidebar trái cố định `w-64`, nav `md:w-full`, nội dung tràn rộng | Sidebar chuyển lên trên hoặc `w-64` gọn từ `md:768px` không tràn | Nav wrap nhiều dòng sạch, header `gap-3`, tên admin `truncate`, nút `Đăng xuất` không vỡ dòng | 0 thanh cuộn ngang, các pill nav tự xuống dòng |
| **Danh sách Form (`/admin/feedback`)** | Bảng 6 cột đầy đủ trong `max-w-7xl`, lọc 1–2 hàng ngang | Card list `< lg`, khối lọc gập gọn có badge đếm số filter | Card 1 cột, các nút `Sửa` / `Trigger ngay` đạt `min-h-11` (`44px`), ô tìm kiếm `text-base` | Thao tác phụ gom trong `⋮`, text `break-words`, 0 tràn ngang |
| **Builder + Live Preview** | 2 cột `1fr + 400px/440px`, Live Preview `xl:sticky xl:top-6` | 1 cột xếp dọc, hiện nút `Xem trước popup` mở modal preview | Input `text-base md:text-sm` chống iOS zoom; nút thêm/di chuyển câu `min-h-11` | Toolbar câu hỏi `flex-wrap`, nhãn `Lên`/`Xuống` không đè nhau |
| **Auto-trigger Rules** | Danh sách card rộng rãi, modal cấu hình `max-w-xl` | Card stack nút switch + sửa/xóa gọn gàng | Milestone chip input tự wrap dòng mới, nút gợi ý chạm `min-h-11` | Ô nhập số buổi + nút `Thêm mốc` xếp dòng sạch |
| **Manual Trigger & Lịch sử** | Modal `max-w-2xl max-h-[90svh]`, bảng lịch sử 6 cột | Modal vừa màn, list lịch sử chuyển card | Modal `p-3`, danh sách chọn lớp/HV hiển thị `orgName` rõ không cắt cụt | Header/footer modal cố định, danh sách cuộn dọc độc lập |
| **Kết quả & Phân tích** | 4 thẻ KPI 1 hàng (`lg:grid-cols-4`), bảng phản hồi đầy đủ | 2 thẻ KPI/hàng (`grid-cols-2`), rating 2 cột `sm:grid-cols-[180px_1fr]` | Rating xếp dọc 1 cột, thanh % full width, response detail mở card | Số liệu `tabular-nums`, `whitespace-pre-wrap break-words` cho textarea |
| **Popup Học viên (`apps/student`)** | Modal `max-w-lg` giữa màn hình, footer `Bỏ qua` trái / `Để sau` + `Gửi` phải | Modal giữa màn `max-h-[90svh]` | `Gửi phản hồi` nằm trên full-width `min-h-11`, `Để sau` + `Bỏ qua` bên dưới `min-h-11` | 5 nút sao `min-h-11` chia đều `grid-cols-5` hoặc `flex-1` vừa khít `280px+` content box |

### 8.3. Checklist Accessibility (WCAG 2.1 AA) & Motion
- **Ngữ nghĩa Semantic & Heading:** Mỗi trang có đúng 1 `<h1>`; các vùng độc lập dùng `<section aria-label="...">` (tuân thủ rule `useSemanticElements` của Biome, không dùng `<div role="region">`); nhóm đáp án `single_choice`, `multiple_choice`, `rating` bọc bằng `<fieldset>` + `<legend>`.
- **Live Region duy nhất & `role="alert"`:**
  - Mỗi trang danh sách / tab / modal có tối đa **1** thẻ `<p className="sr-only" aria-live="polite">` thông báo trạng thái cập nhật (lọc kết quả, thêm/xóa câu hỏi, lưu rule, chuyển câu tiếp theo trong hàng đợi).
  - Mọi lỗi validate inline, lỗi tải dữ liệu, lỗi gửi form dùng `role="alert"`.
- **Accessible Name sạch (`REVIEW.md` / `DESIGN.md`):**
  - Mọi badge đếm trên `ChipFilter`, `CardTabs`, nút `Bộ lọc`, và badge số lượng phụ phải gắn `aria-hidden="true"` để accessible name của nút/tab khớp chính xác nhãn chữ tiếng Việt.
- **Quản lý Focus bàn phím:**
  - **Builder:** Thêm câu mới → focus vào input nội dung câu đó; Xóa câu (sau xác nhận) → focus sang câu trước/sau hoặc nút thêm câu đầu tiên; thêm lựa chọn bằng `Enter` → focus vào ô lựa chọn mới tạo.
  - **Modals (`AutoTriggerRuleDialog`, `ManualTriggerModal`, `StudentFeedbackModal`):** Trap `Tab`/`Shift+Tab`, `Escape` đóng modal (trừ lúc đang gửi request), trả focus về nút mở modal khi đóng.
  - **Student Popup Validation:** Khi bấm `Gửi phản hồi` bị lỗi thiếu câu bắt buộc → focus + `scrollIntoView` tới câu thiếu đầu tiên.
- **Motion & `prefers-reduced-motion`:**
  - Mọi chuyển đổi màu/viền/trạng thái dùng `duration-150 ease-[var(--ease-standard)]` (`150ms`, không quá `300ms`, không choreography phóng đại).
  - Spinner tải dùng `motion-safe:animate-spin motion-reduce:animate-none`.

### 8.4. Bảng tổng hợp Microcopy tiếng Việt chuẩn hóa

| Bề mặt / Ngữ cảnh | Thành phần | Chuỗi tiếng Việt chuẩn hóa |
| :--- | :--- | :--- |
| **Admin · Sidebar** | Mục điều hướng | `Khảo sát học viên` |
| **Admin · Danh sách** | Tiêu đề / Mô tả | `Khảo sát học viên` / `Soạn biểu mẫu khảo sát, thiết lập tự động theo buổi học và gửi popup đến học viên.` |
| **Admin · Danh sách** | Nút header / Empty CTA | `Tạo form khảo sát` / `Gửi khảo sát ngay` / `Xóa bộ lọc` |
| **Admin · Danh sách** | Badge trạng thái form | `Nháp` \| `Đang hoạt động` \| `Lưu trữ` |
| **Admin · Danh sách** | Quy tắc trống | `Chỉ gửi thủ công` |
| **Admin · Builder** | Thông tin chung | `Tiêu đề form` / `Mô tả mở đầu` / `Cho phép học viên bỏ qua hoàn toàn` |
| **Admin · Builder** | Giải thích `allowSkip` | `Khi bật: ngoài nút “Để sau” (nhắc lại vào lần đăng nhập kế tiếp), popup sẽ có thêm nút “Bỏ qua” để học viên đóng hẳn đợt khảo sát này.` |
| **Admin · Builder** | 4 loại câu hỏi | `Chọn 1 đáp án` \| `Chọn nhiều đáp án` \| `Đánh giá 1–5 sao` \| `Trả lời tự luận` |
| **Admin · Builder** | Thao tác & Nút | `Bắt buộc` / `Thêm lựa chọn` / `Lưu bản nháp` / `Lưu thay đổi` / `Kích hoạt form` / `Xem trước popup` |
| **Admin · Guardrail** | Sửa form `active` có dữ liệu | `Form này đang hoạt động và đã có {N} phản hồi. Việc chỉnh sửa sẽ áp dụng cho các lượt hiển thị mới; dữ liệu đã nộp trước đó vẫn giữ nguyên.` |
| **Admin · Auto-trigger** | 2 loại mốc | `Sau buổi học thứ N` / `Cuối khóa học` |
| **Admin · Auto-trigger** | 3 phạm vi | `Tất cả lớp` / `Theo loại lớp` (`IELTS`, `Giao tiếp`) / `Theo lớp cụ thể` |
| **Admin · Auto-trigger** | Banner giải thích | `Quy tắc chỉ tự động kích hoạt khi form ở trạng thái “Đang hoạt động” và quy tắc đang bật. Mỗi học viên chỉ nhận tối đa 1 lần cho cùng một cặp form, lớp học và mốc.` |
| **Admin · Manual Trigger** | Tiêu đề & Tab | `Gửi khảo sát đến học viên` / Tab: `Cả lớp` \| `Cá nhân` |
| **Admin · Manual Trigger** | Tóm tắt & Xác nhận | `Sẽ gửi tới {X} học viên…` / `Popup sẽ tự động hiển thị vào lần đăng nhập kế tiếp của các học viên được chọn.` / `Xác nhận gửi khảo sát` |
| **Admin · Lịch sử gửi** | Loại đợt & Trạng thái | `Thủ công · Cả lớp` \| `Thủ công · Cá nhân` \| `Tự động · Sau buổi {N}` \| `Tự động · Cuối khóa` • `Đã nộp` \| `Chờ nộp` \| `Đã bỏ qua` |
| **Admin · Kết quả** | 4 KPI | `Tổng đã gửi` / `Đã phản hồi` / `Tỷ lệ hoàn thành` / `Chờ phản hồi` |
| **Admin · Kết quả** | Textarea dài | `Xem đầy đủ` / `Thu gọn` / `Xem chi tiết` |
| **HV · Popup** | Header & Hàng đợi | `Khảo sát {index}/{total}` / Ngữ cảnh: `Lớp {className} · Sau buổi học thứ {N}` / `Lớp {className} · Cuối khóa học` |
| **HV · Popup** | Nút hành động | `Gửi phản hồi` / `Để sau` / `Bỏ qua` |
| **HV · Popup** | Validate inline | `Vui lòng chọn một đáp án cho câu hỏi này.` \| `Vui lòng chọn ít nhất một đáp án cho câu hỏi này.` \| `Vui lòng chọn mức đánh giá từ 1 đến 5 sao.` \| `Vui lòng nhập nội dung trả lời cho câu hỏi này.` |
| **HV · Popup** | Xác nhận bỏ qua khi đã nhập | `Bạn đã nhập một số câu trả lời. Xác nhận bỏ qua khảo sát này?` (`Xác nhận bỏ qua` / `Quay lại`) |
| **HV · Popup** | Màn cảm ơn | `Cảm ơn bạn đã chia sẻ!` / `Ý kiến của bạn đã được ghi nhận để trung tâm và giáo viên cải thiện chất lượng buổi học tốt hơn.` / `Tiếp tục khảo sát` / `Đóng` |
| **HV · Toast / Lỗi gửi** | Khi API thất bại | `Không gửi được phản hồi. Vui lòng kiểm tra kết nối và thử lại.` |

### 8.5. Bảng Hợp đồng `data-testid` cố định cho E2E

| Nhóm bề mặt | Thành phần | `data-testid` | Ghi chú thuộc tính / Trạng thái |
| :--- | :--- | :--- | :--- |
| **Admin · Shell** | Link nav Khảo sát học viên | `admin-nav-feedback` | Có `data-active="true"` khi đang ở `/feedback*` |
| **Admin · Danh sách** | Trang & Nút tạo / trigger | `admin-feedback-list-page`, `admin-feedback-create-btn`, `admin-feedback-open-trigger-btn` | — |
| **Admin · Danh sách** | Ô tìm kiếm, chip lọc & xóa lọc | `admin-feedback-search`, `admin-feedback-status-filter`, `admin-feedback-clear-filters` | Live region: `admin-feedback-list-live` |
| **Admin · Danh sách** | Dòng/Card form & Thao tác | `feedback-form-row-{formId}`, `feedback-form-status-{formId}`, `feedback-form-trigger-{formId}`, `feedback-form-edit-{formId}`, `feedback-form-results-{formId}`, `feedback-form-more-{formId}` | `data-status="draft\|active\|archived"` |
| **Admin · Builder** | Vỏ trang & Thanh tab | `feedback-builder-page`, `feedback-detail-tabs`, `feedback-save-btn`, `feedback-activate-btn`, `feedback-archive-btn` | — |
| **Admin · Builder** | Thông tin chung | `feedback-title-input`, `feedback-description-input`, `feedback-allow-skip-switch` | `aria-checked="true\|false"` |
| **Admin · Builder** | Thẻ câu hỏi & di chuyển | `feedback-builder-question-{index}`, `feedback-question-type-{index}`, `feedback-question-prompt-{index}`, `feedback-question-required-{index}`, `feedback-question-move-up-{index}`, `feedback-question-move-down-{index}`, `feedback-question-delete-{index}` | `data-question-type="single_choice\|multiple_choice\|rating\|textarea"` |
| **Admin · Builder** | Lựa chọn & Thêm câu | `feedback-question-{qIdx}-option-{optIdx}`, `feedback-question-{qIdx}-add-option`, `feedback-add-question-{type}` | `{type}` thuộc 4 loại chuẩn |
| **Admin · Builder** | Live Preview | `feedback-live-preview`, `feedback-preview-mode-desktop`, `feedback-preview-mode-mobile`, `feedback-preview-reset-btn`, `feedback-open-mobile-preview-btn` | — |
| **Admin · Auto-trigger** | Tab & Nút thêm rule | `feedback-rules-panel`, `feedback-rule-add-btn` | — |
| **Admin · Auto-trigger** | Card rule & Toggle | `feedback-rule-card-{ruleId}`, `feedback-rule-toggle-{ruleId}`, `feedback-rule-edit-{ruleId}`, `feedback-rule-delete-{ruleId}` | `aria-checked="true\|false"` |
| **Admin · Auto-trigger** | Modal cấu hình rule | `feedback-rule-dialog`, `feedback-rule-trigger-after-session`, `feedback-rule-trigger-course-end`, `feedback-rule-milestone-input`, `feedback-rule-milestone-add-btn`, `feedback-rule-milestone-chip-{n}`, `feedback-rule-scope-{scope}`, `feedback-rule-class-item-{classId}`, `feedback-rule-summary`, `feedback-rule-submit-btn` | `{scope}` = `all_classes\|class_type\|specific_classes` |
| **Admin · Manual Trigger** | Modal & Chọn đối tượng | `manual-trigger-modal`, `manual-trigger-form-select`, `manual-trigger-tab-class`, `manual-trigger-tab-student`, `manual-trigger-search`, `manual-trigger-org-filter` | — |
| **Admin · Manual Trigger** | Hàng chọn lớp / HV & Tóm tắt | `manual-trigger-class-item-{classId}`, `manual-trigger-student-item-{studentId}`, `manual-trigger-summary`, `manual-trigger-duplicate-warning`, `manual-trigger-submit-btn` | — |
| **Admin · Lịch sử gửi** | Tab, Bộ lọc & Chi tiết đợt | `feedback-triggers-panel`, `feedback-trigger-history-source-filter`, `feedback-trigger-batch-row-{batchId}`, `feedback-trigger-batch-expand-{batchId}`, `feedback-trigger-recipient-{recipientId}` | `data-batch-source="manual_class\|manual_student\|auto_session\|auto_course_end"` |
| **Admin · Kết quả** | Tab, 4 KPI & Bộ lọc | `feedback-results-panel`, `feedback-kpi-sent`, `feedback-kpi-responded`, `feedback-kpi-rate`, `feedback-kpi-pending`, `feedback-results-org-filter`, `feedback-results-class-filter`, `feedback-results-trigger-filter`, `feedback-results-search` | — |
| **Admin · Kết quả** | Breakdown & Phản hồi lẻ | `feedback-analytics-question-{questionId}`, `feedback-response-row-{responseId}`, `feedback-response-toggle-{responseId}`, `feedback-response-detail-{responseId}` | — |
| **HV · Popup** | Backdrop & Modal chính | `student-feedback-backdrop`, `student-feedback-modal`, `student-feedback-queue-badge`, `student-feedback-context`, `student-feedback-close-btn` | `data-state="form\|thank_you"` |
| **HV · Popup** | Khối câu hỏi theo loại | `student-feedback-question-{questionId}`, `student-feedback-option-{questionId}-{optionIndex}`, `student-feedback-rating-{questionId}-{star}`, `student-feedback-textarea-{questionId}`, `student-feedback-question-error-{questionId}` | `data-question-type="..."` |
| **HV · Popup** | Footer, Lỗi & Cảm ơn | `student-feedback-validation-summary`, `student-feedback-submit-error`, `student-feedback-submit-btn`, `student-feedback-defer-btn`, `student-feedback-skip-btn`, `student-feedback-skip-confirm`, `student-feedback-thank-you`, `student-feedback-next-btn`, `student-feedback-done-btn` | `student-feedback-skip-btn` chỉ mount khi `allowSkip === true` |
