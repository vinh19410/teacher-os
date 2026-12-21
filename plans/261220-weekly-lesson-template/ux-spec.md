# Đặc tả UX/UI — Mẫu tin nhắn lịch học & bài giảng cả tuần (`daily-lesson-weekly-prep`)

> **Worktree tham chiếu:** `/data/projects/teacher-os-feat-weekly-lesson-template`  
> **Nhánh:** `feat/weekly-lesson-template` (nền `origin/develop` @ `871ed64c`)  
> **Phạm vi file:** Chỉ sở hữu tài liệu đặc tả này (`plans/261220-weekly-lesson-template/ux-spec.md`). Không chỉnh sửa mã nguồn trong Đợt 1.  
> **Ngôn ngữ & Chuẩn thiết kế:** Tiếng Việt; tuân thủ tuyệt đối `DESIGN.md` (shadcn neutral oklch, Be Vietnam Pro + Geist Mono Variable, Light mặc định + Dark `.dark`, WCAG AA chữ ≥ 4.5:1 / viền input ≥ 3:1, keyboard focus ring `--focus-ring` / `ring-[3px] ring-ring/50`) và `REVIEW.md`.  
> **Quy ước dữ liệu mẫu:** Toàn bộ ID và tên lớp trong tài liệu là dữ liệu giả lập an toàn (VD: `cls-demo-01`, `grp-week-7`, `[IB] Vy 1-1 (Mẫu)`, `IELTS Intensive K14 (Mẫu)`). Không sao chép UUID lớp/học viên thật vào ví dụ hoặc test fixture.  
> **Nguồn mã nguồn đã đối chiếu:**
> - `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`
> - `packages/ui/src/components/web-kit/{button,field,chip-filter}.tsx`
> - `apps/web/src/components/ui/{section,badge,modal}.tsx`
> - `apps/web/src/components/templates/{template-composer-modal,template-editor-modal,templates-workspace,template-reset-modal}.tsx`
> - `apps/web/src/components/class-detail/class-sessions-section.tsx`
> - `apps/web/src/routes/_auth/classes/$classId.tsx`, `apps/web/src/routes/_auth/tuition/$invoiceId.tsx`, `apps/web/src/routes/_auth/students/$studentId.tsx`
> - `packages/api/src/{message-template-contracts,format-schedule}.ts`
> - `apps/web/src/lib/{template-context,student-portal-url,week-grid,class-sessions}.ts`
> - `apps/e2e/specs/message-templates.spec.ts`

---

## Phần 1 — Tổng quan tính năng, Mẫu mặc định & Bộ biến tuần mới

### 1.1. Mẫu mặc định mới (`packages/api/src/message-template-contracts.ts`)

| Thuộc tính | Giá trị đặc tả | Lý do / Ràng buộc |
| :--- | :--- | :--- |
| `defaultSlug` | `"daily-lesson-weekly-prep"` | Khớp spec tính năng & idempotent seed/reset mặc định |
| `category` | `"daily_lesson"` | Nằm trong nhóm **Gửi bài học daily** (tổng từ 3 → 4 mẫu; toàn ngân hàng từ 9 → 10 mẫu) |
| `sortOrder` | `3` | **Ràng buộc Zero-Regression bắt buộc:** đứng sau `daily-lesson-recap` (`0`), `daily-lesson-prep` (`1`), `daily-lesson-checkin` (`2`) để khi mở từ nút **"Soạn tin"** của 1 buổi lẻ, `categoryTemplates[0]` vẫn là `daily-lesson-recap` (chứa `{{session_topic}}`, `{{session_link}}`), tránh làm vỡ `apps/e2e/specs/message-templates.spec.ts` (dòng 357–368) |
| `title` | `"Gửi lịch học & bài giảng cả tuần"` | Động từ + danh từ tiếng Việt rõ nghĩa, khớp giọng văn `DESIGN.md` |
| `description` | `"Gửi học viên đầu tuần gồm khung giờ học trong tuần, link bài giảng từng buổi và nhóm từ vựng của tuần."` | Ngắn gọn ≤ 240 ký tự, hiển thị 2 dòng trên card & composer |

**Nội dung `body` mặc định:**

```text
Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
{{week_lessons}}
{{week_vocabulary}}

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

**Đầu ra minh họa khi autofill đủ dữ liệu (dữ liệu giả lập):**

```text
Chào các bạn, lớp [IB] Vy 1-1 (Mẫu) có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
Lesson 20: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-21
Lesson 21: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-23
Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

### 1.2. Ba biến tuần mới trong `MESSAGE_TEMPLATE_VARIABLES` (`categories: ["daily_lesson"]`)

| Khóa (`key`) | Token | Nhãn tiếng Việt (`label`) | Quy tắc sinh giá trị thực tế | `sampleValue` (xem trước mẫu) |
| :--- | :--- | :--- | :--- | :--- |
| `week_schedule` | `{{week_schedule}}` | `Lịch học trong tuần` | Dựng từ các buổi dạy hoạt động trong tuần đã chọn (loại `holiday`, `cancelled`, `shiftedAway`, toàn bộ `excused_shift`):<br>• **Cùng khung giờ (≥ 2 buổi):** `{start}–{end} ({T2+T4})` (en-dash `–`, thứ tăng dần `T2..CN` nối bằng `+`).<br>• **1 buổi trong tuần:** `{start}–{end} ({T2})`.<br>• **Khác khung giờ trong tuần:** `T2 (19:00–20:30), T4 (18:00–19:30)`.<br>• **Fallback** khi tuần/lớp chưa có buổi theo ngày nhưng `parseSchedule(cls.schedule)` hợp lệ: `{start}–{end} ({T2+T4})` từ lịch chuẩn của lớp. | `"19:00–20:30 (T2+T4)"` |
| `week_lessons` | `{{week_lessons}}` | `Danh sách bài học trong tuần` | Mỗi buổi dạy hoạt động trong tuần (sắp tăng dần theo `dateISO`, `s.index > 0`) là 1 dòng riêng:<br>`Lesson {s.index}: {buildStudentClassSessionUrl(cls.id, s.dateISO, origin)}` | `"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-21\nLesson 21: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-23"` |
| `week_vocabulary` | `{{week_vocabulary}}` | `Link từ vựng tuần` | Khi có nhóm từ vựng được chọn (`groupId` hợp lệ qua `buildStudentVocabGroupUrl`):<br>`Vocabulary (${group.name}): ${url}` | `"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7"` |

> **Lưu ý nhất quán origin URL:** Cả `week_lessons` và `week_vocabulary` dùng chung `buildStudentClassSessionUrl` / `buildStudentVocabGroupUrl` từ `apps/web/src/lib/student-portal-url.ts` (đã fail-closed và tôn trọng `window.location.origin`, fallback `https://lms.msmy.io.vn`).

### 1.3. Quy tắc UX lược gọn dòng `{{week_vocabulary}}` khi không kèm từ vựng

| Ngữ cảnh | Vị trí token `{{week_vocabulary}}` trong `body` | Hành vi render | Có đưa vào `missingKeys`? |
| :--- | :--- | :--- | :--- |
| **Đã chọn lớp (`selectedClass !== null`)** và giá trị chọn là **"Không kèm từ vựng"** (hoặc lớp chưa có nhóm từ vựng nào nên tự mặc định rỗng) | Đứng độc lập trên 1 dòng: khớp regex `^\s*\{\{\s*week_vocabulary\s*\}\}\s*$` | **Lược bỏ sạch cả dòng** trước khi render để không để lại dòng trống thừa giữa `{{week_lessons}}` và đoạn kết `NHỚ CHUẨN BỊ BÀI…` | **Không** (chủ đích của giáo viên, không cảnh báo vàng thừa) |
| **Đã chọn lớp** và giá trị chọn rỗng | Nằm giữa câu (mẫu tùy chỉnh, VD: `"Ôn tập tại {{week_vocabulary}} nhé."`) | Giữ nguyên token `{{week_vocabulary}}` | **Có** (tránh sinh câu cụt nghĩa) |
| **Chưa chọn lớp** (mở từ `/templates`) | Mọi vị trí | Giữ nguyên token `{{week_vocabulary}}` | **Có** (giáo viên thấy rõ biến đang chờ chọn lớp) |

