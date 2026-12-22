# Reconciliation — Đối chiếu & Chốt quyết định liên vai trò (`weekly-report-visual-charts`)

- **Feature / Nhánh:** `feat/weekly-report-visual-charts` (nền `origin/develop @ ad375dbf`, đã gồm PR #1325 + PR #1326)
- **Worktree:** `/data/projects/teacher-os-feat-weekly-report-charts`
- **Ngày chốt:** `2026-12-22`
- **Nguồn đối chiếu:**
  - [ux-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/ux-spec.md) (Linh — UX Designer)
  - [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/tech-spec.md) (Khoa — System Architect)
- **Trạng thái:** `ĐÃ CHỐT — Nguồn chân lý tối cao cho Đợt 2 (2A → 2B → 2C), Đợt 3 (QA Gate) & Đợt 4 (PR & Release)`

> [!IMPORTANT]
> **Ràng buộc cứng & Nguyên tắc Zero PII:**
> - **0 DB migration:** Không thêm, sửa hoặc xóa bất kỳ file nào trong `packages/db/`.
> - **0 truy vấn DB phát sinh:** Toàn bộ chỉ số mới tính in-memory từ dữ liệu sẵn có của `aggregateWeeklyStudentReport` (bài test spy 65 HV / 60 lớp giữ nguyên `singleExecuteCount === 1`, `batchCallCount === 1`, `maxParams <= 100`).
> - **Backward-compatible 100% với `weekly_student_report_run.summary_json` cũ:** `WeeklyReportRunItem.summary` giữ nguyên kiểu `Partial<WeeklyReportSummary>`; mọi consumer Web & Email coalesce an toàn.
> - **Zero PII:** Tuyệt đối không hardcode địa chỉ email thật của giáo viên/học viên trong đặc tả, mã nguồn, test hay fixture. Chỉ dùng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`).

---

## 1. Giải quyết dứt điểm 4 điểm chênh lệch (`R1`–`R4`)

### `R1` — Web UI giữ đủ 4 biểu đồ (`WeeklyReportChartsSection`, Recharts v3 lazy-load)
- **Chốt:** Triển khai đủ **4 biểu đồ** theo `ux-spec.md` §1.3 trong lưới responsive:
  - **Desktop `1440×900` (`>= xl`):** `2×2` (`xl:grid-cols-2`).
  - **Tablet `768×1024` (`md`):** Hàng 1 hai cột (`md:grid-cols-2` cho BD1 & BD2) + Hàng 2 full-width (`xl:grid-cols-2` cho BD3 & BD4).
  - **Mobile `375×812` & reflow `320px`:** `1` cột xếp dọc (`grid-cols-1`).
- **4 biểu đồ chuẩn:**
  1. **`weekly-report-chart-status` — Phân bố nhóm học viên (Donut `PieChart`):** Truyền `fill` trực tiếp trên từng object `data` (tuyệt đối **không dùng `<Cell>`** đã deprecated trên `recharts@^3.10.1`), tâm hiển thị tổng HV, legend cố định đủ 4 dòng (`Cần chú ý ngay`, `Cần theo dõi`, `Ổn định`, `Chưa có hoạt động`).
  2. **`weekly-report-chart-metrics` — Tỷ lệ thực hiện tuần (Horizontal Bar `0–100%`):** 4 hàng cố định (`Chuyên cần`, `Hoàn thành bài tập`, `Độ chính xác Quiz`, `Tỷ lệ nhớ từ vựng`).
  3. **`weekly-report-chart-weak-types` — Top dạng bài hay sai trong tuần (Horizontal Stacked Bar):** Tối đa **6** dạng bài từ `summary.topWeakestTypes` (`Sai` / `Bỏ trống` / `Đúng`, đồng nhất PR #1325), kèm link `"Xem phân tích đầy đủ"` sang `/analytics?period=7d`.
  4. **`weekly-report-chart-student-progress` — So sánh tiến độ theo học viên (Horizontal Bar):** Đọc thuần từ `preview.students[]` (**0 đổi backend/DB/email**), bộ chọn 3 chỉ số (`Hoàn thành BT (%)` mặc định / `Chuyên cần (%)` / `Độ chính xác Quiz (%)`), xếp ưu tiên `attention` (`urgent` trước `watch`) → `stable` → `inactive` (tăng dần theo chỉ số đang chọn, `null` xuống cuối mỗi nhóm), mặc định Top 10 + nút `Xem tất cả {N} học viên` / `Thu gọn về Top 10` (cuộn dọc `max-h-[520px]` khi mở rộng).
- **Helper thuần `apps/web/src/components/weekly-reports/weekly-report-charts-data.ts`:** 0 import React/Recharts/DOM, bổ sung thêm `buildStudentProgressChartData(...)` để unit-test 100% bằng Vitest.
- **Vị trí & Lazy-load:** Đặt ngay dưới 4 thẻ KPI `StatCard` (và dưới banner `weekly-report-empty-no-activity` nếu có) và ngay phía trên `weekly-report-filter-bar`. Lazy-load bằng `React.lazy` + `Suspense` với `WeeklyReportChartsSkeleton` (`weekly-report-charts-skeleton`), tuân thủ `code-splitting-guard.test.ts` và `isAnimationActive={false}` trên toàn bộ series.

### `R2` — Email HTML Top dạng bài hay sai & gom link `/analytics?period=7d`
- **Chốt giới hạn số dạng bài:**
  - Contract `WeeklyReportSummary.topWeakestTypes` & Web UI giữ tối đa **`6` dạng bài** (`WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`).
  - Email HTML (`renderOrgWeakTypesChartHtml`) & bản Plain-text hiển thị tối đa **`5` dạng bài** (`WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX = 5`) để giữ gọn khối biểu đồ Phần 1 (`<= 6_144` bytes UTF-8).
- **Chốt màu thanh xếp chồng 3 phần trong Email:** Đồng bộ trực quan với Web/PR #1325:
  - `Sai`: `#dc2626` / Dark `#f87171` (`.chart-bar-urgent`)
  - `Bỏ trống`: `#d97706` / Dark `#fbbf24` (`.chart-bar-watch`)
  - **`Đúng`:** `#059669` / Dark `#34d399` (`.chart-bar-stable`)
- **Chốt gom link `"Xem thống kê dạng bài 7 ngày"` (`${appOrigin}/analytics?period=7d`):**
  - Hiển thị **duy nhất 1 lần** ở chân khối biểu đồ Top dạng bài hay sai trong Phần 1 (không lặp lại ở `renderSummaryKpiHtml` khi khối biểu đồ Phần 1 được render; chỉ giữ fallback trong `renderSummaryKpiHtml` nếu `totalStudents === 0`).

### `R3` — Hiển thị mẫu số = 0 (`null`) & Empty states
- **Chốt nhãn mẫu số = 0:** Dùng chữ **`"Chưa có dữ liệu"`** (không chỉ `"—"` đơn độc) ở:
  - Web BD2 (`Tỷ lệ thực hiện tuần`) & BD4 (`So sánh tiến độ theo học viên`).
  - Email khối tỷ lệ tuần (HTML & Plain-text).
  - Tuyệt đối không vẽ thanh `0%` khi mẫu số = 0 (khung track rỗng trên Web; không vẽ thanh trên Email). Chỉ vẽ vạch tối thiểu `3px` Web / `1%` Email màu đỏ khi mẫu số `> 0` và tử số `= 0`.
  - Riêng mini bar 3 cột hẹp trong thẻ học viên email dùng ký tự `—` khi `null` và ẩn thanh để không tràn cột trên Mobile `375px`.
- **Chốt Empty state Card 3 (`Top dạng bài hay sai`):**
  - **Web UI:** Luôn hiển thị card để giữ cân đối lưới `2×2`; dùng empty state `weekly-report-chart-weak-types-empty` khi `totalQuizQuestions === 0` (`"Chưa có dữ liệu bài tự chấm tuần này"`) hoặc khi `totalQuizQuestions > 0 && topWeakestTypes.length === 0` (`"100% câu tự chấm đúng trong tuần này"`).
  - **Email HTML & Plain-text:** Hiện 1 dòng gọn `"Chưa có bài tự chấm trong tuần này."` khi `totalQuizQuestions === 0` và `"100% câu tự chấm đúng trong tuần này ({N} câu)."` khi `totalQuizQuestions > 0 && topWeakestTypes.length === 0`.
- **Chốt ẩn dòng `Nhớ từ vựng`:**
  - **Email HTML & Plain-text:** Ẩn dòng `Nhớ từ vựng` khi `(summary.totalVocabReviews ?? 0) === 0`.
  - **Web UI (BD2):** Vẫn giữ đủ 4 hàng cố định, hàng `Tỷ lệ nhớ từ vựng` hiển thị `"Chưa có dữ liệu"` khi `totalVocabReviews === 0`.

### `R4` — Mini progress bars trên `WeeklyReportStudentCard` (Web) & Thẻ học viên (Email)
- **Web (`WeeklyReportStudentCard`):** Giữ gọn đúng **3 thanh mini progress bar chính** cho học viên active (`attention` / `stable`; ẩn hoàn toàn với `inactive` và ẩn từng thanh khi mẫu số = 0):
  1. `weekly-report-student-bar-attendance-${studentId}` — Chuyên cần (`attendance.attendanceRate`)
  2. `weekly-report-student-bar-assignments-${studentId}` — Hoàn thành BT (`assignments.dueCount > 0`)
  3. `weekly-report-student-bar-quiz-${studentId}` — Độ chính xác Quiz (`objectiveQuiz.totalQuestions > 0 && objectiveQuiz.accuracyRate !== null`)
  - Track `h-1.5 w-full overflow-hidden rounded-full bg-border/80 dark:bg-foreground/15`, fill `bg-success` / `bg-warn` / `bg-destructive`, `min-w-[3px]` khi `0%` thực sự.
  - Gắn đầy đủ `role="progressbar"`, `aria-valuenow={Math.round(rate)}`, `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-label`.
- **Email (`renderStudentMiniBarsHtml`):** 1 bảng 3 cột đều nhau (`CC`, `BT`, `Quiz`, `height="4"`, `<= 450 UTF-8 bytes/card`), **tự ẩn hoàn toàn (`""`)** khi `compact === true` (`students.length > COMPACT_STUDENT_THRESHOLD = 40`) **hoặc** `student.group === "inactive"` **hoặc** cả 3 giá trị đều `null`.

---

## 2. Chia sẻ hằng số & helper toán học thuần (tránh lọt email HTML vào bundle Web)

Đặt chung trong `packages/api/src/weekly-student-report-contracts.ts` (và re-export `clampEmailPct`, `computeEmailSegmentWidths` từ `packages/api/src/weekly-student-report-email.ts` để giữ tên hàm khớp `tech-spec.md`):
- `WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`
- `WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX = 5`
- `createEmptyWeeklyReportSummary(): WeeklyReportSummary`
- `clampEmailPct(value: number): number`
- `computeEmailSegmentWidths(counts: readonly number[]): number[]`

Nhờ đó `apps/web` chỉ import từ `@teacher-os/api/weekly-student-report-contracts`, **tuyệt đối không kéo code render email HTML vào bundle trình duyệt**.

---

## 3. Đồng nhất hệ màu, ngưỡng ngữ nghĩa & Dark Mode

- **Ngưỡng màu thống nhất (Web, Email & Mini bars):**
  - `>= 80%`: Tốt (`var(--success)` / Email Light `#059669`, Dark `#34d399`, text `#065f46` / `#6ee7b7`)
  - `60%–79,9%`: Trung bình (`var(--warn)` / Email Light `#d97706`, Dark `#fbbf24`, text `#92400e` / `#fde68a`)
  - `< 60%`: Cần chú ý (`var(--destructive)` / Email Light `#dc2626`, Dark `#f87171`, text `#991b1b` / `#fca5a5`)
- **Nhóm trạng thái học viên:** `Cần chú ý ngay` (`destructive` / `#dc2626`), `Cần theo dõi` (`warn` / `#d97706`), `Ổn định` (`success` / `#059669`), `Chưa có hoạt động` (`muted-foreground` / `#737373`).
- **10 rule Dark Mode email `.chart-*`:** Bổ sung đầy đủ vào `REPORT_DARK_MODE_RULES` (`.chart-card`, `.chart-track`, `.chart-divider`, `.chart-bar-urgent`, `.chart-bar-watch`, `.chart-bar-stable`, `.chart-bar-inactive`, `.chart-text-danger`, `.chart-text-warn`, `.chart-text-success`) — tự động phát cho cả `@media (prefers-color-scheme: dark)` lẫn `[data-ogsc]`.

---

## 4. Quy tắc bắt buộc cho Email HTML & Plain-text

- **0** `<svg>`, **0** `<script>`, **0** `<img>` / `url()`, **0** `display: flex` / `grid` / `calc()` / CSS custom property `var(--*)`.
- Mọi nhãn động qua `escapeEmailHtml(truncateText(..., maxLen))`.
- Mọi ô `<td>` thanh ngang chứa `&nbsp;` kèm `font-size:1px;line-height:1px;height:...px;` và `bgcolor` fallback cho Outlook desktop; không render `<td>` có width `0%`.
- Khối biểu đồ Phần 1 chỉ render khi `partIndex === 1 && summary.totalStudents > 0`, tổng dung lượng `<= 6_144` bytes UTF-8.
- Stress test bắt buộc phủ `1 / 15 / 40 / 60 / 120` học viên tên dài: mọi phần `<= 80_000` bytes target (+ dung sai test hiện có) và **luôn** `<= 92_000` bytes hard ceiling; giữ nguyên ngữ nghĩa `renderWeeklyStudentReportFixedBatch` cho retry.
- Bản `text/plain` hiển thị tương đương 3 khối (`PHÂN BỐ TRẠNG THÁI HỌC VIÊN`, `TỶ LỆ THỰC HIỆN TUẦN`, `TOP DẠNG BÀI HAY SAI TUẦN`) dùng `renderAsciiBar(pct, 10)`.

---

## 5. `data-testid` & Accessibility

- **Bảo toàn 100%** toàn bộ `data-testid` hiện có của PR #1326.
- **22 `data-testid` mới trên Web** tuân theo đúng bảng tại [ux-spec.md §5.2](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/ux-spec.md) (`weekly-report-charts-section`, `weekly-report-charts-skeleton`, `weekly-report-chart-status*`, `weekly-report-chart-metrics*`, `weekly-report-chart-weak-types*`, `weekly-report-chart-student-progress*`, `weekly-report-student-bar-{attendance,assignments,quiz}-${studentId}`).
- **Email HTML:** Không gắn `data-testid` vào từng `<td>` thanh ngang để tiết kiệm dung lượng dưới `80 KB`; dùng semantic classes `.chart-*`.
- **A11y:** `role="img"` chỉ bọc SVG Recharts (legend, nút, link nằm ngoài); kèm `<table className="sr-only">` cho 4 biểu đồ Web; `role="progressbar"` cho 3 mini bar thẻ HV; giữ duy nhất **1** `aria-live="polite"` (`weekly-report-live-region`) trong toàn tab.

---

## 6. Lộ trình thực thi tiếp theo

1. **Đợt 2A (Backend / API / Email-safe Charts — Hải):** `packages/api/src/weekly-student-report-{contracts,email}{,.test}.ts`, `apps/server/src/lib/weekly-student-report/aggregate{,.test}.ts`, `apps/server/src/routes/weekly-reports.test.ts`.
2. **Đợt 2B (Web Frontend Recharts lazy-load — Hải):** `weekly-report-charts-data{,.test}.ts`, `weekly-report-charts-section{,.test}.tsx`, `weekly-report-preview-section.tsx`, `weekly-report-student-card.tsx`, cập nhật fixtures `weekly-report-tab.test.tsx`, `weekly-reports.test.ts`, `analytics.test.tsx`.
3. **Đợt 2C (E2E & Visual POT — Hải):** mở rộng `apps/e2e/specs/weekly-student-email-report.spec.ts` + chụp ảnh POT 3 viewport (`1440×900`, `768×1024`, `375×812`) Light & Dark cho Web charts, student card mini bars và Modal Email Preview (`page.emulateMedia({ colorScheme: mode })` song song toggle theme).
4. **Đợt 3 (Quality Gate — Trang):** kiểm định độc lập toàn diện & duyệt ảnh POT.
5. **Đợt 4 (PR & Release — Đức):** đẩy nhánh `feat/weekly-report-visual-charts`, mở PR vào `develop` & review độc lập (tạm hoãn promote `main` cho đến khi PR này pass Staging QC).
