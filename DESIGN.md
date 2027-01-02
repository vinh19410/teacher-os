# DESIGN.md — Hệ thống thiết kế teacher-os

> Nguồn chân lý: `packages/ui/src/styles/globals.css` (tokens), `apps/web/src/components/ui/*` (components).
  Đọc file này trước khi làm UI; đổi token ở globals.css chứ không hard-code giá trị lệch scale.
  Nguồn tham chiếu thị giác: `vinh19410/teacheros-design-v2@7a53fc0` (Figma Make export, shadcn
  neutral oklch) — bản mẫu mock, không copy code/mock data.

## Bản chất thương hiệu (một dòng)

"Teacher-first workspace" — một ngày dạy học yên tĩnh trong một nơi: **sáng mặc định**, mực và
giấy trên nền trắng (shadcn neutral), hành động chính = mực đậm; màu chỉ dùng cho trạng thái
(emerald/amber/đỏ destructive) và biểu đồ.

## Theme (design v2)

- **Light là mặc định** (`:root`); `.dark` trên `<html>` là override. Toggle ở shell header,
  lưu `localStorage.theme` (`"light"` | `"dark"`), đồng bộ giữa tab qua sự kiện `storage`.
  Lần đầu mở (không có key) → light; người dùng v1 từng chọn được giữ nguyên lựa chọn.
- Toggle là **nút ghost icon** (`size-9 rounded-md`): đang tối hiện Sun (bấm → sáng), đang
  sáng hiện Moon. `ThemeToggle` dùng chung từ `@teacher-os/ui`, semantics giữ nguyên:
  `role="switch"` + `aria-checked` (đang tối) + `aria-label="Giao diện tối"` cố định.
- Chống nháy: script tĩnh `/theme-init.js` chạy đồng bộ trong `<head>` (CSP `script-src 'self'`
  — không inline script); chỉ thêm class khi storage ghi `"dark"`. `useTheme()` trong
  `@teacher-os/ui/hooks/use-theme` là nguồn duy nhất; light = không có class nào.

## Tokens (design v2 — shadcn neutral oklch)

- **Nền tảng (light):** `--background` trắng, `--foreground` mực `oklch(0.145 0 0)`,
  `--card` trắng + `rounded-xl border shadow-sm`, `--muted`/`--secondary`/`--accent`
  xám nhạt `0.97` (nền chìm: segmented, chip, hover), `--border` `0.922`, `--primary` = mực,
  `--primary-foreground` gần trắng. Dark: đảo theo bảng shadcn neutral (xem globals.css).