---

## Phần 2 — Điểm vào mới trên `ClassSessionsSection`

**File đích (Đợt 2):** `apps/web/src/components/class-detail/class-sessions-section.tsx`

### 2.1. Thông số nút **"Soạn tin lịch tuần"**

| Thuộc tính | Đặc tả |
| :--- | :--- |
| Vị trí | Đặt **đầu tiên** (bên trái nhất) trong cụm `action` của `<Section title="Buổi học" count={sessions.length}>`, trước `Cắt sách theo buổi`, `Tạo link Zoom tự động (N)` và `+ Thêm buổi thủ công` (vì đây là tác vụ lặp lại hằng tuần). |
| Component & Variant | `<Button type="button" variant="outline" size="sm">` — đồng bộ 100% với 3 nút header hiện có trong `ClassSessionsSection`, `invoice-open-template-btn` và `student-open-template-btn`. |
| Icon | `<MessageSquareText aria-hidden="true" className="size-3.5" />` (đã import sẵn trong file). |
| Nhãn hiển thị | `Soạn tin lịch tuần` |
| `aria-label` | `` `Soạn tin lịch tuần cho lớp ${cls.name}` `` (giữ nguyên tiền tố nhãn hiển thị để đạt WCAG 2.5.3 Label in Name). |
| `title` | `"Soạn tin nhắn lịch học, link bài giảng và từ vựng cho cả tuần"` |
| `data-testid` | `"class-weekly-template-open-btn"` |
| Trạng thái khóa (`disabled`) | **Không** khóa theo `busy` — nút chỉ đọc dữ liệu lớp/từ vựng và mở modal soạn tin (nhất quán với nút **"Soạn tin"** trên từng dòng buổi học). |
| Vòng đời khi đổi lớp | Khi `cls.id` đổi trong `useEffect`, reset `weeklyTemplateOpen = false` cùng lúc với `setTemplateSessionDateISO(null)` để không rò trạng thái modal sang lớp mới. |

### 2.2. Điều kiện hiển thị / ẩn (`showWeeklyTemplateBtn`)

Định nghĩa tập buổi hợp lệ cho lịch tuần:

```ts
const weeklyEligibleSessions = supportsMaterials
	? sessions.filter((s) => {
			const st = sessionStatus(s);
			const shifted =
				s.rows.length === 0 &&
				makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null;
			const allShiftedAbsent =
				s.rows.length > 0 &&
				s.rows.every(
					(r) => r.status === "absent" && r.attendance === "excused_shift",
				);
			return (
				st !== "holiday" &&
				st !== "cancelled" &&
				!shifted &&
				!allShiftedAbsent &&
				s.index > 0 &&
				buildStudentClassSessionUrl(cls.id, s.dateISO) !== null
			);
		})
	: [];

const showWeeklyTemplateBtn =
	supportsMaterials && weeklyEligibleSessions.length > 0;
```

| Trạng thái lớp / danh sách buổi | Hiển thị `"Soạn tin lịch tuần"`? | Ghi chú UX |
| :--- | :--- | :--- |
| Lớp `v2` có ≥ 1 buổi hoạt động (`index > 0`, URL hợp lệ) | **Hiện** | Kể cả vai trò `class_teacher`/`ta` (không cần `canWriteMaterials` vì chỉ soạn tin). |
| Lớp `paused` nhưng vẫn có buổi `v2` hợp lệ | **Hiện** | Giáo viên vẫn có thể gửi thông báo lịch tuần khi cần. |
| Lớp `projected` (`!isManual && lessons.length === 0`) | **Ẩn** | Buổi chỉ là dự kiến, chưa có buổi thật để gửi link. |
| Lớp `legacy` (`sessions === null` hoặc có dòng `mode !== "v2"`) | **Ẩn** | Không có ngày ISO xác định để tạo link buổi học. |
| Lớp có `0 buổi` hoặc toàn bộ buổi đều `cancelled` / `holiday` / `shiftedAway` / `excused_shift` | **Ẩn** | Tránh mở modal rỗng không có tuần nào khả dụng. |

> **Điều kiện render `action` của `<Section>`:** Bổ sung `showWeeklyTemplateBtn` vào điều kiện `action={showWeeklyTemplateBtn || showAddSessionBtn || hasMissingZoom || showSliceBookBtn ? (...) : undefined}`. Nút này **không** cần dòng helper mới trong `sectionHelperText` (nhằm giữ header gọn; tooltip `title` đã đủ giải thích ngắn).

### 2.3. Quy tắc wrap header & bố cục 3 viewport + `320px`

**Điểm nghẽn thực tế đã phát hiện:** Trong `apps/web/src/routes/_auth/classes/$classId.tsx` (dòng 696), `<ClassSessionsSection>` nằm trong cột trái của `grid grid-cols-1 gap-6 xl:grid-cols-2`. Do đó ở `1440×900`, chiều rộng nội dung bên trong `<Section>` chỉ khoảng **~503px**. Hiện `<Section>` dùng `className="max-sm:[&>div:first-child]:flex-wrap"` nên khi xuất hiện 3–4 nút trên desktop `503px`, hàng header sẽ ép chặt tiêu đề `"Buổi học (N)"`.

**Quyết định thiết kế bắt buộc:**
- Đổi `className` của `<Section>` thành: `"[&>div:first-child]:flex-wrap [&>div:first-child]:gap-y-2.5"`.
- Giữ container `action`: `<div className="flex flex-wrap items-center gap-2">`.
- Ở mọi kích thước (`1440×900`, `768×1024`, `375×812`, `320px`), nếu tổng độ rộng nút vượt không gian ngang cạnh tiêu đề, toàn bộ cụm nút tự rớt xuống dòng thứ 2 gọn gàng, căn trái/phải tự nhiên, **0 tràn ngang**, khoảng cách giữa các nút `gap-2` (`8px`).
- Nút giữ chiều cao `h-8` (`32px`, padding `px-3`) đồng bộ với các nút header hiện hữu; trên mobile có đủ khoảng đệm ngang để bấm thoải mái không chạm nhầm nút bên cạnh.

**Wireframe ASCII — `ClassSessionsSection` header**

```text
Desktop 1440×900 (cột trái ~503px trong lưới xl:grid-cols-2)
+-------------------------------------------------------------+
| Buổi học  [24]                                              |
| [💬 Soạn tin lịch tuần] [✂ Cắt sách theo buổi]             |
| [🎥 Tạo link Zoom tự động (4)] [+ Thêm buổi thủ công]       |
|                                                             |
| Tạo link Zoom tự động cấp phòng trực tuyến cho các buổi…    |
| +---------------------------------------------------------+ |
| | [20]  T2, 21/12/2026 · 19:00–20:30                      | |
| |       Unit 7: Reading Matching Headings                 | |
| |       📎 Tài liệu  🔗 Sao chép link  💬 Soạn tin        | |
| +---------------------------------------------------------+ |
+-------------------------------------------------------------+

Mobile 375×812 (1 cột, không tràn ngang)
+----------------------------------------+
| Buổi học  [24]                         |
| [💬 Soạn tin lịch tuần]                |
| [✂ Cắt sách theo buổi]                 |
| [🎥 Tạo link Zoom tự động (4)]         |
| [+ Thêm buổi thủ công]                 |
|                                        |
| +------------------------------------+ |
| | [20] T2, 21/12/2026 · 19:00–20:30  | |
| |      Unit 7: Reading Matching…     | |
| |      📎 Tài liệu  🔗 Sao chép link | |
| |      💬 Soạn tin                   | |
| +------------------------------------+ |
+----------------------------------------+
```

