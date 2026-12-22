# QA Gate Report — Biểu đồ thống kê trực quan cho Báo cáo học tập hằng tuần (`weekly-report-visual-charts`)

## 1. Thông tin chung & Phán quyết Quality Gate

- **Feature / Nhánh:** `feat/weekly-report-visual-charts` (nền `origin/develop @ ad375dbf`)
- **Worktree:** `/data/projects/teacher-os-feat-weekly-report-charts`
- **Các commit kiểm định (3 commits):**
  - `9a482a70` — `feat(api,server): add weekly report chart aggregates and email-safe HTML table charts`
  - `3386a11c` — `feat(web): add weekly report Recharts overview charts and student card progress bars`
  - `2bc95f2c` — `test(e2e): verify weekly report Recharts, student progress bars, and email-safe charts`
- **Phạm vi diff (`origin/develop..HEAD`):** `17 files changed, 5602 insertions(+), 165 deletions(-)`
- **Tài liệu đối chiếu:**
  - [reconciliation.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/reconciliation.md) *(nguồn chân lý tối cao — R1–R4)*
  - [ux-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/ux-spec.md)
  - [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/tech-spec.md)
- **Ngày kiểm định:** `2026-12-22`
- **Người kiểm định:** `Trang (Test Architect)`

> [!IMPORTANT]
> **Phán quyết Quality Gate:** **`PASS`** *(0 P0 · 0 P1 · 4 P2 không chặn release — đủ điều kiện chuyển Đợt 4 PR & Release vào `develop`)*

---

## 2. Bảng đối chiếu Tiêu chí Done & Ràng buộc cứng (`R1`–`R4`)

