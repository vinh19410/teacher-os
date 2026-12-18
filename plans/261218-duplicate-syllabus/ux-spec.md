# Đặc tả UX/UI — Nhân bản Giáo trình (Duplicate Syllabus Template)

> **Worktree:** `/data/projects/teacher-os-feat-duplicate-syllabus`  
> **Nhánh:** `feat/duplicate-syllabus` (nền `origin/develop @ a3c00848`)  
> **Tài liệu nguồn & phạm vi:** Khớp **Gap-3** trong `docs/_reverse/syllabus/reverse-gaps.md` ("Cho phép giáo viên duplicate syllabus từ syllabus đang có sẵn trên hệ thống").  
> **Ranh giới tài liệu:** File đặc tả duy nhất thuộc phạm vi UX/UI (`plans/261218-duplicate-syllabus/ux-spec.md`). Không chỉnh sửa mã nguồn hay tài liệu khác.  
> **Nguồn tham chiếu đã kiểm tra:**
> - Design System & Tokens: `DESIGN.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/web-kit/{button,field}.tsx`, `apps/web/src/components/ui/{modal,page-head,chip-multi,badge}.tsx`
> - Màn hình Syllabus & Modal hiện hữu: `apps/web/src/routes/_auth/syllabus/{index,index.test,$syllabusId,$syllabusId.test}.tsx`, `apps/web/src/components/modals/{add-syllabus-modal,import-syllabus-modal,edit-class-modal,class-form-helpers,kernel-submit-notice}.tsx`, `apps/web/src/components/syllabus/{delete-syllabus-button,syllabus-mutations,lesson-bank-materials-badge}.tsx`
> - Pattern icon & điều hướng trang chi tiết: `apps/web/src/components/templates/templates-workspace.tsx`, `apps/web/src/routes/_auth/classes/$classId.tsx`
> - Data layer & Contracts: `apps/web/src/lib/{use-kernel-form-submit,repos/syllabus,mock-data}.ts`, `packages/api/src/contracts.ts`, `packages/db/src/schema/syllabus.ts`

---

## 0. Tổng quan nghiệp vụ, Phạm vi & Ràng buộc Zero-Regression

### 0.1. Bản chất tính năng & Kiến trúc dữ liệu phía giao diện
- **Đối tượng nhân bản:** Chỉ nhân bản các **template giáo trình** dùng chung trong tổ chức (`classId === null`, hiển thị tại `/syllabus` và `/syllabus/$syllabusId`). Bản copy gắn riêng cho từng lớp (`classId !== null`) không xuất hiện ở 2 màn hình này nên không nằm trong phạm vi.
- **Kết quả tạo mới:** Sinh một **template độc lập mới** (`classId = null`, `sourceTemplateId = null`), bắt đầu với **0 lớp đang dùng** (`inUse = 0`), hoàn toàn tách biệt khỏi template gốc và không làm thay đổi nội dung hay tiến độ của các lớp đang dùng bản gốc.
- **Deep-copy toàn bộ cây nội dung:**
  1. `syllabus_module`: giữ nguyên `position`, `title`, `description`.
  2. `syllabus_lesson`: giữ nguyên `title`, `objectives`, `materials`, `kind` (`lesson` / `midterm` / `final`), `position`; đặt lại toàn bộ `status = "upcoming"`.
  3. `syllabus_lesson_material`: giữ nguyên liên kết tới tài liệu ngân hàng gắn trên từng buổi học.
- **Metadata cho phép chỉnh trước khi tạo bản sao:**
  - `name`: điền sẵn `${source.name} (Bản sao)` (cắt an toàn trong giới hạn 500 ký tự UTF-16 không rách surrogate pair).
  - `type` (`ielts` / `communication`), `level` (ẩn khi `communication`), `skills` (hiển thị & bắt buộc khi `ielts`), `description` — tất cả điền sẵn từ template gốc.
- **Tính khả dụng của nguồn:**
  - Template đang có `inUse > 0` lớp sử dụng **vẫn nhân bản bình thường** (ngược với nút `Xóa` bị khóa khi `inUse > 0`).
  - Template rỗng (`0 module`, `0 buổi học`) **vẫn nhân bản được bình thường** (nhân bản metadata để giáo viên tạo nhanh khung tương tự).

### 0.2. Luồng tổng thể (User Flow)

```text
[/syllabus (Danh sách)]                           [/syllabus/$syllabusId (Chi tiết)]
   │ Bấm nút "Nhân bản" trên thẻ                     │ Bấm nút "Nhân bản" ở PageHead.action
   │ (stopPropagation click + Enter/Space)           │ (khóa tạm nếu busy || parsing)
   └────────────────────────┬────────────────────────┘
                            ▼
              Mở <DuplicateSyllabusModal />
   ┌────────────────────────────────────────────────────────────┐
   │ 1. Re-hydrate 5 trường từ source & reset lỗi/notice cũ     │
   │ 2. Auto-focus + select() toàn bộ ô "Tên syllabus mới *"    │
   │ 3. Hiện tóm tắt nguồn: X module · Y buổi · Z tài liệu      │
   └────────────────────────┬───────────────────────────────────┘
                            │ GV giữ mặc định hoặc sửa tên/metadata → Bấm "Nhân bản"
                            ▼
                 Validate phía Client
          ┌─────────────────┴─────────────────┐
          │ Lỗi inline                        │ Hợp lệ
          ▼                                   ▼
   Focus ô lỗi đầu tiên             Gọi kernel action duplicate-syllabus
   (tên rỗng / >500 / thiếu skill)   (khóa form, nút → "Đang nhân bản…")
                                              │
          ┌───────────────────┬───────────────┴───────────────────┐
          │                   │                                   │
          ▼                   ▼                                   ▼
  `definite-failure`    `committed` / `outcome-unknown`      `refreshed`
  - Giữ modal mở        - Giữ modal mở, khóa Submit          - toast.success(...)
  - Giữ input đã gõ     - Hiện <KernelSubmitNotice />        - Đóng modal
  - Báo lỗi role=alert  - Chỉ close/toast sau reconcile()    - navigate → /syllabus/$newId
```

### 0.3. Ràng buộc Zero-Regression (bắt buộc bảo toàn)
Các kiểm thử và hợp đồng giao diện hiện có tuyệt đối không được phá vỡ:
1. **`/syllabus` (`apps/web/src/routes/_auth/syllabus/index.tsx` & `index.test.tsx`):**
   - Giữ nguyên `<Card role="button" tabIndex={0}>` bọc thẻ template (test `index.test.tsx:68` định vị thẻ qua `.closest('[role="button"]')`).
   - Giữ nguyên accessible name exact `"Xóa"` và logic khóa khi `inUse > 0` của `DeleteSyllabusButton` (`index.test.tsx:93-102`).
   - Giữ nguyên nút `"+ Tạo syllabus"` và hành vi giữ nháp dở của `AddSyllabusModal` khi đóng/mở lại (`index.test.tsx:161-180`).
2. **`/syllabus/$syllabusId` (`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx` & `$syllabusId.test.tsx`):**
   - Giữ nguyên vị trí và accessible name của cụm nút thanh công cụ `"Nội dung giáo trình"`: `"Tải file mẫu"`, `"Nhập từ Excel"`, `"+ Thêm module"`, `"Ghi đè nội dung"`.