---

## Phần 3 — Trải nghiệm chế độ tuần trong `TemplateComposerModal`

**File đích (Đợt 2):** `apps/web/src/components/templates/template-composer-modal.tsx`

### 3.1. Mở rộng props (tương thích ngược 100%)

| Prop mới | Kiểu | Mặc định | Mục đích |
| :--- | :--- | :--- | :--- |
| `initialTemplateSlug` | `string \| undefined` | `undefined` | Mở từ `"Soạn tin lịch tuần"` truyền `"daily-lesson-weekly-prep"`. Khi `templatesQuery` tải xong và chưa có `initialTemplateId`, tự khớp mẫu có `defaultSlug === initialTemplateSlug`; nếu đã bị xóa/sửa thì fallback mẫu đầu tiên chứa biến tuần, cuối cùng fallback `categoryTemplates[0]`. |
| `lockedClass` | `boolean \| undefined` | `false` | Khóa ô chọn lớp (`composer-class-select`) khi mở từ `"Soạn tin lịch tuần"` ở trang chi tiết lớp. |
| `classStudents` | `Array<{ id: string; name: string; phone: string; zalo: string }> \| undefined` | `undefined` | Khi mở từ `"Soạn tin lịch tuần"`, giới hạn danh sách ô **Học viên** gồm `"Cả lớp (các bạn)"` + học viên đang học của lớp đó thay vì toàn bộ học viên của trung tâm. |
| `initialWeekStartISO` | `string \| undefined` | `undefined` | Tùy chọn neo thẳng 1 tuần (`yyyy-mm-dd`, quy về Thứ Hai qua `startOfWeekMonday`). Nếu bỏ trống, tự chọn tuần gần nhất sắp tới. |

> **Lưu ý hiệu năng & Zero-Request:** Vẫn giữ cơ chế chỉ mount & fetch `/api/message-templates` khi `open === true`. Danh sách lớp, buổi học, `vocabGroups` và `vocabDecks` đọc trực tiếp từ `useData().data` (đã hydrate sẵn).

### 3.2. Nhận diện chế độ tuần & chuyển đổi mượt với chế độ 1 buổi

- **`isWeeklyTemplate`:** `true` khi `selectedTemplate !== null` và `extractTemplateVariables(selectedTemplate.body)` có ít nhất 1 biến thuộc `week_schedule | week_lessons | week_vocabulary`.
- **Hàng 1 (cố định vị trí, tránh nhảy bố cục):** Lưới `grid-cols-1 gap-3 sm:grid-cols-2` gồm:
  1. **Học viên** (`#composer-student-select`, `data-testid="composer-student-select"`)
  2. **Lớp học** (`#composer-class-select`, `data-testid="composer-class-select"`)
- **Hàng 2 (chuyển mượt tại chỗ theo `isWeeklyTemplate`):**
  - Khi **`isWeeklyTemplate === false`** (mẫu daily 1 buổi hoặc nhóm `tuition`/`feedback`): giữ nguyên 100% hành vi hiện tại (`sessionContext` banner nếu mở từ 1 buổi lẻ, hoặc dropdown `composer-session-select` nếu mở từ `/templates` / `"Soạn tin lịch tuần"` rồi chuyển sang mẫu 1 buổi). Nếu người dùng đang chọn 1 tuần ở chế độ tuần rồi đổi sang mẫu 1 buổi (không có `sessionContext`), tự neo `selectedSessionDateISO` vào **buổi đầu tiên của tuần vừa xem**.
  - Khi **`isWeeklyTemplate === true`**: ẩn banner `sessionContext` và ẩn `composer-session-select`; hiển thị khối 2 cột `sm:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2` gồm **Tuần học** và **Nhóm từ vựng**, cộng dòng cảnh báo/trạng thái ở `sm:col-span-2` ngay bên dưới khi cần.
- **Chuyển tiếp thị giác:** Không thêm hiệu ứng entrance choreography; chỉ đổi trạng thái màu/viền/focus theo `150ms cubic-bezier(0.28,0,0.22,1)` tuân thủ `DESIGN.md`.

### 3.3. Chi tiết bộ chọn **Tuần học** & **Nhóm từ vựng**

#### A. Bộ chọn Tuần học (`#composer-week-select`, `data-testid="composer-week-select"`)

- **Nguồn dữ liệu:** Gom các buổi dạy hoạt động của lớp đang chọn (`isWeeklyEligible`: loại `holiday`, `cancelled`, `shiftedAway`, toàn bộ `excused_shift`, `s.index > 0`) theo khóa `startOfWeekMonday(s.dateISO)` (`apps/web/src/lib/week-grid.ts`), sắp tăng dần theo `weekStart`.
- **Định dạng nhãn `<option>`:**
  - `Tuần {formatWeekRange(weekStart)} · Lesson {lessonSpan} ({count} buổi)`
  - Quy tắc `lessonSpan`:
    - 1 buổi: `Lesson 20 (1 buổi)`
    - Nhiều buổi số liên tiếp: `Lesson 20–21 (2 buổi)` (en-dash `–`)
    - Nhiều buổi không liên tiếp (do dời/huỷ): `Lesson 20, 22 (2 buổi)`
  - Ví dụ thực tế: `Tuần 21–27/12 · Lesson 20–21 (2 buổi)`.
- **Tuần mặc định khi mở mới hoặc đổi lớp:**
  1. Nếu có `initialWeekStartISO` (hoặc chuyển từ `sessionContext` của 1 buổi lẻ) và tuần đó có trong danh sách → chọn tuần đó.
  2. Ngược lại, chọn **tuần sớm nhất có ít nhất 1 buổi `dateISO >= todayISOVietnam()`** (tuần hiện tại còn buổi chưa qua hoặc tuần sắp tới gần nhất).
  3. Nếu toàn bộ buổi đều đã ở quá khứ → chọn **tuần cuối cùng** (gần hiện tại nhất).
- **Dòng gợi ý lịch dưới select (`data-testid="composer-week-schedule-hint"`):**
  - Truyền qua prop `help` của `<Field>` (tự động gắn `aria-describedby` vào `<select>`).
  - Hiển thị tóm tắt lịch tuần đang chọn:
    - Nếu là tuần hiện tại (theo `todayISOVietnam()`): `Tuần hiện tại · Lịch tuần: 19:00–20:30 (T2+T4)`
    - Nếu là tuần khác: `Lịch tuần: 19:00–20:30 (T2+T4)`
  - Style: `text-muted-foreground text-xs tabular-nums`.

#### B. Bộ chọn Nhóm từ vựng (`#composer-vocab-group-select`, `data-testid="composer-vocab-group-select"`)

- **Cấu trúc `<optgroup>` chuẩn native `<Select>`** (không override `px-*`/`p-*` để giữ nguyên `pr-9` cho `.select-chevron`):
  1. `<option value="">Không kèm từ vựng</option>`
  2. `<optgroup label="Nhóm từ vựng của lớp">` — chỉ hiển thị khi có ≥ 1 nhóm trong `data.vocabGroups` mà tồn tại `deck` trong `data.vocabDecks` thỏa `deck.classId === selectedClass.id && deck.groupId === group.id` (sắp xếp `localeCompare("vi")`).
  3. `<optgroup label="Nhóm khác trong trung tâm">` — chỉ hiển thị khi có ≥ 1 nhóm còn lại của org (`localeCompare("vi")`).