| Hạng mục / Ràng buộc | Trạng thái | Bằng chứng kiểm chứng trực tiếp |
| --- | --- | --- |
| **0 DB migration / 0 thay đổi `packages/db/`** | **PASS** | `git diff origin/develop..HEAD -- packages/db/` trả về rỗng hoàn toàn. |
| **0 truy vấn DB phát sinh** | **PASS** | Toàn bộ 8 trường additive của `WeeklyReportSummary` (`totalQuizQuestions`, `totalQuizCorrect`, `totalQuizWrong`, `totalQuizSkipped`, `overallQuizAccuracyRate`, `totalVocabGoodReviews`, `overallVocabRetentionRate`, `topWeakestTypes`) được tổng hợp in-memory qua `orgWeakTypeMap` ngay trong vòng lặp `accumulators.values()` hiện có tại [aggregate.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/aggregate.ts). Test spy 65 HV / 60 lớp tại [aggregate.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/aggregate.test.ts) giữ nguyên `singleExecuteCount === 1`, `batchCallCount === 1`, `maxParams <= 100`. Ca chéo học viên (HV A `10/10` đúng + HV B `2/10` đúng trên `reading:tfng`) gộp đủ mẫu số toàn tổ chức cho `errorRate = 40%` (không bị sai thành `80%`); cắt top 6 deterministic (`WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6`). |
| **Backward-compatible 100% `summary_json` PR #1326** | **PASS** | `WeeklyReportRunItem.summary` giữ nguyên kiểu `Partial<WeeklyReportSummary>` qua `parseRunSummaryJson` ([service.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/lib/weekly-student-report/service.ts)). Test `GET /runs` tại [weekly-reports.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/server/src/routes/weekly-reports.test.ts) xác nhận đọc bản ghi 19 trường legacy không lỗi và giữ nguyên `undefined` cho cả 8 trường mới (không bịa số). Toàn bộ helper biểu đồ Email (`renderStatusDistributionBarHtml`, `renderWeeklyMetricsBarsHtml`, `renderOrgWeakTypesChartHtml`, `renderSummaryChartsHtml`) và Web (`buildStatusDistributionData`, `buildWeeklyMetricsComparisonData`, `buildOrgWeakTypesChartData`) đều nhận `Partial<WeeklyReportSummary>`, coalesce an toàn, `0` `NaN`. |
| **Bảo mật Email HTML (`R2`, `R3`)** | **PASS** | Kiểm tra tĩnh và test trên [weekly-student-report-email.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-email.ts): `0` `<svg>`, `0` `<script>`, `0` `<img>`, `0` `url()`, `0` `display: flex/grid`, `0` `calc()`, `0` `var(--*)`, `0` `width="0%"`, `0` `NaN`. Mọi nhãn động đi qua `sanitizeEmailHeaderText` + `escapeEmailHtml` (đã test payload `<script>x</script>\u202E` chống XSS & BiDi control chars). |
| **Dark Mode Email & `.chart-*` (`R2`)** | **PASS** | `REPORT_DARK_MODE_RULES` bổ sung đầy đủ **10 rule** `.chart-*` (`.chart-card`, `.chart-track`, `.chart-divider`, `.chart-bar-urgent`, `.chart-bar-watch`, `.chart-bar-stable`, `.chart-bar-inactive`, `.chart-text-danger`, `.chart-text-warn`, `.chart-text-success`) và phát cho **cả** `@media (prefers-color-scheme: dark)` lẫn `[data-ogsc]`. |
| **Top dạng bài email, gom link & Empty states (`R2`, `R3`)** | **PASS** | Email giới hạn tối đa `5` dạng bài (`WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX = 5`), thanh xếp chồng 3 màu đồng bộ Web (`Sai` `#dc2626` / `Bỏ trống` `#d97706` / `Đúng` `#059669`). Link `/analytics?period=7d` (`Xem thống kê dạng bài 7 ngày`) xuất hiện **duy nhất 1 lần** ở chân khối biểu đồ Phần 1 (chỉ fallback trong `renderSummaryKpiHtml` khi `totalStudents === 0`). Mẫu số `= 0` hiển thị `"Chưa có dữ liệu"` (không vẽ thanh `0%`), `0%` thực sự vẽ vạch tối thiểu `1%` đỏ, ẩn dòng `Nhớ từ vựng` trong Email khi `totalVocabReviews === 0`, 1 dòng gọn khi `0` quiz hoặc `100%` đúng. |
| **Gmail Clip Budget & Retry Batch (`R4`)** | **PASS** | Khối biểu đồ Phần 1 (`renderSummaryChartsHtml`) worst-case 5 dạng 3 segment pass ngưỡng `<= 6_144` bytes UTF-8 trong [weekly-student-report-email.test.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/packages/api/src/weekly-student-report-email.test.ts). Stress `1 / 15 / 40 / 60 / 120` HV tên dài pass `<= 80_000 + 2_000` target & `<= 92_000` hard ceiling; mini bars (`class="cm"`) tự ẩn hoàn toàn (`""`) khi `> 40` HV (`compact = true`) hoặc `group === "inactive"`; `renderWeeklyStudentReportFixedBatch` giữ nguyên ranh giới lô retry. Plain-text parity đầy đủ (`PHÂN BỐ TRẠNG THÁI HỌC VIÊN`, `TỶ LỆ THỰC HIỆN TUẦN`, `TOP DẠNG BÀI HAY SAI TUẦN`, `renderAsciiBar(pct, 10)`). *(Ghi chú P2-1 về byte thực tế của mini bar khi `compact = false`.)* |
| **Web UI — Đủ 4 biểu đồ (`R1`)** | **PASS** | [weekly-report-charts-section.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-charts-section.tsx) triển khai đủ 4 biểu đồ: BD1 Donut (`weekly-report-chart-status`), BD2 4 tỷ lệ tuần (`weekly-report-chart-metrics`), BD3 Top 6 dạng bài sai + link `/analytics?period=7d` (`weekly-report-chart-weak-types`), BD4 So sánh tiến độ HV (`weekly-report-chart-student-progress`) với bộ chọn 3 chỉ số (`Hoàn thành BT (%)` mặc định / `Chuyên cần (%)` / `Độ chính xác Quiz (%)`), xếp `urgent → watch → stable → inactive` (`null` cuối nhóm), mặc định Top 10 + nút mở rộng cuộn `max-h-[520px]`. |
| **Bundle Hygiene & Code Splitting** | **PASS** | `0` mã màu hex hardcode trong mã nguồn `apps/web/src/components/weekly-reports/` (kết quả grep `#...` duy nhất là chuỗi `PR #1326` trong tên test tại `weekly-report-charts-data.test.ts`). `0` `<Cell>` deprecated của Recharts v3 (`fill` truyền trực tiếp trong `data` cho `<Pie>` và custom `<Rectangle>` shape cho `<Bar>`). `0` import `weekly-student-report-email` trong `apps/web/`. [weekly-report-charts-data.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-charts-data.ts) thuần 100% (chỉ import `@teacher-os/api/weekly-student-report-contracts` và `@/components/analytics/question-type-stats-search`; `0` React/Recharts/DOM). Lazy-load qua `React.lazy` + `<Suspense fallback={<WeeklyReportChartsSkeleton />}>`; build Vite xác nhận tách chunk riêng (`weekly-report-charts-section-FIP7JLrD.js` `45.42 kB` / `11.81 kB` gzip, `weekly-report-charts-data-TvP-lDSi.js` `7.83 kB` / `2.92 kB` gzip); `code-splitting-guard.test.ts` PASS. |
| **`data-testid` & Accessibility** | **PASS** | Bảo toàn 100% `data-testid` cũ PR #1326 (`0` dòng `data-testid=` bị xóa trong `git diff origin/develop..HEAD -- apps/web/src/`). Đủ **`22/22` `data-testid` mới** khớp [ux-spec.md §5.2](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/ux-spec.md). A11y đạt chuẩn: 4 vùng `role="img"` chỉ bọc SVG (`0` button/link/legend bên trong), đủ 4 `<table className="sr-only">`, `role="progressbar"` (`aria-valuenow/min/max/label`) trên đủ 3 mini bars thẻ HV active (ẩn ở `inactive` và khi mẫu số `= 0`; `min-w-[3px]` khi `0%` thực sự), duy nhất **`1`** `aria-live="polite"` (`weekly-report-live-region`) trong toàn tab. |
| **Zero PII** | **PASS** | Quét regex email trên `git diff origin/develop..HEAD`, `plans/261222-weekly-report-visual-charts/*.md` và duyệt trực quan 10/10 ảnh POT: chỉ chứa địa chỉ giả lập (`teacher@example.com`, `updated@example.com`, `owner@example.com`, `*@test.local`, `*@bounce.test`). `0` email cá nhân thật. |