---

## 1. Các điểm vào (Entry points) & Quyết định phạm vi

### 1.1. Điểm vào 1 — Thẻ template tại `/syllabus` (`apps/web/src/routes/_auth/syllabus/index.tsx`)

#### Vị trí & Bố cục trên thẻ (`Card`)
- Trong hàng chân thẻ (hiện tại là `<div className="mt-4 flex flex-wrap items-center gap-2">`):
  - Chuyển sang bố cục hai cụm rõ ràng: `<div className="mt-4 flex flex-wrap items-center justify-between gap-2">`.
  - **Cụm trái:** `<Badge variant={inUse > 0 ? "accent" : "muted"}>Đang dùng {inUse} lớp</Badge>`.
  - **Cụm phải:** `<div className="flex flex-wrap items-center gap-2">` chứa nút **Nhân bản** đứng **ngay bên trái** `<DeleteSyllabusButton />`.
- **Lý do sắp xếp:**
  - Badge đếm số lớp neo bên trái giữ nguyên nhịp đọc thông tin trạng thái, trong khi cụm thao tác (`Nhân bản` + `Xóa`) gom sang phải giúp mắt phân biệt tức thì giữa **chỉ báo** và **hành động**.
  - Đặt `Nhân bản` bên trái `Xóa` tuân thủ quy tắc an toàn Fitts/Visual Hierarchy: nút an toàn (`outline`) nằm ở vị trí chính dễ với, nút phá hủy (`danger` / khóa) đặt ở mép ngoài bên phải.
  - Trên thẻ hẹp (`320px`–`375px`), `flex-wrap gap-2` cho phép cụm nút tự xuống hàng gọn gàng nếu tên badge và 2 nút vượt chiều rộng thẻ.

#### Thuộc tính nút & Biểu tượng
- Component: `<Button type="button" variant="outline" size="sm" ...>` (`h-8`, khớp chiều cao `size="sm"` của `DeleteSyllabusButton`).
- Icon: `<CopyPlus aria-hidden="true" className="size-3.5" />` (import từ `lucide-react`, đồng nhất với mẫu nút nhân bản template trong `apps/web/src/components/templates/templates-workspace.tsx:509`, tách biệt với `Copy` dùng cho sao chép văn bản/link).
- Nhãn hiển thị: `"Nhân bản"`.
- `aria-label`: `` `Nhân bản giáo trình ${sy.name}` `` (giữ từ `"Nhân bản"` ở đầu để đạt WCAG 2.5.3 Label in Name, đồng thời giúp VoiceOver/NVDA phân biệt được nút của từng thẻ trong danh sách).
- Trạng thái khả dụng: **Luôn bật** (`disabled={false}`), kể cả khi `inUse > 0` và kể cả khi `sy.modules.length === 0`.

#### Kiến trúc Hoist Modal & Chống bẫy sự kiện Card (BẮT BUỘC)
**Bối cảnh kỹ thuật đã xác minh trong code:**
- Mỗi thẻ `<Card>` trên `/syllabus` gắn `role="button"`, `tabIndex={0}`, `onClick` và `onKeyDown` (`Enter`/`Space` → `navigate({ to: "/syllabus/$syllabusId" })`).
- Component `<Modal>` (`apps/web/src/components/ui/modal.tsx`) **render inline trong cây DOM, không dùng React Portal**. Nếu nhúng `<DuplicateSyllabusModal>` vào từng thẻ như `DeleteSyllabusButton` làm thì mọi sự kiện click hoặc gõ phím `Enter`/`Space` bên trong form modal (vd gõ dấu cách vào tên giáo trình!) đều có nguy cơ bubble lên `<Card>` nếu wrapper không chặn đúng.

**Quy tắc triển khai bắt buộc:**
1. **Hoist đúng 1 instance `<DuplicateSyllabusModal>` lên cấp trang `SyllabusRoute`:**
   - Đặt state `const [duplicateSource, setDuplicateSource] = useState<SyllabusTemplate | null>(null);` tại `SyllabusRoute`.
   - Render `<DuplicateSyllabusModal>` làm sibling của `<AddSyllabusModal>` ở cuối JSX của `SyllabusRoute` (**nằm ngoài hoàn toàn** khối lưới `<Card>`).
   - Truyền `open={duplicateSource !== null}`, `source={duplicateSource}`, `inUse={duplicateSource ? classesForSyllabus(duplicateSource.id).length : 0}`, `onClose={() => setDuplicateSource(null)}`, `onDuplicated={(newId) => navigate({ to: "/syllabus/$syllabusId", params: { syllabusId: newId } })}`.
2. **Xử lý sự kiện trên nút kích hoạt bên trong `<Card>`:**
   - Đặt handler trực tiếp trên `<Button>` kích hoạt (hoặc wrapper sát nút giống `DeleteSyllabusButton`):
     ```tsx
     onClick={(e) => {
       e.stopPropagation();
       setDuplicateSource(sy);
     }}
     onKeyDown={(e) => {
       if (e.key === "Enter" || e.key === " ") {
         e.stopPropagation();
       }
     }}
     ```
   - **Cấm `e.preventDefault()` trong `onKeyDown`:** Không được gọi `e.preventDefault()` đối với `Enter`/`Space` trên thẻ `<button>` bản địa, vì chặn default sẽ làm nút không kích hoạt `onClick` bằng bàn phím (đặc biệt phím `Space` kích hoạt `onClick` khi `keyup`). Chỉ `e.stopPropagation()` để ngăn sự kiện nổi lên `Card.onKeyDown`.
   - **Không chặn `Escape` hay `Tab`:** Chỉ lọc đúng `e.key === "Enter" || e.key === " "`. Phím `Tab` vẫn di chuyển tuần tự từ `Card` → nút `Nhân bản` → nút `Xóa` → `Card` kế tiếp; phím `Escape` vẫn tới document.

#### Wireframe ASCII — Thẻ template tại `/syllabus`

```text
+-----------------------------------------------------------------------+
| [Writing] [Speaking] [Band 7.0]                              16 buổi  |
|                                                                       |
| IELTS Writing & Speaking 7.0                                          |
| Lộ trình luyện 2 kỹ năng chủ lực cho học viên mục tiêu 7.0.           |
|                                                                       |
| Module                                                            4   |
|                                                                       |
| [Đang dùng 2 lớp]                    [⧉ Nhân bản]  [Xóa (disabled)]  |
+-----------------------------------------------------------------------+

Thẻ chưa có lớp dùng (inUse = 0):
+-----------------------------------------------------------------------+
| [Giao tiếp]                                                  12 buổi  |
|                                                                       |
| Giao tiếp phản xạ cơ bản                                              |
| Luyện phản xạ nghe nói theo tình huống công sở.                       |
|                                                                       |
| Module                                                            3   |
|                                                                       |
| [Đang dùng 0 lớp]                             [⧉ Nhân bản]   [Xóa]   |
+-----------------------------------------------------------------------+
```

---

### 1.2. Điểm vào 2 — Trang chi tiết `/syllabus/$syllabusId` (`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx`)

