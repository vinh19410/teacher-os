# UX Spec — Nâng cấp Biểu đồ thống kê trực quan cho Báo cáo học tập hằng tuần

> **Trạng thái:** Bản đặc tả UX (đã đồng bộ với [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/tech-spec.md) của Khoa — sẵn sàng chốt reconciliation Đợt 1)  
> **Worktree:** `/data/projects/teacher-os-feat-weekly-report-charts` (nhánh `feat/weekly-report-visual-charts`, nền `origin/develop @ ad375dbf` — PR #1326)  
> **Bối cảnh người dùng:** Phản hồi trực tiếp *"báo cáo tuần tôi vẫn chưa thấy có biểu đồ thống kê, chỉ toàn chữ"*.  
> **Ràng buộc dữ liệu:** **0 DB migration, 0 truy vấn DB phát sinh** — toàn bộ số liệu biểu đồ chỉ mở rộng trong bộ nhớ từ dữ liệu đã nạp sẵn tại `aggregateWeeklyStudentReport`.  
> **Nguyên tắc Zero PII:** Toàn bộ wireframe, ví dụ, URL và email mẫu trong đặc tả này **chỉ sử dụng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`), domain giả lập (`https://example.invalid`) và tên học viên mẫu** (`Nguyễn Minh An`, `Lê Thu Hà`, `Trần Gia Bảo`, `Phạm Khánh Linh`, `Vũ Quốc Huy`). Tuyệt đối không đưa email thật hay dữ liệu học viên thật vào spec, code hay fixture.

---

## 0. Tổng quan & Căn cứ thiết kế từ codebase

Đợt nâng cấp này biến báo cáo học tập hằng tuần từ dạng văn bản dày chữ sang **báo cáo trực quan quét nhanh trong 5 giây**, đồng nhất trên cả 2 bề mặt:

1. **Web UI (`/analytics?tab=weekly-report`):** Thêm khối **`Biểu đồ tổng quan tuần`** (`WeeklyReportChartsSection`, Recharts lazy-load) gồm 4 biểu đồ ngay giữa 4 thẻ KPI và bộ lọc danh sách học viên, đồng thời nâng cấp **`WeeklyReportStudentCard`** với mini progress bars cho Chuyên cần, Hoàn thành bài tập và Độ chính xác Quiz.
2. **Email HTML (`packages/api/src/weekly-student-report-email.ts`), bản Văn bản thuần (`text`) & Modal `"Xem khung email"`:** Bổ sung khối biểu đồ email-safe 100% bằng HTML `<table>` + `bgcolor` + inline CSS (tuyệt đối 0 `<svg>`, 0 `<script>`, 0 ảnh ngoài) ngay dưới 4 ô KPI ở Phần 1, mini progress bar siêu gọn trong thẻ học viên email (tự ẩn khi `compact = true` với `> 40` học viên để bảo toàn ngân sách `80 KB`), đầy đủ Dark Mode (`@media (prefers-color-scheme: dark)` + `[data-ogsc]`) và bản tương đương `text/plain`.

### Căn cứ codebase đã đối chiếu thực tế

| File trong worktree | Quy ước / chi tiết hiện hành được tái sử dụng |
| --- | --- |
| `apps/web/src/components/weekly-reports/weekly-report-preview-section.tsx` | 4 KPI `StatCard`, `weekly-report-empty-no-students`, `weekly-report-empty-no-activity`, `weekly-report-filter-bar`, duy nhất 1 vùng `aria-live="polite"` (`weekly-report-live-region`). |
| `apps/web/src/components/weekly-reports/weekly-report-student-card.tsx` | Layout `@container` 3 tầng, lưới 3 cột `@md:grid-cols-3` nền `bg-muted/40` cho Chuyên cần / Bài tập & Self Study Plan / Top dạng bài hay sai. |
| `apps/web/src/components/weekly-reports/weekly-report-email-preview-modal.tsx` | `<iframe sandbox="">` rỗng, nút chuyển `HTML` / `Văn bản thuần` và `Desktop (600px)` / `Mobile (375px)`, ngưỡng cảnh báo `GMAIL_CLIP_TARGET_HTML_BYTES = 80_000`. |
| `apps/web/src/components/analytics/question-type-accuracy-chart.tsx` | Recharts `^3.10.1` lazy-load, `isAnimationActive={false}`, `role="img"` chỉ bọc SVG, hệ màu `--destructive` (Sai) / `--warn` (Bỏ trống) / `--success` (Đúng), `createSegmentShape` bo góc `[0, 4, 4, 0]` chỉ trên segment ngoài cùng bên phải, `useChartLayout`, `QuestionTypeTooltip`. |
| `apps/web/src/components/analytics/question-type-stats-panel.tsx` | Pattern `React.lazy` + `Suspense` với `ChartSkeleton`, thang ngưỡng `accuracyLevelInfo` (`>= 80%` Vững / `60–79%` Trung bình / `< 60%` Cần củng cố). |
| `packages/api/src/weekly-student-report-email.ts` | `REPORT_DARK_MODE_RULES` (`@media (prefers-color-scheme: dark)` + `[data-ogsc]`), `COMPACT_STUDENT_THRESHOLD = 40`, `splitToTargetBudget` đo động `part1BaseBytes` và từng `blockBytes` dưới `80 KB` UTF-8. |
| `packages/api/src/email-html.ts` | `DARK_MODE_RULES`, `EMAIL_FONT_STACK`, `DEFAULT_BRAND_NAME`, `escapeEmailHtml`, `isSafeEmailUrl`, `sanitizeSingleLine`. |
| `packages/api/src/weekly-student-report-contracts.ts` | `WeeklyReportSummary`, `WeeklyReportStudentItem`, `WeeklyReportWeakQuestionType`, `GMAIL_CLIP_TARGET_HTML_BYTES = 80_000`, `GMAIL_CLIP_HARD_CEILING_BYTES = 92_000`, `COMPACT_STUDENT_THRESHOLD = 40`, `MIN_RELIABLE_QUESTIONS = 5`. |
| `apps/server/src/lib/weekly-student-report/aggregate.ts` | Đã có sẵn trong bộ nhớ `acc.objective.byType`, `acc.objective.{totalQuestions,correctCount,wrongCount,skippedCount}` và `acc.vocab.{totalReviews,goodReviews}` trước khi cắt Top 3 từng học viên — gộp vào `orgWeakTypeMap` (cả bucket đúng 100% trước khi lọc) mà không phát sinh truy vấn DB. |
| `plans/261222-weekly-report-visual-charts/tech-spec.md` | Đặc tả kỹ thuật của Khoa (Architect): 8 trường additive `WeeklyReportSummary`, `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`, `createEmptyWeeklyReportSummary()`, `computeEmailSegmentWidths`, `clampEmailPct`, `renderAsciiBar`, 10 rule `.chart-*` trong `REPORT_DARK_MODE_RULES`, và quy tắc Recharts v3 không dùng `<Cell>`. |
| `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css` | Light là mặc định (`:root`), `.dark` override, `--breakpoint-app: 921px`, `Be Vietnam Pro` + `Geist Mono Variable` (`tabular-nums`), motion `150ms cubic-bezier(0.28,0,0.22,1)`, không hardcode mã hex trong app web. |

---

## 1. Thiết kế bề mặt 1: Web UI (`/analytics?tab=weekly-report`)

### 1.1. Vị trí & Ngữ cảnh khối `Biểu đồ tổng quan tuần` (`WeeklyReportChartsSection`)

- **Vị trí chính xác:** Đặt trong `WeeklyReportPreviewSection`, **ngay dưới hàng 4 thẻ KPI `StatCard`** (và ngay dưới banner `weekly-report-empty-no-activity` nếu tuần đó cả tổ chức chưa có hoạt động) và **ngay phía trên `weekly-report-filter-bar`**.
- **Điều kiện hiển thị:** Chỉ render khi `preview.summary.totalStudents > 0`. Khi `totalStudents === 0`, giữ nguyên card `weekly-report-empty-no-students` (không hiển thị khung biểu đồ trống).
- **Header khối:**
  - Tiêu đề `<h3>` `"Biểu đồ tổng quan tuần"` (`font-semibold text-base text-foreground tracking-tight`).
  - Phụ đề minh bạch phạm vi (`text-xs text-muted-foreground`):
    - Tuần đủ: `"Phản ánh dữ liệu toàn bộ {N} học viên đang học trong tuần (đồng bộ với email gửi đi — không thay đổi theo bộ lọc danh sách bên dưới)."`
    - Tuần chưa kết thúc (`preview.window.isPartialWeek === true`): nối thêm `" · Số liệu tạm tính đến HH:mm dd/mm (giờ VN)."`
- **Kiến trúc Lazy-load (giữ sạch bundle route `/analytics`):**
  - Tách UI biểu đồ vào `apps/web/src/components/weekly-reports/weekly-report-charts-section.tsx`.
  - Tách hàm biến đổi dữ liệu thuần (largest-remainder `%`, sắp xếp học viên theo chỉ số, ngưỡng màu ngữ nghĩa) vào `apps/web/src/components/weekly-reports/weekly-report-charts-data.ts`.
  - Từ `weekly-report-preview-section.tsx`, import động bằng `React.lazy(() => import("./weekly-report-charts-section").then(...))` và bọc trong `<Suspense fallback={<WeeklyReportChartsSkeleton />}>` (khớp pattern PR #1325 và bảo toàn `code-splitting-guard.test.ts`).
  - Tất cả series Recharts tắt animation (`isAnimationActive={false}`).
  - **Quy tắc Recharts v3.10.1:** Tuyệt đối **không dùng `<Cell>`** (đã deprecated trên `recharts@^3.10.1`); truyền `fill` trực tiếp trên từng object `data` của `<Pie>` và dùng custom `<Rectangle>` shape cho `<Bar>`.

### 1.2. Bố cục lưới Responsive 3 viewport (+ reflow `320px`)

| Viewport | Quy tắc lưới khối biểu đồ | Ghi chú hiển thị |
| --- | --- | --- |
| **Desktop `1440×900`** (`>= xl`, `1280px`) | **2×2:** `grid-cols-1 gap-4 xl:grid-cols-2` | Hàng 1: Biểu đồ 1 \| Biểu đồ 2. Hàng 2: Biểu đồ 3 \| Biểu đồ 4. Chiều cao 2 card cùng hàng cân bằng (`h-full flex flex-col`). |
| **Tablet `768×1024`** (`md`, dưới `--breakpoint-app: 921px` nên không có sidebar, content rộng ~`736px`) | **Hàng 1 hai cột, Hàng 2 một cột:**<br>• Cặp 1 (BD1, BD2): `grid-cols-1 gap-4 md:grid-cols-2`<br>• Cặp 2 (BD3, BD4): `grid-cols-1 gap-4 xl:grid-cols-2` | BD1 và BD2 đặt cạnh nhau (~`360px`/card) gọn gàng; BD3 và BD4 mở rộng full-width (~`736px`) để tên dạng bài và tên học viên tiếng Việt dài không bị cắt cụt. |
| **Mobile `375×812` & reflow `320px`** | **1 cột xếp dọc:** `grid-cols-1 gap-4` | Legend Donut xuống dưới vòng tròn; trục Y của BD2/BD3/BD4 thu gọn `yAxisWidth` theo `useChartLayout`; bộ chọn chỉ số BD4 `flex-wrap` không tràn ngang (`scrollWidth <= innerWidth`). |

#### Wireframe Desktop `1440×900`

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│ [4 thẻ KPI StatCard: 24 HV | 3 Cần chú ý | 41 Bài nộp | 46/52 Chuyên cần]        │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Biểu đồ tổng quan tuần                                                           │
│ Phản ánh dữ liệu toàn bộ 24 học viên đang học trong tuần (đồng bộ với email      │
│ gửi đi — không thay đổi theo bộ lọc danh sách bên dưới).                         │
│                                                                                  │
│ ┌─ Phân bố nhóm học viên ──────────────┐ ┌─ Tỷ lệ thực hiện tuần ──────────────┐ │
│ │      ╭─────╮     ■ Cần chú ý ngay    │ │ Chuyên cần        █████████░░  88%  │ │
│ │     ╱       ╲      2 HV (8%)         │ │ Hoàn thành BT     ████████░░░  80%  │ │
│ │    │   24    │   ■ Cần theo dõi      │ │ Độ chính xác Quiz ███████░░░░  68%  │ │
│ │     ╲ học viên╱    1 HV (4%)         │ │ Nhớ từ vựng       [ Chưa có dữ liệu]│ │
│ │      ╰─────╯     ■ Ổn định           │ │                                     │ │
│ │                    18 HV (75%)       │ │ ■ ≥80% Tốt  ■ 60–79% TB  ■ <60% Lưu │ │
│ │                  ■ Chưa hoạt động    │ │ ý                                   │ │
│ │                    3 HV (13%)        │ │                                     │ │
│ └──────────────────────────────────────┘ └─────────────────────────────────────┘ │
│                                                                                  │
│ ┌─ Top dạng bài hay sai trong tuần ────┐ ┌─ So sánh tiến độ theo học viên ─────┐ │
│ │             [Xem phân tích đầy đủ →] │ │ [Hoàn thành BT*] [Chuyên cần] [Quiz]│ │
│ │                                      │ │                                     │ │
│ │ TF/NG          ██████▓▓░░░░ 60% sai* │ │ ● Nguyễn Minh An  ███░░░░░░░░  33%  │ │
│ │ Reading                              │ │ ● Lê Thu Hà       █████░░░░░░  50%  │ │
│ │ Matching Head. █████▓░░░░░░ 50% sai  │ │ ● Vũ Quốc Huy     ███████░░░░  67%  │ │
│ │ Reading                              │ │   Trần Gia Bảo    ██████████░ 100%  │ │
│ │ Form Complet.  ██░░░░░░░░░░ 17% sai  │ │   Phạm Khánh Linh ██████████░ 100%  │ │
│ │ Listening                            │ │   … (mặc định Top 10 / 24 HV)       │ │
│ │                                      │ │                                     │ │
│ │ ■ Sai  ■ Bỏ trống  ■ Đúng            │ │ [Xem tất cả 24 học viên]            │ │
│ └──────────────────────────────────────┘ └─────────────────────────────────────┘ │
│                                                                                  │
│ ┌── Bộ lọc danh sách xem trước (chỉ lọc trên màn hình) ────────────────────────┐ │
│ │ [Tất cả 24] [Cần chú ý 3]  │  [Tất cả lớp ▾]  │  [Tìm tên học viên…        ] │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│                                                                                  │
│ ┌▌Nguyễn Minh An · IELTS 6.5 Tối                                [● Cần chú ý]  ┐ │
│ │ Lý do: Vắng không bù (1 buổi) · Quá hạn chưa nộp (2 bài)                     │ │
│ │ ┌────────────────────┐ ┌──────────────────────┐ ┌──────────────────────────┐ │ │
│ │ │ Chuyên cần     50% │ │ Hoàn thành BT    33% │ │ Độ chính xác Quiz  46,7% │ │ │
│ │ │ █████░░░░░░░░░░░░░ │ │ ███░░░░░░░░░░░░░░░░░ │ │ ████░░░░░░░░░░░░░░░░░░░░ │ │ │
│ │ │ 1/2 buổi có mặt    │ │ 1/3 bài · 2 quá hạn  │ │ Đúng 14/30 câu           │ │ │
│ │ │ 1 vắng không bù    │ │ SSP: 4/6 · 1 chờ chấm│ │ • TF/NG (Reading) 6/10   │ │ │
│ │ └────────────────────┘ └──────────────────────┘ └──────────────────────────┘ │ │
│ │                                       [Hồ sơ học viên] [Thống kê dạng bài →] │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────┘
```

#### Wireframe Tablet `768×1024` (full-width ~`736px`)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ [2×2 KPI StatCard]                                                      │
├─────────────────────────────────────────────────────────────────────────┤
│ Biểu đồ tổng quan tuần                                                  │
│ Phản ánh dữ liệu toàn bộ 24 học viên đang học trong tuần…               │
│                                                                         │
│ ┌─ Phân bố nhóm học viên ──────────┐ ┌─ Tỷ lệ thực hiện tuần ─────────┐ │
│ │          ╭────╮                  │ │ Chuyên cần       █████████░ 88%│ │
│ │         │  24  │                 │ │ Hoàn thành BT    ████████░░ 80%│ │
│ │          ╰────╯                  │ │ Chính xác Quiz   ███████░░░ 68%│ │
│ │ ■ Cần chú ý ngay      2 HV (8%)  │ │ Nhớ từ vựng      Chưa có dữ liệ│ │
│ │ ■ Cần theo dõi        1 HV (4%)  │ │                                │ │
│ │ ■ Ổn định            18 HV (75%) │ │ ■ ≥80% Tốt ■ 60–79% TB ■ <60%  │ │
│ │ ■ Chưa hoạt động      3 HV (13%) │ │                                │ │
│ └──────────────────────────────────┘ └────────────────────────────────┘ │
│                                                                         │
│ ┌─ Top dạng bài hay sai trong tuần ──────── [Xem phân tích đầy đủ →] ─┐ │
│ │ True/False/Not Given (Reading)        ████████████▓▓░░░░░░  60% sai │ │
│ │ Matching Headings (Reading)           ██████████▓▓░░░░░░░░  50% sai │ │
│ │ ■ Sai  ■ Bỏ trống  ■ Đúng                                           │ │
│ └─────────────────────────────────────────────────────────────────────┘ │
│                                                                         │
│ ┌─ So sánh tiến độ theo học viên ─────────────────────────────────────┐ │
│ │ [Hoàn thành BT (%)*]  [Chuyên cần (%)]  [Độ chính xác Quiz (%)]     │ │
│ │ ● Nguyễn Minh An (Cần chú ý)          ██████░░░░░░░░░░░░░░░   33%   │ │
│ │ ● Lê Thu Hà (Cần theo dõi)            ██████████░░░░░░░░░░░   50%   │ │
│ │   Trần Gia Bảo                        █████████████████████  100%   │ │
│ │ [Xem tất cả 24 học viên]                                            │ │
│ └─────────────────────────────────────────────────────────────────────┘ │
│                                                                         │
│ [ Filter  Bộ lọc (0)                                                ▾ ] │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Wireframe Mobile `375×812` *(reflow `320px`: giữ 1 cột, giảm `yAxisWidth`)*

```text
┌──────────────────────────────────┐
│ [2×2 KPI; 320px: 1 cột]          │
├──────────────────────────────────┤
│ Biểu đồ tổng quan tuần           │
│ Toàn bộ 24 học viên đang học…    │
│                                  │
│ ┌─ Phân bố nhóm học viên ──────┐ │
│ │           ╭────╮             │ │
│ │          │  24  │            │ │
│ │           ╰────╯             │ │
│ │ ■ Cần chú ý ngay   2 HV (8%) │ │
│ │ ■ Cần theo dõi     1 HV (4%) │ │
│ │ ■ Ổn định         18 HV (75%)│ │
│ │ ■ Chưa hoạt động   3 HV (13%)│ │
│ └──────────────────────────────┘ │
│                                  │
│ ┌─ Tỷ lệ thực hiện tuần ───────┐ │
│ │ Chuyên cần     ████████░ 88% │ │
│ │ Hoàn thành BT  ███████░░ 80% │ │
│ │ Chính xác Quiz ██████░░░ 68% │ │
│ │ Nhớ từ vựng    Chưa có dữ l. │ │
│ │ ■ ≥80%  ■ 60–79%  ■ <60%     │ │
│ └──────────────────────────────┘ │
│                                  │
│ ┌─ Top dạng bài hay sai ───────┐ │
│ │ Xem phân tích đầy đủ →       │ │
│ │ TF/NG          ████▓░░  60%  │ │
│ │ Reading                      │ │
│ │ Matching Head. ███▓░░░  50%  │ │
│ │ Reading                      │ │
│ │ ■ Sai  ■ Bỏ trống  ■ Đúng    │ │
│ └──────────────────────────────┘ │
│                                  │
│ ┌─ So sánh tiến độ học viên ───┐ │
│ │ [BT (%)*] [Chuyên cần] [Quiz]│ │
│ │ ● Minh An    ███░░░░░░  33%  │ │
│ │ ● Thu Hà     █████░░░░  50%  │ │
│ │   Gia Bảo    █████████ 100%  │ │
│ │ [  Xem tất cả 24 học viên  ] │ │
│ └──────────────────────────────┘ │
│                                  │
│ ┌▌Nguyễn Minh An   [● Chú ý] ──┐ │
│ │ Chuyên cần               50% │ │
│ │ ██████████░░░░░░░░░░░░░░░░░░ │ │
│ │ 1/2 buổi · 1 vắng không bù   │ │
│ │ Hoàn thành BT            33% │ │
│ │ ██████░░░░░░░░░░░░░░░░░░░░░░ │ │
│ │ 1/3 bài · 2 quá hạn          │ │
│ │ Độ chính xác Quiz      46,7% │ │
│ │ █████████░░░░░░░░░░░░░░░░░░░ │ │
│ │ Đúng 14/30 · TF/NG 6/10      │ │
│ └──────────────────────────────┘ │
└──────────────────────────────────┘
```

### 1.3. Đặc tả chi tiết 4 biểu đồ Web (Recharts)

#### Biểu đồ 1 — Phân bố nhóm học viên (Donut Chart + Legend)

- **Component / Test ID:** `<Card data-testid="weekly-report-chart-status">`.
- **Loại biểu đồ:** Recharts `PieChart` + `Pie` dạng Donut (`innerRadius="58%"`, `outerRadius="86%"`, `paddingAngle={2}`, `stroke="var(--card)"`, `strokeWidth={2}`, `isAnimationActive={false}`). Chiều cao vùng vẽ: `188px` (`min-w-0`), tâm hiển thị tổng `{fmtViInt(summary.totalStudents)}` (`font-semibold text-xl text-foreground tabular-nums`) + nhãn `"học viên"` (`text-[11px] text-muted-foreground`). Truyền `fill` trực tiếp trong từng item `data` (không dùng `<Cell>`).
- **4 nhóm cố định màu & thứ tự** (không đổi màu khi có nhóm `0` HV):
  1. `Cần chú ý ngay` (`summary.urgentCount`) → `var(--destructive)`
  2. `Cần theo dõi` (`summary.watchCount`) → `var(--warn)`
  3. `Ổn định` (`summary.stableCount`) → `var(--success)`
  4. `Chưa có hoạt động` (`summary.inactiveCount`) → `var(--muted-foreground)` *(trùng token `--color-chart-4`, đạt ≥ 4.5:1 trên `--card` ở cả Light và Dark)*
- **Tính phần trăm:** Dùng chung `computeEmailSegmentWidths` (hoặc helper tương đương largest-remainder) với Email; trong Legend web, nhóm `count === 0` luôn có `0%`, tổng 4 nhóm đúng `100%` khi `totalStudents > 0`.
- **Legend (`data-testid="weekly-report-chart-status-legend"`):**
  - Desktop (`xl` trở lên): xếp cột bên phải vòng Donut (`sm:flex-row sm:items-center`).
  - Tablet (`768px`) và Mobile (`375px`/`320px`): xếp dọc ngay bên dưới vòng Donut.
  - **Luôn hiển thị đủ 4 dòng** kể cả khi nhóm có `0` HV để vị trí cố định: ô màu `size-2.5 rounded-[3px]` + nhãn nhóm + `{fmtViInt(count)} HV ({pct}%)` (`font-mono tabular-nums text-foreground`).
- **Tooltip:** Tên nhóm, `{count} / {totalStudents} học viên ({pct}%)`, mô tả ngắn tiêu chí (vd. `"Vắng không bù, ≥ 2 bài quá hạn hoặc dạng bài sai nghiêm trọng"`).
- **Trạng thái `100%` chưa có hoạt động (`inactiveCount === totalStudents`):** Vẫn vẽ vòng Donut đầy màu `var(--muted-foreground)` (`paddingAngle={0}` khi chỉ 1 lát > 0), kèm phụ đề rõ `"100% học viên chưa có hoạt động tuần này"`.

#### Biểu đồ 2 — Tỷ lệ thực hiện tuần (Horizontal Bar Chart `0–100%`)

- **Component / Test ID:** `<Card data-testid="weekly-report-chart-metrics">`.
- **Loại biểu đồ:** Recharts `BarChart layout="vertical"`, trục X `domain={[0, 100]}`, `ticks={[0, 25, 50, 75, 100]}`, `CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="var(--border)"`, `barSize={20}`, track nền `var(--muted)` bo góc `[4, 4, 4, 4]`, custom `<Rectangle>` shape (không dùng `<Cell>`), `isAnimationActive={false}`. Chiều cao: `220px`.
- **4 hàng cố định:**

| # | Nhãn trục Y | Trường dữ liệu (`summary`) | Tử số / Mẫu số |
| --- | --- | --- | --- |
| 1 | `Chuyên cần` | `overallAttendanceRate` | `totalSessionsPresentOrLate / totalSessionsAttendedDenominator` |
| 2 | `Hoàn thành bài tập` | `overallCompletionRate` | `totalAssignmentsSubmitted / totalAssignmentsDue` |
| 3 | `Độ chính xác Quiz` | `overallQuizAccuracyRate` | `totalQuizCorrect / totalQuizQuestions` |
| 4 | `Tỷ lệ nhớ từ vựng` | `overallVocabRetentionRate` | `totalVocabGoodReviews / totalVocabReviews` |

- **Thang màu ngữ nghĩa** *(đồng nhất `accuracyLevelInfo` trong `question-type-stats-panel.tsx` PR #1325)*:
  - `>= 80%` → `var(--success)` (`Tốt`)
  - `60%–79,9%` → `var(--warn)` (`Trung bình`)
  - `< 60%` → `var(--destructive)` (`Cần chú ý`)
- **Xử lý mẫu số = 0 (`rate === null`):**
  - **Tuyệt đối không vẽ thanh `0%`.** Custom bar shape không tô màu đặc khi `rate === null`, chỉ vẽ khung track rỗng nét đứt `fill="none" stroke="var(--border)" strokeDasharray="3 3"`; nhãn cuối hàng ghi rõ **`"Chưa có dữ liệu"`** (`fill="var(--muted-foreground)"`).
  - **Phân biệt rõ với `0%` thực sự** (mẫu số `> 0`, tử số `= 0`): vẽ vạch đầu thanh tối thiểu `3px` màu `var(--destructive)`, nhãn cuối hàng ghi **`"0%"`** (`fill="var(--foreground)"`), tooltip hiển thị `"0 / {denominator}"`.
- **Tooltip:** Tên chỉ số, giá trị `%` (hoặc `"Chưa có dữ liệu"`), tử số/mẫu số thực tế, hoặc lời giải thích ngắn khi mẫu số = 0 (vd. `"Chưa có buổi học đã điểm danh trong tuần"`).
- **Legend (`data-testid="weekly-report-chart-metrics-legend"`):** Nằm dưới SVG gồm 3 ngưỡng: `≥ 80% Tốt` (`bg-success`) · `60–79% Trung bình` (`bg-warn`) · `< 60% Cần chú ý` (`bg-destructive`).

#### Biểu đồ 3 — Top dạng bài hay sai trong tuần (Horizontal Stacked Bar Chart)

- **Component / Test ID:** `<Card data-testid="weekly-report-chart-weak-types">`.
- **Header card:** Tiêu đề `"Top dạng bài hay sai trong tuần"` + link **`Xem phân tích đầy đủ`** (icon `ArrowRight`, `to="/analytics"`, `search={{ period: "7d" }}`, `data-testid="weekly-report-chart-weak-types-link"`, `min-h-8` / `text-xs font-medium`).
- **Dữ liệu:** Tối đa **6 dạng bài** (`summary.topWeakestTypes.slice(0, 6)` — gộp cấp tổ chức từ **toàn bộ** câu tự chấm trước khi cắt Top 3 từng HV, sắp theo `incorrectCount DESC → errorRate DESC → totalQuestions DESC → skill ASC → label ASC`).
- **Đồng nhất 100% với `QuestionTypeAccuracyChart` (PR #1325):**
  - `BarChart layout="vertical"` xếp chồng `0–100%` (`stackId="accuracy"`): `Sai` (`var(--destructive)`) · `Bỏ trống` (`var(--warn)`) · `Đúng` (`var(--success)`), `stroke="var(--card)"`, `strokeWidth={1}`, `isAnimationActive={false}`.
  - Custom `segmentShape` bo góc `[0, 4, 4, 0]` chỉ trên segment ngoài cùng bên phải.
  - Trục Y 2 dòng: tên dạng bài (cắt ngắn kèm `<title>` đầy đủ) + dòng phụ kỹ năng (`Reading`/`Listening`/`Grammar`/`Vocabulary`).
  - Nhãn cuối thanh: desktop `{fmtViPct(errorRate)}% sai{!isReliable ? "*" : ""}`; mobile `< 640px` rút gọn `{fmtViPct(errorRate)}%{!isReliable ? "*" : ""}`.
  - Tooltip khớp `QuestionTypeTooltip` (Sai / Bỏ trống / Đúng kèm số câu & `%`, Tổng, Chưa đúng, Tỉ lệ đúng, Tỉ lệ sai*, ghi chú `"Ít dữ liệu (< 5 câu)"` khi `!isReliable`).
  - Legend 3 màu (`Sai`, `Bỏ trống`, `Đúng`) + chú thích `"* Dạng có dưới 5 câu hỏi — cần thêm dữ liệu để kết luận chắc chắn."` chỉ khi có ít nhất 1 mục `!isReliable`.
- **Chiều cao động:** `Math.max(160, items.length * 46 + 44)` (tối đa 6 dạng ≈ `320px`).
- **2 trạng thái rỗng gọn (`data-testid="weekly-report-chart-weak-types-empty"`):**
  - `totalQuizQuestions === 0`: `"Chưa có dữ liệu bài tự chấm tuần này"` + mô tả `"Chỉ tính bài Reading, Listening, Grammar và Vocabulary tự chấm."` (vẫn giữ link `"Xem phân tích đầy đủ"`).
  - `totalQuizQuestions > 0 && topWeakestTypes.length === 0`: hộp tích cực nhẹ `bg-success-soft/50 border-success/30`: `"100% câu tự chấm đúng trong tuần này"` + số lượng `{fmtViInt(totalQuizQuestions)} câu đã chấm.`

#### Biểu đồ 4 — So sánh tiến độ theo học viên (Horizontal Bar Chart + Bộ chọn chỉ số)

- **Component / Test ID:** `<Card data-testid="weekly-report-chart-student-progress">`.
- **Header card:** Tiêu đề `"So sánh tiến độ theo học viên"` + **bộ chọn 3 chỉ số** (`role="group" aria-label="Chọn chỉ số so sánh học viên"`, local React state — không đẩy lên URL để giữ sạch query string tab):
  1. `Hoàn thành BT (%)` *(mặc định)* — `data-testid="weekly-report-chart-student-progress-metric-completion"` — `assignments.dueCount > 0 ? Math.round((assignments.submittedCount / assignments.dueCount) * 100) : null`
  2. `Chuyên cần (%)` — `data-testid="weekly-report-chart-student-progress-metric-attendance"` — `attendance.attendanceRate`
  3. `Độ chính xác Quiz (%)` — `data-testid="weekly-report-chart-student-progress-metric-quiz"` — `objectiveQuiz.accuracyRate`
  - Style nút segmented giống `Tabs`/`ChipFilter`: container `inline-flex flex-wrap gap-1 rounded-lg bg-muted p-0.5`, nút chọn `aria-pressed={true}` dùng `bg-background text-foreground shadow-sm`, chưa chọn `text-muted-foreground hover:text-foreground`, `focus-visible:shadow-[var(--focus-ring)]`, `min-h-8 text-xs font-medium`.
- **Thứ tự sắp xếp (ưu tiên học viên cần chú ý lên đầu):**
  1. Nhóm **`attention`** (`urgent` trước `watch`): xếp theo chỉ số đang chọn **tăng dần** (thấp nhất lên trên cùng; học viên có giá trị `null` xếp cuối nhóm `attention`).
  2. Nhóm **`stable`**: xếp theo chỉ số đang chọn **tăng dần** (`null` xếp cuối nhóm `stable`).
  3. Nhóm **`inactive`**: xếp cuối cùng theo `studentName.localeCompare(other, "vi", { sensitivity: "base" })`.
- **Giới hạn & Mở rộng:**
  - Mặc định hiển thị tối đa **10 học viên** đầu danh sách sau khi sắp xếp.
  - Nếu `students.length > 10`: hiển thị nút `Xem tất cả {fmtViInt(students.length)} học viên` / `Thu gọn về Top 10` (`variant="outline" size="sm" aria-expanded={showAll}`, `data-testid="weekly-report-chart-student-progress-toggle-all"`).
  - Khi mở rộng `> 10` học viên, bọc khung biểu đồ SVG trong vùng cuộn dọc `max-h-[520px] overflow-y-auto` để không kéo dài trang vô hạn (không cuộn ngang).
- **Trục Y & Màu thanh:**
  - Trục Y hiển thị tên học viên (cắt ngắn kèm `<title>` ghi đầy đủ tên, lớp học và nhóm trạng thái). Học viên nhóm `attention` có chấm chỉ báo màu (`var(--destructive)` cho `urgent`, `var(--warn)` cho `watch`) kèm tiền tố `(!)` trong `<title>` và nhãn tooltip.
  - Màu thanh theo ngưỡng ngữ nghĩa: `>= 80%` `var(--success)`, `60–79,9%` `var(--warn)`, `< 60%` `var(--destructive)`.
  - Giá trị `null`: khung track rỗng nét đứt `var(--border)` + nhãn **`"Chưa có dữ liệu"`** (không vẽ `0%`).
  - Giá trị `0%` thực sự (`denominator > 0`): vạch đầu `3px` màu `var(--destructive)` + nhãn **`"0%"`**.
- **Tooltip:** Tên học viên, badge nhóm trạng thái (`Cần chú ý ngay` / `Cần theo dõi` / `Ổn định` / `Chưa có hoạt động`), chỉ số đang chọn kèm tử số/mẫu số và ngữ cảnh nhanh (`{overdue} quá hạn` / `{unexcused} vắng không bù` nếu có).
- **Xử lý khi TẤT CẢ học viên chưa có hoạt động hoặc thiếu dữ liệu (`data-testid="weekly-report-chart-student-progress-empty"`):**
  - Nếu `summary.inactiveCount === summary.totalStudents`: hiển thị empty state gọn `"Chưa có hoạt động để so sánh giữa các học viên"` + mô tả `"Cả {N} học viên đang học đều chưa ghi nhận buổi học, bài nộp hoặc bài tự chấm trong tuần này."` (giữ nguyên bộ chọn chỉ số ở header ở trạng thái disabled hoặc cho bấm chuyển vẫn ra ghi chú phù hợp).
  - Nếu có học viên hoạt động nhưng **0 học viên** có dữ liệu cho đúng chỉ số đang chọn (vd. tuần có điểm danh/bài tập nhưng không có bài quiz tự chấm): hiển thị `"Chưa có học viên nào có dữ liệu {tên chỉ số} trong tuần này"` + gợi ý *"Chọn chỉ số khác phía trên để so sánh."*

### 1.4. Nâng cấp `WeeklyReportStudentCard` — Mini Progress Bars

- **Giữ nguyên 100%** cấu trúc 3 tầng, `@container`, style thẻ `Cần chú ý` (`border-l-[3px] border-l-destructive`), toàn bộ `data-testid` hiện có và 2 deep-link footer.
- **Track & Fill dùng chung:**
  - Track: `h-1.5 w-full overflow-hidden rounded-full bg-border/80 dark:bg-foreground/15` *(độ tương phản nổi rõ trên nền ô `bg-muted/40` ở cả Light và Dark)*.
  - Fill: `h-full rounded-full transition-[width] duration-150 motion-reduce:transition-none` với màu theo ngưỡng: `>= 80%` `bg-success` · `60–79,9%` `bg-warn` · `< 60%` `bg-destructive`.
  - Khi `rate === 0` nhưng mẫu số `> 0`: đặt `min-w-[3px]` để người dùng vẫn thấy vạch `0%` đỏ rõ ràng.
  - Gắn `role="progressbar"`, `aria-valuenow={Math.round(rate)}`, `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-label="..."` trên track.
- **Áp dụng cho 3 ô Tầng 2 (`@md:grid-cols-3`) — chỉ hiện cho học viên nhóm `attention` / `stable` (ẩn ở thẻ `inactive` để giữ gọn sạch):**

| Ô | `data-testid` mới | Điều kiện vẽ thanh | Nhãn & Số `%` | Khi mẫu số = 0 (`null`) |
| --- | --- | --- | --- | --- |
| **1. Chuyên cần tuần** | `weekly-report-student-bar-attendance-${student.studentId}` | `attendance.attendanceRate !== null` | `Chuyên cần tuần` + `{attendance.attendanceRate}%` (`font-mono font-semibold tabular-nums`) | **Không vẽ thanh `0%`**, giữ nguyên text `"Không có lịch học tuần này"` / `"Chưa có buổi đã điểm danh"`. |
| **2. Bài tập & Self Study Plan** | `weekly-report-student-bar-assignments-${student.studentId}` | `assignments.dueCount > 0` | `Hoàn thành BT` + `{Math.round((submittedCount / dueCount) * 100)}%` (`font-mono font-semibold tabular-nums`) | **Không vẽ thanh `0%`**, giữ nguyên text `"Không có bài đến hạn trong tuần"` / lượt nộp luyện tập. |
| **3. Top dạng bài hay sai** | `weekly-report-student-bar-quiz-${student.studentId}` | `objectiveQuiz.totalQuestions > 0 && objectiveQuiz.accuracyRate !== null` | `Độ chính xác Quiz` + `{fmtViPct(accuracyRate)}%` (`font-mono font-semibold tabular-nums`) + dòng phụ `Đúng {correctCount}/{totalQuestions} câu` trước danh sách Top 3 dạng sai | **Không vẽ thanh `0%`**, giữ nguyên text `"Chưa có bài tự chấm tuần này"`. |

---

## 2. Thiết kế bề mặt 2: Email HTML, Bản Văn bản thuần (`text`) & Modal `"Xem khung email"`

### 2.1. Nguyên tắc Email-safe 100%

- **Cấu trúc bắt buộc:** Duy nhất HTML `<table role="presentation" cellpadding="0" cellspacing="0" border="0">` + thuộc tính `bgcolor` + inline CSS.
- **Cấm tuyệt đối:** `<svg>`, `<script>`, `<canvas>`, URL ảnh ngoài (`<img src="...">`), `display: flex`, `display: grid`, CSS custom properties (`var(--*)`), `position: absolute/fixed`.
- **Phòng lỗi Outlook / Gmail:**
  - Mọi `<td>` làm đoạn thanh ngang **phải** chứa `&nbsp;` kèm `height`, `line-height` và `font-size:1px` để email client không collapse chiều cao về `0px`.
  - Mọi giá trị `width="${pct}%"` phải được kẹp an toàn về số nguyên `[0, 100]`; đoạn có giá trị `0` thì **không render `<td>`**.
  - Mọi chuỗi động (tên dạng bài, tên kỹ năng, nhãn) **bắt buộc** escape qua `escapeEmailHtml`.
  - Giữ `max-width:600px` cho khung email chính, co giãn mượt trên Mobile `375px` bên trong `<iframe sandbox="">` của `WeeklyReportEmailPreviewModal` (giữ nguyên `sandbox=""` rỗng).

### 2.2. Khối biểu đồ tổng quan ở Phần 1 (`renderSummaryChartsHtml`)

Chỉ render khi **`partIndex === 1`** và **`summary.totalStudents > 0`**, đặt **ngay dưới bảng 4 ô KPI (`renderSummaryKpiHtml`)** và trước các mục danh sách học viên. Không lặp lại ở Phần 2+.

> **Ghi chú gom link:** Link `"Xem thống kê dạng bài 7 ngày"` (`${appOrigin}/analytics?period=7d`) được đặt duy nhất **1 lần** ngay chân khối Biểu đồ 2.3 (thay vì lặp ở cả khối KPI lẫn khối biểu đồ) để email gọn sạch và tiết kiệm byte.

#### Khối 2.1 — Thanh phân bố trạng thái học viên 100% (4 màu)

- **Cấu trúc:** 1 bảng thanh ngang `width="100%"` gồm tối đa 4 `<td>` (chỉ render ô cho nhóm có `count > 0`), `height="12"`, `border-radius:4px; overflow:hidden` trên bảng/container bao ngoài.
- **Phân bổ bề rộng:** Dùng hàm thuần `computeEmailSegmentWidths` (sàn tối thiểu `1%` cho mỗi nhóm `count > 0`, dồn phần sai số vào nhóm lớn nhất `argmax` để tổng luôn đúng `100%`, không tạo thẻ `<td>` cho nhóm `0` HV).
- **Màu Light / Dark:**
  - `Cần chú ý ngay`: `#dc2626` (`.chart-bar-urgent`)
  - `Cần theo dõi`: `#d97706` (`.chart-bar-watch`)
  - `Ổn định`: `#059669` (`.chart-bar-stable`)
  - `Chưa hoạt động`: `#737373` (`.chart-bar-inactive`)
- **Chú giải ngay dưới thanh:** Các `<span>` inline-block `margin-right:10px; white-space:nowrap` gồm ô vuông màu `8×8px` + nhãn + `{count} HV ({pct}%)`, tự wrap gọn trên Mobile `375px`.

#### Khối 2.2 — Biểu đồ thanh ngang các chỉ số tuần

- **Layout 2 dòng mỗi chỉ số** (không dùng bảng 3 cột cố định để tránh vỡ chữ ở Mobile `375px`):
  - **Dòng 1:** Nhãn bên trái (`font-size:12px; font-weight:600`), giá trị `%` kèm tử/mẫu bên phải (`font-size:12px; font-weight:700`, hoặc `"Chưa có dữ liệu"` màu muted khi mẫu số = 0).
  - **Dòng 2:** *(chỉ render khi mẫu số > 0)* Thanh ngang `width="100%"`, track `.chart-track` (`#e5e5e5` Light / `#333333` Dark), `height="8"`, bên trong 1 bảng `width="100%"` với `<td>` fill rộng `${pct}%` (`clampEmailPct`) + `<td>` trống `${100 - pct}%` (khi `pct === 0` nhưng mẫu số `> 0`, đặt `width="1%"` tối thiểu màu `.chart-bar-urgent` để thấy rõ khác với `"Chưa có dữ liệu"`).
- **Danh sách chỉ số:**
  1. `Chuyên cần` (`overallAttendanceRate`, `{present}/{denom} buổi`)
  2. `Hoàn thành bài tập` (`overallCompletionRate`, `{submitted}/{due} bài`)
  3. `Độ chính xác Quiz` (`overallQuizAccuracyRate`, `{correct}/{total} câu`)
  4. `Nhớ từ vựng` — **chỉ hiển thị khi `(summary.totalVocabReviews ?? 0) > 0`** (`overallVocabRetentionRate`, `{good}/{total} lượt`)
- **Ngưỡng màu:** `>= 80%` `.chart-bar-stable` (`#059669`) · `60–79%` `.chart-bar-watch` (`#d97706`) · `< 60%` `.chart-bar-urgent` (`#dc2626`).

#### Khối 2.3 — Top dạng bài hay sai tuần (tối đa 5 dạng bài)

- **Dữ liệu:** `(summary.topWeakestTypes ?? []).slice(0, 5)` *(đề xuất rút gọn 5 dạng trong Email để tiết kiệm dung lượng — xem điểm đối chiếu `R2` ở Phần 6)*.
- **Trường hợp đặc biệt:**
  - Nếu `(summary.totalQuizQuestions ?? 0) === 0`: chỉ hiện 1 dòng gọn `"Chưa có bài tự chấm trong tuần này."` (không vẽ vùng trống).
  - Nếu `(summary.totalQuizQuestions ?? 0) > 0 && topWeakestTypes.length === 0`: hiện 1 dòng tích cực `"100% câu tự chấm đúng trong tuần này ({total} câu)."`
- **Khi có dạng bài sai (layout 2 dòng mỗi mục):**
  - **Dòng 1:** Bên trái `<strong>{label}</strong> ({skillLabel}){isInsufficientData ? "*" : ""}` (`font-size:12px`, với `isInsufficientData = wt.priority === "insufficient_data"`); bên phải `{errorRate}% sai ({incorrect}/{total})` (`font-size:11px; white-space:nowrap`).
  - **Dòng 2:** Thanh xếp chồng 3 đoạn tổng `100%` (`height="8"`, tính bằng `computeEmailSegmentWidths([wrongCount, skippedCount, Math.max(0, totalQuestions - wrongCount - skippedCount)])`): `Sai` (`.chart-bar-urgent` `#dc2626`) · `Bỏ trống` (`.chart-bar-watch` `#d97706`) · `Đúng` (`.chart-bar-stable` `#059669`), chỉ render `<td>` cho đoạn có `count > 0` *(xem điểm đối chiếu `R2` về `.chart-bar-stable` vs `.chart-track`)*.
- **Chú giải & Link:** Dòng chân `Sai · Bỏ trống · Đúng` (+ `* < 5 câu` nếu có mục `insufficient_data`) + link `"Xem thống kê dạng bài 7 ngày"` (`${appOrigin}/analytics?period=7d`, kiểm qua `isSafeEmailUrl`).

### 2.3. Mini progress bar siêu gọn trong Thẻ học viên Email (`renderStudentHtmlBlock`)

- **Điều kiện hiển thị:**
  - **Chỉ** render cho học viên nhóm `attention` và `stable` (bỏ qua `inactive`).
  - **Chỉ** render khi **`compact === false`** (`students.length <= COMPACT_STUDENT_THRESHOLD = 40`).
  - **Tự ẩn hoàn toàn khi `compact === true` (`> 40` học viên)** để bảo toàn ngân sách Gmail `80 KB` UTF-8 (`GMAIL_CLIP_TARGET_HTML_BYTES = 80_000`, trần cứng `92_000`).
  - Nếu cả 3 chỉ số (`attendanceRate`, `completionRate`, `accuracyRate`) đều là `null`, ẩn luôn cả hàng mini bar.
- **Cấu trúc gọn nhẹ (`~320–450` bytes/thẻ):**
  - 1 bảng `<table role="presentation" width="100%">` gồm **3 cột đều nhau (`width="33%"`)** cách nhau `padding-right:8px` (cột cuối `0`):
    - Cột 1: `CC` + `{rate}%` (hoặc `—`) + thanh `height="4"`
    - Cột 2: `BT` + `{rate}%` (hoặc `—`) + thanh `height="4"`
    - Cột 3: `Quiz` + `{rate}%` (hoặc `—`) + thanh `height="4"`
  - Cột có giá trị `null` hiển thị `—` và **không vẽ thanh `0%`**.
  - Cột có `>= 80%` dùng `.chart-bar-stable`, `60–79%` `.chart-bar-watch`, `< 60%` `.chart-bar-urgent`.

#### Ước tính ngân sách dung lượng (`<= 80 KB` UTF-8)

| Quy mô lớp | Overview charts (Phần 1) | Mini bars trên thẻ HV | Tổng ước tính Phần 1 | Hành vi phân lô |
| --- | --- | --- | --- | --- |
| `1–15` HV (`compact = false`) | `~4.0–4.8 KB` | `~0.4 KB × 15 ≈ 6 KB` | `~25–35 KB` | 1 email duy nhất (rất dư biên) |
| `40` HV (`compact = false`) | `~4.5 KB` | `~0.4 KB × 40 ≈ 16 KB` | `~68–79 KB` *(hoặc tách 2 phần tự động)* | `splitToTargetBudget` tự đo động `part1BaseBytes` + `blockBytes` đảm bảo luôn `<= 80 KB` |
| `41–120` HV (`compact = true`) | `~4.5 KB` | `0 KB` *(tự ẩn)* | Phần 1 luôn `<= 80 KB` | Tách thành `N` phần chuẩn xác, không bao giờ cắt giữa 1 học viên |

### 2.4. Quy tắc Dark Mode trong Email HTML (`@media (prefers-color-scheme: dark)` + `[data-ogsc]`)

Mở rộng trực tiếp mảng `REPORT_DARK_MODE_RULES` trong `packages/api/src/weekly-student-report-email.ts` (khớp 100% với [tech-spec.md §3.3](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/tech-spec.md), tự động phát sinh cả `@media (prefers-color-scheme: dark)` lẫn tiền tố `[data-ogsc]` cho Outlook Web/Desktop):

| Class CSS | Light (inline `style` & `bgcolor`) | Dark (`@media` & `[data-ogsc]`) | Áp dụng |
| --- | --- | --- | --- |
| `.chart-card` | `background:#fafafa; border:1px solid #e5e5e5;` | `background-color:#202020 !important; border-color:#333333 !important;` | Khung chứa khối 3 biểu đồ Phần 1 |
| `.chart-track` | `background:#e5e5e5;` (`bgcolor="#e5e5e5"`) | `background-color:#333333 !important;` | Nền track của mọi thanh ngang & mini bar |
| `.chart-divider` | `border-top:1px solid #e5e5e5;` | `border-top-color:#333333 !important;` | Đường ngăn cách giữa 3 khối biểu đồ Phần 1 |
| `.chart-bar-urgent` | `background:#dc2626;` (`bgcolor="#dc2626"`) | `background-color:#f87171 !important;` *(6.1:1 trên `#202020`)* | Cần chú ý ngay / `< 60%` / Sai |
| `.chart-bar-watch` | `background:#d97706;` (`bgcolor="#d97706"`) | `background-color:#fbbf24 !important;` *(9.6:1)* | Cần theo dõi / `60–79%` / Bỏ trống |
| `.chart-bar-stable` | `background:#059669;` (`bgcolor="#059669"`) | `background-color:#34d399 !important;` *(8.5:1)* | Ổn định / `>= 80%` / Đúng |
| `.chart-bar-inactive` | `background:#737373;` (`bgcolor="#737373"`) | `background-color:#737373 !important;` *(3.4:1 ≥ 3:1 WCAG 1.4.11)* | Chưa có hoạt động |
| `.chart-text-danger` | `color:#991b1b;` | `color:#fca5a5 !important;` | Nhãn số `%` mức `< 60%` |
| `.chart-text-warn` | `color:#92400e;` | `color:#fde68a !important;` | Nhãn số `%` mức `60–79%` |
| `.chart-text-success` | `color:#065f46;` | `color:#6ee7b7 !important;` | Nhãn số `%` mức `>= 80%` |

*(Ghi chú kỹ thuật cho Email preview Modal: `<iframe sandbox="">` kế thừa `color-scheme` của trình duyệt — khi QA kiểm tra Dark mode trong Modal, dùng `page.emulateMedia({ colorScheme: "dark" })` để xác nhận `@media (prefers-color-scheme: dark)` hoạt động chuẩn xác trên cả `600px` lẫn `375px`.)*

### 2.5. Wireframe Email HTML (Desktop `600px` & Mobile `375px`)

#### Desktop `600px` (Phần 1)

```text
+----------------------------------------------------------------------+
| Cô Mỹ Dạy Tiếng Anh                                                  |
| Báo cáo học tập tuần 14/12 – 19/12/2026                              |
| Kỳ tổng hợp từ Thứ 2 14/12 đến 19/12/2026 (giờ VN)                   |
|                                                                      |
| +-------------------------------+----------------------------------+ |
| | 24                            | 3                                | |
| | HV đang học (21 hoạt động)    | Cần chú ý (2 ngay · 1 theo dõi)  | |
| +-------------------------------+----------------------------------+ |
| | 88%                           | 16/20                            | |
| | Chuyên cần (46/52)            | BT nộp/đến hạn · Chờ chấm: 2     | |
| +-------------------------------+----------------------------------+ |
|                                                                      |
| +------------------------------------------------------------------+ |
| | PHÂN BỐ TRẠNG THÁI HỌC VIÊN (24 HV)                              | |
| | [███|█|████████████████████████████████████████████|██████]      | |
| | ■ Ngay: 2 (8%)  ■ Theo dõi: 1 (4%)  ■ Ổn định: 18 (75%)          | |
| | ■ Chưa HĐ: 3 (13%)                                               | |
| |                                                                  | |
| | TỶ LỆ THỰC HIỆN TUẦN                                             | |
| | Chuyên cần                                      88% (46/52 buổi) | |
| | [██████████████████████████████████████████████░░░░░░░]          | |
| | Hoàn thành bài tập                              80% (16/20 bài)  | |
| | [██████████████████████████████████████████░░░░░░░░░░░]          | |
| | Độ chính xác Quiz                               68% (54/80 câu)  | |
| | [███████████████████████████████████░░░░░░░░░░░░░░░░░░]          | |
| | Nhớ từ vựng                                    84% (126/150 lượt)| |
| | [████████████████████████████████████████████░░░░░░░░░]          | |
| |                                                                  | |
| | TOP DẠNG BÀI HAY SAI TUẦN                                        | |
| | True/False/Not Given (Reading)            60% sai (6/10)         | |
| | [█████████████████████████|█████|████████████████████]           | |
| | Matching Headings (Reading)               50% sai (4/8)          | |
| | [████████████████████|█████|█████████████████████████]           | |
| | ■ Sai  ■ Bỏ trống  ■ Đúng  ·  Xem thống kê dạng bài 7 ngày       | |
| +------------------------------------------------------------------+ |
|                                                                      |
| CẦN CHÚ Ý (3)                                                        |
| |= Nguyễn Minh An · IELTS 6.5 Tối                [Cần chú ý ngay]  | |
| |  Lý do: Vắng không bù (1 buổi) · Quá hạn chưa nộp (2 bài)        | |
| |  CC 50%           BT 33%           Quiz 47%     ← ẩn khi >40 HV  | |
| |  [█████░░░░░]     [███░░░░░░░]     [█████░░░░░]                  | |
| |  CC: 1/2 buổi (50%) · không bù 1                                 | |
| |  BT: Nộp 1/3 · quá hạn 2                                         | |
| |  Quiz: Đúng 14/30 (46,7%) · Hay sai: TF/NG (6/10, 60%)           | |
| |  Hồ sơ · Thống kê 7d                                             | |
| +------------------------------------------------------------------+ |
|                                                                      |
| [ Mở báo cáo đầy đủ ]                                                |
| Gửi tới teacher@example.com · Tự động tổng hợp từ Teacher OS.        |
+----------------------------------------------------------------------+
```

#### Mobile `375px` (Phần 1)

```text
+-----------------------------------+
| Báo cáo tuần 14/12 – 19/12/2026   |
| +---------------+---------------+ |
| | 24 HV         | 3 Cần chú ý   | |
| +---------------+---------------+ |
| | 88% CC        | 16/20 BT      | |
| +---------------+---------------+ |
|                                   |
| +-------------------------------+ |
| | PHÂN BỐ TRẠNG THÁI (24 HV)    | |
| | [██|█|██████████████████|███] | |
| | ■ Ngay: 2 (8%)  ■ Theo dõi: 1 | |
| | ■ Ổn định: 18 (75%)           | |
| | ■ Chưa HĐ: 3 (13%)            | |
| |                               | |
| | TỶ LỆ THỰC HIỆN TUẦN          | |
| | Chuyên cần        88% (46/52) | |
| | [███████████████████████░░░░] | |
| | Hoàn thành BT     80% (16/20) | |
| | [█████████████████████░░░░░░] | |
| | Chính xác Quiz    68% (54/80) | |
| | [██████████████████░░░░░░░░░] | |
| |                               | |
| | TOP DẠNG BÀI HAY SAI          | |
| | TF/NG (Reading)   60% (6/10)  | |
| | [███████████|██|██████████]   | |
| | ■ Sai ■ Bỏ trống ■ Đúng       | |
| | Xem thống kê dạng bài 7 ngày  | |
| +-------------------------------+ |
|                                   |
| |= Nguyễn Minh An   [Chú ý ngay]  |
| |  CC 50%     BT 33%    Quiz 47%  |
| |  [█████░░░] [███░░░░] [████░░░] |
| |  CC: 1/2 buổi (50%) · k/bù 1    |
| |  BT: Nộp 1/3 · quá hạn 2        |
| |  Hồ sơ · Thống kê 7d            |
+-----------------------------------+
```

### 2.6. Bản Văn bản thuần (`text/plain`) tương đương 100%

Trong `partIndex === 1`, thêm 3 khối ngay dưới `TỔNG QUAN TUẦN` dùng helper thuần ASCII `renderAsciiBar(pct, 10)` (`#` và `-`, 12 bytes, hiển thị thẳng hàng an toàn trên mọi email client monospace):

```text
TỔNG QUAN TUẦN
- Học viên đang học: 24 (21 hoạt động)
- Cần chú ý: 3 (2 ngay, 1 theo dõi)
- Chuyên cần: 88% (46/52)
- Bài tập nộp/đến hạn: 16/20 · Quá hạn: 4
- Chờ chấm: 2 · Lượt ôn từ vựng: 150

PHÂN BỐ TRẠNG THÁI HỌC VIÊN
- Cần chú ý ngay:   2 HV (8%)   [#---------]
- Cần theo dõi:     1 HV (4%)   [----------]
- Ổn định:         18 HV (75%)  [########--]
- Chưa hoạt động:   3 HV (13%)  [#---------]

TỶ LỆ THỰC HIỆN TUẦN
- Chuyên cần:          [#########-] 88% (46/52 buổi)
- Hoàn thành bài tập:  [########--] 80% (16/20 bài)
- Độ chính xác Quiz:   [#######---] 68% (54/80 câu)
- Nhớ từ vựng:         [########--] 84% (126/150 lượt)

TOP DẠNG BÀI HAY SAI TUẦN
1. True/False/Not Given (Reading): 60% sai (6/10 — 5 sai, 1 bỏ trống, 4 đúng) [######----]
2. Matching Headings (Reading):    50% sai (4/8 — 3 sai, 1 bỏ trống, 4 đúng) [#####-----]
- Xem thống kê dạng bài 7d: https://example.invalid/teacher/analytics?period=7d
```

- Khi mẫu số = 0: ghi rõ `- Độ chính xác Quiz: Chưa có dữ liệu` (không vẽ `[----------] 0%`).
- Khi `(summary.totalVocabReviews ?? 0) === 0`: lược dòng `Nhớ từ vựng` khớp với Email HTML.
- Khi `(summary.totalQuizQuestions ?? 0) === 0`: ghi `- Chưa có bài tự chấm trong tuần này.`
- Link mở báo cáo đầy đủ & từng học viên giữ nguyên như PR #1326.

---

## 3. Hệ màu & Đối chiếu đồng bộ Web UI ↔ Email HTML

| Vai trò ngữ nghĩa | Web UI (`globals.css`, Light / Dark) | Email HTML Light (`inline` / `bgcolor`) | Email HTML Dark (`@media` & `[data-ogsc]`) |
| --- | --- | --- | --- |
| **Cần chú ý ngay / `< 60%` / Sai** | `var(--destructive)` (`0.577 0.245 27.325` / `0.704 0.191 22.216`) | `#dc2626` (chữ `#991b1b`) | `#f87171` (chữ `#fca5a5`) |
| **Cần theo dõi / `60–79%` / Bỏ trống** | `var(--warn)` (`0.555 0.163 48.998` / `0.828 0.189 84.429`) | `#d97706` (chữ `#92400e`) | `#fbbf24` (chữ `#fde68a`) |
| **Ổn định / `>= 80%` / Đúng** | `var(--success)` (`0.42 0.12 165.6` / `0.765 0.177 163.223`) | `#059669` (chữ `#065f46`) | `#34d399` (chữ `#6ee7b7`) |
| **Chưa có hoạt động** | `var(--muted-foreground)` (`0.45 0 0` / `0.708 0 0`) | `#737373` | `#737373` |
| **Nền Card / Hộp biểu đồ** | `bg-card` / `bg-muted/40` | `#fafafa` viền `#e5e5e5` | `#202020` viền `#333333` |
| **Nền Track thanh tiến độ** | `bg-muted` (Recharts) / `bg-border/80 dark:bg-foreground/15` (mini bar) | `#e5e5e5` | `#333333` |
| **Chữ chính / Chữ phụ** | `text-foreground` / `text-muted-foreground` | `#171717` / `#525252` | `#fafafa` / `#a3a3a3` |

- **Typography:** Web dùng `Be Vietnam Pro` cho nhãn và `Geist Mono Variable` + `tabular-nums` cho mọi con số `%`, tử/mẫu và đếm HV. Email dùng `EMAIL_FONT_STACK` + `font-variant-numeric:tabular-nums` (progressive enhancement).
- **Zero hardcode hex trên Web UI:** App web chỉ dùng semantic CSS variables/Tailwind tokens. Mã hex chỉ nằm trong `packages/api/src/weekly-student-report-email.ts` (yêu cầu bắt buộc của trình gửi email).

---

## 4. Ma trận Trạng thái & Accessibility

### 4.1. Trạng thái Loading, Empty & Partial Week

| Trạng thái | Điều kiện | Web UI (`WeeklyReportChartsSection` & thẻ HV) | Email HTML & Văn bản thuần |
| --- | --- | --- | --- |
| **Loading (Initial & Suspense)** | Đang tải API preview hoặc đang nạp lazy chunk Recharts | Khung `WeeklyReportChartsSkeleton` (`data-testid="weekly-report-charts-skeleton"`) mô phỏng **chính xác lưới 2×2 trên `xl` / 1 cột mobile**, chiều cao từng card khớp bản thật (~`240px` hàng 1, ~`310px` hàng 2) để triệt tiêu CLS; dùng `animate-pulse motion-reduce:animate-none bg-muted`. | Không áp dụng (preview modal hiển thị spinner `"Đang dựng khung email xem trước…"` hiện có). |
| **Empty (1) — `0` HV active** | `totalStudents === 0` | Ẩn toàn bộ khối biểu đồ, giữ card `weekly-report-empty-no-students`. | API trả rỗng (`[]`), nút xem khung email & gửi ngay đã disabled. |
| **Empty (2) — `0` hoạt động tuần** | `totalStudents > 0 && inactiveCount === totalStudents` | Giữ banner `weekly-report-empty-no-activity`; BD1 Donut xám 100%; BD2 cả 4 dòng `"Chưa có dữ liệu"`; BD3 empty `"Chưa có dữ liệu bài tự chấm tuần này"`; BD4 empty `"Chưa có hoạt động để so sánh giữa các học viên"`; thẻ HV không vẽ mini bar. | BD1 thanh xám 100%; BD2 3 dòng `"Chưa có dữ liệu"` (ẩn Nhớ từ vựng); BD3 1 dòng `"Chưa có bài tự chấm…"`; thẻ `inactive` không có mini bar. |
| **Empty (3) — `0` quiz tự chấm** | `totalQuizQuestions === 0` | BD2 hàng `Độ chính xác Quiz` ghi `"Chưa có dữ liệu"`; BD3 empty state gọn; BD4 khi chọn `Quiz` hiện empty theo chỉ số; ô 3 trên thẻ HV không vẽ mini bar. | BD2 hàng `Độ chính xác Quiz` ghi `"Chưa có dữ liệu"`; BD3 1 dòng gọn; cột `Quiz` trong mini bar hiện `—`. |
| **Empty (4) — `0` lịch học tuần** | `totalSessionsAttendedDenominator === 0` | BD2 hàng `Chuyên cần` ghi `"Chưa có dữ liệu"`; BD4 khi chọn `Chuyên cần` xử lý rỗng/không vẽ thanh `0%`; ô 1 thẻ HV không vẽ mini bar. | BD2 hàng `Chuyên cần` ghi `"Chưa có dữ liệu"`; cột `CC` trong mini bar hiện `—`. |
| **Empty (5) — `0` bài đến hạn** | `totalAssignmentsDue === 0` | BD2 hàng `Hoàn thành bài tập` ghi `"Chưa có dữ liệu"`; BD4 khi chọn `Hoàn thành BT` xử lý rỗng; ô 2 thẻ HV không vẽ mini bar. | BD2 hàng `Hoàn thành bài tập` ghi `"Chưa có dữ liệu"`; cột `BT` trong mini bar hiện `—`. |
| **Empty (6) — `100%` quiz đúng** | `totalQuizQuestions > 0 && topWeakestTypes.length === 0` | BD2 hàng `Độ chính xác Quiz` màu xanh `100%`; BD3 hiện hộp tích cực `"100% câu tự chấm đúng trong tuần này"`. | BD2 thanh xanh `100%`; BD3 1 dòng tích cực `"100% câu tự chấm đúng trong tuần này ({N} câu)."`. |
| **Partial Week** | `window.isPartialWeek === true` (T2–T6) | Phụ đề khối biểu đồ ghi rõ `" · Số liệu tạm tính đến HH:mm dd/mm (giờ VN)."` đồng bộ với badge `weekly-report-period-badge`. | Header Phần 1 & subject giữ tag `(tạm tính)` và mốc giờ cắt `HH:mm dd/mm (giờ VN)`. |

### 4.2. Checklist Accessibility bắt buộc

- **Wrapper SVG sạch:** `role="img"` + `aria-label` tóm tắt thông điệp chính **chỉ bọc khối SVG Recharts** — tuyệt đối không bọc legend, nút `Xem tất cả`, link `Xem phân tích đầy đủ` hay bộ chọn 3 chỉ số (tránh control focusable bên trong `role="img"`).
- **Bảng tóm tắt cho Screen Reader:** Mỗi trong 4 biểu đồ Web kèm 1 `<table className="sr-only">` (`<caption>`, `<thead>`, `<tbody>`) chứa đầy đủ dữ liệu số (nhóm/số HV/`%`, 4 chỉ số + tử/mẫu, Top 6 dạng bài + Sai/Bỏ trống/Đúng/`%`, Top đang hiển thị HV + chỉ số + nhóm trạng thái).
- **Mini progress bars trên thẻ HV:** Dùng `role="progressbar"`, `aria-valuenow`, `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-label` mô tả rõ (vd. `"Tỷ lệ chuyên cần tuần của Nguyễn Minh An: 50%"`).
- **Không chỉ dựa vào màu sắc:** Mọi lát Donut, thanh tỷ lệ, phân nhóm học viên và dạng bài đều có **nhãn chữ + giá trị `%` + tử/mẫu**; biểu đồ 4 dùng thêm dấu chấm/tiền tố cảnh báo phân biệt học viên `Cần chú ý`.
- **Chuyển động (`prefers-reduced-motion`):** Toàn bộ Recharts đặt `isAnimationActive={false}`; skeleton dùng `motion-reduce:animate-none`; mini bar dùng `duration-150 motion-reduce:transition-none`.
- **Region thông báo:** **Bảo toàn duy nhất 1 `aria-live="polite"`** (`weekly-report-live-region`) trong toàn tab báo cáo tuần — không nhân đôi `aria-live` trong khối biểu đồ.
- **Điều khiển bàn phím:** Bộ chọn chỉ số BD4, nút mở rộng `Xem tất cả`, link `Xem phân tích đầy đủ` đều có `focus-visible:shadow-[var(--focus-ring)]`, kích hoạt bằng `Enter`/`Space`, `aria-pressed` / `aria-expanded` đúng chuẩn.

---

## 5. Bảo toàn `data-testid` PR #1326 & Bảng `data-testid` mới

### 5.1. Cam kết bảo toàn 100% `data-testid` hiện có của PR #1326

Không xóa, không đổi tên, không di chuyển sai ngữ cảnh bất kỳ `data-testid` nào của PR #1326:
- **Header & Tab:** `analytics-tabs`, `analytics-tab-question-types`, `analytics-tab-weekly-report`, `weekly-report-send-now-btn`, `weekly-report-permission-banner`, `weekly-report-live-region`.
- **Config card:** `weekly-report-config-card`, `weekly-report-config-error`, `weekly-report-status-badge`, `weekly-report-enabled-switch`, `weekly-report-recipient-reset-default`, `weekly-report-recipient-input`, `weekly-report-recipient-help`, `weekly-report-send-hour-select`, `weekly-report-delivery-mode-info`, `weekly-report-next-run-label`, `weekly-report-config-revert-btn`, `weekly-report-config-save-btn`.
- **Preview & KPI:** `weekly-report-preview-section`, `weekly-report-period-badge`, `weekly-report-open-email-preview-btn`, `weekly-report-refresh-btn`, `weekly-report-preview-error`, `weekly-report-kpi-total-students`, `weekly-report-kpi-attention`, `weekly-report-kpi-submissions`, `weekly-report-kpi-attendance`, `weekly-report-empty-no-students`, `weekly-report-empty-no-activity`.
- **Filter & Student list:** `weekly-report-filter-bar`, `weekly-report-filter-toggle`, `weekly-report-filter-class`, `weekly-report-filter-search`, `weekly-report-filter-clear`, `weekly-report-empty-filtered`, `weekly-report-student-list`, `weekly-report-load-more-btn`, `weekly-report-student-card-${studentId}`, `weekly-report-student-attention-${studentId}`, `weekly-report-student-profile-link-${studentId}`, `weekly-report-student-stats-link-${studentId}`.
- **Modals & History:** `weekly-report-email-preview-modal`, `weekly-report-email-size-warning`, `weekly-report-email-part-tab-${partIndex}`, `weekly-report-email-format-html`, `weekly-report-email-format-text`, `weekly-report-email-viewport-desktop`, `weekly-report-email-viewport-mobile`, `weekly-report-email-preview-iframe`, `weekly-report-email-preview-text`, `weekly-report-send-modal*`, `weekly-report-history-*`, `weekly-report-retry-confirm-btn`.

### 5.2. Bảng `data-testid` mới (22 ID chuẩn hóa)

| Nhóm | `data-testid` | Phần tử | Mục đích kiểm thử |
| --- | --- | --- | --- |
| **Container & Loading** | `weekly-report-charts-section` | `<section>` bọc toàn khối 4 biểu đồ | Assert hiển thị đúng vị trí giữa 4 KPI & filter bar |
| | `weekly-report-charts-skeleton` | Skeleton fallback cho `React.lazy` & tải đầu | Assert trạng thái Loading khớp lưới 2×2 |
| **Biểu đồ 1 (Donut)** | `weekly-report-chart-status` | Card Biểu đồ 1 *(đồng bộ `tech-spec.md`)* | Scope kiểm thử Donut |
| | `weekly-report-chart-status-img` | `<div role="img">` bọc SVG `PieChart` | Assert `aria-label` không bọc legend |
| | `weekly-report-chart-status-legend` | Khối legend 4 nhóm | Assert đủ 4 nhóm + số HV + `%` (tổng 100%) |
| **Biểu đồ 2 (Tỷ lệ tuần)** | `weekly-report-chart-metrics` | Card Biểu đồ 2 *(đồng bộ `tech-spec.md`)* | Scope kiểm thử 4 tỷ lệ tuần |
| | `weekly-report-chart-metrics-img` | `<div role="img">` bọc SVG `BarChart` | Assert `aria-label` & trạng thái `"Chưa có dữ liệu"` |
| | `weekly-report-chart-metrics-legend` | Chú giải 3 ngưỡng màu | Assert `≥ 80%` / `60–79%` / `< 60%` |
| **Biểu đồ 3 (Top dạng sai)** | `weekly-report-chart-weak-types` | Card Biểu đồ 3 | Scope kiểm thử Stacked Bar |
| | `weekly-report-chart-weak-types-img` | `<div role="img">` bọc SVG Stacked `BarChart` | Assert tối đa 6 dạng bài & 3 series Sai/Bỏ trống/Đúng |
| | `weekly-report-chart-weak-types-link` | Link `"Xem phân tích đầy đủ"` | Assert href `/analytics?period=7d` |
| | `weekly-report-chart-weak-types-empty` | Empty state `0` quiz / `100%` đúng | Assert copy rỗng gọn gàng |
| **Biểu đồ 4 (So sánh HV)** | `weekly-report-chart-student-progress` | Card Biểu đồ 4 | Scope kiểm thử so sánh HV |
| | `weekly-report-chart-student-progress-metric-completion` | Nút `Hoàn thành BT (%)` | Đổi chỉ số + assert `aria-pressed` |
| | `weekly-report-chart-student-progress-metric-attendance` | Nút `Chuyên cần (%)` | Đổi chỉ số + assert thứ tự HV |
| | `weekly-report-chart-student-progress-metric-quiz` | Nút `Độ chính xác Quiz (%)` | Đổi chỉ số + assert xử lý `null` |
| | `weekly-report-chart-student-progress-img` | `<div role="img">` bọc SVG `BarChart` | Assert mặc định ≤ 10 HV, `attention` lên đầu |
| | `weekly-report-chart-student-progress-empty` | Empty state khi all inactive / 0 dữ liệu chỉ số | Assert thông báo rõ theo ngữ cảnh |
| | `weekly-report-chart-student-progress-toggle-all` | Nút `Xem tất cả N` / `Thu gọn về Top 10` | Assert mở rộng khi `> 10` HV & `aria-expanded` |
| **Mini bar thẻ HV** | `weekly-report-student-bar-attendance-${studentId}` | Khối nhãn + track `progressbar` ô 1 | Assert màu ngữ nghĩa & ẩn khi `null` |
| | `weekly-report-student-bar-assignments-${studentId}` | Khối nhãn + track `progressbar` ô 2 | Assert `%` bài tập & ẩn khi `dueCount === 0` |
| | `weekly-report-student-bar-quiz-${studentId}` | Khối nhãn + track `progressbar` ô 3 | Assert `%` quiz & ẩn khi `totalQuestions === 0` |

> **Lưu ý Email HTML:** Trong `packages/api/src/weekly-student-report-email.ts`, **không** chèn `data-testid` vào từng ô `<td>` thanh ngang nhằm tiết kiệm tối đa dung lượng byte dưới ngưỡng Gmail `80 KB`; thay vào đó dùng các semantic CSS classes (`.chart-card`, `.chart-track`, `.chart-divider`, `.chart-bar-urgent`, `.chart-bar-watch`, `.chart-bar-stable`, `.chart-bar-inactive`, `.chart-text-danger`, `.chart-text-warn`, `.chart-text-success`) khớp `tech-spec.md` để kiểm thử tự động và hỗ trợ Dark Mode.

---

## 6. Đồng bộ kỹ thuật với `tech-spec.md` (Khoa) & Trả lời đối chiếu Đợt 1

### 6.1. Mở rộng `WeeklyReportSummary` (đã khớp 100% `tech-spec.md` §1.2)

Tất cả 8 trường additive đều được cộng dồn trực tiếp trong vòng lặp `for (const acc of accumulators.values())` tại `apps/server/src/lib/weekly-student-report/aggregate.ts` (0 DB migration, 0 truy vấn DB mới, kèm factory `createEmptyWeeklyReportSummary()` và hằng `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`):

| Trường `WeeklyReportSummary` | Kiểu | Quy tắc tính & Bất biến |
| --- | --- | --- |
| `totalQuizQuestions` | `number` | Cộng `acc.objective.totalQuestions` |
| `totalQuizCorrect` | `number` | Cộng `acc.objective.correctCount` |
| `totalQuizWrong` | `number` | Cộng `acc.objective.wrongCount` |
| `totalQuizSkipped` | `number` | Cộng `acc.objective.skippedCount` |
| `overallQuizAccuracyRate` | `number \| null` | `computeAccuracyErrorRates(totalQuizCorrect, totalQuizQuestions).accuracyRate` (1 chữ số thập phân, đồng bộ PR #1325); `null` khi `totalQuizQuestions === 0` |
| `totalVocabGoodReviews` | `number` | Cộng `acc.vocab.goodReviews` |
| `overallVocabRetentionRate` | `number \| null` | `Math.round((totalVocabGoodReviews / totalVocabReviews) * 100)` (số nguyên `0..100`); `null` khi `totalVocabReviews === 0` |
| `topWeakestTypes` | `WeeklyReportWeakQuestionType[]` *(max 6)* | **Bắt buộc gộp toàn bộ `acc.objective.byType` (kể cả bucket đúng 100%) vào `orgWeakTypeMap` trước khi lọc `incorrectCount > 0`** để giữ đúng mẫu số toàn tổ chức; sắp xếp qua `compareQuestionTypeStatItems(a, b, "incorrect_desc")` và cắt tối đa 6 phần tử. Trên Web/Email, suy diễn `correctCount = Math.max(0, totalQuestions - wrongCount - skippedCount)` và `isReliable = totalQuestions >= MIN_RELIABLE_QUESTIONS` — không cần tạo interface mới. |

### 6.2. Trả lời trực tiếp 7 câu hỏi đối chiếu của Khoa (`tech-spec.md` §6.2)

| # | Câu hỏi từ `tech-spec.md` §6.2 | Chốt UX |
| --- | --- | --- |
| **1** | Dạng biểu đồ phân bổ học viên trên Web (Card 1): Donut vs thanh ngang 100%? | **Chọn Donut (`PieChart`)** có tổng số HV ở tâm, legend 4 nhóm xuống dưới Donut trên `375px`/`768px` và đặt cạnh phải trên `xl` (`>= 1280px`). Truyền `fill` trực tiếp trên object `data` (không dùng `<Cell>`). |
| **2** | Phạm vi dữ liệu biểu đồ vs bộ lọc danh sách? | **Xác nhận:** Đặt khối biểu đồ toàn trung tâm ngay dưới 4 KPI card và phía trên `weekly-report-filter-bar`, kèm phụ đề rõ *"đồng bộ với email gửi đi — không thay đổi theo bộ lọc danh sách bên dưới."* |
| **3** | Biểu đồ Top dạng bài yếu trong Email: stacked 3 màu (`Sai`/`Bỏ trống`/`Đúng`) vs 2 phần lỗi trên track xám? | **Đề xuất stacked 3 màu** (`Sai` `.chart-bar-urgent` · `Bỏ trống` `.chart-bar-watch` · `Đúng` `.chart-bar-stable` xanh) để đồng nhất thị giác với `QuestionTypeAccuracyChart` PR #1325. |
| **4** | Trạng thái rỗng khi `totalQuizQuestions === 0`? | **Đề xuất giữ Card 3 với empty state gọn** (`"Chưa có dữ liệu bài tự chấm tuần này"`) kèm link `"Xem phân tích đầy đủ"` thay vì ẩn hẳn card, giúp bố cục lưới ổn định và người dùng hiểu ngay vì sao tuần đó chưa có biểu đồ dạng bài. |
| **5** | Tuần chưa có hoạt động (`inactiveCount === totalStudents`)? | **Giữ nguyên các card biểu đồ** kèm trạng thái `"Chưa có dữ liệu"` rõ ràng (BD1 Donut xám 100%, BD2 nhãn `"Chưa có dữ liệu"`, BD3 & BD4 empty state gọn) ngay dưới banner `weekly-report-empty-no-activity` để giáo viên xác nhận không có hoạt động thay vì thấy màn hình trắng. |
| **6** | Ngưỡng màu thống nhất (`>= 80%` xanh / `60–79%` vàng / `< 60%` đỏ)? | **Xác nhận 100%** cho cả 4 chỉ số trên Web UI, Email HTML và mini progress bars trên thẻ học viên. |
| **7** | Tên tiếng Việt cuối cùng & `data-testid`? | Nhãn trạng thái: Web đầy đủ (`Cần chú ý ngay`, `Cần theo dõi`, `Ổn định`, `Chưa có hoạt động`), Email gọn (`Ngay`, `Theo dõi`, `Ổn định`, `Chưa HĐ`). Danh sách 22 `data-testid` chốt tại Phần 5.2 (đã đồng bộ tiền tố `weekly-report-chart-status`, `weekly-report-chart-metrics`, `weekly-report-chart-weak-types` với `tech-spec.md`). |

### 6.3. 4 điểm chênh lệch giữa `ux-spec.md` và `tech-spec.md` cần Minh/Khoa chốt trong `reconciliation.md`

| Mã | Điểm chênh lệch | `ux-spec.md` (theo brief) | `tech-spec.md` (Khoa) | Đề xuất chốt |
| --- | --- | --- | --- | --- |
| **R1** | **Biểu đồ 4 — So sánh tiến độ theo học viên** | Có đủ **4 biểu đồ** trong lưới 2×2 `xl:grid-cols-2`, bộ chọn 3 chỉ số (`Hoàn thành BT` / `Chuyên cần` / `Quiz`), mặc định Top 10 `attention` trước + nút mở rộng. | Hiện đặc tả **3 card** (`status`, `metrics`, `weak-types`). | **Đưa Biểu đồ 4 vào Đợt 2B** vì đọc thuần từ `preview.students[]` (0 thay đổi backend/DB/email) và đã được yêu cầu tường minh trong brief. |
| **R2** | **Email: Top dạng bài hay sai** | Giới hạn tối đa **5 dạng** trong Email (tiết kiệm byte), phần `Đúng` tô xanh `.chart-bar-stable`. | Giới hạn tối đa **6 dạng** (`WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX`), phần `Đúng` tô nền xám `.chart-track`. | Chốt **5 dạng trong Email** (Web vẫn giữ 6 dạng) và xác nhận màu phần `Đúng` (`.chart-bar-stable` xanh đồng bộ Web hay `.chart-track` xám nhẹ mắt). |
| **R3** | **Hiển thị mẫu số = 0 & Empty state** | Dùng nhãn chữ **`"Chưa có dữ liệu"`** (không chỉ `"—"` đơn độc); giữ Card 3 empty state gọn; Email **ẩn dòng `Nhớ từ vựng`** khi `totalVocabReviews === 0`. | Dùng `"—"` ở BD2/Email; ẩn hẳn Card 3 khi `totalQuizQuestions === 0`; luôn hiện 4 dòng Email. | Chốt theo `ux-spec.md` (chữ `"Chưa có dữ liệu"` dễ hiểu hơn `"—"` với giáo viên, ẩn `Nhớ từ vựng` trong Email khi org không dùng từ vựng). |
| **R4** | **Mini bar trên `WeeklyReportStudentCard`** | **3 thanh mini progress bar** (`Chuyên cần`, `Hoàn thành BT`, `Độ chính xác Quiz`) theo brief, giữ thẻ thoáng. | Thêm cả thanh `vocab` và thanh lỗi dưới từng dòng dạng yếu (`weekly-report-student-weak-bar-*`). | Giữ V1 gọn **3 thanh chính** (`attendance`, `assignments`, `quiz`); nếu cần, chốt bổ sung thanh phụ cho dạng yếu sau khi xem ảnh POT thực tế. |

---

## 7. Checklist tự kiểm trước bàn giao

- [x] File duy nhất do Linh ghi/sửa: `plans/261222-weekly-report-visual-charts/ux-spec.md` (không chạm `tech-spec.md`, code hay config).
- [x] Đã đọc và đồng bộ trực tiếp với `plans/261222-weekly-report-visual-charts/tech-spec.md` (8 trường `WeeklyReportSummary`, `totalQuiz*`, Recharts v3 không `<Cell>`, 10 rule `.chart-*`, `computeEmailSegmentWidths`, `clampEmailPct`, `renderAsciiBar`, prefix `data-testid`).
- [x] Zero PII: chỉ dùng `teacher@example.com`, `owner@example.com`, `https://example.invalid` và tên học viên mẫu.
- [x] 0 DB migration, 0 truy vấn DB phát sinh (chỉ mở rộng tổng hợp sẵn có trong `aggregateWeeklyStudentReport`).
- [x] Bao phủ đầy đủ 2 bề mặt: Web UI (4 biểu đồ lazy-load + mini progress bars trên `WeeklyReportStudentCard`) và Email HTML `<table>` email-safe (0 `<svg>`, 0 `<script>`, 0 ảnh ngoài) + Dark Mode (`@media` + `[data-ogsc]`) + `text/plain`.
- [x] Responsive đủ 3 viewport (`1440×900`, `768×1024`, `375×812` + reflow `320px`) và Light/Dark mode.
- [x] Đầy đủ trạng thái Loading (skeleton khớp chiều cao), Empty (6 trường hợp), Partial Week và Accessibility (`aria-label`, `sr-only` table, `role="progressbar"`, không chỉ dựa màu, `prefers-reduced-motion`).
- [x] Bảo toàn 100% `data-testid` của PR #1326 và liệt kê đầy đủ 22 `data-testid` mới.
- [x] Trả lời đầy đủ 7 câu hỏi của Khoa (`tech-spec.md` §6.2) và tách rõ 4 điểm chênh lệch (`R1`–`R4`) cần chốt trong `reconciliation.md`.