---

## 3. Kiểm định độc lập 2 bản vá E2E trong commit `2bc95f2c`

### Bản vá 1 — [weekly-report-charts-section.tsx](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/web/src/components/weekly-reports/weekly-report-charts-section.tsx)
- **Nội dung thay đổi:**
  - Cập nhật `createRightAlignedTrackLabel(rows, marginRight)` và `createWeakEndLabelContent(marginRight)` để trừ `marginRight` khỏi `parentX + parentW` khi `parentW > marginRight`.
  - Thêm `relative` lên 4 `<Card>` và bọc `<table className="sr-only">` trong `<div className="sr-only top-0 left-0">`.
- **Phân tích nguyên nhân & đánh giá:**
  - Recharts v3 truyền kích thước **toàn bộ SVG** vào `parentViewBox` thay vì riêng vùng plot; trước khi vá, nhãn `%` / `"Chưa có dữ liệu"` bị đẩy sang phải quá `marginRight` và tràn khỏi khung SVG. Trừ `marginRight` đặt nhãn sát mép phải track `0–100%`.
  - Bảng `<table className="sr-only">` nằm trong flex container chưa neo tọa độ `relative` làm mở rộng `scrollWidth > innerWidth` ở viewport `320px`/`375px`. Bọc `<div className="sr-only top-0 left-0">` neo phần tử ẩn tại `(0,0)` của card, vẫn giữ nguyên `table.sr-only` cho Screen Reader & unit test.
- **Kết luận:** **Hợp lệ 100%** — sửa lỗi bố cục thật, không tác dụng phụ.

### Bản vá 2 — [weekly-student-email-report.spec.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/e2e/specs/weekly-student-email-report.spec.ts) (`isPlaywrightSandboxedIframeSwError`)
- **Nội dung thay đổi:** Bỏ qua đúng 1 chuỗi lỗi `pageerror`:
  `"Failed to read the 'serviceWorker' property from 'Navigator': Service worker is disabled because the context is sandboxed"`.