#### Vị trí & Phân tầng hành động
- Đặt nút **"Nhân bản"** vào prop **`action`** của `<PageHead>` (hiện prop này đang bỏ trống trên trang chi tiết giáo trình), **không** đặt chung vào hàng công cụ `"Nội dung giáo trình"` (`Tải file mẫu` | `Nhập từ Excel` | `+ Thêm module`).
- **Lý do phân tầng:**
  - Hàng công cụ phía dưới tác động **bên trong** nội dung cây module/buổi của template đang xem.
  - `PageHead.action` chứa thao tác ở **cấp thực thể template** (tạo bản sao toàn bộ template), đồng nhất với mô hình `PageHead.action` của `/classes/$classId` (`Chỉnh sửa`, `Tạm dừng lớp`...).

#### Thuộc tính nút & Điều kiện trạng thái
- Component: `<Button type="button" variant="outline" ...>` (`size="default"`, cao `h-9` — chỉ có 1 nút duy nhất trong `PageHead.action`, khớp kích thước nút chính `+ Tạo syllabus` ở `/syllabus` và đủ rộng trên màn hình cảm ứng).
- Icon & Nhãn: `<CopyPlus aria-hidden="true" className="size-4" />` + `"Nhân bản"`.
- `aria-label`: `` `Nhân bản giáo trình ${sy.name}` ``.
- `disabled={busy || parsing}`:
  - Bình thường luôn bật (kể cả khi `assigned.length > 0` hoặc `sy.modules.length === 0`).
  - Tạm khóa khi đang đọc file Excel (`parsing`) hoặc đang thực hiện ghi đè/xắp xếp/xóa module/buổi (`busy`) để tránh race condition khiến dữ liệu vừa đọc để tóm tắt bị lệch với dữ liệu máy chủ lúc nhân bản.
- **Lưu ý tương tác khi đang mở preview import Excel (`importResult !== null`):**
  - Nếu giáo viên đã chọn file Excel để xem trước nhưng **chưa bấm "Ghi đè nội dung"**, việc bấm `Nhân bản` ở `PageHead` vẫn nhân bản dữ liệu **đã lưu hiện có trên máy chủ** của `sy` (bản nháp preview từ file Excel chưa ghi đè không nằm trong bản sao).

#### Hoist Modal & Reset state trang khi điều hướng sang bản sao mới
- Đặt `const [duplicateOpen, setDuplicateOpen] = useState(false);` trong `SyllabusDetail`.
- Render `<DuplicateSyllabusModal>` ở cuối JSX của `SyllabusDetail`, ngang hàng với `AddModuleModal`, `EditModuleModal`, `AddLessonModal`, `EditLessonModal`.
- **Chi tiết kỹ thuật quan trọng cho `SyllabusDetailRoute`:**
  - Hiện tại `SyllabusDetailRoute` render `<SyllabusDetail sy={sy} kernel={kernel} />` không có `key`. Khi `DuplicateSyllabusModal` thành công và gọi `navigate({ to: "/syllabus/$syllabusId", params: { syllabusId: newId } })`, router đổi param `$syllabusId` nhưng **giữ nguyên instance component `SyllabusDetail`**!
  - **Bắt buộc truyền `key={sy.id}` vào `<SyllabusDetail key={sy.id} sy={sy} kernel={kernel} />`** trong `SyllabusDetailRoute` để khi điều hướng sang template vừa nhân bản, các state cục bộ (`collapsed`, `importResult`, `parsing`, `confirmOverwriteOpen`, `duplicateOpen`) được reset sạch sẽ về trạng thái mặc định của template mới.

#### Wireframe ASCII — Header trang `/syllabus/$syllabusId`

```text
[← Giáo trình]

[Writing] [Speaking] [Band 7.0]
IELTS Writing & Speaking 7.0                                  [⧉ Nhân bản]
Lộ trình luyện 2 kỹ năng... · Đang dùng 2 lớp

+------------------------------------+  +------------------------------------+
| 16                                 |  | 4                                  |
| tổng buổi                          |  | module                             |
+------------------------------------+  +------------------------------------+

NỘI DUNG GIÁO TRÌNH           [Tải file mẫu]  [Nhập từ Excel]  [+ Thêm module]
```

---

### 1.3. Đánh giá điểm vào thứ 3 trong `"+ Tạo syllabus"` — CHỐT QUYẾT ĐỊNH

| Phương án | Đánh giá |
| :--- | :--- |
| **A. Chỉ giữ 2 điểm vào (`/syllabus` card + `/syllabus/$syllabusId` header)** | Thao tác đúng lúc giáo viên nhìn thấy template nguồn; `AddSyllabusModal` giữ nguyên gọn gàng; 0 rủi ro hồi quy test `create syllabus from the gallery`. |
| **B. Thêm shortcut/tab "Nhân bản từ mẫu có sẵn" vào `AddSyllabusModal`** | `AddSyllabusModal` vốn đã mang 6 trường + luồng upload/preview `.xlsx` (`max-w-[480px]`). Thêm selector chọn template nguồn sẽ tạo 2 chế độ lẫn lộn trong 1 modal hẹp, tăng 1 bước tìm chọn lại giáo trình, và gây xung đột hành vi giữ bản nháp dở (`resetForm`) của `AddSyllabusModal`. |

> **QUYẾT ĐỊNH DỨT KHOÁT:** **KHÔNG thêm** shortcut nhân bản vào `AddSyllabusModal` (`+ Tạo syllabus`). Chốt **đúng 2 điểm vào**: nút `Nhân bản` trên thẻ template ở `/syllabus` và nút `Nhân bản` trong `PageHead.action` ở `/syllabus/$syllabusId`.

---

## 2. Thiết kế chi tiết `DuplicateSyllabusModal` (chuẩn `DESIGN.md`)

Đặt component mới tại: `apps/web/src/components/modals/duplicate-syllabus-modal.tsx`.

### 2.1. Vỏ Modal & Cấu trúc Layout
- Tái sử dụng `<Modal>` (`apps/web/src/components/ui/modal.tsx`) — **không** dùng `<dialog>.showModal()` gốc để giữ stack modal và scroll đồng nhất.
- Props cấu hình vỏ `<Modal>`:
  - `open={open && source !== null}`
  - `onClose={saving ? () => undefined : onClose}`
  - `title="Nhân bản syllabus"`
  - `description="Tạo một template độc lập mới từ giáo trình có sẵn."`
  - `size="md"` (`max-w-[480px]`, khớp `AddSyllabusModal`)
  - `scrollableBody={true}` (header & footer cố định, thân form tự cuộn mượt trên mobile 375px / màn hình thấp)
  - `footer`: đặt qua prop `footer` của `<Modal>` với nút submit dùng `type="submit" form={formId}` (theo pattern chuẩn của `ImportSyllabusModal`), gồm:
    - Nút phụ: `<Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={saving}>Hủy</Button>`
    - Nút chính: `<Button type="submit" form={formId} variant="primary" size="sm" disabled={saving || submitBlocked} aria-busy={saving}>{saving ? "Đang nhân bản…" : "Nhân bản"}</Button>`

### 2.2. Wireframe ASCII — `DuplicateSyllabusModal`