- **Quy tắc tự nhận diện (auto-detect) khi đổi Lớp hoặc đổi Tuần:**
  - Reset cờ `isManualVocabGroup = false` và tính lại nhóm phù hợp nhất **trong nhóm của lớp**:
    - Ưu tiên 1: nhóm có `deck.lessonNumber` khớp một buổi trong tuần đang chọn.
    - Ưu tiên 2: nhóm có tên chứa số tuần/từ khóa khớp thứ tự tuần (VD: `WEEK 7` / `Week 7` / `Tuần 7`) hoặc bộ từ gắn lớp mới nhất nếu không khớp số.
    - Không tìm thấy nhóm của lớp phù hợp → tự chọn `""` (**Không kèm từ vựng**), **tuyệt đối không** tự động chọn nhóm ngoài lớp (tránh gửi link học viên không có quyền mở).
- **Chỉ báo tự nhận diện (`data-testid="composer-vocab-auto-status"`):**
  - Chỉ hiển thị khi `isManualVocabGroup === false` và đã tự chọn được 1 nhóm của lớp:
  - Bố cục: `mt-1 flex items-center gap-1.5 text-muted-foreground text-xs`
  - Nội dung: `<span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />` + `Tự động chọn: ` + `<span className="font-medium text-foreground">{selectedGroup.name}</span>` (VD: `Tự động chọn: WEEK 7`).
  - Liên kết vào `<Select>` qua `aria-describedby` (không đặt `aria-live="polite"`).
- **Cảnh báo nhẹ khi chọn nhóm ngoài lớp (`data-testid="composer-vocab-external-warning"`):**
  - Chỉ hiển thị khi người dùng chọn 1 nhóm nằm trong `<optgroup label="Nhóm khác trong trung tâm">`.
  - Vị trí: Banner trải rộng `sm:col-span-2` ngay dưới cặp select **Tuần học** / **Nhóm từ vựng**.
  - Style chuẩn `DESIGN.md`: `flex items-start gap-2 rounded-lg border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs` kèm `<AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />` (chỉ icon dùng `text-warn`, chữ giữ `text-foreground` để đảm bảo AA Light/Dark).
  - Nội dung: `Nhóm từ vựng này chưa có bộ từ gắn vào lớp {selectedClass.name} — học viên trong lớp có thể chưa có quyền mở link này.`
  - Hành vi: **không chặn sao chép**, vẫn cho giữ nhóm đã chọn; gán `id` và nối vào `aria-describedby` của `#composer-vocab-group-select`. **Không** dùng `aria-live="polite"`.

### 3.4. Ma trận 3 luồng mở & chuyển đổi trạng thái

| Luồng mở | Giá trị khởi tạo | Khi đổi sang mẫu 1 buổi | Khi đổi sang mẫu tuần | Khi đổi lớp / đổi tuần |
| :--- | :--- | :--- | :--- | :--- |
| **Luồng 1 — Nút `"Soạn tin lịch tuần"`** trên `ClassSessionsSection` | `activeCategory = "daily_lesson"`, `lockedCategory = "daily_lesson"`, `lockedClass = true`, chọn mẫu `daily-lesson-weekly-prep`, `Học viên = ""` (**"Cả lớp (các bạn)"** kể cả lớp 1-1), `Tuần học` = tuần gần nhất sắp tới, `Nhóm từ vựng` = auto-detected | Hiện `composer-session-select`, neo buổi đầu tiên của tuần vừa chọn; giữ `Học viên` | Quay lại `composer-week-select` giữ tuần vừa chọn (hoặc tuần của buổi đang xem) | Lớp đã khóa; đổi tuần → auto-detect lại `Nhóm từ vựng` & reset `isManualEdit = false` |
| **Luồng 2 — Nút `"Soạn tin"`** trên 1 buổi lẻ `dateISO` | Giữ nguyên `#1163`: `daily-lesson-recap`, banner `sessionContext`, 1-1 tự chọn học viên, nhóm chọn `"Cả lớp (các bạn)"` | Khôi phục banner `sessionContext` của đúng buổi `dateISO` ban đầu | Ẩn banner buổi lẻ; bật **Tuần học** bám đúng `startOfWeekMonday(sessionContext.dateISO)`; auto-detect **Nhóm từ vựng** cho tuần đó; giữ giá trị `Học viên` hiện có (giáo viên tự chuyển về `"Cả lớp (các bạn)"` bằng 1 click nếu cần) | Lớp đã khóa; đổi tuần → auto-detect lại `Nhóm từ vựng` & reset `isManualEdit = false` |
| **Luồng 3 — Từ `/templates`** (`"Dùng & sao chép"` trên mẫu tuần hoặc chọn mẫu tuần trong modal) | `Học viên = ""` (`"Cả lớp (các bạn)"`), `Lớp học = ""` (`"— Chọn lớp học —"`). Hai ô **Tuần học** và **Nhóm từ vựng** hiện sẵn ở trạng thái `disabled` với option `"— Chọn lớp học trước —"` (không giật layout). Banner `missingKeys` liệt kê biến tuần chưa có lớp. | Ẩn cặp select tuần/từ vựng; giữ hành vi chọn lớp → chọn buổi như `#1163` | Hiện cặp select tuần/từ vựng (nếu đã chọn lớp thì mở khóa & tự điền ngay; nếu chưa thì `disabled`) | Ngay khi chọn lớp → mở khóa cả 2 ô, chọn tuần gần nhất sắp tới, auto-detect nhóm từ vựng và tự điền đầy đủ preview |

### 3.5. Đặc tả đầy đủ các trạng thái phụ

| Trạng thái | Thành phần / `data-testid` | Hành vi & nội dung hiển thị |
| :--- | :--- | :--- |
| **Thiếu biến (`missingKeys`)** | `template-composer-missing-vars` (`role="status"`) | Giữ nguyên banner amber `border-warn/60 bg-warn-soft text-foreground` + `<AlertTriangle className="text-warn" />` khi `rendered.missingKeys.length > 0 && !isManualEdit`. **Ẩn** khi đang sửa tay. Không đưa `week_vocabulary` vào `missingKeys` nếu dòng độc lập đã được lược bỏ do chọn `"Không kèm từ vựng"` sau khi đã chọn lớp. |
| **Tuần / Lớp không có buổi hoạt động** | `composer-week-empty-notice` (`role="note"`) | `composer-week-select` chuyển `disabled` với option `"Lớp chưa có buổi học hợp lệ theo ngày"`. Banner `rounded-lg border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs`: `"Lớp chưa có buổi học hợp lệ theo ngày (lịch dự kiến, dữ liệu cũ, hoặc các buổi đều đã hủy/nghỉ lễ)."` Vẫn fallback `week_schedule` từ lịch chuẩn `parseSchedule(cls.schedule)` nếu có; giáo viên vẫn sửa tay và copy được. |
| **Lớp chưa có nhóm từ vựng nào** | `composer-vocab-empty-hint` | `composer-vocab-group-select` mặc định `""` (`Không kèm từ vựng`). Hiện dòng `text-muted-foreground text-xs` dưới ô: `"Lớp chưa có nhóm từ vựng nào — dòng từ vựng đã được tự lược bỏ."` Nếu org có nhóm khác, vẫn giữ `<optgroup label="Nhóm khác trong trung tâm">` để giáo viên chọn thủ công (kèm cảnh báo `composer-vocab-external-warning`). |
| **Đang sửa tay (`isManualEdit`)** | `template-composer-reset-draft-btn` | Khi giáo viên gõ trong `#template-composer-preview`, đặt `isManualEdit = true` (ẩn banner `missingKeys`, ngừng ghi đè `draftText`). Hiển thị nút **"Đặt lại theo mẫu"** (`<RotateCcw className="size-3" />`) góc phải phía trên `<Textarea>`. **Sửa lỗi a11y nhỏ từ code hiện tại:** bổ sung `rounded-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`. Đổi bất kỳ select/mẫu nào sẽ reset `isManualEdit = false`. |
| **Sao chép tin nhắn & phản hồi** | `template-composer-copy-btn` + `template-composer-copy-live` | Khi bấm sao chép thành công: nút đổi sang `<Check className="size-4" /> Đã sao chép` trong `2000ms`, bắn `toast.success("Đã sao chép tin nhắn.")`, cập nhật **vùng `aria-live="polite"` duy nhất** trong modal (`template-composer-copy-live`, `className="sr-only"`): `"Đã sao chép tin nhắn vào bộ nhớ tạm."`. Nút `"Mở Zalo"` tự ẩn khi đang chọn `"Cả lớp (các bạn)"` (chỉ hiện khi chọn 1 học viên có SĐT/Zalo hợp lệ). |
| **Lỗi tải / Đang tải danh sách mẫu** | Inline trong cột trái | Giữ nguyên trạng thái đang tải (`"Đang tải danh sách mẫu…"`) và `role="alert"` có nút `"Thử lại"`. |