- **Chữ phụ:** `--muted-foreground` light `0.45` — **lệch có chủ đích** so với design `0.556`
  (đo 2.09:1 trên muted, trượt AA chữ thường); `0.45` đo 7.44:1 trên background,
  6.82:1 trên muted (#972, chữ phụ và nhãn thẻ nhỏ).
- **Ranh giới input:** `--input` light `0.556` / dark `0.708` — **lệch có chủ đích** so với
  design (`0.922` ≈ 1.6:1) để đạt ≥3:1 (WCAG 1.4.11, DoD #6); đo 4.73:1 / 7.63:1.
- **Nền control dark (`--input-surface` / `--input-surface-hover`, #1453):** tách khỏi `--input`
  (light `transparent` / `var(--accent)`, dark `oklch(1 0 0 / 7%)` / `oklch(1 0 0 / 11%)`).
  Giữ chữ gợi ý và số đếm `--muted-foreground` ≥ 4.5:1 trên `--background` (6.67:1 nghỉ / 5.93:1 hover),
  `--card` (5.78:1 / 5.04:1), `card + bg-muted/30` (5.48:1 / 4.82:1 trên `/platform/library/packs`),
  `card + bg-muted/50` (5.26:1 / 4.61:1) và trạng thái nghỉ trên `--muted` (4.75:1, chữ foreground 11.75:1);
  tránh dùng `hover:bg-input-surface-hover` trên nền solid `--muted` (4.14:1).
- **Trạng thái v2 (thay ngôn ngữ đơn sắc + cam của v1):** `--success` emerald (light
  `0.42 0.12 165.6` ≈ 7.64:1 trên trắng để huy hiệu «Đã nộp» đọc được, dark `0.765 0.177 163.223`), `--warn` amber (5.05:1),
  `--danger`/quá hạn = `--destructive` đỏ (4.76:1). Chấm màu (dot) kèm nhãn chữ muted.
- **Ngoại lệ chấm điểm (giữ nguyên từ v1):** `--verdict-correct` / `--verdict-wrong` **chỉ**
  cho màn soi bài/chấm quiz, luôn kèm icon ✓/✗. Contrast đo trên nền mới: correct 7.13
  (light) / 11.36 (dark), wrong 6.47 / 7.16 — ≥4.5:1.
- **Vai trò cam v1 đã bỏ:** `--accent` v2 là nền hover xám; `text-hot` → `--primary` (mực);
  `accent-on` → `--primary-foreground`; `accent-soft` → `--accent` (xám); hover cam cũ
  `accent-hover/active` → nền accent xám / primary 75%. Mọi chỗ ý là "cam" đã đổi sang
  `primary`/`chart-1` cùng commit phase 2 (revenue-chart legend, checkbox class tab).
- **Type:** **Be Vietnam Pro** (`@fontsource/be-vietnam-pro`, weights 400–800 normal & italic) +
  **Geist Mono Variable** self-host (`@fontsource-variable/geist-mono`, CSP `font-src 'self'`).
  Gốc `html` để mặc định (1rem = 16px, không ép 14px); thang chữ = rem mặc định Tailwind
  (không override px như v1). Tiêu đề trang: `text-2xl md:text-3xl font-semibold tracking-tight`;
  số liệu `tabular-nums`. Input `text-base md:text-sm` (16px mobile — tránh iOS zoom khi focus).
- **Radius:** `--radius: 0.625rem`; sm/md/lg/xl derive từ đó (xl = card); `rounded-full` cho
  pill/chip/avatar (`--radius-pill` chỉ còn cho vài chip/tag legacy).
- **Focus ring:** `--focus-ring` = `0 0 0 2px var(--background), 0 0 0 4px var(--ring)`; input
  v2 dùng `focus-visible:ring-[3px] ring-ring/50`. **Ngoại lệ:** ô nhập của command palette
  (`CommandInput`) không vẽ ring: ô này luôn giữ focus khi palette mở, popup `overflow-hidden` cắt
  mất viền, và con trỏ nhập đã báo focus.
- **Motion:** 150ms state change, ease `cubic-bezier(0.28,0,0.22,1)`; chỉ animate
  color/border/transform; không entrance choreography.

## Utilities nền

- Card = `rounded-xl border bg-card shadow-sm`; control outline = `rounded-md border border-input
  bg-transparent` (hover nền `--accent` xám); nền chìm = `rounded-md bg-muted`. Input dùng
  `inputCls` v2 (border + ring focus).
- `mark.anno` — highlight bài viết chấm: nền `--chart-1` 18% + gạch sóng `--chart-1`.
- `::selection` — nền `--primary`, chữ `--primary-foreground`. `input[type=range]` — accent
  `--primary`.

## Quy tắc component

- **Selection:** trong segmented (`Tabs`), item chọn `bg-background shadow-sm` trên container `bg-muted rounded-md`;
  chip lựa chọn độc lập (`ChipMulti`, band chip onboarding) khi chọn dùng nền đặc `border-primary bg-primary text-primary-foreground`;
  thẻ/hàng lựa chọn (`OptionButton`, `LearningGoalsStep`, `EnrollStudentModal` `role="option"`) khi chọn dùng `border-primary bg-muted text-foreground ring-1 ring-primary` kèm chỉ báo check (`<Check aria-hidden="true" />`);
  nav item active dùng nền `bg-sidebar-accent` của shell `sidebar-07`.
- **Nút chính = mực:** `Button primary` = `bg-primary text-primary-foreground` (mực), hover
    đậm nhạt theo token. `secondary` = `bg-secondary`/outline. `danger` = `bg-destructive`
    (đỏ, chỉ phá hủy).
- **Nút Xóa trong danh sách (`RowDeleteButton`, `apps/web/src/components/ui/row-delete-button.tsx`, #1470):** mỗi hàng/thẻ
  dùng nút `ghost` có icon thùng rác và chữ `--destructive`, đứng cuối nhóm thao tác. Hàng mà các nút bên cạnh chỉ có icon
  thì dùng `iconOnly`. `label` luôn nêu tên đối tượng ("Xóa giáo trình IELTS 6.5"). Hàng/thẻ không dùng đỏ đặc (`danger`);
  kiểu đó dành cho nút ở bước xác nhận và nút xoá hàng loạt của `VocabDeckList` (#1188). Hàng đã có menu «…» thì Xóa là mục
  `variant="destructive"` ở cuối menu; không mở menu chỉ để chứa mỗi Xóa. Chưa xóa được thì truyền `lockedReason`, không
  dùng `disabled`: nút vẫn focus được và nêu lý do khi rê chuột, khi đọc bằng trình đọc màn hình và khi bấm.
- **Nút quay lại (`BackButton` / `backButtonVariants`, #1123):** dùng chung từ `@teacher-os/ui/components/back-button` với viền `border-input bg-background shadow-xs hover:bg-accent dark:bg-input-surface dark:hover:bg-input-surface-hover` (WCAG 1.4.11 ≥ 3:1), focus ring `--focus-ring`, `w-fit`, và icon `<BackButtonIcon />` (`<ArrowLeft aria-hidden="true" />`, bỏ tiền tố chữ `"← "` để accessible name sạch). Hai kích thước: `default` (`min-h-11 px-4 py-2 sm:min-h-10`) cho đầu trang (đặt góc trên trái phía trên `PageHead`), card not-found/error và form auth; `compact` (`min-h-10 px-3 py-1.5 sm:min-h-9`) cho sticky header `h-14` và toolbar modal. Riêng thanh đầu màn làm bài `QuizRuntimeHeaderBar` (#1449) thu gọn nút thoát về ô vuông `40×40` chỉ hiện mũi tên dưới `sm` (`quizRuntimeExitClassName` + `QuizRuntimeExitContent` với `sr-only sm:not-sr-only sm:whitespace-nowrap`) để tiêu đề đề thi hiển thị rõ trên điện thoại mà vẫn giữ accessible name đầy đủ và parity học viên–giáo viên (#1419). **Lệch có chủ đích so với `teacheros-design-v2@7a53fc0`:** nâng cấp toàn bộ back link chữ trần / `ghost sm` / breadcrumb nhỏ thành nút outlined vùng chạm ≥ 44px mobile và ≥ 36–40px desktop (người dùng phản hồi nút cũ quá nhỏ và khó thao tác).
- **PageHead v2:** tiêu đề `text-2xl md:text-3xl font-semibold tracking-tight`; dòng phụ
  `text-muted-foreground` (`kicker` map vào đây, không còn mono cam uppercase). `action` căn
  đáy phải; giải thích dài dùng `lead`.
- **Card:** `Card` mặc định = `rounded-xl border bg-card shadow-sm`. `StatCard` có `sub?`;
  số liệu `tabular-nums`.
- **Badge/TuitionBadge v2:** Badge theo variant shadcn (`default`/`secondary`/`outline`/
  `destructive`) với chấm màu `bg-current`; trạng thái học phí tô bằng `--success`/`--warn`/
  `--destructive` qua `tuitionDot`, chữ muted. Hết mono 10px uppercase.
- **Chip lọc (`ChipFilter`) và chip chọn nhiều (`ChipMulti`):** chưa chọn dùng `rounded-md border border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface dark:hover:bg-input-surface-hover`,
  đã chọn dùng `border-primary bg-primary text-primary-foreground`; `ChipFilter` giữ badge đếm `tabular-nums` (`text-primary-foreground/80` khi chọn, `text-muted-foreground` khi chưa chọn, `aria-hidden` để accessible name chỉ
  là label); chip 0 kết quả vẫn full contrast, vẫn bấm được; nhóm chip liên quan phải có
  `role="group"` + `aria-label`.
- **Bộ lọc hai cấp (skill → part):** khi "Tất cả", nhóm part theo skill với nhãn muted;
  khi chọn 1 skill chỉ hiện part của skill đó. Filter sống trong URL.
- **DataTable v2:** bọc trong `rounded-md border bg-card`; header `text-muted-foreground`
  font-medium; hàng `border-t border-border`; hàng clickable hover nền `bg-muted` (không đổi
  màu chữ).
- **Modal:** overlay `bg-black/50`, panel `rounded-lg border bg-card`, tiêu đề semibold,
  nút đóng ✕ muted hover `bg-accent`.
- **Chọn ngày & giờ (`DatePickerInput` / `TimeInput24h`):** `@teacher-os/ui/components/date-picker-input` dùng `<input type="text" inputMode="numeric">` cố định `dd/mm/yyyy` và `HH:mm` 24h (không dùng `<input type="date"|"time">` gốc để tránh đảo `mm/dd` hoặc 12h AM/PM theo locale trình duyệt và nhảy con trỏ khi gõ), kèm popover lịch tháng `@base-ui/react/popover` (`T2..CN`, `z-[110]`, ngày tháng kế `text-muted-foreground` ≥ 4.5:1) và nhóm `<fieldset>` gợi ý mốc giờ.
- **Shell:** layout dùng chung `sidebar-07` (shadcn) — sidebar `--sidebar` dark inset, content
  tràn sáng; search toàn cục ⌘K (Command palette, `cmdk`) mở từ header.
- **Minh họa:** 3 SVG nét vẽ trong `@teacher-os/ui/components/illustrations` (TeacherDesk —
  login giáo viên, MorningSpot — dashboard, StudentSpot — student) stroke/fill qua token,
  `decorative` → `aria-hidden`.
- **QR:** luôn đặt trên nền trắng (máy quét cần tương phản) — điểm trắng duy nhất được phép.
- **Bài viết đọc hiểu:** passage weight thường `leading-[1.85]`, KHÔNG dùng weight 800 (khó
  đọc đoạn dài) — lệch có chủ đích.
- **Trạng thái:** chấm emerald (`--success`) / amber (`--warn`); quá hạn/lỗi = `--destructive`
  (đỏ) — phân biệt bằng chấm + chữ, không thêm màu thứ tư.
- **Soi bài (review quiz):** khối câu có viền trái 3px + nền soft theo verdict
  (`--verdict-*`); skipped = viền đứt `--border`, không thêm màu; đáp án đã chọn KHÔNG dùng
  `text-primary` ở review — tô theo verdict, hàng đáp án đúng có viền xanh + nhãn "Đáp án đúng";
  chip verdict kèm icon ✓/✗ đặt cạnh số câu. Take mode không có class verdict nào.
- **Highlight dẫn chứng đáp án AI (`--evidence-highlight*`, #1244):** dùng bộ token teal mát
  (`--evidence-highlight` `oklch(0.93 0.045 200)` light / `0.33 0.05 205` dark, `--evidence-highlight-active`
  `0.87 0.08 200` / `0.42 0.07 205` — ≥ 4.5:1 với `--foreground`; `--evidence-highlight-border`
  `0.52 0.085 205` / `0.74 0.11 200` — ≥ 3.0:1 với `--background`/`--card`) để phân biệt với highlight
  vàng ấm cá nhân của học viên (`--reading-highlight`). Khi chồng lên `mark.reading-hl` dùng
  `text-decoration: underline dashed` (`[data-evidence-overlap="true"]`) và `outline` khi active để giữ
  nguyên `border-bottom` ghi chú học viên; badge `Câu N` (`data-reading-ui="true"`) luôn đặt làm sibling
  bên ngoài `</mark>`, và `QuizQuestionItem`/`QuizMcqManyCard` tách `<fieldset disabled>` chỉ bọc stem/choices
  để chip ref tiếng Anh bấm được hai chiều trên Student lẫn Teacher.
- **Chi tiết lớp học viên (`/classes/$classId`, #389, #967, #998, #1010, #1013, #1023, #1026, #1027):** giữ nguyên khung shell phía trên `<Tabs>` theo design v2 (`StudentClass.tsx`:
  banner việc cần làm, header + badge trạng thái, thẻ thông tin `<dl>` gọn tối đa 4 mục (`Lịch`, `Hình thức`, `Giáo viên`, `Khai giảng`) không còn thanh footer tổng hợp,
  4 vòng ring `stroke-muted`/`stroke-primary`, segmented `Tabs` gồm 3 mục `Hành trình học` | `Bài tập` | `Tài liệu chung`, ẩn tab `Bạn cùng lớp`).
  Từ #1010, đồng bộ state tab/bộ lọc/tìm kiếm lên URL qua `validateSearch` (bỏ giá trị mặc định, `resetScroll: false`) và redesign 3 tab theo `open-design/student-classes.html` bằng token design v2 (Light + Dark):
  - **Hành trình học (`ClassLessonList`):** mở đầu bằng thẻ `JourneyNextStopHero` (đếm ngược tới giờ học, nút `Chuẩn bị bài`, `ZoomJoinButton` mở trước 30 phút luôn bấm được — ẩn khi lớp tạm dừng; thẻ hoàn thành khi qua hết buổi), thanh lọc `Tất cả | Đã đi qua | Phía trước` + nút `Vị trí hiện tại` (2 pha), và đường ray dọc 32px co/mở (solid tới pivot `Buổi tới` mở sẵn mặc định, dashed về sau; node `midterm`/`final`, tone `--warn` cho buổi vắng, nút `Xem recording` mở `RecordingPlayerModal` kèm hạn lưu 90 ngày `Lưu đến` / `Recording đã hết hạn (90 ngày)` cho bản ghi R2, giữ nguyên nhóm Module giáo trình #998, tách tối đa 3 pill đếm `X bài giảng`, `Y tài liệu mở rộng`, `Z bài tập`, và sibling `session-link-<date>` tới `/classes/$classId/sessions/$date`; trong chi tiết mỗi buổi hiển thị bài tập được giao gắn buổi kèm hạn nộp và link 1-click `<Link to="/learn/quizzes/$assignmentId">` để làm/xem trực tiếp).
  - **Bài tập (`ClassAssignmentsTab`, giữ nguyên `ClassAssignmentTable` cho `SessionDetailView`):** chỉ hiển thị danh sách bài thuộc **Self Study Plan** (`classStudyPackId != null`, tách khỏi homework gắn buổi ở `Hành trình học` và bài giao tay tự do ở `/assignments`) kèm 3 biến thể empty state `Chưa có Self Study Plan`; hiển thị toàn bộ mọi ngày kèm `Dự kiến:` và **không chặn làm trước** ngày mở (gỡ dòng phụ `Tên Self Study Plan · Ngày X · Kỹ năng` trên mọi thẻ và ẩn badge `Có thể làm trước` ở nhóm sắp tới để tránh lặp thông tin — #1075, vẫn giữ badge `Hôm nay`/`Quá hạn`/`Đã nộp`/`Đã chấm`, `· Làm sớm` khi nộp trước ngày dự kiến, và badge `Self Study Plan đã huỷ` nếu Self Study Plan bị huỷ); dải 3 trạng thái `assignments-todo-strip` (`N bài cần làm` + `Làm bài này`, `Bạn đã xong bài hôm nay` + `Làm bài này`, `Bạn đã hoàn thành hết bài tập`), bộ lọc pill `aria-pressed` `Tất cả | Chưa làm | Đã nộp | Đã chấm` (sync `af`, badge đếm `aria-hidden="true"`), 4 nhóm (`Cần làm hôm nay & quá hạn`, `Lịch sắp tới · Có thể làm trước`, `Đã nộp`, `Đã chấm` mặc định gập) với link 1-click tới `/learn/quizzes/$assignmentId` và chi tiết mở rộng thật (bảng 4 tiêu chí IELTS khi `scores != null`, nhánh chốt trả bài khi `gradedAt != null && scores == null`, thông báo đã nộp/chờ chấm khi `submittedAt != null`). `TodoBanner` chỉ đếm bài homework giao tay và bài Self Study Plan đến hạn từ hôm nay trở về trước (`due <= todayISO`), giữ `RingStat` "Bài tập" tính trên tổng số bài của lớp.
  - **Tài liệu chung (`ClassMaterialsTab`):** ô tìm kiếm tiếng Việt không dấu (debounce 300ms lên URL `mq`, nút xóa chỉ hiện khi có query), bộ lọc loại `Tất cả | Tài liệu | Audio – Video | Liên kết`, khối `Đã ghim` từ dữ liệu thật `pinned` của server đặt trên cùng tuyệt đối phía trên mọi nhóm loại (tối đa 1 tài liệu/lớp, dùng `border-primary/50`, `bg-muted/30`, `bg-primary text-primary-foreground`, không lặp ở nhóm loại dưới), các tài liệu chưa ghim nhóm theo `kind` thật, nút `Xem trước` PDF/ảnh on-demand (`StudentClassMaterialPreviewButton` tái dùng portal `StudentPreviewDialog`, bảo toàn self-heal 403 org và thu hồi blob khi đóng/logout), giữ nguyên inline `<audio>`/`<video>` và link tải nguyên bản.
  Mỗi buổi có ngày (trừ `holiday`) vẫn mở trang chi tiết `/classes/$classId/sessions/$date` (#998, #1131) gồm mục tiêu giáo trình, 3 khối độc lập luôn hiển thị theo thứ tự **Bài giảng** (hỗ trợ cắt trang PDF kèm badge `Trang X–Y` & xem trước), **Tài liệu mở rộng** và **Bài tập được giao** (kèm dashed empty state khi rỗng; phía giáo viên `SessionMaterialsModal` cũng tách tab **Tài liệu mở rộng** khỏi section **Bài tập đã giao cho buổi này** cố định bên dưới), và điều hướng `Buổi trước` / `Buổi tiếp theo`. **Lệch có chủ đích so với design v2 (và không bịa dữ liệu server chưa trả):**
  gỡ thanh footer tổng hợp ở đáy `ClassInfoCard` (thời lượng tháng, khung giờ lặp, dòng `"Buổi tới: ..."`, #1013) để tránh trùng với mục **Lịch** trong `<dl>` và khối **Buổi tiếp theo** ở tab **Hành trình học** (chấp nhận không lặp khung giờ/buổi tới trên lớp không lịch định kỳ hoặc các tab phụ); gỡ thêm 2 mục dư thừa **Khoá** (`cls.level`) và **Số buổi đã học** (`{held}/{totalSessions} buổi`) khỏi `ClassInfoCard` (#1023) vì vòng `RingStat` đầu tiên ("Buổi học" / "Buổi đã diễn ra") đã hiển thị tiến độ buổi ngay bên dưới (chấp nhận `cls.level` hiển thị trên `ClassCard` ở `/` và `/classes` thay vì lặp ở trang chi tiết lớp); gỡ toàn bộ thẻ `JourneySummitCard` (`"Đích đến của bạn"`, bộ đếm chặng đã vượt, thanh tiến độ hành trình, #1027) khỏi đầu tab **Hành trình học** vì tiến độ buổi đã có ở vòng `RingStat` (`Buổi học`) phía trên `<Tabs>` và các chặng nằm trong `"Lộ trình chinh phục"` (chấp nhận không hiển thị riêng tên giáo trình và ngày về đích dự kiến ở đầu tab); gỡ email giáo viên và nút `mailto:` `"Nhắn giáo viên"` khỏi `ClassCard`, `ClassInfoCard` và header `ClassDetailView` (#967) để không lộ email Gmail cá nhân mặc định của giáo viên; giữ đích Back link `/` ("Trang chủ") và `TodoBanner` phía trên; giữ quy tắc mở phòng Zoom trước 30 phút; không dựng đề bài mẫu `BRIEF`, file PDF đề bài giả, modal nộp bài giả, nhãn `Mới`/`Đăng dd/mm`, số trang/thời lượng media giả, hay điểm band cột mốc giả; bỏ phòng học, học phí theo lớp, "Tham gia từ buổi", "Target band" bạn cùng lớp (quyền riêng #378); Ring "Band trung bình" hiện `"—"` khi endpoint lớp trả `scores: null`.

## Voice

- Tiếng Việt, gọi thẳng danh từ nghiệp vụ IELTS (Kỹ năng, Phần thi, Band, Cue card).
- Nhãn nút = động từ + danh từ ("Tạo bài tập", "Xóa bộ lọc"). Số liệu = số thật, đếm được.
- Empty state nói thứ gì thuộc về đó + hành động đầu tiên.

## Don't

- Không thêm màu thứ hai cho trạng thái: emerald/amber cho trạng thái thường, đỏ chỉ
  `--destructive` cho hành động phá hủy/quá hạn — **trừ cặp verdict của màn soi bài**
  (`--verdict-correct`/`--verdict-wrong`, xem Tokens); đỏ verdict không thay cho
  `--destructive`.
- Không dùng `--accent` (xám hover) hay `border-transparent` + `bg-muted`/`bg-secondary` đơn độc làm trạng thái chọn (trên nền sáng `oklch(0.97)` chỉ đạt ~1.06:1) — chip chọn độc lập dùng `border-primary bg-primary text-primary-foreground`, thẻ/hàng chọn dùng `bg-muted` kèm `border-primary ring-1 ring-primary` + icon check.
- Không hard-code hex — trừ nền trắng QR và SVG logo (whitelist phase-07 sweep).
- Không render bức tường chip phẳng trộn nhiều taxonomy — luôn nhóm có nhãn.
- Không điều hướng URL trên mỗi phím gõ (debounce ~300ms rồi mới đẩy query lên URL).
- Không badge đếm trong accessible name (vỡ voice control + e2e `name` exact).
- Không chữ nhỏ dùng màu dưới 4.5:1 — đo bằng script contrast trước khi chốt token mới.

## Lệch có chủ đích so với design v2 — trang chi tiết lớp teacher (#391)

Nguồn đối chiếu: `teacheros-design-v2@7a53fc0` `TeacherClass.tsx`. Các lệch dưới đây là quyết định
có chủ đích (dữ liệu thật > hình dáng design), không phải sót quét:

- **Thẻ stat 3 = "Bài trong syllabus"** thay vì "Attendance rate": tổng điểm danh hợp lệ cho cả lớp
  không tổng hợp được từ dữ liệu hiện có mà không bịa; không dựng số 89% kiểu design.
- **Thanh điểm danh 3 phân đoạn** "đã điểm danh / vắng / chưa" thay vì 3 màu present/late/absent của
  design: `sessionAttendanceTally` ưu tiên phân loại theo `attendance` (`present`/`late` → đã điểm danh,
  `excused_shift`/`unexcused`/`excused` → phân đoạn đỏ vắng, dù `unexcused` trừ buổi như `lesson.status = "completed"`) rồi mới fallback theo `OccurrenceStatus` cho dữ liệu cũ; từ `#948`, từng hàng điểm danh hỗ trợ đủ 5 trạng thái (**Có mặt**, **Đi muộn**, **Vắng dời buổi** `X/3`, **Vắng không bù**, **Bảo lưu buổi**).
- **Header giữ kicker `loại · lịch · hình thức`, không có `lead`**: học phí chuyển hiển thị ở tab
  Học viên (design đặt học phí trong bảng Students; app cần thấy phí cả khi chưa có học viên).
- **Nút hành động chính trên header lớp (`Sắp xếp buổi` / `+ Thêm buổi học`)**: khi lớp đã gắn bản sao
  giáo trình (`sy` tồn tại) thì hiển thị **"Sắp xếp buổi"** mở modal Quản lý buổi (#221); khi lớp chưa gắn
  giáo trình và đang ở chế độ thủ công hoặc chưa phát sinh dòng `lesson` thật (`isManual || lessons.length === 0`)
  thì hiển thị **"+ Thêm buổi học"** mở modal thêm buổi thủ công (#649); khi lớp `auto` đã có dòng `lesson`
  thật nhưng không gắn giáo trình thì ẩn cả hai nút để tránh dẫn vào thao tác `409`, đồng thời gỡ bỏ nhánh
  empty state cũ của #521 trong `ClassSessionsManageModal` (#670).
- **Nhãn nút nói đúng việc sẽ làm, giữ tiếng Việt**: "Dời, sửa hoặc hủy buổi" (Edit session), "Chấm bài"
  (Grade), "Điểm danh" / "Sửa điểm danh" / "Xem điểm danh" (Take/Edit/View attendance). Nút điểm danh chỉ có
  ở buổi **đã qua ngày hoặc đã học** — design hiển thị trên mọi card, nhưng buổi tương lai mở modal chỉ được
  view rỗng nên không đặt affordance thừa.
- **Bỏ cột "Attendance" bảng Học viên; "Current band" hiển thị "Band mục tiêu"**: chuyên cần không có
  data tin được (chốt red-team); `Student` chỉ có `targetBand` — dùng nhãn "Band mục tiêu" thay vì bịa
  band hiện tại. Bảng giữ 5 cột: Học viên / Đăng ký / Band mục tiêu / Học phí / Thao tác.
- **Không có thanh kỹ năng Flashcard/Quiz theo học viên** trong danh sách bài đã giao: server chưa
  trả dữ liệu per-skill; mở ra chỉ hiển thị trạng thái nộp + chấm.
- **Không dựng filler roster** (học viên tên giả trong design) — app chỉ hiển thị học viên thật.
- **Giữ tab Từ vựng + Ghi chú** thêm ngoài 3 tab design: tính năng thật, không có chỗ khác trong
  design để đặt; tab Giáo trình thay "Syllabus".
- **Không tách `SyllabusTree` dùng chung** (design nhúng cây ở tab Syllabus): theo #221, cây giáo trình
  nằm trong modal Quản lý buổi, sửa nội dung không nằm ở trang lớp; tab Giáo trình chỉ còn card
  gán/gỡ template.
- **Danh sách buổi không cắt mất buổi nào**: chia nhóm "Hôm nay", "Cần điểm danh", "Sắp tới", "Đã qua"
  (buổi mới qua ở trên). "Hôm nay" và "Cần điểm danh" luôn hiện đủ; "Sắp tới" mở sẵn 3 buổi, "Đã qua" mở sẵn
  6 buổi, phần còn lại mở bằng nút ghi rõ số buổi. Số trong tiêu đề nhóm luôn là tổng thật.
- **Nhãn tab đầu tiên Việt hóa thành "Buổi học & luyện tập" và ngày mở lớp định dạng `Từ dd/mm/yyyy` (#520)**: đồng nhất tiếng Việt cho dải 5 tab của trang chi tiết lớp (giữ nguyên `id: "sessions-practice"` trên URL) và format `cls.startDate` qua `fmtDue` trên thẻ stat học viên.
- **Tab "Buổi học & luyện tập" theo kiểu danh sách + chi tiết (`ClassSessionsSection`)**: hàng
  `li[data-testid="session-row"]` chỉ để chọn buổi, không chứa nút thao tác; mọi thao tác và bài giao của buổi
  nằm trong `article[data-testid="session-detail"]`, chia mục theo việc ("Điểm danh", "Dạy buổi này", "Gửi cho
  học viên", "Bài giao của buổi"). Lý do: khi mỗi hàng tự mang 4–7 nút giống nhau, giáo viên dễ bấm nhầm buổi.
  Dưới `lg` danh sách và chi tiết thay chỗ nhau, có nút "Danh sách buổi" để quay lại và focus đi theo. Công cụ
  cho cả lớp để dưới danh sách, tách khỏi thao tác của một buổi. Trang giáo viên không hiển thị text
  `Tài liệu:` / `Mục tiêu:` lấy từ giáo trình (#1158).
- **Hai cách xem cùng dữ liệu**: "Theo buổi" (mặc định), "Tất cả bài giao" (`?tab=assignments`) và "Self Study
  Plan" (`?tab=study-pack`). Dải "Việc cần làm" phía trên chỉ hiện khi còn buổi chưa điểm danh, bài chờ chấm
  hoặc bài hết hạn còn thiếu người nộp; mỗi nút dẫn thẳng tới đúng chỗ xử lý.
- **Danh sách bài đã giao (`ClassAssignmentsTab`)**: nhóm theo buổi, bài "Chưa gắn với buổi nào" đứng đầu; lọc
  bằng "Tất cả" / "Cần chấm" / "Còn thiếu bài nộp" / "Đang mở". Bài có từ 4 học viên trở lên chỉ mở sẵn người
  đang chờ chấm, còn lại sau nút "Xem tất cả N học viên". Đổi hạn nộp và thu hồi nằm trong menu của từng bài để
  không lẫn với "Chấm bài". Tiêu đề và tên học viên `break-words`, không `truncate` (#1196).
- **Hạn nộp mặc định theo buổi (`AssignClassPromptModal`)**: bài gắn buổi có hạn 23:59 ngày hôm sau của buổi
  đó và đổi theo khi chọn buổi khác, cho tới khi giáo viên tự chọn hạn. Không gắn buổi, hoặc ngày đó đã qua,
  thì hạn là 23:59 hôm nay.

## Lệch có chủ đích so với design v2 — danh sách lớp teacher (`/classes`, #1117)

- **Gỡ cụm `classMeta(c)` (`Band · Kỹ năng · Hình thức`) trên thẻ lớp học giáo viên:** góc phải trên thẻ lớp ở `/classes` không còn hiển thị `Band · Kỹ năng · Hình thức`, chỉ giữ `STT · Loại lớp` (`01 · IELTS`, `02 · Giao tiếp`) để tránh rối thông tin; các chip lọc (`Trực tuyến`, `Trực tiếp`, `Đang học`, `Tạm dừng`) giữ nguyên theo `c.mode`/`c.status`, và `classMeta(c)` vẫn giữ ở danh sách/chi tiết học viên (`/students`, `/students/$studentId`).

## Lệch có chủ đích so với design v2 — trang soạn đề admin (Quiz Builder) (#424)

Nguồn đối chiếu: bố cục soạn đề Selfomy (quiz builder hai cột). Các lệch dưới đây là quyết định
có chủ đích theo token hệ có sẵn, không phải sót quét:

- **Phân cấp part → nhóm → câu bằng thụt lề + kiểu badge** (`Nhóm câu 1`, `Câu 4`, viền thẻ
  lồng nhau) thay vì tông tím/xanh dương/xanh lá riêng của Selfomy: hệ thống chỉ có một primary;
  không đưa màu thương hiệu nước ngoài vào token.
- **Badge đếm trên tab là `aria-hidden`** — accessible name của tab chỉ là nhãn ("Câu hỏi"),
  không kèm số; giữ voice control và e2e `name` exact ổn định (khớp quy tắc Don't về badge đếm).
- **Chip trạng thái câu thu gọn dùng `--success`/`--warn`** ("Có đáp án" / "Thiếu đáp án",
  chấm màu `bg-success`/`bg-warn`) — tái dùng cặp trạng thái thường có sẵn, đỏ vẫn chỉ dành cho
  hành động phá hủy.

## Xem trước bài tập của giáo viên (#1419)

- **Một khung làm bài:** màn làm bài của học viên và bản xem trước cùng render `QuizTakeLayout` (`packages/ui/src/components/quiz/quiz-take-layout.tsx`) với header `QuizRuntimeHeaderBar`. Đổi giao diện làm bài thì đổi ở đây, không vẽ lại ở `apps/web`.
- **Một nguồn nội dung:** `buildStudentQuizContent` (`packages/api`) dựng đề không kèm đáp án cho cả route của học viên và `student-preview.ts` của giáo viên.
- **Phần của giáo viên:** `StudentTakePreview` phủ toàn màn hình; chỉ có một thanh mỏng phía trên với nút quay lại và dòng «Bản xem trước — bài làm không được lưu.». Bài làm chỉ nằm trong bộ nhớ.
- **Bộ đề (#1486):** «Xem trước» ở trang soạn bộ đề mở chính `StudentTakePreview` cho từng phần (`test-take-preview.tsx`), ngay trong trang để nội dung chưa lưu không mất. Dải nút chuyển phần nằm trên thanh của giáo viên, một hàng và cuộn ngang khi nhiều phần; phần chưa có đề hiện nút mờ. Mỗi phần đánh số từ câu 1 vì học viên làm và nộp riêng từng phần. Bài làm thử của từng phần còn nguyên tới khi đóng.
- **Chỗ hẹp:** panel ngân hàng và hộp giao bài dùng `PromptStudentPaper` (chính `QuizPaper`), kèm lối mở bản xem trước toàn màn hình.
- **Khác học viên có chủ đích:** ô tra từ báo «Bản xem trước không tra từ.», bấm ghi âm ở bài shadowing chỉ hiện thông báo, đề không tự chấm không nộp được, không có dòng hạn nộp.

## Phiên âm và từ bấm được ở bài shadowing (#1434)

- **Cặp từ–phiên âm:** `ShadowingSentenceWords` đặt phiên âm ngay dưới từ trong cùng một khối, nên câu dài xuống dòng theo cặp. Màu đúng/sai và viền từ đang đọc chỉ nằm trên chữ, không phủ xuống phiên âm.
- **Phiên âm là phần phụ:** chữ nhỏ `text-muted-foreground`, `aria-hidden`, không bôi chọn được. Trình đọc màn hình chỉ đọc câu.
- **Từ là nút, không đổi kiểu chữ:** không gạch chân, chỉ có nền khi rê chuột và viền focus. Rộng tối thiểu 24px để bấm được từ `I`, `a`.
- **Focus khi đóng từ điển:** đóng bằng Esc hoặc nút X thì về nút từ nếu mở bằng bàn phím, về khung bài nếu mở bằng chuột (để `Space` vẫn là «Nghe mẫu»). Bấm ra ngoài thì focus thuộc về chỗ vừa bấm.
- **Hai công tắc «IPA»:** một cho câu đang luyện (mặc định bật), một cho danh sách câu (mặc định tắt), cùng kiểu với nút «Bản dịch» (`shadowingToggleClassName`). Bật hay tắt ở danh sách giữ nguyên vị trí câu đang luyện (`useSentenceListScroll`).
- **Bản «Làm thử»:** popover vẫn mở và có phiên âm, phần nghĩa báo «Bản xem trước không tra từ.».

## Ba mức chấm từng từ ở bài shadowing (#1435)

- **Một nguồn kiểu:** `SHADOWING_VERDICT_CLASS` (`packages/ui/src/components/quiz/shadowing-verdicts.tsx`) dùng chung cho màn học viên và màn chấm của giáo viên. Đúng dùng `verdict-correct`, gần đúng dùng `warn`, chưa đúng dùng `verdict-wrong`.
- **Không chỉ dựa vào màu:** gần đúng gạch chân nét đứt, chưa đúng gạch chân nét liền, và trình đọc màn hình nghe thêm «(gần đúng)» hoặc «(chưa đúng)».
- **Chú giải chỉ hiện mức đang có**, rồi tới danh sách từ gần đúng với hai phiên âm và lý do lệch.
- **Không nói quá:** điểm dựa trên chữ nhận diện được. Chữ trên giao diện không được nói là máy phân tích âm thanh hay ngữ điệu.
- **Tải bộ nhận diện:** lời mời nằm trong thẻ luyện, không chặn nút tự đánh giá; luôn ghi dung lượng và có nút «Hủy» khi đang chạy.

## Chế độ xem video và ẩn transcript ở bài shadowing (#1438)

- **Một trình phát cho cả ba tab:** `ShadowingVideoPanel` giữ nguyên chỗ trong cây React, bố cục chỉ đổi bằng class. Dời nó sang nhánh khác là iframe tải lại.
- **Khung bọc video là `flex`, không phải `grid`, ở màn hẹp:** video bám dính cần khung cha cao hơn nó, còn ô lưới chỉ cao bằng video. Từ 760px ở tab «Xem» mới thành lưới hai cột.
- **Tab «Xem» đi theo video:** câu hiện tại tính từ vị trí đang phát (`useShadowingWatch`) và chỉ đổi khi video thật sự phát. Khoảng lặng giữ câu vừa nói. Câu không có mốc bị khóa ở tab này.
- **Bấm tab thì phát, lướt qua bằng mũi tên thì không.** Bấm chuột vào tab hay câu thì focus về khung bài, để `Space` là phát/dừng. Luôn có nút «Phát video» cho người chỉ dùng bàn phím.
- **Dùng chung phím tắt với «Luyện từng câu»** (`SHADOWING_ACTIONS`), trừ ghi âm và nghe lại bản ghi. «Xem» luôn vào ở 1×; rời đi thì trở lại tốc độ học viên đã chọn.
- **Phụ đề không có `aria-live`:** trình đọc màn hình sẽ nói đè lên tiếng của video.
- **Ẩn transcript là gỡ khỏi trang**, không giấu bằng CSS, ở mọi chỗ có lời thoại: danh sách, phụ đề, khung toàn bài, «Câu cần luyện thêm». Thêm chỗ nào hiện lời thoại thì phải theo công tắc này. Phụ đề của chính YouTube cũng bị tắt theo (`setCaptionsOff`), vì YouTube có thể tự bật nó; người học vẫn bật lại được bằng nút CC.
- **Bề rộng video lớn có trần theo chiều cao màn hình:** 60dvh ở «Luyện» để còn thấy thẻ luyện, `100dvh - 19rem` ở «Xem» để còn thấy nút phát.

## Tốc độ, tự động dừng và phím tắt ở bài shadowing (#1437)

- **Thanh điều khiển:** tốc độ là `<select>` tám mức để không chiếm một hàng nút; số lượt lặp vẫn là nút. «Tự động dừng» dùng `shadowingToggleClassName` và chỉ hiện khi bài còn video hoặc MP3 có mốc.
- **Phát liền mạch:** tắt «Tự động dừng» thì lặp đủ số lượt rồi mới sang câu. Hai câu cách nhau không quá 2 giây nghe thì tiếng chạy thẳng, xa hơn thì tua. Bài không tự sang câu khi học viên đang gõ dở, đang chờ tự chấm hoặc có hộp thoại mở.
- **Focus trong phần luyện:** bấm nút hay câu trong danh sách bằng chuột, hoặc đổi tốc độ bằng chuột, thì focus về khung bài để `Space` không bấm lại đúng nút đó. Đi bằng bàn phím thì giữ nguyên focus, `Esc` đưa về khung bài. Mở ô gõ thì focus vào thẳng ô.
- **Bảng «Phím tắt»:** mở là dừng phát. `Esc` khi đang chờ phím thì hủy lần đổi, `Esc` lần nữa thì đóng; đóng xong focus về khung bài. Phím trùng bị từ chối kèm tên việc đang giữ phím đó.
- **Nhãn phím trên trang** đọc từ cài đặt của học viên (`ShortcutKey`), không viết cứng.

## Lệch có chủ đích so với design mẫu — trang ngân hàng bài tập (/teacher/assignments) (#1043)

Nguồn đối chiếu: [open-design/assignments.html](open-design/assignments.html). Các điểm dưới đây là quyết định có chủ đích theo dữ liệu thật và hợp đồng giao diện của hệ thống:

- **Khung ứng dụng & token ngữ nghĩa Light/Dark:** Giữ nguyên `AppShell` (`sidebar-07`, `max-w-7xl`), topbar, ⌘K và bảng màu neutral trong `packages/ui/src/styles/globals.css` (không chỉnh sidebar/topbar, không hard-code hex; quick-action trên hàng dùng `hover:bg-foreground/10` để nổi trên nền hàng đang chọn `bg-muted`).
- **Tỷ lệ cột & ngưỡng tách panel (`1360px`):** Inner container `1440px` của `AppShell` rộng `1110px`, nên panel xem trước giữ `w-[360px] 2xl:w-[392px]` và bảng `@container` dùng `minmax(0,1fr) 128px 48px 136px 80px` để tiêu đề không bị ép vỡ chữ. Ở `< 1360px`, panel mở thành slide-over drawer (`role="dialog"`, `aria-modal="true"`) có focus trap `Tab` và trả focus về hàng kích hoạt khi đóng hoặc xóa nháp.
- **Tách `Band` khỏi tờ đề học viên (`#847`):** `Band` hiển thị ở bảng ngân hàng, metadata mobile, bộ sắp xếp và `.preview-head` (chrome giáo viên), nhưng bị loại khỏi `PromptStudentPaper` (tab `Đề phía học viên`) cùng toàn bộ đáp án bí mật/transcript.
- **Bộ lọc & nhãn trạng thái theo dữ liệu thật (`#979`):** Đổi nhãn `"Đã dùng N lớp"` sang `"Đã giao N lớp"` đếm theo `classId` duy nhất (`status = 'draft'` luôn ưu tiên hiển thị `Bản nháp`); tab `Lịch sử giao` đọc từ `data.classAssignments` (tổng hợp `Đã nộp x/y`, trạng thái hạn theo giờ VN), không dựng dữ liệu chi tiết từng học viên hay thời lượng audio giả; dải kỹ năng dùng `<fieldset aria-label="Kỹ năng">` và badge đếm `aria-hidden="true"`.
- **Modal `<Modal>` thay `<dialog>` & xóa nháp nguyên tử (`#983`):** Modal `Giao đề cho lớp` dùng `@/components/ui/modal` (`z-100`) thay `<dialog>.showModal()` để calendar popover của `DatePickerInput` (`z-[110]`) không bị Top Layer che; `Xóa nháp` dùng hộp thoại xác nhận gọi `DELETE /api/assignments/prompts/:id` (chỉ xóa nháp chưa tham chiếu, không làm nút Hoàn tác giả phía client) và nút `Xem trước` giữ cho cả `ready` lẫn `draft`.
- **Gộp bài cùng bài đọc (`#1446`):** nút `Gộp bài` nằm cạnh `Nhân bản` trong panel xem trước, chỉ hiện với bài Reading có bài đọc và câu hỏi. Hộp thoại `MergePromptsModal` (`size="lg"`, `scrollableBody`) liệt kê bài cùng bài đọc; bài đã chọn đứng trên kèm khoảng câu sau khi gộp và hai nút dời lên/xuống giữ focus. Bài không gộp được vẫn hiện, ô chọn bị khóa kèm lý do. Bản xem trước dùng `PromptStudentPaper`.
- **Phạm vi ngân hàng đề:** Mục `"Đề thi nhiều phần"` trong menu tạo dẫn sang `/assignments/tests/new`, không trộn danh sách `assignmentTests` vào bảng `/assignments`.

## Trang Từ vựng học viên (`/practice/vocabulary`) (#1042)

Nguồn đối chiếu: `open-design/vocabulary.html`. Các quy ước triển khai thật và lệch có chủ đích:

- **Bố cục 5 khối theo dòng ưu tiên học SRS**: (1) Khối **Hôm nay** kèm chuỗi ngày học 7 ngày theo giờ Việt Nam, (2) Khối **Trí nhớ của bạn** gồm 3 chỉ số + thanh stacked 5 cấp + 5 nút lọc `<fieldset>` tương tác, (3) Khối **Gợi ý cho bạn** (ẩn khi rỗng), (4) **Bộ từ đang học** với tìm kiếm URL `?q=` (debounce 300ms, `maxLength={200}`), bộ lọc segmented `?f=due|learning|done` (mặc định `all` bỏ khỏi URL) và lọc cấp trí nhớ `?lv=1..5` (`replace: true, resetScroll: false`), và (5) Banner **Thư viện từ vựng** (ẩn khi `librarySummary === null`).
- **Token cấp trí nhớ `--vocab-lv-1..5`** trong `packages/ui/src/styles/globals.css`: thang xám đơn điệu Light (`oklch(0.76 -> 0.145 0 0)`) và đảo chiều trên `.dark` (`oklch(0.42 -> 0.985 0 0)`) với `@theme inline` `--color-vocab-lv-1..5`; ô màu legend kèm `ring-1 ring-input ring-inset`.
- **5 trạng thái Hero trong `VocabTodayHero`**: `no-decks`, `due` (`border-[1.5px] border-foreground`), `new-only`, `caught-up` (nhúng `VocabCountdown` `variant="inline"` với `onExpired` bắn 1 lần mỗi `nextDueAt`), và `empty-decks`. `vocab-overview-new-count` chỉ render tối đa 1 lần trong DOM; `vocab-overview-streak` tách riêng chuỗi `"{streak} ngày"` khỏi `"liên tiếp"`.
- **Card bộ từ (`VocabDeckCard`)**: dùng stretched-link `<Link>` ở tiêu đề để click cả card mở chi tiết deck mà vẫn giữ CTA phụ `relative z-10` điều hướng trực tiếp sang SRS session; focus ring đặt qua `focus-visible:after:shadow-[var(--focus-ring)]` tránh double ring. Chip cảnh báo/hoàn tất dùng `bg-warn-soft`/`bg-success-soft` với `text-foreground` (chỉ icon dùng `text-warn`/`text-success`) bảo đảm contrast AA.
- **Lệch có chủ đích so với `open-design/vocabulary.html`**:
  - **Không làm modal flashcard giả lập 5 thẻ hay nút Undo giả sau Ẩn gợi ý**: mọi CTA "Bắt đầu ôn" / "Học từ mới" dẫn thẳng vào route SRS thật (`/practice/vocabulary/$deckId/session?mode=review|learn`); Dismiss gọi API thật kèm `toast.success`.
  - **Nhãn `"tỉ lệ nhớ"` là all-time**: giữ nguyên công thức tổng ôn trong server (`retention` toàn thời gian), không gán nhãn "30 ngày" gây hiểu nhầm.
  - **Giữ nguyên chuỗi khóa bởi E2E/unit test cũ**: mô tả ở `VocabCoursesCta` (`"Thư viện từ vựng · X khóa · Y bài"`) và nhánh `vocab-decks-empty` (`"Mở mục Khóa học từ vựng bên dưới"`).
  - **Đơn PR cho `.strict()` API contract**: `GET /api/student/vocab/overview` thêm `streakDays` và `levelDistribution` cùng factory `.catch(() => [...])`; `deploy.yml` deploy `server` trước `lms`, chấp nhận cửa sổ ~2 phút lúc chuyển bản trên staging/prod nếu client bundle mới chạy trước server mới (hoàn toàn không làm trắng trang nhờ `.catch` mặc định).
- **Thư mục read-only & chip lọc `?g=` (#1164):** Khi có ít nhất một thư mục đặt tên (`group:<id>` từ nhóm giáo viên hoặc `library:<courseId>` theo khóa thư viện), nhóm khối **Bộ từ đang học** thành các section đóng/mở được xếp theo thứ tự `dueCount > named > newCount > vi` (thư mục có từ đến hạn nổi trên & mở mặc định; cụm `"Chưa phân nhóm"` đặt cuối) cùng thanh chip `<fieldset data-testid="vocab-folder-filter">` đồng bộ URL `?g=` (fallback `null` khi stale `?g=`) và nút `Thu gọn tất cả`/`Mở rộng tất cả`. Header thư mục giữ `<h3>` và card chuyển sang `headingAs="h4"`, bảo toàn duy nhất **1** `[aria-live="polite"]`, và giữ nguyên lưới phẳng `h3` khi chưa có nhóm/khóa. Thẻ **Gợi ý cho bạn** gắn thêm pill tên nhóm giáo viên khi có `groupName`.
- **Trang chi tiết nhóm từ vựng (`/practice/vocabulary/groups/$groupId`, `#1170`):** Trên `/practice/vocabulary`, mỗi thư mục có tên gắn thêm link `"Xem chi tiết"` đặt làm sibling bên ngoài `<h3>` và `<button>` (dẫn tới `/practice/vocabulary/groups/$groupId` cho `vocab_group`, hoặc `/practice/vocabulary/courses/$courseId` khi `courseId` hợp lệ). Trang chi tiết nhóm giữ 1 vùng `aria-live="polite"`, thanh tiến độ tổng hợp, CTA học/ôn nhanh, lọc `?q=&f=` (debounce 300ms + nút reset khi trống), và truyền `?group=` xuyên suốt `$deckId` ↔ `$deckId/session` với độ ưu tiên quay lại `course > group > overview`; nhóm rỗng, thiếu quyền hoặc chỉ gồm `source === "library"` dùng chung trạng thái `vocab-group-not-found` anti-oracle.

## Panel chấm bài kiểm tra đầu vào (giáo viên) (#1081)

Nguồn đối chiếu: [open-design/placement-panel-preview.html](open-design/placement-panel-preview.html). Component `apps/web/src/components/leads/placement-submission-panel.tsx` (cùng `placement-overview-section.tsx`, `placement-grading-fields.tsx`, `placement-grading-action-bar.tsx`), render ở modal chi tiết lead `/leads` và thẻ "Bài kiểm tra đầu vào" trên `/students/$studentId`. Các quy ước triển khai thật:

- **Vỏ panel là query container:** root `@container rounded-xl border bg-card shadow-sm p-4 min-[480px]:p-6`; mọi breakpoint bên trong dùng container query theo content-box của panel (tile 2→3→6 cột ở `@lg`/`@3xl`; lưới Writing/Speaking 2 cột ở `@3xl`; hero và form "Kết quả & xếp lớp" 2 cột ở `@3xl`) vì cùng một component nằm trong modal `max-w-4xl` (≈796px) ở `/leads` và trang chi tiết học viên `/students/:id` (≈1010px). Padding vỏ theo viewport như thiết kế — biến thể container đặt ngay trên phần tử `@container` không bao giờ khớp.
- **Tổng quan kết quả:** 6 tile lấy số từ server (`objective.*.pct`) và `computePlacementFinal` (`writingPct`/`speakingPct`/`averagePct`), không tự tính lại; dòng "Trung bình 3 phần tự chấm" dùng `objective.averagePct`, tile CEFR "Tổng x%" dùng `previewFinal.averagePct`. Chip lọc đáp án tái dùng `ChipFilter` (badge đếm `aria-hidden`, `aria-pressed`); verdict ✓/✗ dùng `text-verdict-correct|wrong` kèm icon; `thead` sticky trong bảng cuộn `max-h-80`.
- **Rubric IELTS:** card tiêu chí `border-l-4 border-l-class-*` + `bg-muted/50`, card điểm tổng `border-primary/30 bg-muted`; header "Tiêu chí IELTS · Đã nhập n/4"; badge band của khối kỹ năng `border-primary bg-primary` khi có điểm. Nhận xét từng tiêu chí thu gọn sau nút "＋ Thêm nhận xét" (`aria-expanded`/`aria-controls`): tự mở khi có nội dung đã lưu; chỉ đóng sau khi blur còn rỗng **và** cú click/phím đang dở kết thúc (tránh nhảy layout giữa mousedown–mouseup); re-hydrate sau khi lưu đưa rubric về trạng thái canonical.
- **Thanh hành động sticky** (`sticky bottom-2`) với checklist tiến độ (Writing n/4 · Speaking n/4 | "Không tính" · Khóa học · chấm "Có thay đổi chưa lưu", `aria-live="polite"`); root panel mang `**:scroll-mb-80` để control vừa focus không bị thanh che khi trình duyệt cuộn — thanh cao ≈70px ở 1440px, ≈190px ở 375px, ≈216px ở 320px (checklist và 2 nút xếp chồng), cộng 32px padding overlay modal + 8px `bottom-2` thì 320px viewport cần đúng 256px, nên lấy 20rem để còn dư. Nút lưu gắn `aria-describedby` với ghi chú lý do khi bị khoá; root panel là `<section aria-label="Bài kiểm tra đầu vào">` (role region ngầm định, thay `div role="region"` của design mẫu cho biome `useSemanticElements`). Ghi chú sàn/dirty dùng `border-warn/60 bg-warn-soft text-foreground` (thế cho `amber-500/*`).

**Lệch có chủ đích so với `placement-panel-preview.html`:**

- **Player Speaking native:** giữ `<audio controls>`/`<video controls>` (E2E `profile-placement-test.spec.ts` ghim `<audio>` hiển thị + `src` blob) bọc trong khung `.player`; không dựng nút play + thanh tiến trình tùy chỉnh (bản preview không phát âm thanh thật; nhánh video vẫn cần native).
- **Vạch 0–9 của `BandSlider`** và **chú giải lỗi theo kiểu nét** (`PlacementErrorLegend`: gạch sóng/chấm/đứt/đôi) được giữ thay cho slider trơn + chấm màu của thiết kế — không phụ thuộc màu.
- **Ngưỡng 2 cột Writing/Speaking `@3xl` 48rem** (cột phải `20rem`, nâng `24rem` từ `@4xl`) thay vì 56rem: content-box panel trong modal `/leads` chỉ ≈796px nên 56rem không bao giờ đạt.
- **Chip lọc** hiển thị `Tất cả 3` (badge đếm của `ChipFilter`) thay vì `Tất cả (3)`.
- **Thanh sticky chỉ bám trong phạm vi panel:** modal `/leads` còn các trường Trạng thái/Ghi chú phía sau panel — khi cuộn qua phần đó thanh trượt theo; control đã nằm trong scrollport nhưng dưới thanh (trình duyệt không cuộn) vẫn bị che — khắc phục tận gốc cần `scroll-padding` trên container cuộn của host (ngoài phạm vi).
- **Nhãn nhận xét giáo viên** hiển thị "Nhận xét của Cô Mỹ gửi học viên" theo thiết kế nhưng giữ `aria-label="Nhận xét bài kiểm tra đầu vào"` (unit test/E2E ghim) — Label-in-name chưa khớp là nợ a11y có sẵn từ trước.
- **Chuỗi giữ nguyên theo hợp đồng test:** `save-placement-grade-hint`, chữ nút "Chốt kết quả & gửi học viên"/"Cập nhật kết quả đã chốt", `placement-score-summary` ("Writing Band 6.5/9 · Speaking — · Tổng … · CEFR …").

## Lịch dạy, điểm danh 5 trạng thái & tab Buổi học (#948)

- **View Ngày (`/schedule`):** Gom ca học thành 3 khung giờ (**Sáng** trước 12:00, **Trưa / Chiều** 12:00–17:59, **Tối** từ 18:00; `schedule-day-period-morning|afternoon|evening`) kèm số lượng ca, loại lớp, hình thức, sĩ số HV, trạng thái Zoom và badge trạng thái buổi (kể cả `"Đã điểm danh (có vắng)"` cho ca nhóm trộn vắng; ca legacy giữ badge tổng hợp thay vì `"Đang điểm danh"`).
- **View Tuần (`/schedule`):** Thu gọn chiều cao ô ngày trống (`min-h-[120px] max-app:min-h-0`), hiển thị số ca ở header ngày (`aria-hidden="true"`) và chữ `"Trống"` cho cột không có lịch.
- **Điểm danh 5 trạng thái (`/attendance`, tab Buổi học, `ClassSessionModal`):** Nhóm radiogroup thống nhất 5 lựa chọn `present` (**Có mặt**), `late` (**Đi muộn**), `excused_shift` (**Vắng dời buổi**, badge đếm `(used/3)` mang `aria-hidden="true"`, khóa khi đạt `3/3`), `unexcused` (**Vắng không bù**), `excused` (**Bảo lưu buổi**, không trừ hạn mức, không sinh buổi bù); cổng học viên sync nhãn chi tiết (`Vắng dời buổi · Bù dd/MM`, `Bảo lưu buổi`, `Vắng không bù`, `Buổi bù (từ dd/MM)`) và tuyệt đối không lộ `attendanceNote`.
- **Tab Buổi học lớp (`ClassSessionsSection`):** Đổi nhãn nút tạo link hàng loạt thành **"Tạo link Zoom tự động (N)"** (loại trừ buổi `cancelled`, `holiday`, dời lễ, và buổi toàn bộ học viên `excused_shift`) và nút thêm ngoài lịch thành **"+ Thêm buổi thủ công"** kèm dòng giải thích phân biệt vai trò 2 nút.

## Trang Từ vựng — Tab Tiến độ (giáo viên) (#1122)

Nguồn đối chiếu: [open-design/vocab-progress-preview.html](open-design/vocab-progress-preview.html). Route `apps/web/src/routes/_auth/vocab/index.tsx` cùng cụm component `apps/web/src/components/vocab/vocab-progress-*.tsx`, helper thuần `vocab-progress-helpers.ts`, và repo `apps/web/src/lib/repos/vocab-progress.ts`. Các quy ước triển khai thật:

- **Token CSS mới (`packages/ui/src/styles/globals.css`):** Khai báo `--vocab-mastery-new`, `--vocab-mastery-1..5` (thang emerald Light/Dark nghịch đảo đạt chuẩn contrast WCAG AA+) và `--vocab-chart-total` cho biểu đồ hoạt động tổng; giữ nguyên `--vocab-lv-1..5` đang dùng ở cổng học viên.
- **Lệch có chủ đích so với `vocab-progress-preview.html`:**
  - **Giữ 2 tab hiện có** (`Bộ từ vựng` | `Tiến độ`), không dựng tab `"Thư viện"` thứ 3 (thư viện vẫn mở từ modal trên tab Bộ từ vựng).
  - **Bổ sung phạm vi `"Chưa xếp lớp"` (`scope=unassigned`):** Khi org có học viên ngoài lớp hoặc được gợi ý riêng, dropdown `Lớp` bổ sung lựa chọn `"Chưa xếp lớp"` kèm nhánh copy rỗng phù hợp.
  - **Biểu đồ cột HTML/CSS responsive (`ActivityBarChart`):** Dùng `min-w-7` cho trục Y/spacer và tự ẩn bớt nhãn trục X trên mobile hoặc khoảng `30 ngày` (nhãn cuối `"Hôm nay"` neo `right-0`) để không tràn ngang ở viewport `320×568` hay `375×812`.
  - **Badge trạng thái giữ chữ `text-foreground` + chấm màu đậm:** Tránh dùng chữ nhạt/màu warn trực tiếp trên nền tint làm tụt tương phản ở Light và Dark mode.
  - **Đồng bộ số liệu toàn thời gian & sắp xếp 7 ngày:** `streak` (chuỗi ngày học theo giờ VN tính tới hôm nay/hôm qua) và `lastActivityAt` query toàn thời gian (không bị cắt bởi cửa sổ 30 ngày); mỗi bộ từ hiển thị `deck.className`; cột `"Hoạt động 7 ngày"` luôn sắp xếp theo 7 ngày gần nhất kể cả khi đang bật bộ lọc `30 ngày`.
  - **Điều khiển, a11y & layout responsive:** Bổ sung bộ chọn sắp xếp `<Select>` gọn trên mobile (`< 768px`), giữ `role="dialog"` cho slide-over sheet kèm focus trap an toàn trên jsdom và guard `pointerdown` trên backdrop, thu gọn `aria-live="polite"` thành một dòng đếm kết quả `sr-only` (tránh đọc lặp cả bảng khi gõ), và gắn `grid-cols-1 min-w-0` ở danh sách `"Cần chú ý"` để chống tràn ngang.

## Speaking Word Bank (`SpeakingWordBankCard` & `SpeakingWordBankEditor`) (#1140)

- **Thẻ danh sách chunks (`SpeakingWordBankCard`):** Hiển thị trong bài Speaking ở `QuizPaper`, `PromptStudentPaper` và màn chấm bài `SubmissionView`.
- **Token màu & tương phản WCAG AA / 1.4.11 (Light & Dark):** Khung card dùng full-strength `border-reading-highlight-border bg-warn-soft`, từng chip dùng `border-reading-highlight-border bg-reading-highlight`. Header `subtitle` và badge đếm `N cụm` (`aria-hidden="true"`) dùng `text-muted-foreground dark:text-foreground/80` để bảo đảm độ tương phản ≥ 4.5:1 trên nền tối.
- **Nhấn cụm chính vs chỗ điền (`tokenizeSpeakingChunk`):** Cụm chính dùng `font-semibold text-foreground`; phần chỗ điền (`…`, `+ noun`, `sb`, `sth`, `s.b.`, `s.th.`, `[…]`, `<…>`, `____`, `V-ing`/`N/V-ing`) dùng `font-normal italic text-muted-foreground dark:text-foreground/80`.
- **Tách dữ liệu giáo viên:** `parseSpeakingGuidance` tự động tách block Word Bank legacy (`>= 2` cụm) khi `wordBank` cấu trúc trống và ẩn dòng `Answer key:` / `Đáp án:` / `Đáp án gợi ý:` / `Hướng dẫn chấm:` / `Teacher's note:` khỏi các màn học viên (`hideTeacherAnswerKey: true`).

## Thư mục bộ từ vựng giáo viên (`VocabDeckList`) (#1164)

- **Gom nhóm 1 tầng tái dùng `vocab_group`:** Hiển thị các section thư mục đóng/mở (`Academic`… xếp theo `localeCompare("vi")`, cụm `"Chưa phân nhóm"` ở cuối; nhóm 0 bộ chỉ hiện trong dropdown lọc và modal quản lý nhóm) dùng chung cho cả `/vocab` và tab "Từ vựng" lớp học, kèm nút `Thu gọn tất cả`/`Mở rộng tất cả`.
- **Thao tác nhanh & tạo sẵn nhóm:** Thanh tiêu đề thư mục tách 2 tầng trên mobile hẹp (`flex-col sm:flex-row`, nhóm nút hành động `pl-6 sm:pl-0`) để tránh đè chữ ở `320px`/`375px`; nút **`+ Thêm bộ từ`** (`aria-label="Thêm bộ từ vào <tên>"`, tránh trùng vai trò nút `"Tạo bộ từ"` ở toolbar trên) cùng **`Đổi tên`** / **`Xoá`** mở modal điền sẵn `groupId` hoặc focus đúng dòng nhóm sau 2 `rAF`; hộp thoại **Import CSV** dùng `wasOpenRef` giữ nguyên file preview khi `vocabGroups` refetch nền.
- **Chọn nhiều, chuyển thư mục & xoá hàng loạt (`#1164`, `#1188`):** Checkbox từng bộ từ + tri-state checkbox ở đầu thư mục bật thanh hành động chọn hàng loạt (`vocab-bulk-action-bar`) → modal **"Chuyển vào thư mục"** (`POST /api/kernel/vocab/decks/move-group`) hoặc nút xoá hàng loạt (`variant="danger"`, nhãn ngữ cảnh **"Xoá khỏi lớp"** khi ở trang lớp / chi tiết nhóm theo lớp / chỉ chọn bộ từ lớp, **"Xoá bộ từ"** ở Ngân hàng từ vựng hoặc chọn hỗn hợp) → modal xác nhận có danh sách xem trước tối đa 5 bộ (`POST /api/kernel/vocab/decks/delete-bulk`, tối đa `50` bộ/lô với `{ skipRefresh: true }` và `refresh()` sau cùng hoặc khi lỗi giữa chừng/`404`/`outcome-unknown`, đồng thời bảo toàn bản gốc ở Ngân hàng riêng/Thư viện và `vocab_review_log`). Modal xoá lẻ (`deletingDeck`) đồng bộ cùng ngữ cảnh lớp và khoá nút khi đang xoá.
- **Trang chi tiết nhóm (`/vocab/groups/$groupId`) & sao chép link thư mục (`#1170`):** Thanh tiêu đề thư mục dùng `lg:flex-row`, gắn link `"Xem chi tiết"` (H1, sibling ngoài `<button>`) dẫn tới `/vocab/groups/$groupId` (hỗ trợ `?source=` hoặc `?classId=`, giữ `lockedGroupId` ẩn `"Quản lý nhóm"`/`"Thêm từ thư viện"` và hiển thị danh sách phẳng với chọn tất cả), đồng thời hiển thị nút `"Sao chép link"` (`buildStudentVocabGroupUrl`) có điều kiện **chỉ** khi nhóm có tên và chứa ít nhất 1 bộ từ gắn lớp (`hasClassId`) trong phạm vi lọc hiện tại (ẩn ở Ngân hàng riêng thuần và `"Chưa phân nhóm"`), dùng chung `useVocabCopyLink` (1 timer 2000ms + 1 `vocab-copy-live-status` `aria-live="polite"`). `ROUTE_CRUMBS` và route matchers ở `apps/web` + `apps/lms` đồng bộ tiền tố `"/vocab/groups/"`.
- **Gán nhóm từ vựng hai chiều cho lớp & preview thư mục học viên (`#1182`):** Ở `/vocab` và `/vocab/groups/$groupId`, nút `"Gán vào lớp"` mở `VocabAssignGroupToClassModal` (chọn nguồn nếu trùng tên giữa Ngân hàng riêng/lớp, chọn lớp đích loại trừ lớp nguồn, cảnh báo `border-warn/60 bg-warn-soft` và khóa chọn bộ từ đã có qua provenance chuẩn hóa `buildTargetVocabDeckProvenance`). Trong `VocabLibraryDialog` ở ngữ cảnh lớp, tab `"Bộ từ đã tạo"` (`VocabTeacherDecksTab`) mặc định chọn `"Ngân hàng riêng"` khi có bộ độc lập, gom thư mục đóng/mở được với tri-state checkbox ngoài `<button aria-expanded>`, còn thư viện hệ thống hỗ trợ `"Chọn cả khóa"` + checkbox `groupByCourse` (mặc định bật, tự chia lô khi vượt ngưỡng batch) và vô hiệu hóa bộ từ đã có/quá kích thước. Phía học viên (`/practice/vocabulary`), mỗi thư mục hiển thị tối đa `FOLDER_OVERVIEW_PREVIEW_LIMIT = 8` bộ từ khi chưa lọc kèm footer dẫn tới `/practice/vocabulary/groups/$groupId`, `/practice/vocabulary/courses/$courseId`, hoặc mở rộng tại chỗ.
- **Thứ tự sắp xếp bộ từ vựng giáo viên (`#1178`):** `compareTeacherVocabDecks` / `sortTeacherVocabDecks` (`vocab-deck-folders.ts`) đặt bộ độc lập (`classId` rỗng/null — Ngân hàng riêng / Kho chung) trước, sau đó đến các lớp theo tên tiếng Việt tự nhiên (`VI_NUMERIC_COLLATOR`, tie-break theo `classId` để hai lớp trùng tên không xen kẽ), và trong cùng lớp ủy quyền `compareVocabDecksByLesson` (`lessonNumber ASC NULLS LAST` → số buổi trích từ tiêu đề → tiêu đề tự nhiên → `deckId: deck.id`; Buổi 2 đứng trước Buổi 10, bộ không có buổi xếp cuối). Quy tắc này áp dụng đồng bộ trên `/vocab`, tab Từ vựng lớp học (`/classes/$classId`), `/vocab/groups/$groupId` (cả hub lẫn `?classId=`), bên trong từng thư mục (kể cả `"Chưa phân nhóm"`), `resolveGroupSourceBuckets` (`VocabAssignGroupToClassModal`) và tab `"Bộ từ đã tạo"` (cả phẳng lẫn nhóm); sửa `lessonNumber` cập nhật lại thứ tự DOM ngay lập tức mà không cần tải lại trang. Tab `"Tiến độ"` giữ nguyên `dueToday DESC`.

## Ngân hàng mẫu tin nhắn (`/templates`) & `TemplateComposerModal` (#1163)

- **Trang quản lý `/templates` (`TemplatesWorkspace`):** Bố cục 2 cột tìm kiếm + `ChipFilter` (`Tất cả`, `Gửi học phí`, `Xin feedback`, `Gửi bài học daily`) với URL sync `?category=&q=` (debounce 300ms, `replace: true`, badge đếm `aria-hidden="true"`), lưới card 1→2→3 cột chuẩn neutral token và thanh chip biến `{{key}}` chèn trực tiếp tại vị trí con trỏ trong `TemplateEditorModal` (tái dùng `Textarea` hỗ trợ React 19 `ref`).
- **Hộp thoại soạn tin ngữ cảnh (`TemplateComposerModal`):** Chỉ mount và fetch `/api/message-templates` khi `open === true` (0 request thừa ở màn nguồn và tái dùng `prefetchedPayment`/`prefetchedPayLink` trên `/tuition/$invoiceId` để không nhân đôi polling); item mẫu đang chọn dùng `border-primary bg-muted text-foreground ring-1 ring-primary`; cảnh báo biến còn thiếu dùng `border-warn/60 bg-warn-soft text-foreground`; preview cho phép sửa trực tiếp trước khi copy 1-click kèm nút reset `"Đặt lại theo mẫu"` và link `Mở Zalo` khi học viên có SĐT/Zalo hợp lệ.
- **Ba điểm mở nhanh & ẩn quyền tài chính TOS-17:** Nút `"Soạn tin học phí"` ở `/tuition/$invoiceId` (hiển thị cả khi hóa đơn đã `paid`), nút `"Soạn tin"` trong action bar của `ClassSessionsSection` (cùng điều kiện `showCopyLink`, ẩn trên buổi hủy/nghỉ lễ/dời buổi và gửi lời chào `"các bạn"` cho buổi nhóm), và `"Soạn tin mẫu"` ở `/students/$studentId` (luôn bật cả khi chưa có SĐT); với `canAccessFinance === false` (`class_teacher` / `ta`), nhóm `Gửi học phí` và ô chọn hóa đơn bị ẩn đồng bộ ở cả client lẫn server.

## Trang Nhật ký cập nhật giáo viên (`/teacher/changelog`) (#1165)

- **Nguồn dữ liệu & cô lập chunk:** Vite virtual module `virtual:changelog-raw` (`apps/web/src/lib/changelog-plugin.ts`) đọc `CHANGELOG.md` lúc build/dev/test và chỉ được import trong `apps/web/src/components/changelog/changelog-page.tsx` (không import trong `apps/web/src/lib/changelog-search.ts` hay `routes/_auth/changelog.tsx`) để `autoCodeSplitting` tách toàn bộ payload vào chunk lazy của `/changelog`.
- **Render an toàn & tuân thủ token:** `ChangelogRichText` render cây token từ `tokenizeInlineMarkdown` bằng React element thuần (0 `dangerouslySetInnerHTML`), inline `<code>` gắn `[overflow-wrap:anywhere]` chống tràn ngang ở `320px`/`375px`; huy hiệu phân loại dùng `Badge variant="outline"` (`muted` cho `Đã gỡ bỏ`) kèm chấm màu `bg-success`/`bg-primary`/`bg-warn`/`bg-muted-foreground` + `text-foreground` (không dùng `variant="destructive"`).
- **Bộ lọc URL & phân lô:** tìm kiếm không dấu `normalizeVi` debounce `300ms`, `ChipFilter` (count `aria-hidden`), `<Select>` lọc tháng (không override `px-*`/`p-*` của `pr-9`) đồng bộ lên `?q=&type=&month=`, gập bộ lọc dưới `lg`, 1 vùng `aria-live="polite"`, phân lô 10 ngày/lượt và tự reset khi đổi bộ lọc.
- **`VersionBadge` & điều hướng:** mục `"Nhật ký cập nhật"` nằm cuối nhóm **Kinh doanh** (hiển thị với mọi vai trò giáo viên), `VersionBadge` liên kết tới `/changelog` (ẩn bằng `lg:hidden` khi desktop thu gọn để không tạo tab stop ẩn, và tự đóng drawer mobile khi click). Lưu ý bảo mật: không ghi secret, token, PII hay chi tiết lỗ hổng chưa vá vào `CHANGELOG.md`.

## Thu hồi bài tập đã giao dư/giao trùng (`RecallClassAssignmentModal`) (#1217)

- **Ba bề mặt dùng chung 1 modal & 1 endpoint:** Nút `"Thu hồi"` (`Undo2` + `@sm:not-sr-only sr-only` trên `ClassAssignmentsTab`, xếp cột dưới `sm` kèm nhãn `"Thu hồi"` hiển thị trên `SessionMaterialsModal` để chống tràn `320px`, nhãn đầy đủ ở tab `Lịch sử giao` của `PromptPreviewPanel`) chỉ hiển thị khi `doneCount === 0` và user có quyền `canPublishGrade` (vẫn giữ nút ở lớp `paused`, loại trừ hoàn toàn Self Study Plan `classStudyPackId IS NOT NULL`). Trên `ClassAssignmentsTab`, nút là sibling ngoài `<button aria-expanded>` và dùng `aria-describedby` (không nhúng `ca.title` vào accessible name); trên `Lịch sử giao`, `aria-label` gắn thêm hạn nộp/ngày buổi để phân biệt các lượt giao trùng cùng lớp.
- **Modal xác nhận & giữ focus (`RecallClassAssignmentModal`):** Hiển thị tiêu đề, lớp, hạn nộp, tiến độ `0/N đã nộp`, cảnh báo amber `border-warn/60 bg-warn-soft` kèm số học viên đang làm dở (`inProgressCount > 0`), và ghi chú thu hồi âm thầm (giữ nguyên đề gốc trong Ngân hàng đề). Khóa đóng modal khi đang gửi (`DELETE /api/classes/:id/assignments/:assignmentId`), khóa replay chuyển nút huỷ sang `"Đóng"` khi gặp `403`/`404`/`409`, và trả focus về nút kế tiếp/vùng gốc (kể cả khi `status=used` hoặc auto-refresh vừa gỡ nút kích hoạt).

## Giao nhiều bài tập một lần cho lớp (`AssignClassPromptModal`) (#1219)

- **Chọn nhiều đề xuyên bộ lọc (`<fieldset aria-label="Chọn đề">`):** Mỗi thẻ đề sẵn sàng giữ `<button type="button" aria-pressed={isSelected}>` kèm checkbox vuông `rounded-[4px]` (`Check`) và vòng nhấn `border-primary bg-accent/40 ring-1 ring-primary` để giáo viên chọn `1..20` đề qua nhiều `ChipFilter` kỹ năng và ô tìm kiếm không mất các đề đã chọn trước đó.
- **Thanh tóm tắt chọn & chế độ `"Chỉ xem đã chọn"`:** Hiện khi `selectedPromptIds.length > 0` với đếm tĩnh `"Đã chọn K đề"` (không đặt `aria-live` riêng để tránh đọc lặp; giữ nguyên vùng `aria-live="polite"` duy nhất ở danh sách học viên), ghi chú `"M ngoài bộ lọc"` khi có đề nằm ngoài bộ lọc hiện tại, nút toggle `"Chỉ xem đã chọn"` (`aria-pressed`) và nút `"Bỏ chọn hết"`. Khi đạt `CLASS_ASSIGNMENT_BULK_MAX_PROMPTS = 20`, các đề chưa chọn bị `disabled` và khóa kèm nhắc `"Tối đa 20 đề mỗi lần giao"`.
- **Xem trước tách biệt (`#assign-preview-prompt-select`):** Khi chọn `>= 2` đề, nhãn `"Đang xem trước (i/K)"` đi cùng `<select aria-label="Chọn đề để xem trước">` đặt ngoài nút mở/thu gọn xem trước (`Xem trước phía học viên`) để đổi đề xem trước không làm thay đổi trạng thái chọn hay gập/mở panel.
- **Tương thích `K = 1` vs giao hàng loạt (`K >= 2`):** `K = 1` giữ nguyên command `assign-class-prompt` → `POST /api/classes/:id/assignments`, nhãn nút `"Giao bài tập"` và toast đơn lẻ; `K >= 2` dùng `assign-class-prompts-bulk` → `POST /api/classes/:id/assignments/bulk`, nút `"Giao K bài tập"`, kiểm tra giới hạn 200 bài/lớp cộng gộp (`existingClassAssignmentCount + K > 200`), và gộp còn 1 thông báo `assignment_published` kèm email digest tổng hợp cho mỗi học viên.

## Band IELTS quy đổi cho Reading & Listening tự chấm (`AttemptScoreCard`, `TestCard`, `HistoryList`) (#1256)

- **`AttemptScoreCard` (`@container` + `@[440px]:grid-cols-2`):** Giữ layout 1 cột mặc định khi `ieltsBand` vắng mặt (`grammar`, `vocabulary`, lớp `communication`, `0/N`, `shadowing`, hybrid có `essay`/`writing`); chỉ khi có `ieltsBand` mới mở lưới 2 cột từ ngưỡng container `@[440px]` để `<aside>` `320px` trên desktop của `AutoSubmissionView` lẫn mobile `375px` tự xếp dọc an toàn. Nhãn `"Band IELTS"` cho đề `40` câu (ẩn dòng quy đổi) và `"Band ước tính"` kèm `"Quy đổi X/40"` cho đề khác `40` câu; đề dưới `10` câu bổ sung `attempt-band-short-note`.
- **`TestCard` (`SkillCatalog`) & `HistoryList`:** Footer `TestCard` tách 2 hàng (`flex-col gap-1.5`: nhãn + điểm `tabular-nums` trên hàng 1, thanh tiến độ `w-full` trên hàng 2; không ép `whitespace-nowrap` cho nhãn `"Đã nộp — Đang chờ giáo viên chấm"`) để chuỗi điểm kèm Band không ép thanh tiến độ về `0px`; ô điểm `HistoryList` giữ `whitespace-nowrap tabular-nums`. Trên `/grading/$attemptId`, `data-testid="auto-submission-score"` giữ nguyên `{correct}/{total}` và đặt `data-testid="auto-submission-band"` làm sibling.