#### Trạng thái Default (Template IELTS)
```text
+-------------------------------------------------------+
| Nhân bản syllabus                                  ✕  |
| Tạo một template độc lập mới từ giáo trình có sẵn.    |
+-------------------------------------------------------+
| +---------------------------------------------------+ |
| | Sao chép từ:                                      | |
| | IELTS Writing & Speaking 7.0                      | |
| | 4 module · 16 buổi học · 6 tài liệu ngân hàng     | |
| |                                                   | |
| | Bản sao mới hoàn toàn độc lập (0 lớp đang dùng)   | |
| | và không ảnh hưởng 2 lớp đang dùng giáo trình     | |
| | gốc. Mọi buổi học được đặt lại trạng thái sắp tới.| |
| +---------------------------------------------------+ |
|                                                       |
| Tên syllabus mới *                                    |
| +---------------------------------------------------+ |
| | [IELTS Writing & Speaking 7.0 (Bản sao)]          | | ← auto-focus + select all
| +---------------------------------------------------+ |
|                                                       |
| Loại lớp                                              |
| [■ IELTS]  [ Giao tiếp ]                              |
|                                                       |
| Trình độ                                              |
| +-----------------------+                             |
| | Band 7.0          [v] |                             |
| +-----------------------+                             |
|                                                       |
| Kỹ năng *                                             |
| [■ Writing]  [■ Speaking]  [ Reading ]  [ Listening ] |
|                                                       |
| Mô tả                                                 |
| +---------------------------------------------------+ |
| | Lộ trình luyện 2 kỹ năng chủ lực cho học viên...  | |
| |                                                   | |
| +---------------------------------------------------+ |
+-------------------------------------------------------+
|                                 [ Hủy ]  [ Nhân bản ] |
+-------------------------------------------------------+
```

#### Trạng thái Giao tiếp (ẩn Trình độ & Kỹ năng) và Trạng thái Lỗi / Reconcile
```text
Khi chọn Loại lớp = [ Giao tiếp ]:
  → Khối "Trình độ" và "Kỹ năng *" ẩn khỏi DOM (classTypeUsesBand("communication") === false).

Khi có Validation inline + Lỗi server:
  Tên syllabus mới *
  +---------------------------------------------------+
  |                                                   | ← viền border-destructive, aria-invalid="true"
  +---------------------------------------------------+
  Vui lòng nhập tên syllabus mới.                       ← text-destructive text-xs, role="alert"

Khi `committed` (lưu OK nhưng refresh snapshot lỗi 503):
  +---------------------------------------------------+
  | Đã lưu trên máy chủ nhưng chưa tải lại được       |
  | dữ liệu.                                [Tải lại] | ← <KernelSubmitNotice />
  +---------------------------------------------------+
  Footer:                       [ Hủy ]  [ Nhân bản (disabled) ]
```

### 2.3. Khối Tóm tắt nguồn sao chép (`duplicate-syllabus-source-summary`)
- **Kiểu dáng (100% semantic token):**
  - Container: `rounded-lg border border-border bg-muted/50 p-3.5 space-y-1.5`
  - Nhãn phụ: `<p className="text-muted-foreground text-xs">Sao chép từ:</p>`
  - Tên bản gốc: `<p className="break-words font-medium text-foreground text-sm">{source.name}</p>`
  - Chỉ số cây nội dung: `<p className="text-muted-foreground text-xs tabular-nums">{moduleCount} module · {lessonCount} buổi học · {bankMaterialCount} tài liệu ngân hàng</p>`
  - Ghi chú khi template nguồn rỗng (`moduleCount === 0`): thêm 1 dòng `<p className="text-muted-foreground text-xs">Template gốc chưa có module hay buổi học nào — bản sao sẽ chỉ giữ thông tin cơ bản.</p>`
  - Ghi chú độc lập & reset trạng thái buổi học (`text-muted-foreground text-xs leading-relaxed`):
    - Khi `inUse > 0`: `` `Bản sao mới hoàn toàn độc lập (0 lớp đang dùng) và không ảnh hưởng ${inUse} lớp đang dùng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới.` ``
    - Khi `inUse === 0`: `"Bản sao mới hoàn toàn độc lập và không ảnh hưởng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới."`
- **Quy tắc tính số đếm (KHÔNG dùng `source.totalLessons` dễ stale):**
  - `moduleCount = source.modules.length`
  - `lessonCount = source.modules.reduce((sum, m) => sum + m.lessons.length, 0)`
  - `bankMaterialCount = source.modules.reduce((sum, m) => sum + m.lessons.reduce((s, l) => s + (l.bankMaterials?.length ?? 0), 0), 0)`
  - *(Lưu ý: `bankMaterialCount` là tổng số liên kết `syllabus_lesson_material` sẽ được deep-copy qua các buổi; nếu 1 tài liệu ngân hàng gắn ở 2 buổi thì đếm 2 liên kết được sao chép, khớp chính xác số bản ghi `syllabus_lesson_material` tạo mới ở backend).*

### 2.4. Quy tắc gợi ý tên & cắt an toàn 500 ký tự (`buildDuplicateSyllabusName`)
- Hằng số:
  - `DUPLICATE_SUFFIX = " (Bản sao)"` (độ dài UTF-16 = `10`)
  - `SYLLABUS_NAME_MAX_LENGTH = 500`
  - `MAX_BASE_LENGTH = SYLLABUS_NAME_MAX_LENGTH - DUPLICATE_SUFFIX.length` (`490`)
- Thuật toán:
  1. `const trimmed = sourceName.trim();`
  2. Nếu `trimmed.length === 0` → trả `"(Bản sao)"` (phòng vệ dữ liệu lỗi).
  3. Nếu `trimmed.length <= MAX_BASE_LENGTH` → trả `` `${trimmed}${DUPLICATE_SUFFIX}` `` (kể cả khi `sourceName` đã kết thúc bằng `" (Bản sao)"`, vẫn nối thêm `" (Bản sao)"` đơn giản và nhất quán thay vì đoán số thứ tự phức tạp).
  4. Nếu `trimmed.length > MAX_BASE_LENGTH` → lặp qua từng Unicode code point (`for (const ch of trimmed)`) và cộng dồn miễn sao `(acc + ch).length <= MAX_BASE_LENGTH`, rồi gọi `.trimEnd()` trước khi nối `DUPLICATE_SUFFIX`. Cách này bảo đảm:
     - Tổng `.length` luôn `<= 500` (khớp `maxLength={500}` và contract DB/API).
     - Không bao giờ cắt đôi surrogate pair (emoji / ký tự UTF-16 2 code unit) tạo ký tự lỗi ``.
     - Không để lại khoảng trắng kép trước `" (Bản sao)"`.

| Đầu vào `source.name` | Đầu ra `buildDuplicateSyllabusName` | Độ dài UTF-16 |
| :--- | :--- | :--- |
| `"IELTS Writing 7.0"` | `"IELTS Writing 7.0 (Bản sao)"` | `27 <= 500` |
| `"IELTS Writing 7.0 (Bản sao)"` | `"IELTS Writing 7.0 (Bản sao) (Bản sao)"` | `37 <= 500` |
| Chuỗi `490` ký tự `'a'` | `'a'.repeat(490) + " (Bản sao)"` | `500 <= 500` |
| Chuỗi `500` ký tự `'a'` | `'a'.repeat(490) + " (Bản sao)"` | `500 <= 500` |
| `'a'.repeat(489) + "🎯"` (`491` UTF-16 units) | `'a'.repeat(489) + " (Bản sao)"` (không rách emoji) | `499 <= 500` |