### 3.6. Wireframe ASCII — `TemplateComposerModal` chế độ tuần

**Desktop `1440×900` (`Modal size="xl" scrollableBody`, 2 cột `260px` + `1fr`)**

```text
+----------------------------------------------------------------------------------------+
| Soạn tin từ mẫu                                                                    ✕   |
| Chọn mẫu phù hợp, kiểm tra dữ liệu đã tự điền rồi sao chép gửi qua Zalo / Messenger.   |
+----------------------------------------------------------------------------------------+
| [ Gửi bài học daily ]   | Học viên                     | Lớp học                       |
|                         | [ Cả lớp (các bạn)       ▾ ] | [ [IB] Vy 1-1 (Mẫu) (khóa)▾ ] |
| Mẫu thuộc nhóm Gửi bài  |------------------------------+-------------------------------|
| học daily               | Tuần học                     | Nhóm từ vựng                  |
|                         | [ Tuần 21–27/12 · Lesson   ▾ ] | [ WEEK 7                  ▾ ] |
| +---------------------+ |   20–21 (2 buổi)             | ● Tự động chọn: WEEK 7        |
| | Tổng kết bài học…   | | Lịch tuần: 19:00–20:30       |                               |
| +---------------------+ | (T2+T4)                      |                               |
| +---------------------+ |------------------------------+-------------------------------|
| | Nhắc chuẩn bị…      | | Nội dung sẽ gửi                       [↺ Đặt lại theo mẫu]*  |
| +---------------------+ | +----------------------------------------------------------+ |
| +---------------------+ | | Chào các bạn, lớp [IB] Vy 1-1 (Mẫu) có lịch học lúc      | |
| | Nhắc ôn bài…        | | | 19:00–20:30 (T2+T4) nhé ạ ⏰                              | |
| +---------------------+ | |                                                          | |
| +---------------------+ | | 🔗 Xem trước bài giảng & tài liệu tại:                   | |
| | Gửi lịch học &    ✓ | | | Lesson 20: https://lms.msmy.io.vn/student/classes/...    | |
| | bài giảng cả tuần   | | | Lesson 21: https://lms.msmy.io.vn/student/classes/...    | |
| +---------------------+ | | Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/...  | |
|                         | |                                                          | |
|                         | | NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ...             | |
|                         | +----------------------------------------------------------+ |
|                         | [ Mở Zalo ↗ ] (ẩn khi Cả lớp)    [ Đóng ] [ ⧉ Sao chép tin ] |
+----------------------------------------------------------------------------------------+
  * Chỉ hiện khi isManualEdit === true.
  (Nếu chọn nhóm ngoài lớp: banner vàng border-warn/60 bg-warn-soft hiện giữa hàng chọn
   và nhãn "Nội dung sẽ gửi".)
```

**Mobile `375×812` (`scrollableBody`, xếp 1 cột cuộn dọc, 0 tràn ngang)**

```text
+--------------------------------------+
| Soạn tin từ mẫu                  ✕   |
| Chọn mẫu phù hợp, kiểm tra dữ liệu…  |
+--------------------------------------+
| [ Gửi bài học daily ]                |
| ┌──────────────────────────────────┐ |
| │ Gửi lịch học & bài giảng cả tuần │ |
| │                                ✓ │ |
| └──────────────────────────────────┘ |
|                                      |
| Học viên                             |
| [ Cả lớp (các bạn)               ▾ ] |
|                                      |
| Lớp học                              |
| [ [IB] Vy 1-1 (Mẫu)              ▾ ] |
|                                      |
| Tuần học                             |
| [ Tuần 21–27/12 · Lesson 20–21   ▾ ] |
| Lịch tuần: 19:00–20:30 (T2+T4)       |
|                                      |
| Nhóm từ vựng                         |
| [ WEEK 7                         ▾ ] |
| ● Tự động chọn: WEEK 7               |
|                                      |
| [⚠ Nhóm từ vựng này chưa có bộ từ… ] |
|                                      |
| Nội dung sẽ gửi    [↺ Đặt lại]       |
| ┌──────────────────────────────────┐ |
| │ Chào các bạn, lớp [IB] Vy 1-1…   │ |
| │ Lesson 20: https://lms.msmy...   │ |
| │ ...                              │ |
| └──────────────────────────────────┘ |
|                                      |
| [ Đóng ]   [ ⧉ Sao chép tin nhắn ]   |
+--------------------------------------+
```

---

## Phần 4 — Hiển thị biến mới trong `TemplateEditorModal`

**File đích (Đợt 2):** `apps/web/src/components/templates/template-editor-modal.tsx`

### 4.1. Chia nhóm chip chèn nhanh cho `daily_lesson`

Tuân thủ quy tắc `DESIGN.md` ("Không render bức tường chip phẳng trộn nhiều taxonomy — luôn nhóm có nhãn"), khi `category === "daily_lesson"`, 14 biến được chia thành **3 nhóm có nhãn** bên trong `<fieldset aria-label="Biến chèn nhanh">` (`flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-muted/40 p-2.5`):

| Nhóm (`data-testid`) | Nhãn nhóm (`text-[11px] font-medium text-muted-foreground`) | Biến (`template-var-chip-${key}`) |
| :--- | :--- | :--- |
| `template-var-group-common` | `Thông tin chung` | `student_name`, `class_name`, `teacher_name`, `today` |
| `template-var-group-session` | `Theo từng buổi học` | `session_date`, `session_time`, `session_topic`, `session_objectives`, `homework`, `session_link`, `zoom_link` |
| `template-var-group-week` | `Theo tuần học` | `week_schedule`, `week_lessons`, `week_vocabulary` |

> Đối với nhóm `tuition` và `feedback`, có thể giữ nguyên danh sách chip hiện tại hoặc tách `Thông tin chung` + nhóm chuyên biệt — không bắt buộc thay đổi để giảm phạm vi diff.

### 4.2. Chống tràn ngang trên `375×812` & `320px` và xem trước dữ liệu ví dụ