- **Phân tích nguyên nhân & đánh giá:**
  - Đối chiếu [playwright.config.ts](file:///data/projects/teacher-os-feat-weekly-report-charts/apps/e2e/playwright.config.ts#L63): cấu hình toàn cục `serviceWorkers: "block"` chèn initScript đọc `navigator.serviceWorker`. Bên trong `<iframe sandbox="">` (không `allow-same-origin`, không `allow-scripts`), Chromium ném `SecurityError` do context sandboxed — hoàn toàn từ harness Playwright.
  - Grep toàn bộ `apps/web/src/` cho `serviceWorker`: **0 tham chiếu** trong mã nguồn ứng dụng web.
  - Bộ lọc chỉ áp dụng với chuỗi khớp chính xác trên `pageerror`; mọi `pageerror` khác và **toàn bộ** `console.error` đều giữ nguyên assertion làm fail test.
- **Kết luận:** **Hợp lệ 100%** — phạm vi hẹp đúng lỗi harness, không che giấu lỗi ứng dụng thật.

---

## 4. Kết quả chạy tuần tự 6 cổng kiểm chứng độc lập

Chạy tuần tự từng lệnh ngày `2026-12-22` tại `/data/projects/teacher-os-feat-weekly-report-charts` (không chạy song song):

| # | Lệnh kiểm chứng | Kết quả | Chi tiết đo thực tế |
| --- | --- | --- | --- |
| 1 | `pnpm check` | **PASS** | Exit `0` (`3164` files; `194` warning / `14` info toàn repo ngoài phạm vi). Chạy riêng `biome check` trên đúng 17 file thay đổi: **0 lỗi, 0 cảnh báo, 0 info** (`99ms`). |
| 2 | `VITE_SERVER_URL=http://localhost:8000 pnpm exec turbo run check-types --concurrency=1` | **PASS** | Exit `0`; `14/14` tasks thành công (`14 cached`, `159ms`). Build Vite xác nhận tách chunk `weekly-report-charts-section-FIP7JLrD.js` (`45.42 kB` / `11.81 kB` gzip) và `weekly-report-charts-data-TvP-lDSi.js` (`7.83 kB` / `2.92 kB` gzip). |
| 3 | `pnpm --filter @teacher-os/api exec vitest run src/weekly-student-report-contracts.test.ts src/weekly-student-report-email.test.ts` | **PASS** | Exit `0`; `2/2` files, **`23/23` tests** (`1.83s`). |
| 4 | `pnpm --filter server exec vitest run src/lib/weekly-student-report/aggregate.test.ts src/routes/weekly-reports.test.ts` | **PASS** | Exit `0`; `2/2` files, **`15/15` tests** (`11.67s`). Bao gồm spy `65` HV / `60` lớp, ca chéo HV `40%`, top 6 deterministic, `GET /preview`, `GET /runs` legacy 19 trường. |
| 5 | `pnpm --filter web exec vitest run src/components/weekly-reports/ src/lib/repos/weekly-reports.test.ts src/routes/_auth/analytics.test.tsx src/routes/code-splitting-guard.test.ts` | **PASS** | Exit `0`; `7/7` files, **`37/37` tests** (`9.88s`). |
| 6 | `pnpm --filter e2e exec playwright test specs/weekly-student-email-report.spec.ts` | **PASS** | Exit `0`; **`1/1` test E2E pass** (`28.6s` test, `1.1m` tổng boot+run); `0` pageerror ứng dụng, `0` console error. |

---

## 5. Duyệt trực quan toàn bộ `10/10` ảnh POT

Tất cả 10 ảnh tại `/data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/` đã được mở và soi chi tiết ở độ phân giải cao:

| # | Ảnh POT | Kết quả | Nhận xét trực quan |
| --- | --- | --- | --- |
| 1 | [weekly-report-1440-light.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-1440-light.png) | **ĐẠT** | Lưới **`2×2`** chuẩn giữa 4 KPI & filter bar; BD1 Donut tâm `"4 học viên"` + legend 4 nhóm 25% bên phải; BD2 4 thanh (`60%` / `71%` / `70,4%` / `88%`) rõ nét; BD3 4 dạng bài stacked + link `Xem phân tích đầy đủ →` + footnote `*`; BD4 3 nút chỉ số, chấm màu ưu tiên Minh An (đỏ, `50%`) & Lan Phương (vàng, `75%`), Bảo Châu (xanh, `100%`), Thảo Nhi khung nét đứt `"Chưa có dữ liệu"`. Mini bars hiện đủ trên 3 thẻ active (vạch đỏ `3px` cho `0%` chuyên cần Minh An rõ ràng), ẩn hoàn toàn ở thẻ Thảo Nhi (inactive). `0` tràn ngang, `0` `NaN`, `0` PII. *(P2-3: cắt nhẹ `True / False / Not Gi…` & `Học viên Lan Phươ…`, đã có `<title>`).* |
| 2 | [weekly-report-1440-dark.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-1440-dark.png) | **ĐẠT** | Đồng bộ bố cục `2×2` với Light; độ tương phản Dark Mode rất tốt trên lát Donut, thanh tỷ lệ, khung track đứt của Thảo Nhi, 3 màu stacked BD3 và track mini bar (`dark:bg-foreground/15`) kể cả vạch đỏ `3px` `0%` của Minh An. `0` tràn ngang, `0` `NaN`, `0` PII. |
| 3 | [weekly-report-768-light.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-768-light.png) | **ĐẠT** | Bố cục Tablet khớp **`R1` (`2+1+1`)**: Hàng 1 BD1 & BD2 hai cột (legend Donut xếp dưới vòng); Hàng 2 BD3 & BD4 full-width hiển thị đủ 100% nhãn tiếng Việt không bị cắt chữ. Trục X BD2 tự lọc `0% 50% 100%` không đè nhãn; mini bars active vs inactive đúng chuẩn; `0` tràn ngang, `0` `NaN`, `0` PII. |
| 4 | [weekly-report-768-dark.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-768-dark.png) | **ĐẠT** | Tương phản Dark Mode sắc nét trên bố cục `2+1+1`; chữ/nhãn, thanh tiến độ và đường viền thẻ rõ ràng; `0` tràn ngang, `0` `NaN`, `0` PII. |
| 5 | [weekly-report-375-light.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-375-light.png) | **ĐẠT** | Xếp dọc 1 cột sạch sẽ; nút chỉ số BD4 rút gọn (`BT (%)`, `Chuyên cần`, `Quiz`) nằm gọn 1 hàng; nhãn `"Chưa có dữ liệu"` của Thảo Nhi nằm gọn trong card không tràn; thẻ HV xếp dọc 1 cột với mini bars rõ trên 3 HV active (`0%` Minh An có vạch đỏ `3px`), ẩn trên Thảo Nhi; `0` tràn ngang, `0` `NaN`, `0` PII. *(P2-3: nhãn Y-axis rút gọn theo chiều rộng 375px, chấp nhận được).* |
| 6 | [weekly-report-375-dark.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-375-dark.png) | **ĐẠT** | Xếp dọc 1 cột Dark Mode tương phản cao; mọi số liệu, nhãn, thanh stacked và mini bar dễ đọc; `0` tràn ngang, `0` `NaN`, `0` PII. |
| 7 | [weekly-report-email-modal-desktop-light.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-email-modal-desktop-light.png) | **ĐẠT** | Modal Desktop `600px` Light (`25.8 KB`), `<iframe sandbox="">` hiển thị trọn vẹn 3 khối bảng email-safe (`PHÂN BỐ TRẠNG THÁI HỌC VIÊN (4 HV)`, `TỶ LỆ THỰC HIỆN TUẦN`, `TOP DẠNG BÀI HAY SAI`), 4 màu phân bố + 3 màu stacked (`Sai` / `Bỏ trống` / `Đúng`), link `Xem thống kê dạng bài 7 ngày` xuất hiện 1 lần ở chân khối, tiêu đề `CẦN CHÚ Ý (2)` ngay dưới. `0` tràn ngang, `0` `NaN`, `0` PII. |
| 8 | [weekly-report-email-modal-desktop-dark.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-email-modal-desktop-dark.png) | **ĐẠT** | Modal Desktop `600px` Dark kích hoạt đúng `@media (prefers-color-scheme: dark)` bên trong `<iframe sandbox="">` (nền `.chart-card` `#202020`, track `#333333`, thanh `#f87171` / `#fbbf24` / `#34d399` / `#737373`, chữ `#fca5a5` / `#fde68a` / `#6ee7b7` tương phản cao, cực rõ). `0` tràn ngang, `0` `NaN`, `0` PII. |
| 9 | [weekly-report-email-modal-mobile-light.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-email-modal-mobile-light.png) | **ĐẠT** | Modal Mobile `375px` Light (`25.8 KB`), cả 3 khối biểu đồ email cùng legend + link tự xuống dòng gọn trong khung `375px`, header + badge `Cần chú ý ngay` của `Học viên Minh An` không vỡ khung; `0` tràn ngang, `0` `NaN`, `0` PII. *(P2-4: hàng mini bar thẻ HV nằm ngay dưới nếp gấp cuộn iframe).* |
| 10 | [weekly-report-email-modal-mobile-dark.png](file:///data/projects/teacher-os-feat-weekly-report-charts/plans/261222-weekly-report-visual-charts/pot/weekly-report-email-modal-mobile-dark.png) | **ĐẠT** | Modal Mobile `375px` Dark kích hoạt đúng Dark Mode email trong khung `375px`, độ tương phản và bố cục xuống dòng sắc nét; `0` tràn ngang, `0` `NaN`, `0` PII. |

---

## 6. Danh sách phát hiện phân loại P0 / P1 / P2

- **P0 (Blocker):** Không có (`0`).
- **P1 (Major / Cần sửa trước merge):** Không có (`0`).
- **P2 (Minor / Ghi nhận cải tiến không chặn merge — `4` mục):**
  1. **`P2-1` — Dung lượng thực tế `renderStudentMiniBarsHtml` (`1,039–1,405` bytes UTF-8/thẻ) vượt ước lượng `<= 450 B/thẻ` trong `reconciliation.md` §1 R4:**
     - Đo trực tiếp markup xuất ra: `1,405` B cho 3 thanh thành phần (fill + track) và `1,039` B cho 3 thanh `100%`, do dùng 3 bảng con Outlook-safe (`role="presentation"`, `bgcolor`, `height="4"`, inline style).
     - Không gây rủi ro Gmail clip vì `splitToTargetBudget` đo động từng thẻ và tự chia lô an toàn dưới `80_000` target / `92_000` hard ceiling ở mọi mốc `1 / 15 / 40 / 60 / 120` HV, đồng thời `> 40` HV (`compact = true`) tự ẩn hoàn toàn (`0 B`). Ảnh hưởng thực tế chỉ là tự tách sang 2 phần sớm hơn quanh ~28–30 HV thay vì ~38–40 HV; có thể nén markup ở đợt tối ưu sau nếu cần.
  2. **`P2-2` — Định dạng dấu thập phân `%` trong Email HTML dùng dấu chấm (`70.4%`, `33.3%`) thay vì dấu phẩy tiếng Việt như Web UI (`70,4%`, `33,3%`):**
     - Kế thừa quy ước PR #1326 trong `weekly-student-report-email.ts`, không gây sai lệch số liệu; có thể đồng bộ dấu phẩy ở đợt polish sau.
  3. **`P2-3` — Cắt ngắn nhẹ nhãn Y-axis trên Web ở `1440px` (`True / False / Not Gi…`, `Học viên Lan Phươ…`) và `375px` (`Học viên Min…`, `True / False /…`):**
     - Đã có `<title>` đầy đủ khi hover và bảng `<table className="sr-only">` đầy đủ, không vỡ hay chồng nhãn; có thể nới nhẹ `weakMaxChars`/`studentMaxChars` ở màn `>= xl` về sau.
  4. **`P2-4` — Ảnh POT Email Modal Mobile (`375px`) dừng ở dòng đầu thẻ `Học viên Minh An` nên mini bar `CC/BT/Quiz` của thẻ học viên email nằm ngay dưới nếp gấp iframe:**
     - Đã được kiểm chứng bằng unit test (`renderStudentMiniBarsHtml`, stress `<= 40` vs `> 40` HV); Staging QC có thể cuộn sâu hơn 1 nhịp trong modal để xác nhận trực quan thêm.

---

## 7. Kết luận & Khuyến nghị Đợt 4

- **Phán quyết cuối cùng:** **`PASS`** (`0` P0 · `0` P1 · `4` P2 không chặn release).
- **Khuyến nghị chuyển tiếp:** Đủ điều kiện bàn giao **Đợt 4 (PR & Release)** cho **Đức** đẩy nhánh `feat/weekly-report-visual-charts` và mở PR vào `develop`.
- **Lưu ý vệ sinh repo:** KHÔNG commit thư mục untracked `plans/261222-weekly-report-visual-charts/` nếu repo giữ quy ước không commit `plans/` (hoặc làm theo quy ước PR hiện hành của team).