### 2.5. Chi tiết 5 trường nhập & Đồng bộ state khi mở / đổi `source`

#### Quy tắc Re-hydrate khi mở Modal
- Khác với `AddSyllabusModal` (giữ lại nháp dở khi đóng/mở), `DuplicateSyllabusModal` đại diện cho một hành động khởi tạo từ **một bản gốc cụ thể (`source`)**.
- Mỗi lần `open` chuyển từ `false → true` **hoặc** `source.id` thay đổi trong lúc mở:
  1. Re-hydrate toàn bộ 5 trường từ `source`:
     - `name`: `buildDuplicateSyllabusName(source.name)`
     - `classType`: `source.type` (`"ielts"` | `"communication"`)
     - `level`: `source.type === "communication" && source.level.trim() === "" ? "Band 7.0" : source.level.trim()`
     - `skills`: `skillsFromTemplate(source.skills)` (tái dùng helper trong `class-form-helpers.ts`)
     - `description`: `source.description`
  2. Xóa sạch lỗi field (`nameError`, `skillsError`).
  3. Gọi `reset()` của `useKernelFormSubmit()` và clear ref toast tạm để lỗi hoặc notice từ lần nhân bản template trước không rò rỉ sang lần mới.
- **Khác biệt có chủ đích so với `AddSyllabusModal`:** Không render mục `"Nhập nhanh từ Excel (tùy chọn)"` và không render ô `"Số buổi dự kiến"` — vì toàn bộ module, buổi học và số buổi được sao chép nguyên vẹn từ `source`.

#### Đặc tả từng trường nhập
| # | Trường | Component & Props chính | Prefill từ `source` | Điều kiện hiển thị & Xử lý biên |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Tên syllabus mới \*** | `<Field label="Tên syllabus mới *" error={nameError} help={...}>` + `<Input ref={nameInputRef} value={name} maxLength={500} ... />` | `buildDuplicateSyllabusName(source.name)` | Luôn hiện. Hiện `help`: `` `${name.length}/500 ký tự` `` khi `name.length >= 450` (cảnh báo nhẹ khi gần trần). Auto-focus + `.select()` (xem lưu ý rAF ở Mục 3.2). |
| 2 | **Loại lớp** | `<Field label="Loại lớp">` + `<ChipMulti options={CLASS_TYPE_OPTIONS} value={[classType]} ... />` | `[source.type]` | Luôn hiện (`IELTS`, `Giao tiếp`). Chọn đơn: click chip đang chọn không bỏ chọn hết; click chip còn lại để chuyển loại. |
| 3 | **Trình độ** | `<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">` + `<Field label="Trình độ">` + `<Select value={level} ...>` | `source.level.trim()` (hoặc `"Band 7.0"` nếu nguồn là `communication` rỗng level) | Chỉ render khi `classTypeUsesBand(classType)` (`true` với `ielts`, ẩn hoàn toàn khi `communication`). Options gồm `LEVEL_OPTIONS` (`Band 5.5`..`Band 7.5+`). Nếu `source.level.trim()` là giá trị legacy không nằm trong `LEVEL_OPTIONS`, chèn lên đầu danh sách (mirror `EditClassModal`); nếu nguồn là `ielts` nhưng `source.level === ""`, thêm `<option value="">Chưa chọn trình độ</option>` ở đầu để không tự gán sai Band gốc. |
| 4 | **Kỹ năng \*** | `<Field label="Kỹ năng *" error={skillsError}>` + `<ChipMulti options={SKILL_OPTIONS} value={skills} ... />` | `skillsFromTemplate(source.skills)` | Chỉ render khi `classType === "ielts"`. Nếu chuyển tạm sang `communication`, giữ state `skills` & `level` trong bộ nhớ để nếu bấm lại `ielts` thì không mất chọn; khi submit luôn gửi `skills: classType === "ielts" ? skills : []` và `level: normalizeClassLevel(classType, level)`. |
| 5 | **Mô tả** | `<Field label="Mô tả">` + `<Textarea value={description} placeholder="Mô tả lộ trình và mục tiêu…" rows={3} ... />` | `source.description` | Luôn hiện, cho phép để trống. |

> **Cải tiến hiển thị lỗi so với `AddSyllabusModal`:** `AddSyllabusModal` dùng chung 1 biến `error` của `useKernelFormSubmit` cho cả tên rỗng lẫn lỗi server nên bị in 2 lần (cả dưới field Tên lẫn ở cuối form). Trong `DuplicateSyllabusModal`, tách rạch ròi `nameError` (gắn vào `Field` Tên), `skillsError` (gắn vào `Field` Kỹ năng) khỏi `error` cấp server từ `useKernelFormSubmit` (chỉ render đúng 1 lần ở vùng thông báo cuối form trước footer).

### 2.6. Ma trận đầy đủ 6 trạng thái của `DuplicateSyllabusModal`

| Trạng thái | Hành vi UI & Điều khiển | Thông báo / Copy | Đóng modal & Điều hướng |
| :--- | :--- | :--- | :--- |
| **1. Default (Ready)** | 5 trường điền sẵn; input Tên đang focus & bôi đen toàn bộ; các nút chip/select chỉnh tự do; nút `Hủy` & `Nhân bản` bật. | Khối tóm tắt nguồn + lưu ý độc lập & reset buổi học. | Mở; `Escape` / click backdrop / bấm `✕` / `Hủy` đều đóng sạch. |
| **2. Validation Error Inline** | Chặn submit khi: (a) `name.trim().length === 0`; (b) `name.trim().length > 500`; (c) `classType === "ielts" && skills.length === 0`. Focus tự động vào control lỗi đầu tiên (`nameInputRef` hoặc nút chip đầu tiên của `skills`). Gõ lại tên hoặc chọn 1 kỹ năng sẽ xóa ngay lỗi của trường tương ứng. | - Tên rỗng: `"Vui lòng nhập tên syllabus mới."`<br>- Tên > 500: `"Tên syllabus tối đa 500 ký tự."`<br>- Thiếu kỹ năng: `"Chọn ít nhất một kỹ năng."` | Giữ modal mở; không gọi API. |
| **3. Submitting / Disabled** | Mọi input, textarea, chip, select và nút `Hủy` đều `disabled`. Nút chính hiện `"Đang nhân bản…"`, `disabled`, `aria-busy="true"`. Chặn double-submit. `onClose` chuyển thành no-op. | Giữ nội dung đang gửi. | **KHÔNG** đóng qua `Escape`, backdrop click hay nút `✕` khi đang gửi. |
| **4. Lỗi server / mạng (`definite-failure`)** | Mở khóa lại toàn bộ input để giáo viên sửa và thử lại (trừ 404 nguồn đã bị xóa thì nút `Nhân bản` giữ bật hoặc GV tự đóng sau khi `refresh()`). **Giữ nguyên toàn bộ dữ liệu giáo viên vừa nhập.** | Render `<p role="alert" data-testid="duplicate-syllabus-error" className="text-destructive text-xs">`:<br>- **404 (nguồn không còn):** `"Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại."` (kèm gọi `void refresh()`).<br>- **409 (vượt giới hạn sao chép):** `"Giáo trình gốc vượt quá giới hạn kích thước cho phép nhân bản."`<br>- **422 (dữ liệu/tài liệu không hợp lệ):** `"Không nhân bản được — kiểm tra lại thông tin giáo trình hoặc tài liệu đính kèm."`<br>- **Mạng / 5xx / mặc định:** `"Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại."` | **KHÔNG** đóng modal; không toast; không điều hướng. |
| **5. `committed` / `outcome-unknown` / `reconcile-failed`** | `submitBlocked = true` (khóa nút `Nhân bản` để tránh nhân bản trùng khi server có thể đã ghi!). Hiện `<KernelSubmitNotice notice={notice} onReconcile={reconcileAndFinish} disabled={saving} />`. | Copy chuẩn của `KernelSubmitNotice`:<br>- `committed`: `"Đã lưu trên máy chủ nhưng chưa tải lại được dữ liệu."` + nút `"Tải lại"` (`role="status"`).<br>- `unknown`: `"Không xác định được kết quả — dữ liệu có thể đã lưu. Tải lại để kiểm tra trước khi thử lại, tránh tạo trùng."` + nút `"Tải lại & kiểm tra"` (`role="alert"`).<br>- `reconcile-failed`: `"Không tải lại được dữ liệu — kiểm tra kết nối rồi tải lại."` + nút `"Thử tải lại"` (`role="alert"`). | - **Chưa bấm tải lại:** giữ modal mở, **không** `toast.success`, **không** `navigate`.<br>- **Sau `reconcile() === true` từ `committed`:** phát `toast.success` đúng 1 lần, đóng modal, gọi `onDuplicated(newId)` để chuyển sang `/syllabus/$newId`.<br>- **Sau `reconcile() === true` từ `outcome-unknown`:** **không** `toast.success`, **không** tự `navigate` mù; đóng modal để GV thấy danh sách mới nhất trên trang.<br>- **`reconcile()` thất bại:** chuyển sang `reconcile-failed`, giữ modal mở. |
| **6. Thành công (`refreshed`)** | Snapshot đã có bản sao mới trong store. | `toast.success(\`Đã nhân bản giáo trình "${submittedName}".\`)` | Đóng modal ngay, gọi `onDuplicated(result.id)` → điều hướng tới `/syllabus/$newId` (bản mới hiển thị `0 lớp đang dùng`, đủ module/buổi/tài liệu ngân hàng, mọi buổi trạng thái `upcoming`). |