- **Nút chip biến:** Vì nhãn mới khá dài (VD: `Danh sách bài học trong tuần {{week_lessons}}`), cập nhật class nút chip từ `inline-flex items-center` thành:
  `"inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-input bg-background px-2 py-1 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"`
  và thẻ `<code>` bên trong dùng `"break-all font-mono text-[11px] text-muted-foreground"` để không đẩy rộng container trên màn hình `320px`/`375px`.
- **Hành vi chèn:** Giữ nguyên `insertTokenAtCursor` (chèn đúng vị trí con trỏ `selectionStart..selectionEnd`, giữ focus trong `#template-body-input`, tôn trọng giới hạn `MESSAGE_TEMPLATE_BODY_MAX = 4000`).
- **Khối xem trước dữ liệu ví dụ (`data-testid="template-editor-sample-preview"`):**
  - Container ngoài: `min-w-0 rounded-lg border border-border bg-muted/40 p-3.5`.
  - Thẻ `<pre>`: đổi sang `"whitespace-pre-wrap [overflow-wrap:anywhere] font-sans text-foreground text-sm leading-relaxed"` để URL dài trong `week_lessons` / `week_vocabulary` mẫu (`https://lms.msmy.io.vn/student/...`) luôn bẻ dòng sạch, 0 tràn ngang trên `320px`/`375px`.

**Wireframe ASCII — Khu vực chip biến & xem trước (`TemplateEditorModal`, nhóm `daily_lesson`)**

```text
Desktop 1440×900
+-----------------------------------------------------------------------+
| Biến chèn nhanh (bấm để chèn vào vị trí con trỏ)            248/4000  |
| +-------------------------------------------------------------------+ |
| | Thông tin chung                                                   | |
| | [Tên học viên {{student_name}}] [Tên lớp học {{class_name}}] ...  | |
| |                                                                   | |
| | Theo từng buổi học                                                | |
| | [Ngày buổi học {{session_date}}] [Khung giờ học {{session_time}}] | |
| | ...                                                               | |
| |                                                                   | |
| | Theo tuần học                                                     | |
| | [Lịch học trong tuần {{week_schedule}}]                           | |
| | [Danh sách bài học trong tuần {{week_lessons}}]                   | |
| | [Link từ vựng tuần {{week_vocabulary}}]                           | |
| +-------------------------------------------------------------------+ |
|                                                                       |
| ✨ Xem trước với dữ liệu ví dụ                                        |
| +-------------------------------------------------------------------+ |
| | Chào Minh Anh, lớp IELTS Pre-Intermediate K12 có lịch học lúc     | |
| | 19:00–20:30 (T2+T4) nhé ạ ⏰                                       | |
| | ...                                                               | |
| | Lesson 20: https://lms.msmy.io.vn/student/classes/cls-demo-01/... | |
| | Lesson 21: https://lms.msmy.io.vn/student/classes/cls-demo-01/... | |
| | Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/...  | |
| +-------------------------------------------------------------------+ |
+-----------------------------------------------------------------------+
```

---

## Phần 5 — Hiển thị thẻ mẫu mới trên `/templates` (`TemplatesWorkspace`)

**File đích (Đợt 2):** `apps/web/src/components/templates/templates-workspace.tsx`

### 5.1. Số lượng & phân bố lưới 10 mẫu mặc định

| Quyền (`canAccessFinance`) | `Tất cả` | `Gửi học phí` | `Xin feedback` | `Gửi bài học daily` | Ghi chú |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `true` (Owner / Admin) | **10** | **3** | **3** | **4** | Badge đếm trên `ChipFilter` giữ `aria-hidden="true"` + `tabular-nums` |
| `false` (`class_teacher` / `ta`) | **7** | *(ẩn)* | **3** | **4** | Ẩn hoàn toàn chip & thẻ nhóm tài chính như `#1163` |

**Phân bố lưới responsive (`grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3`):**
- **`1440×900` (`xl:grid-cols-3`):** `Tất cả` (10 thẻ) = 3 hàng × 3 cột + 1 thẻ ở hàng 4; lọc `Gửi bài học daily` (4 thẻ) = 1 hàng × 3 cột + 1 thẻ ở hàng 2.
- **`768×1024` (`md:grid-cols-2`):** `Tất cả` (10 thẻ) = 5 hàng × 2 cột cân đối; lọc `Gửi bài học daily` (4 thẻ) = 2 hàng × 2 cột cân đối.
- **`375×812` / `320px` (`grid-cols-1`):** 1 cột dọc, 0 tràn ngang.

### 5.2. Cấu trúc thẻ mẫu `daily-lesson-weekly-prep` & `TemplateResetModal`

- Badge loại: `<Badge variant="secondary">Gửi bài học daily</Badge>` + nhãn `Mặc định` (`text-muted-foreground text-xs`).
- Tiêu đề (`h2`): `Gửi lịch học & bài giảng cả tuần`.
- Preview `<pre>`: đổi `break-words` → `[overflow-wrap:anywhere]` (phòng ngừa URL dài trong mẫu do giáo viên tự sửa gây tràn ngang `320px`/`375px`).
- Pill biến sử dụng: mẫu mặc định mới có đúng **5 biến** (`Tên học viên`, `Tên lớp học`, `Lịch học trong tuần`, `Danh sách bài học trong tuần`, `Link từ vựng tuần`), vừa khít giới hạn `usedVars.slice(0, 5)` nên **không bị cắt `+N biến`**.
- Nút **"Dùng & sao chép"**: mở `TemplateComposerModal` theo Luồng 3 (chưa chọn lớp → ô tuần & từ vựng hiển thị `disabled`).
- **`TemplateResetModal`:** Hoạt động tự nhiên với 10 mẫu mặc định (`missing_only` khôi phục mẫu tuần nếu bị xóa mà giữ nguyên mẫu tùy chỉnh; `restore_all` đặt lại cả 10 mẫu về bản gốc).
- **Cập nhật test hiện có (lưu ý cho Dev/QA):** `apps/e2e/specs/message-templates.spec.ts` hiện assert cứng `toHaveCount(9)` (và `10`/`11` sau create/duplicate) → cập nhật sang `10` (và `11`/`12`), đồng thời kiểm tra bộ lọc `Gửi bài học daily` trả `4` thẻ.

---

## Phần 6 — Hệ thống Token Light/Dark, Responsive & Checklist A11y

### 6.1. Bảng token ngữ nghĩa (`packages/ui/src/styles/globals.css`, không hard-code hex)

| Thành phần UI | Class / Token chuẩn | Light | Dark | Ghi chú tương phản WCAG |
| :--- | :--- | :--- | :--- | :--- |
| Nền modal & card | `bg-card text-card-foreground border-border` | Trắng / mực `0.145` | `0.205` / `0.985` | Nền chuẩn shadcn neutral |
| Bề mặt chìm (nhóm chip, sample preview, empty notice) | `bg-muted/40 border-border text-muted-foreground` | `0.97` / `0.45` | `0.269` / `0.708` | Chữ phụ ≥ 6.8:1 trên muted |
| Control (`Select`, `Textarea`, chip biến, nút outline) | `border-input bg-background` / `dark:bg-input/30` | Viền `0.556` (4.73:1) | Viền `0.708` (7.63:1) | Đạt WCAG 1.4.11 ≥ 3:1; **không** truyền `px-*`/`p-*` override lên `<Select>` để giữ `pr-9` cho `.select-chevron` |
| Mẫu đang chọn trong composer | `border-primary bg-muted text-foreground ring-1 ring-primary` + `<Check className="text-primary" />` | Rõ ranh giới + icon check | Rõ ranh giới + icon check | Đúng quy tắc Selection trong `DESIGN.md` |
| Chỉ báo `Tự động chọn: WEEK 7` | Chấm `bg-success` + chữ `text-muted-foreground` + tên `text-foreground` | Emerald `0.42` | Emerald `0.765` | Phân biệt bằng chấm + chữ |
| Cảnh báo nhóm từ vựng ngoài lớp & `missingKeys` | `border-warn/60 bg-warn-soft text-foreground` + `<AlertTriangle className="text-warn" />` | Amber soft + chữ mực | Amber soft + chữ sáng | **Chỉ icon dùng `text-warn`**, chữ dùng `text-foreground` để giữ AA ≥ 4.5:1 |
| Focus ring bàn phím | `focus-visible:ring-[3px] focus-visible:ring-ring/50` / `focus-visible:shadow-[var(--focus-ring)]` | Ring xám rõ | Ring xám rõ | Bao gồm cả nút `"Đặt lại theo mẫu"` |
| Motion | `transition-colors` (`150ms cubic-bezier(0.28,0,0.22,1)`) | — | — | Không entrance choreography, ≤ 300ms |