---

## 3. A11y, Bàn phím (Keyboard), Light/Dark Contrast & Responsive

### 3.1. A11y & ARIA
- **Accessible name rõ ràng & Label-in-Name (WCAG 2.5.3):**
  - Nút kích hoạt ở cả `/syllabus` và `/syllabus/$syllabusId` có chữ hiển thị `"Nhân bản"` và `aria-label={`Nhân bản giáo trình ${sy.name}`}`. Chuỗi visible text `"Nhân bản"` nằm nguyên vẹn ở đầu `aria-label`, nên người dùng voice control đọc `"Click Nhân bản"` hoặc `"Click Nhân bản giáo trình <tên>"` đều khớp.
  - Icon `<CopyPlus aria-hidden="true" />` ẩn hoàn toàn khỏi Accessibility Tree.
- **Vai trò & Nhãn Modal:**
  - Kế thừa từ `Modal` (`apps/web/src/components/ui/modal.tsx`): `role="dialog"`, `aria-modal="true"`, `aria-label="Nhân bản syllabus"`.
  - Tiêu đề modal `<h3>` (`Nhân bản syllabus`), phụ đề `<p>` (`Tạo một template độc lập mới từ giáo trình có sẵn.`), nút đóng `aria-label="Đóng"`.
- **Liên kết Field & Lỗi:**
  - `<Field>` tự động gán `id`, `htmlFor`, `required`, `aria-required="true"`, `aria-invalid="true"` và `aria-describedby` (kết hợp `helpId` + `errorId`) cho control con bên trong (`Input`, `Select`, `Textarea`, `ChipMulti`).
  - Lỗi inline dùng `role="alert" aria-live="polite"`.
  - Lỗi server (`definite-failure` & `unknown`) dùng `role="alert"`; trạng thái `committed` dùng `role="status"`.
  - `<ChipMulti>` bọc trong `<fieldset>` (có `aria-labelledby` nối từ `<Field>`) và từng chip dùng `type="button"` + `aria-pressed={selected}`.
- **Hạn chế badge đếm trong accessible name (tuân thủ `DESIGN.md`):**
  - Nút `"Nhân bản"` không chứa số đếm; khối tóm tắt nguồn nằm trong `<div data-testid="duplicate-syllabus-source-summary">` độc lập.

### 3.2. Điều hướng bàn phím & Focus Management
1. **Thứ tự `Tab` trên lưới thẻ `/syllabus`:**
   - Focus vào `<Card tabIndex={0}>` (Enter/Space mở trang chi tiết `/syllabus/$syllabusId`)
   - → `Tab` vào `<Button>` `"Nhân bản"` (Enter/Space mở `DuplicateSyllabusModal` và **không** navigate nhờ `e.stopPropagation()` trên `onClick` + `onKeyDown` cho `Enter`/`Space`)
   - → `Tab` vào `<Button>` `"Xóa"` **chỉ khi `inUse === 0`** (khi `inUse > 0`, nút `Xóa` bị `disabled` nên trình duyệt tự bỏ qua trong vòng Tab)
   - → `Tab` sang `<Card>` kế tiếp.
2. **Focus khi mở `DuplicateSyllabusModal` (Lưu ý bẫy `Modal.useIsomorphicLayoutEffect`):**
   - Trong `apps/web/src/components/ui/modal.tsx:107-110`, `Modal` chạy `requestAnimationFrame` bên trong `useIsomorphicLayoutEffect` để focus vào phần tử focusable đầu tiên trong dialog (chính là nút `×` Đóng!).
   - Để ô **`Tên syllabus mới *`** nhận focus và được bôi đen toàn bộ (`select()`) **mà không bị `Modal` cướp lại focus**:
     - `DuplicateSyllabusModal` đặt `useEffect` (chạy **sau** `useIsomorphicLayoutEffect` của `Modal`) xếp lịch `const id = requestAnimationFrame(() => { nameInputRef.current?.focus(); nameInputRef.current?.select(); }); return () => cancelAnimationFrame(id);` khi `open && source !== null`. Vì callback rAF của child được đăng ký sau callback rAF của `Modal`, nó luôn chạy sau và chọn đúng văn bản `${source.name} (Bản sao)` để giáo viên gõ đè ngay lập tức (nhớ cleanup `cancelAnimationFrame` khi đóng sớm).
3. **Focus trap & Focus return:**
   - `Modal` đã xử lý vòng lặp `Tab` / `Shift+Tab` kín giữa `[nút × Đóng → Ô Tên → Chip Loại lớp → Select Trình độ → Chip Kỹ năng → Textarea Mô tả → (Tải lại nếu có) → Hủy → Nhân bản]`.
   - `Escape` gọi `onClose()` (đóng modal khi không `saving`, bị chặn khi `saving === true`).
   - Khi đóng modal (`Hủy`, `✕`, `Escape`, click backdrop), `Modal` tự động trả focus về `previouslyFocused.current` — chính là nút **"Nhân bản"** vừa kích hoạt.

### 3.3. Light / Dark Mode & Tương phản WCAG AA (theo `packages/ui/src/styles/globals.css`)
- **Tuyệt đối không hard-code hex** hay dùng bảng màu lệch hệ thống (0 màu mới; giữ nguyên monochrome ink + neutral surface).
- Các cặp token bắt buộc:

| Thành phần | Light & Dark Semantic Class | Ghi chú chuẩn DESIGN.md |
| :--- | :--- | :--- |
| Overlay modal | `bg-black/50` | Chuẩn `Modal` (`z-100`) |
| Panel modal | `rounded-lg border bg-background` / `bg-card` (`scrollableBody`) | Tương phản cao trên cả `:root` và `.dark` |
| Khối tóm tắt nguồn | `rounded-lg border border-border bg-muted/50` | Chữ chính `text-foreground`, phụ đề `text-muted-foreground` (7.44:1 trên bg, 6.82:1 trên muted) |
| Nút `Nhân bản` (trigger) | `Button variant="outline"` (`border bg-background hover:bg-accent dark:border-input dark:bg-input/30`) | Viền `--input` đạt ≥ 3:1 (WCAG 1.4.11) |
| Nút `Nhân bản` (submit) | `Button variant="primary"` (`bg-primary text-primary-foreground`) | Mực đậm trên sáng / trắng ngà trên tối |
| Chip `Loại lớp` & `Kỹ năng` | `ChipMulti` (`border-primary bg-primary text-primary-foreground` khi chọn; `border-input bg-background` khi chưa chọn) | Không dùng `--accent`/`bg-muted` làm trạng thái chọn |
| Input / Select / Textarea | `inputCls` (`border-input`, `text-base md:text-sm`, `focus-visible:ring-[3px] focus-visible:ring-ring/50`) | `16px` ở mobile chặn iOS Safari auto-zoom khi focus |
| Thông báo lỗi | `text-destructive` (`role="alert"`) | Chỉ dùng màu destructive cho lỗi & phá hủy |

### 3.4. Ma trận Responsive (Desktop `1440px` / Tablet `768px` / Mobile `375px` & `320px`)

Lưu ý hệ thống: `packages/ui/src/styles/globals.css:324` định nghĩa `--breakpoint-app: 921px`, nên biến thể `max-app:` kích hoạt ở viewport `<= 920px`.

| Viewport | `/syllabus` (Thẻ template) | `/syllabus/$syllabusId` (`PageHead`) | `DuplicateSyllabusModal` |
| :--- | :--- | :--- | :--- |
| **Desktop `1440px`** | Lưới 2 cột (`grid-cols-2 gap-5`). Footer thẻ trên 1 hàng: Badge trái (`Đang dùng X lớp`), cụm `Nhân bản` + `Xóa` áp phải. | Title & kicker bên trái, nút `Nhân bản` căn đáy phải (`items-end justify-between`) nhờ `PageHead`. | Rộng `max-w-[480px]` căn giữa màn hình; trường `Trình độ` dùng nửa cột (`grid-cols-2`) khớp `AddSyllabusModal`; chiều cao gọn, thường không cần cuộn. |
| **Tablet `768px`** (`max-app`) | Lưới tự chuyển 1 cột (`max-app:grid-cols-1`). Thẻ rộng toàn hàng, dư chỗ cho badge + 2 nút trên 1 dòng. | `PageHead` vẫn giữ 2 cụm ngang hoặc tự wrap sạch nếu tên syllabus quá dài (`min-w-0`). | Vẫn `max-w-[480px]` căn giữa với đệm `p-3 sm:p-6`; `Trình độ` thành full width (`max-app:grid-cols-1`). |
| **Mobile `375px` (và `320px`)** | Lưới 1 cột. Tên template dài có `break-words`. Hàng footer `flex-wrap`: ở `320px` cụm `[Nhân bản][Xóa]` tự xuống dòng ngay dưới badge mà không tràn ngang (`scrollWidth <= clientWidth`). | `PageHead` bọc flex-wrap đưa nút `Nhân bản` xuống dưới dòng `lead` (`Đang dùng X lớp`) gọn gàng. | Overlay đệm `p-3`, panel `w-full max-h-[calc(100dvh-1.5rem)]`; header & footer ghim cố định (`shrink-0`), chỉ vùng form cuộn dọc (`overflow-y-auto`); input `text-base` (16px) tránh Safari phóng to; các chip `Loại lớp` & `Kỹ năng` tự wrap đều. |

---

## 4. Bảng Copy Tiếng Việt Thống Nhất & Hợp Đồng `data-testid` / `role + name`

### 4.1. Bảng Copy Tiếng Việt Chuẩn (Single Source of Truth)

| Ngữ cảnh | Vị trí | Chuỗi tiếng Việt chính xác |
| :--- | :--- | :--- |
| Trigger trên thẻ & header | Nhãn nút | `Nhân bản` |
| Trigger trên thẻ & header | `aria-label` nút | `` `Nhân bản giáo trình ${sy.name}` `` |
| Header Modal | Tiêu đề (`title`) | `Nhân bản syllabus` |
| Header Modal | Phụ đề (`description`) | `Tạo một template độc lập mới từ giáo trình có sẵn.` |
| Tóm tắt nguồn | Nhãn nguồn | `Sao chép từ:` |
| Tóm tắt nguồn | Dòng thống kê cây | `` `${moduleCount} module · ${lessonCount} buổi học · ${bankMaterialCount} tài liệu ngân hàng` `` |
| Tóm tắt nguồn | Khi nguồn có `0` module | `Template gốc chưa có module hay buổi học nào — bản sao sẽ chỉ giữ thông tin cơ bản.` |
| Tóm tắt nguồn | Lưu ý khi `inUse > 0` | `` `Bản sao mới hoàn toàn độc lập (0 lớp đang dùng) và không ảnh hưởng ${inUse} lớp đang dùng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới.` `` |
| Tóm tắt nguồn | Lưu ý khi `inUse === 0` | `Bản sao mới hoàn toàn độc lập và không ảnh hưởng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới.` |
| Form nhập | Label ô Tên | `Tên syllabus mới *` |
| Form nhập | Giá trị gợi ý ô Tên | `` `${safeBaseName} (Bản sao)` `` |
| Form nhập | Placeholder ô Tên | `VD: IELTS Writing 7.0 (Bản sao)` |
| Form nhập | Đếm ký tự (hiện khi `>= 450`) | `` `${name.length}/500 ký tự` `` |
| Form nhập | Label Loại lớp | `Loại lớp` (`IELTS`, `Giao tiếp`) |
| Form nhập | Label Trình độ | `Trình độ` (`Band 5.5`..`Band 7.5+`) |
| Form nhập | Option rỗng legacy IELTS | `Chưa chọn trình độ` |
| Form nhập | Label Kỹ năng | `Kỹ năng *` (`Writing`, `Speaking`, `Reading`, `Listening`) |
| Form nhập | Label & Placeholder Mô tả | `Mô tả` / `Mô tả lộ trình và mục tiêu…` |
| Footer Modal | Nút hủy | `Hủy` |
| Footer Modal | Nút submit (sẵn sàng / đang lưu) | `Nhân bản` / `Đang nhân bản…` |
| Validation inline | Tên rỗng | `Vui lòng nhập tên syllabus mới.` |
| Validation inline | Tên vượt 500 ký tự | `Tên syllabus tối đa 500 ký tự.` |
| Validation inline | IELTS chưa chọn kỹ năng | `Chọn ít nhất một kỹ năng.` |
| Lỗi server | 404 (Template nguồn đã xóa) | `Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại.` |
| Lỗi server | 409 (Vượt trần sao chép) | `Giáo trình gốc vượt quá giới hạn kích thước cho phép nhân bản.` |
| Lỗi server | 422 (Dữ liệu/tài liệu lỗi) | `Không nhân bản được — kiểm tra lại thông tin giáo trình hoặc tài liệu đính kèm.` |
| Lỗi server | Mạng / 5xx / mặc định | `Không lưu được — dữ liệu chưa được ghi lên máy chủ. Vui lòng kiểm tra và thử lại.` |
| Thông báo Reconcile | Dùng `<KernelSubmitNotice />` | `committed`: `Đã lưu trên máy chủ nhưng chưa tải lại được dữ liệu.` (`Tải lại`)<br>`unknown`: `Không xác định được kết quả — dữ liệu có thể đã lưu. Tải lại để kiểm tra trước khi thử lại, tránh tạo trùng.` (`Tải lại & kiểm tra`)<br>`reconcile-failed`: `Không tải lại được dữ liệu — kiểm tra kết nối rồi tải lại.` (`Thử tải lại`) |
| Toast thành công | `sonner` `toast.success` | `` `Đã nhân bản giáo trình "${submittedName}".` `` |