### 6.2. Ma trận Responsive & rủi ro tràn ngang (`1440×900`, `768×1024`, `375×812`, `320px`)

| Màn hình / Thành phần | `1440×900` | `768×1024` | `375×812` | `320px` reflow | Biện pháp chống tràn bắt buộc |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ClassSessionsSection` header | Cột trái ~503px (`xl:grid-cols-2`), header tự wrap 2–3 hàng gọn | 1 cột ~680px, nút xếp 1–2 hàng | 1 cột ~303px, nút xếp dọc/2 cột | ~248px, mỗi nút 1 dòng gọn | `[&>div:first-child]:flex-wrap [&>div:first-child]:gap-y-2.5` + `action` `flex-wrap gap-2` |
| `TemplateComposerModal` | 2 cột (`260px + 1fr`), `max-w-4xl`, `scrollableBody` | 1 cột cuộn dọc | 1 cột `p-3`, `scrollableBody` | 1 cột, `min-w-0` toàn bộ grid item | `<Select>` dài (`Tuần 21–27/12…`) có `min-w-0 w-full`; `Textarea` `text-base md:text-sm` (tránh iOS zoom khi focus) |
| `TemplateEditorModal` | `max-w-4xl`, 3 cụm chip có nhãn | 1 cột cuộn dọc | Chip & `<pre>` URL tự xuống dòng | `break-all` trên `<code>` của chip, `[overflow-wrap:anywhere]` trên `<pre>` | Chip `max-w-full flex-wrap text-left`; preview container `min-w-0` |
| `/templates` lưới 10 thẻ | 3 cột (`3+3+3+1`) | 2 cột (`5×2`) | 1 cột | 1 cột | Card `min-w-0`; `<pre>` dùng `[overflow-wrap:anywhere]` |

### 6.3. Checklist A11y & Keyboard

- [ ] `<Modal>` giữ focus trap `Tab` / `Shift+Tab`, đóng bằng `Escape`, và trả focus về đúng nút mở (`class-weekly-template-open-btn`, `session-template-open-*`, `template-use-btn-*`).
- [ ] Mọi nút icon/nhãn giữ đúng Label in Name (`aria-label="Soạn tin lịch tuần cho lớp ..."` bắt đầu bằng `"Soạn tin lịch tuần"`).
- [ ] `composer-week-select` nối `aria-describedby` tới `composer-week-schedule-hint` (qua `<Field help=...>`) hoặc `composer-week-empty-notice`.
- [ ] `composer-vocab-group-select` nối `aria-describedby` tới `composer-vocab-auto-status` / `composer-vocab-empty-hint` / `composer-vocab-external-warning` tùy trạng thái.
- [ ] **Duy nhất 1 vùng `aria-live="polite"`** trong `TemplateComposerModal` là `template-composer-copy-live` (`sr-only`); các banner gợi ý/cảnh báo không gắn thêm `aria-live="polite"` tránh đọc lặp.
- [ ] Badge đếm trên `ChipFilter` ở `/templates` giữ `aria-hidden="true"`.
- [ ] Nút `"Đặt lại theo mẫu"` (`template-composer-reset-draft-btn`) có `focus-visible:ring-[3px] focus-visible:ring-ring/50`.
- [ ] Phím `Space`/`Enter` trên `class-weekly-template-open-btn` không bị nuốt và mở modal đúng.

---

## Phần 7 — Quy ước `data-testid` đầy đủ

### 7.1. `data-testid` giữ nguyên (Zero-Regression)

| `data-testid` | Component | Vai trò |
| :--- | :--- | :--- |
| `session-template-open-${dateISO}` | `ClassSessionsSection` | Nút `"Soạn tin"` theo từng buổi lẻ |
| `composer-template-item-${tpl.id}` | `TemplateComposerModal` | Nút chọn từng mẫu ở danh sách trái |
| `composer-student-select` | `TemplateComposerModal` | Select học viên (`""` = `"Cả lớp (các bạn)"`) |
| `composer-class-select` | `TemplateComposerModal` | Select lớp học |
| `composer-session-select` | `TemplateComposerModal` | Select buổi học lẻ (chế độ 1 buổi) |
| `template-composer-missing-vars` | `TemplateComposerModal` | Banner cảnh báo biến thiếu (`missingKeys`) |
| `template-composer-preview` | `TemplateComposerModal` | Textarea xem trước & sửa tay |
| `template-composer-copy-btn` | `TemplateComposerModal` | Nút `"Sao chép tin nhắn"` / `"Đã sao chép"` |
| `template-composer-copy-live` | `TemplateComposerModal` | Vùng `aria-live="polite"` duy nhất |
| `template-var-chip-${v.key}` | `TemplateEditorModal` | Nút chip chèn nhanh từng biến hiện có |
| `template-card-${tpl.id}` | `TemplatesWorkspace` | Thẻ từng mẫu trên `/templates` |
| `template-use-btn-${tpl.id}` | `TemplatesWorkspace` | Nút `"Dùng & sao chép"` |
| `templates-search-input` | `TemplatesWorkspace` | Ô tìm kiếm debounce 300ms |
| `templates-reset-defaults-btn` | `TemplatesWorkspace` | Nút mở `TemplateResetModal` |

### 7.2. `data-testid` bổ sung mới

| `data-testid` | Component | Phần tử HTML | Điều kiện render | Mục đích Unit / E2E Test |
| :--- | :--- | :--- | :--- | :--- |
| `class-weekly-template-open-btn` | `ClassSessionsSection` | `<button>` | `supportsMaterials && weeklyEligibleSessions.length > 0` | Xác nhận hiện/ẩn nút (ẩn khi projected/legacy/0 buổi) và mở composer chế độ tuần |
| `composer-week-select` | `TemplateComposerModal` | `<select>` | `isWeeklyTemplate === true` | Đổi tuần học, kiểm tra option `Tuần … · Lesson … (N buổi)` và `disabled` khi chưa chọn lớp/không có buổi |
| `composer-week-schedule-hint` | `TemplateComposerModal` | `<span>` | `isWeeklyTemplate && activeWeek !== null` | Kiểm tra tóm tắt lịch tuần (`19:00–20:30 (T2+T4)`, `"Tuần hiện tại"`) |
| `composer-week-empty-notice` | `TemplateComposerModal` | `<div>` (`role="note"`) | `isWeeklyTemplate && selectedClass !== null && weekOptions.length === 0` | Kiểm tra trạng thái lớp chưa có buổi hoạt động hợp lệ |
| `composer-vocab-group-select` | `TemplateComposerModal` | `<select>` | `isWeeklyTemplate === true` | Kiểm tra `<optgroup>` phân nhóm, chọn nhóm lớp / nhóm ngoài lớp / `"Không kèm từ vựng"` |
| `composer-vocab-auto-status` | `TemplateComposerModal` | `<p>` | `isWeeklyTemplate && !isManualVocabGroup && selectedVocabGroupIsClassScoped` | Kiểm tra nhãn `Tự động chọn: <tên nhóm>` |
| `composer-vocab-empty-hint` | `TemplateComposerModal` | `<p>` | `isWeeklyTemplate && selectedClass !== null && classVocabGroups.length === 0` | Kiểm tra gợi ý khi lớp chưa có nhóm từ vựng nào |
| `composer-vocab-external-warning` | `TemplateComposerModal` | `<div>` (`role="note"`) | `isWeeklyTemplate && selectedVocabGroupIsExternal` | Kiểm tra banner cảnh báo nhẹ khi chọn nhóm ngoài lớp |
| `template-composer-reset-draft-btn` | `TemplateComposerModal` | `<button>` | `isManualEdit === true` | Bấm `"Đặt lại theo mẫu"` và verify khôi phục autofill & focus ring |
| `template-var-group-common` | `TemplateEditorModal` | `<div>` | `category === "daily_lesson"` | Xác nhận cụm `"Thông tin chung"` (4 biến) |
| `template-var-group-session` | `TemplateEditorModal` | `<div>` | `category === "daily_lesson"` | Xác nhận cụm `"Theo từng buổi học"` (7 biến) |
| `template-var-group-week` | `TemplateEditorModal` | `<div>` | `category === "daily_lesson"` | Xác nhận cụm `"Theo tuần học"` (3 biến mới) |
| `template-var-chip-week_schedule` | `TemplateEditorModal` | `<button>` | `category === "daily_lesson"` | Chèn `{{week_schedule}}` tại vị trí con trỏ |
| `template-var-chip-week_lessons` | `TemplateEditorModal` | `<button>` | `category === "daily_lesson"` | Chèn `{{week_lessons}}` tại vị trí con trỏ |
| `template-var-chip-week_vocabulary` | `TemplateEditorModal` | `<button>` | `category === "daily_lesson"` | Chèn `{{week_vocabulary}}` tại vị trí con trỏ |
| `template-editor-sample-preview` | `TemplateEditorModal` | `<div>` / `<pre>` | Luôn render khi modal mở | Kiểm tra render xem trước dữ liệu ví dụ & không tràn ngang mobile |

---

## Phần 8 — Kế hoạch chụp ảnh POT & Cổng kiểm tra QC

### 8.1. Danh sách 16 ảnh POT cần chụp ở bước Verify/QC

Quy ước tên file: `${potPrefix}-weekly-template-<man>-<viewport>-<theme>.png` (lưu tại `CAPTURE_POT_DIR`, chụp với `animations: "disabled"` sau khi toast đã tắt).

| # | Tên file POT | Màn hình / Trạng thái | Viewport | Theme | Điều kiện đạt |
| :-: | :--- | :--- | :---: | :---: | :--- |
| 1 | `...-sessions-btn-1440-light.png` | `ClassSessionsSection` có nút `"Soạn tin lịch tuần"` cùng `Cắt sách` / `Tạo Zoom` | `1440×900` | Light | Header wrap gọn trong cột `~503px`, không đè tiêu đề `"Buổi học"` |
| 2 | `...-sessions-btn-1440-dark.png` | Như #1 | `1440×900` | Dark | Viền nút `border-input` rõ ≥ 3:1, chữ đọc tốt |
| 3 | `...-sessions-btn-768-light.png` | Như #1 | `768×1024` | Light | 0 tràn ngang, nút xếp gọn |
| 4 | `...-sessions-btn-375-light.png` | Như #1 | `375×812` | Light | 0 tràn ngang, khoảng chạm rõ ràng |
| 5 | `...-composer-full-1440-light.png` | `TemplateComposerModal` mở từ `"Soạn tin lịch tuần"` (autofill đủ `week_schedule`, `week_lessons`, `week_vocabulary` + `Tự động chọn: WEEK 7`) | `1440×900` | Light | Mẫu tuần nổi bật check + ring, `"Cả lớp (các bạn)"`, ẩn `"Mở Zalo"`, 0 `missingKeys` |
| 6 | `...-composer-full-1440-dark.png` | Như #5 | `1440×900` | Dark | Focus/select/border đạt AA, chấm `bg-success` rõ |
| 7 | `...-composer-full-768-light.png` | Như #5 | `768×1024` | Light | 1 cột thoáng, nút `Sao chép tin nhắn` thấy rõ |
| 8 | `...-composer-full-375-light.png` | Như #5 | `375×812` | Light | 0 tràn ngang, URL dài xuống dòng sạch |
| 9 | `...-composer-full-375-dark.png` | Như #5 | `375×812` | Dark | Contrast tốt ở dark mobile |
| 10 | `...-composer-external-vocab-1440-light.png` | Đang chọn nhóm từ vựng ngoài lớp (`composer-vocab-external-warning`) | `1440×900` | Light | Banner `bg-warn-soft` + chữ `text-foreground` + icon `text-warn`, nút copy vẫn bật |
| 11 | `...-composer-no-vocab-and-reset-1440-light.png` | Lớp chưa có nhóm từ vựng (`composer-vocab-empty-hint`, dòng `{{week_vocabulary}}` đã lược bỏ) + `isManualEdit` hiện `"Đặt lại theo mẫu"` + nút `"Đã sao chép"` | `1440×900` | Light | Không còn dòng trống thừa, không báo vàng `missingKeys` sai |
| 12 | `...-composer-from-templates-empty-1440-light.png` | Mở mẫu tuần từ `/templates` khi chưa chọn lớp (2 ô tuần/từ vựng `disabled`, hiện `missingKeys`) | `1440×900` | Light | Không giật layout; liệt kê đủ biến đang chờ dữ liệu lớp |
| 13 | `...-editor-daily-vars-1440-light.png` | `TemplateEditorModal` nhóm `daily_lesson` hiển thị 3 cụm chip + sample preview | `1440×900` | Light | Thấy rõ `"Theo tuần học"` với 3 chip mới & preview đầy đủ |
| 14 | `...-editor-daily-vars-1440-dark.png` | Như #13 | `1440×900` | Dark | `code` token và viền chip đạt tương phản |
| 15 | `...-editor-daily-vars-375-light.png` | Như #13 | `375×812` | Light | Chip dài và URL sample preview bẻ dòng sạch, 0 tràn ngang |
| 16 | `...-templates-grid-10-1440-light.png` | `/templates` toàn bộ 10 mẫu (kèm bản kiểm `daily_lesson` 4 mẫu, `1440-dark`, `768-light`, `375-light` tái dùng bộ capture sẵn trong `message-templates.spec.ts`) | `1440×900` | Light | Chip `Tất cả 10` / `Gửi bài học daily 4`, thẻ mới đủ 5/5 pill biến |

### 8.2. Cổng kiểm tra bắt buộc (theo `REVIEW.md`)

- [ ] Kiểm tra 0 tràn ngang ở `1440×900`, `768×1024`, `375×812` và `320px` reflow (`document.documentElement.scrollWidth <= window.innerWidth + 1`).
- [ ] Kiểm cả Light (mặc định) và Dark (`.dark` qua toggle `"Giao diện tối"`), reload giữ lựa chọn không nháy.
- [ ] `pnpm design:compare` (exit 0).
- [ ] `pnpm --filter web test`, `pnpm check`, `pnpm run check-types`.
- [ ] E2E `pnpm --filter e2e e2e specs/message-templates.spec.ts` (port `8100–8105`) — bao gồm cập nhật assert `9 → 10` thẻ mặc định, test 3 luồng mở composer tuần, trạng thái phụ và verify clipboard exact match.