### 4.2. Hợp đồng `data-testid` & Locator khuyến nghị cho Hải (Dev) và Trang (QA)

Ưu tiên dùng `getByRole` / `getByLabelText` cho tương tác chuẩn A11y, kết hợp `data-testid` ở các vùng tĩnh hoặc nơi dễ trùng tên giữa nhiều thẻ. Không cần sửa component dùng chung `ui/modal.tsx`.

| Phần tử UI | `data-testid` khuyến nghị | Role + Accessible Name / Label (`getByRole` / `getByLabel`) | Ghi chú triển khai |
| :--- | :--- | :--- | :--- |
| Nút trigger trên thẻ `/syllabus` | `duplicate-syllabus-btn-${sy.id}` | `role="button"`, `name="Nhân bản giáo trình <tên>"` | Bên trong `card(name)` có thể query ngắn bằng `/Nhân bản/` |
| Nút trigger ở `/syllabus/$syllabusId` | `syllabus-detail-duplicate-btn` | `role="button"`, `name="Nhân bản giáo trình <tên>"` | Đặt trong `PageHead.action` |
| Hộp thoại `DuplicateSyllabusModal` | *(Kế thừa `Modal`)* | `role="dialog"`, `name="Nhân bản syllabus"` | Định vị dialog theo `getByRole("dialog", { name: "Nhân bản syllabus" })` |
| Thẻ `<form>` trong modal | `duplicate-syllabus-form` | — | Nhận `id={formId}` nối với nút submit ở `footer` |
| Khối tóm tắt nguồn | `duplicate-syllabus-source-summary` | — | Chứa tên bản gốc, đếm `X module · Y buổi học · Z tài liệu ngân hàng` & lưu ý độc lập |
| Ô nhập Tên syllabus mới | `duplicate-syllabus-name-input` | `getByLabelText(/Tên syllabus mới/)` | Tự nhận focus + select text khi mở |
| Nhóm chip Loại lớp | `duplicate-syllabus-type-group` | `getByRole("group", { name: /Loại lớp/ })` | Bên trong có 2 button `IELTS` và `Giao tiếp` với `aria-pressed` |
| Select Trình độ | `duplicate-syllabus-level-select` | `getByLabelText("Trình độ")` | Chỉ tồn tại trong DOM khi `classType === "ielts"` |
| Nhóm chip Kỹ năng | `duplicate-syllabus-skills-group` | `getByRole("group", { name: /Kỹ năng/ })` | Chỉ tồn tại trong DOM khi `classType === "ielts"` |
| Ô nhập Mô tả | `duplicate-syllabus-description-input` | `getByLabelText("Mô tả")` | — |
| Dòng lỗi server | `duplicate-syllabus-error` | `role="alert"` | Tách biệt khỏi lỗi inline dưới từng `<Field>` |
| Nút Hủy | `duplicate-syllabus-cancel-btn` | `role="button"`, `name="Hủy"` | Khóa khi `saving === true` |
| Nút Xác nhận nhân bản | `duplicate-syllabus-submit-btn` | `role="button"`, `name="Nhân bản"` (đổi thành `"Đang nhân bản…"` khi đang gửi) | Khóa khi `saving || submitBlocked` |

### 4.3. Danh sách kịch bản kiểm thử UX/A11y/E2E trọng yếu đề xuất cho Trang
1. **Nhân bản từ `/syllabus` kể cả khi `inUse > 0`:** Nút `Xóa` disabled nhưng nút `Nhân bản` vẫn bấm được; click và bấm phím `Enter`/`Space` trên nút `Nhân bản` đều mở `DuplicateSyllabusModal` và **tuyệt đối không** kích hoạt `Card` navigate sang `/syllabus/$oldId`.
2. **Nhân bản từ `/syllabus/$syllabusId` & Reset state sau điều hướng:** Khi mở một module thu gọn hoặc đang có preview Excel ở bản gốc rồi nhân bản thành công, router chuyển sang `/syllabus/$newId` với state sạch (`key={sy.id}`), hiển thị `Đang dùng 0 lớp`, giữ nguyên module/buổi/tài liệu ngân hàng và mọi buổi đều ở trạng thái chưa hoàn thành (`upcoming`), bản gốc và các lớp cũ không thay đổi.
3. **Prefill, Focus & Biên độ dài 500 ký tự:** Mở modal tự focus & select text ô `Tên syllabus mới *` (`${name} (Bản sao)`), không rò rỉ dữ liệu hay lỗi từ lần mở modal cho template khác trước đó; kiểm tra cắt an toàn ở biên `490` / `500` ký tự và emoji.
4. **Logic ẩn/hiện theo `Loại lớp`:** Chuyển `ielts → communication` ẩn ngay `Trình độ` và `Kỹ năng *`; chuyển lại `communication → ielts` giữ lại kỹ năng vừa chọn và vẫn validate nếu rỗng kỹ năng.
5. **Template rỗng (`0 module`):** Tóm tắt nguồn hiển thị `0 module · 0 buổi học · 0 tài liệu ngân hàng` + thông báo template chưa có nội dung và vẫn nhân bản thành công.
6. **Xử lý lỗi & Reconcile (`503` / `404` / `409`):** `definite-failure` giữ nguyên modal + input đã sửa; `committed` khi refresh 503 không đóng modal, không `toast.success` sớm, không navigate sớm — chỉ toast & điều hướng sau khi bấm `"Tải lại"` thành công; trong lúc `saving`, phím `Escape` và click backdrop không đóng được modal.
7. **A11y & Responsive:** Thứ tự `Tab` đúng chuẩn trên thẻ & vòng focus trap trong modal; trả focus về nút kích hoạt khi nhấn `Escape`; kiểm tra không tràn ngang và đọc đủ tương phản ở Light & Dark mode tại `1440px`, `768px`, `375px`.
