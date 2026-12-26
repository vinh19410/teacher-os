# UX Spec — Thống kê các dạng bài học viên làm đúng/sai & biểu đồ phân tích lỗi sớm

> **Trạng thái:** Đã đồng bộ hoàn toàn với `po-spec.md` (Wave 1) — sẵn sàng bàn giao cho Khoa (Architect), Hải (Developer) và Trang (Test Architect)  
> **Worktree:** `/data/projects/teacher-os-feat-question-type-stats` (`feat/question-type-accuracy-stats`, nền `origin/develop @ 4f03370b`)  
> **Yêu cầu gốc:** *"Làm bản thống kê các dạng bài học viên làm đúng/sai sort từ dạng sai nhiều nhất đến ít nhất, thông kê dạng biểu đồ để giáo viên có cái nhìn tổng quát về trình độ hiện tại và lỗi học viên mắc nhiều để đưa ra giải pháp sớm cho học viên"*  
> **Lưu ý đồng bộ:** Tại thời điểm chốt tài liệu này đã có [po-spec.md](file:///data/projects/teacher-os-feat-question-type-stats/plans/261221-question-type-accuracy-stats/po-spec.md) từ Thảo và toàn bộ enum, công thức, ngưỡng, quy tắc `BR-01..BR-06` dưới đây đã đồng bộ theo `po-spec.md`; chưa có `architecture.md` từ Khoa nên đường dẫn endpoint và cấu trúc JSON wrapper vẫn cần đối chiếu lại khi Khoa chốt contract backend.

---

## Tổng quan & Căn cứ thiết kế từ codebase

### Tài liệu và file nguồn đã đối chiếu

| Nguồn trong worktree | Quy ước / chi tiết tái sử dụng |
| --- | --- |
| `plans/261221-question-type-accuracy-stats/po-spec.md` | Quy tắc nghiệp vụ `BR-01..BR-06`, enum `period` / `skill` / `mode` / `sortBy` / `priority`, `AC-01..AC-18`, phân quyền TOS-17. |
| `DESIGN.md` | Neutral oklch (`Light` mặc định + `.dark`), Be Vietnam Pro + Geist Mono (`tabular-nums`), không animation entrance, biểu đồ tắt animation, nút chính = `--primary` (mực), trạng thái dùng `--success` / `--warn` / `--destructive` kèm chữ hoặc chấm màu. |
| `REVIEW.md` | Viewports `1440×900`, `768×1024`, `375×812` + reflow `320px`; Light + Dark; bộ lọc sống trong URL và gập được dưới `lg`; `"Xóa bộ lọc"` chỉ hiện khi có filter; 1 vùng `aria-live="polite"`; `focus-visible` ring rõ ràng; badge đếm `aria-hidden="true"`. |
| `packages/ui/src/styles/globals.css` | Toàn bộ token màu `:root` và `.dark`, biến soft (`--success-soft`, `--warn-soft`, `--destructive-soft`), `--focus-ring`, `.select-chevron`. |
| `apps/web/src/components/tuition/revenue-chart.tsx` | Mẫu `recharts` (`^3.10.1`): `isAnimationActive={false}`, tooltip tiếng Việt `bg-card border-border`, legend ô vuông `rounded-[3px]`, **`role="img"` chỉ bọc khối chart**, không bọc nút điều khiển. |
| `packages/ui/src/components/web-kit/chip-filter.tsx` | `ChipFilter` chuẩn: `role="group"` + `aria-label`, `aria-pressed`, selected `border-primary bg-primary text-primary-foreground`, badge đếm `aria-hidden="true"`. |
| `packages/ui/src/components/web-kit/card.tsx` | `Card` (`rounded-xl border bg-card shadow-sm`) và `StatCard` (thứ tự DOM: số trước → nhãn sau → `sub?`, `tabular-nums`, `hot?` → `text-destructive`). |
| `packages/ui/src/components/web-kit/field.tsx` | `Select` dùng `.select-chevron pr-9` (`text-base md:text-sm` chặn iOS zoom) — **không truyền `px-*` / `p-*`** khi gọi để tránh đè chevron. |
| `apps/web/src/routes/_auth/students/$studentId.tsx` | `StudentDetailTab`, `<Tabs>`, `BackButton`, `PageHead`. |
| `apps/web/src/routes/_auth/classes/$classId.tsx` | `CLASS_DETAIL_TABS`, `LEGACY_TAB_VALUES`, 4 `StatCard` đầu trang, `<Tabs>`. |
| `apps/web/src/components/layout/sidebar.tsx` | `TEACHER_NAV` nhóm `IELTS`, `FINANCE_NAV_KEY_MAP`, `ACTIVE_KEY_BY_PREFIX`, icon `BarChart3` (đã import sẵn). |
| `apps/web/src/components/layout/app-shell.tsx` | `ROUTE_CRUMBS` cho breadcrumb trên topbar. |
| `apps/web/src/routes/_auth/grading/$attemptId.tsx` | `GradingReturnSource` điều khiển nút `BackButton` từ màn chấm bài. |
| `packages/api/src/lib/practice-type-catalog.ts` | `canonicalizePracticeType`, `practiceTypeLabel`, `AUTO_SKILL_TYPE_ALIAS_GROUPS`. |
| `packages/api/src/contracts.ts` | `QUIZ_TYPE_DISPLAY`, `quizTypeDisplay`. |
| `packages/ui/src/components/assignments/editor/assignment-presets.ts` | `SKILLS`, `isAutoSkill` (`reading`, `listening`, `grammar`, `vocabulary`). |
| `apps/web/src/components/assignments/assignment-bank-helpers.ts` | `promptMatchesQuery` khớp `q` theo `selectedTypeOf(skill, part, type)?.label`. |

### Phạm vi dữ liệu, chuẩn hóa dạng bài & công thức (`BR-01..BR-06`)

1. **Nguồn dữ liệu hợp lệ:** Chỉ thống kê `quiz_attempt` thuộc `ctx.orgId`, `status = 'submitted'`, `submitted_at IS NOT NULL`, `mode IN ('assignment', 'practice')` (gồm cả `Self Study Plan`), chấm lại bất biến qua `gradeQuiz` trên `(questions_snapshot, answers)` đóng băng.
   - **Bao gồm:** 4 kỹ năng tự chấm `reading`, `listening`, `grammar`, `vocabulary`; dạng kéo-thả **`classify`** (`CLASSIFY_TYPE`); **phần câu hỏi tự chấm** của bài gộp hybrid `#574` (bỏ qua phần `essay` và `grade_scores`).
   - **Loại trừ:** `in_progress`, `demo-student:%`, `demo-attempt:%`, bài tự luận thuần `writing`/`speaking`, toàn đề hoặc câu lẻ **`shadowing`**, `vocab_review_log` (SRS), và `placement_submission`.
   - Footer biểu đồ và empty state nêu rõ phạm vi này để giáo viên không hiểu nhầm là thiếu dữ liệu Writing/Speaking.
2. **Suy luận type, chuẩn hóa alias & gom nhóm (`BR-04`):**
   - Suy luận `rawType` bằng `inferQuestionTypes` nhất quán với `buildQuizReviewEvaluation`.
   - Gộp 5 nhóm alias cho cả 4 kỹ năng tự chấm theo `AUTO_SKILL_TYPE_ALIAS_GROUPS`:
     - `mcq`, `mcq1`, `mcq3` → `mcq` (`Multiple choice (One answer)`)
     - `note`, `notes` → `notes` (`Note completion`)
     - `sent`, `sent4` → `sent` (`Sentence completion`)
     - `flow`, `flowchart` → `flow` (`Flow-chart completion`)
     - `matching`, `match2`, `match` → `matching` (`Matching`)
   - Mọi mã `rawType` rỗng hoặc không nằm trong `QUIZ_TYPE_DISPLAY` (trừ `shadowing` đã loại) được gom vào `canonicalType = "other"` với nhãn **`"Dạng khác"`** — không bao giờ làm rơi câu hỏi hay lộ mã thô.
   - **Khi `skill = 'all'`:** gom theo **`canonicalType`** và trả kèm `skills: AutoGradableSkill[]` để gắn tag kỹ năng gọn trên dòng (giữ biểu đồ cô đọng). Khi lọc 1 kỹ năng cụ thể (`reading` / `listening` / `grammar` / `vocabulary`), mọi số liệu tách riêng chính xác cho kỹ năng đó.
3. **Công thức 6 chỉ số cốt lõi (`BR-03`):**
   - `correctCount`: số câu `verdict === "correct"` (**Đúng**)
   - `wrongCount`: số câu `verdict === "wrong"` (**Sai** — có trả lời nhưng không khớp đáp án)
   - `skippedCount`: số câu `verdict === "skipped"` (**Bỏ trống**)
   - `totalQuestions = correctCount + wrongCount + skippedCount` (**Tổng câu**)
   - `incorrectCount = wrongCount + skippedCount` (**Tổng chưa đúng**)
   - `accuracyRate = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 1000) / 10 : null` (**Tỉ lệ đúng %**, 1 chữ số thập phân)
   - `errorRate = totalQuestions > 0 ? Math.round((100 - accuracyRate) * 10) / 10 : null` (**Tỉ lệ sai % = `(Sai + Bỏ trống) / Tổng câu`**, luôn bảo toàn `accuracyRate + errorRate === 100.0`)
   - Chỉ số phụ chẩn đoán: `skippedShare = incorrectCount > 0 ? skippedCount / incorrectCount : 0`, `wrongShare = incorrectCount > 0 ? wrongCount / incorrectCount : 0`.
   - **Lưu ý hiển thị:** Mọi chỗ hiển thị `errorRate` / `"Tỉ lệ sai %"` đều kèm chú thích rõ **"(gồm Sai + Bỏ trống)"** để giáo viên phân biệt minh bạch với riêng `wrongCount`.

### Kiến trúc component dùng chung

3 điểm vào dùng chung **1 component gốc** và **1 bộ API thống kê**:

- **Component gốc (đề xuất):** `apps/web/src/components/analytics/question-type-accuracy-dashboard.tsx`
  ```ts
  export type QuestionTypeStatsScope =
    | { kind: "student"; studentId: string }
    | { kind: "class"; classId: string }
    | { kind: "org" };
  ```
- **Sub-components đề xuất:**
  - `stats-filter-bar.tsx` — thanh bộ lọc + accordion gập dưới `lg`
  - `stats-kpi-row.tsx` — hàng 4 KPI tổng quan trình độ
  - `question-type-stacked-chart.tsx` — biểu đồ `Horizontal Stacked Bar Chart` (`recharts`) + nút sort/metric + toggle Top 10
  - `stats-insights-panel.tsx` — khối `"Nhận định nhanh & Gợi ý giải pháp sớm"`
  - `stats-attention-students.tsx` — khối `"Học viên cần hỗ trợ sớm"` (Lớp & Toàn trung tâm)
  - `stats-detail-table.tsx` — bảng chi tiết desktop + card list mobile + accordion tối đa 10 bài làm gần nhất
  - `stats-states.tsx` — skeleton, empty, 0 lỗi, cảnh báo mẫu nhỏ, banner 500 bài, error
  - `stats-helpers.ts` — hàm thuần: validate URL params, sort, phân loại ưu tiên, gợi ý sư phạm theo `skippedShare`, build link `/assignments`

---

## 1. Kiến trúc thông tin & luồng sử dụng (3 điểm vào)

### Bố cục 5 tầng thống nhất (Wireframe Desktop `1440×900`)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Tầng 1] Thanh bộ lọc (gập được dưới lg)                     [Xóa bộ lọc]   │
│ Thời gian: [7 ngày] [30 ngày*] [90 ngày] [Tất cả]                           │
│ Kỹ năng:   [Tất cả*] [Reading] [Listening] [Grammar] [Vocabulary]           │
│ Nguồn bài: [Tất cả*] [Bài tập lớp] [Luyện tập]                              │
│ Phạm vi*:  [Lớp: Tất cả lớp ▾]  [Học viên: Tất cả học viên ▾]               │
├──────────────────────────────────────────────────────────────────────────────┤
│ [Tầng 2] Hàng 4 KPI (quét trong 3 giây)                                     │
│ ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐ ┌─────────────┐ │
│ │ 186             │ │ 64,5%           │ │ True / False /  │ │ 3 dạng      │ │
│ │ Tổng câu đã làm │ │ Tỉ lệ đúng      │ │ Not Given       │ │ Mức cần     │ │
│ │ 12 bài · 9 dạng │ │ ● Trung bình    │ │ 21 chưa đúng    │ │ ưu tiên     │ │
│ └─────────────────┘ └─────────────────┘ └─────────────────┘ └─────────────┘ │
├──────────────────────────────────────────────────────────────────────────────┤
│ [Tầng 3] Card Biểu đồ Horizontal Stacked Bar (full-width)                   │
│ Tỉ lệ đúng/sai theo dạng bài          [Sai nhiều nhất*|Tỉ lệ sai cao nhất]  │
│ Top 10 / 14 dạng bài · Sắp xếp: Sai nhiều nhất           [Số câu*|Tỉ lệ %]  │
│                                                                              │
│ True/False/NG      ████████████░░░░░░░░░░░░░░░░  21 / 40 (18 sai·3 trống)   │
│ Reading                                                                      │
│ Matching headings  █████████░░░░░░░░░░░░░░░░░░░  12 / 26 (10 sai·2 trống)   │
│ Reading                                                                      │
│ ...                                                                          │
│ Legend: ■ Sai  ■ Bỏ trống  ■ Đúng                [Xem tất cả 14 dạng bài]   │
├──────────────────────────────────────────────────────────────────────────────┤
│ [Tầng 4] Hàng Hành động sớm (12 cột: 7/5 ở Lớp & Org; 12/0 ở Học viên)     │
│ ┌───────────────────────────────────────┐ ┌───────────────────────────────┐ │
│ │ Nhận định nhanh & Gợi ý giải pháp sớm │ │ Học viên cần hỗ trợ sớm       │ │
│ │ • Tóm tắt trình độ hiện tại           │ │ 1. Học viên A      48% đúng › │ │
│ │ • Top 3 dạng yếu + nguyên nhân + CTA  │ │    TF/NG · Sai đáp án         │ │
│ └───────────────────────────────────────┘ └───────────────────────────────┘ │
├──────────────────────────────────────────────────────────────────────────────┤
│ [Tầng 5] Bảng chi tiết từng dạng bài (desktop table / mobile card list)     │
│ Dạng bài │ Tổng │ Đúng │ Sai │ Trống │ Chưa đúng │ % đúng │ % sai │ Ưu tiên │
│ ▸ TF/NG  │  40  │  19  │  18 │   3   │    21     │ 47,5%  │ 52,5% │ ● Cần ôn│
│   └─ (Mở rộng) Tối đa 10 bài làm gần nhất → [Soi bài →] /grading/$attemptId │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Chi tiết 3 điểm vào

| Tiêu chí | 1. Chi tiết học viên | 2. Chi tiết lớp học | 3. Trang Thống kê trung tâm |
| --- | --- | --- | --- |
| **Route & URL** | `/students/$studentId?tab=stats` | `/classes/$classId?tab=stats` | `/analytics` |
| **File route** | `apps/web/src/routes/_auth/students/$studentId.tsx` | `apps/web/src/routes/_auth/classes/$classId.tsx` | `apps/web/src/routes/_auth/analytics.tsx` (hoặc `analytics/index.tsx`) |
| **Vị trí điều hướng** | Tab cuối cùng trong `<Tabs>`: `Hồ sơ` \| `Lịch sử buổi` \| `Học phí` \| `Bài tập` \| **`Thống kê dạng bài`** (`testId: "student-tab-stats"`) | Tab ngay sau **`Học viên`** (`roster`, đồng bộ `po-spec.md`): `Buổi học & luyện tập` \| `Học viên` \| **`Thống kê dạng bài`** (`testId: "class-tab-stats"`) \| `Giáo trình` \| `Tài liệu chung` \| `Từ vựng` \| `Ghi chú` | Mục **`Thống kê`** (icon `BarChart3`) cuối nhóm **`IELTS`** trên Sidebar: `Bài tập` → `Chấm bài` → `Từ vựng` → **`Thống kê`** |
| **Breadcrumb (`ROUTE_CRUMBS`)** | Giữ `["Học viên"]` | Giữ `["Lớp học"]` | Thêm `"/_auth/analytics": ["Thống kê"]` (và `"/_auth/analytics/": ["Thống kê"]`) vào `apps/web/src/components/layout/app-shell.tsx` |
| **`PageHead`** | Giữ header học viên hiện có | Giữ header lớp + 4 `StatCard` lớp hiện có | Title: `"Thống kê dạng bài"`; lead/kicker: `"Tổng hợp tỉ lệ đúng/sai theo từng dạng câu hỏi tự chấm để phát hiện sớm lỗ hổng kiến thức"` |
| **Phạm vi `quiz_attempt`** | Mọi lượt nộp (`assignment` gồm cả `Self Study Plan` + `practice`) của `studentId` | Chỉ học viên `enrollment.status = 'active'` trong lớp (`assignment` thuộc `classId` + `practice` của HV `active`); loại `invited`/`removed` | Mọi HV thật trong `orgId`. Khi không lọc `classId`: mỗi `quiz_attempt` tính **đúng 1 lần** dù HV học nhiều lớp |
| **Dropdown Lớp học** | **Ẩn** (khóa theo HV) | **Ẩn** (khóa theo `classId`) | **Hiện** (`Tất cả lớp` + danh sách lớp) |
| **Dropdown Học viên** | **Ẩn** (khóa theo `studentId`) | **Hiện** (`Tất cả học viên trong lớp` + chỉ HV `active` của lớp) | **Hiện** (`Tất cả học viên`, lọc theo lớp `active` đang chọn) |
| **Khối `"Học viên cần hỗ trợ sớm"`** | **Ẩn** (Tầng 4 `Nhận định nhanh` trải full-width 12 cột) | **Hiện** khi `studentId === ""` (có nút **`Lọc tại đây`** + link **`Xem chi tiết`**); **ẩn** khi lọc 1 HV | **Hiện** khi `studentId === ""` (kèm tên lớp hoặc `"Chưa xếp lớp"`); **ẩn** khi lọc 1 HV |
| **Cột `Học viên` trong drill-down** | **Ẩn** (tránh lặp tên HV đang xem) | **Hiện** (ẩn khi đã lọc xuống 1 HV) | **Hiện** kèm tên lớp / `"Self Study Plan"` / `"Tự luyện"` (ẩn khi đã lọc 1 HV) |
| **Quyền truy cập (`AC-18`)** | `owner`, `admin`, `teacher`, `class_teacher`, `ta` | Như bên trái | **KHÔNG** thêm `"analytics"` vào `FINANCE_NAV_KEY_MAP` trong `sidebar.tsx`; thêm `"/analytics": "analytics"` vào `ACTIVE_KEY_BY_PREFIX`. Chưa đăng nhập → `401`; `student` → `403`; `cross-org` → `404`. |
| **Dọn URL khi rời tab** | Rời tab `stats` → xóa `period`, `skill`, `mode`, `sortBy`, `metric` | Rời tab `stats` → xóa `period`, `skill`, `mode`, `studentId`, `sortBy`, `metric` | Giữ toàn bộ query trên `/analytics` |

#### Lưu ý kỹ thuật kèm theo cho 3 điểm vào

1. **Mở rộng `StudentDetailTab`:** `"profile" | "history" | "tuition" | "assign" | "stats"` trong `validateStudentDetailSearch`; đồng bộ thêm `period`, `skill`, `mode`, `sortBy`, `metric` khi `tab === "stats"`.
2. **Mở rộng `CLASS_DETAIL_TABS`:** Thêm `"stats"` ngay sau `"roster"`, giữ nguyên `LEGACY_TAB_VALUES` (`"sessions"`, `"assignments"`, `"study-pack"`). Vì đầu trang lớp đã có 4 `StatCard` vận hành lớp, đặt **Thanh bộ lọc** lên ngay dưới `<Tabs>` rồi mới tới **4 KPI Thống kê dạng bài** để tách bạch trực quan nhóm số liệu chịu ảnh hưởng của bộ lọc.
3. **Mở rộng `GradingReturnSource` tại `/grading/$attemptId` (`AC-12`):**
   Trong `apps/web/src/routes/_auth/grading/$attemptId.tsx`, giữ nguyên 4 giá trị cũ (`"grading" | "class" | "student" | "study-pack"`) và thêm `"student-stats" | "class-stats" | "analytics"`:
   - `from="student-stats"` → `<Link to="/students/$studentId" params={{ studentId }} search={{ tab: "stats" }}>Về thống kê học viên</Link>`
   - `from="class-stats"` → `<Link to="/classes/$classId" params={{ classId }} search={{ tab: "stats" }}>Về thống kê lớp</Link>`
   - `from="analytics"` → `<Link to="/analytics">Về thống kê</Link>`
4. **Sidebar & Command Palette (`⌘K`):** Mục `"Thống kê"` tự động xuất hiện trong `⌘K` qua `teacherNavForViewer`. Hải cần cập nhật/kiểm tra `apps/web/src/components/layout/sidebar.test.tsx` (hiện đang assert `TEACHER_NAV` nhóm `IELTS`).

### Luồng sử dụng chính (User Journeys)

- **Luồng A — Phát hiện sớm từ lớp/toàn trung tâm → can thiệp cá nhân:**
  1. Giáo viên mở `/analytics` (hoặc `/classes/$classId?tab=stats`).
  2. Quét 4 KPI + thanh dài nhất màu đỏ trên cùng biểu đồ → nhận diện ngay dạng bài có tổng câu chưa đúng cao nhất.
  3. Xem khối `"Học viên cần hỗ trợ sớm"` → ở lớp bấm `"Lọc tại đây"` để kiểm tra nhanh tại chỗ, hoặc bấm `"Xem chi tiết"` nhảy sang `/students/$studentId?tab=stats` (giữ nguyên `period`, `skill`, `mode`).
  4. Mở rộng hàng dạng bài yếu → xem tối đa 10 lượt nộp gần nhất (bài sai nổi lên trước) → bấm `"Soi bài →"` mở `/grading/$attemptId?from=...` rồi quay lại đúng tab thống kê nguồn.
  5. Bấm `"Giao bài bổ trợ"` sang `/assignments` (đã lọc sẵn kỹ năng/từ khóa dạng bài).
- **Luồng B — Đồng hành 1-1 cùng học viên:**
  1. Giáo viên mở `/students/$studentId?tab=stats`.
  2. Đổi `30 ngày` → `90 ngày` (hoặc `Tất cả`) để đánh giá lỗ hổng lặp lại.
  3. Bật chế độ **`Tỉ lệ %`** và **`Tỉ lệ sai cao nhất`** để chỉ rõ dạng bài tỉ lệ lỗi nặng, đối chiếu nguyên nhân (sai đáp án vs bỏ trống) trong khối nhận định để thống nhất bài luyện tuần tới.

---

## 2. Layout thanh bộ lọc, quy tắc lọc & đồng bộ URL

### Bảng đặc tả từng điều khiển lọc (đồng bộ param với `po-spec.md`)

| Điều khiển | Component UI | Nhóm / `aria-label` | Tùy chọn & giá trị URL | Mặc định | Ngữ cảnh hiển thị | URL param |
| --- | --- | --- | --- | --- | --- | --- |
| **Khoảng thời gian** | `ChipFilter` | `role="group" aria-label="Khoảng thời gian"` | `7 ngày` (`7d`), `30 ngày` (`30d`), `90 ngày` (`90d`), `Tất cả` (`all`) | `30d` | Cả 3 điểm vào | `period` |
| **Kỹ năng** | `ChipFilter` | `role="group" aria-label="Kỹ năng"` | `Tất cả` (`all`), `Reading` (`reading`), `Listening` (`listening`), `Grammar` (`grammar`), `Vocabulary` (`vocabulary`) | `all` | Cả 3 điểm vào | `skill` |
| **Nguồn bài** | `ChipFilter` | `role="group" aria-label="Nguồn bài"` | `Tất cả` (`all`), `Bài tập lớp` (`assignment`), `Luyện tập` (`practice`) | `all` | Cả 3 điểm vào | `mode` |
| **Lớp học** | `<Select>` | `<label>` `"Lớp học"` | `Tất cả lớp` (`""`) + danh sách lớp (lớp tạm dừng thêm hậu tố `· Tạm dừng`) | `""` | Chỉ `/analytics` | `classId` |
| **Học viên** | `<Select>` | `<label>` `"Học viên"` | `Tất cả học viên` (`""`) + danh sách HV `active` trong lớp đang chọn (hoặc toàn trung tâm khi chưa chọn lớp) | `""` | `/analytics` và `/classes/$classId?tab=stats` | `studentId` |
| **Thứ tự sắp xếp** | Segmented (`bg-muted p-1 rounded-lg`) | `role="group" aria-label="Sắp xếp dạng bài"` | `Sai nhiều nhất` (`incorrect_desc`), `Tỉ lệ sai cao nhất` (`error_rate_desc`) | `incorrect_desc` | Cả 3 điểm vào (header Biểu đồ) | `sortBy` |
| **Đơn vị biểu đồ** | Segmented (`bg-muted p-1 rounded-lg`) | `role="group" aria-label="Đơn vị hiển thị biểu đồ"` | `Số câu` (`count`), `Tỉ lệ %` (`percent`) | `count` | Cả 3 điểm vào (header Biểu đồ) | `metric` |
| **Xóa bộ lọc** *(alias: `"Đặt lại bộ lọc"` trong `po-spec.md`)* | `Button variant="ghost" size="sm"` | Accessible name **`"Xóa bộ lọc"`** (theo `REVIEW.md`) | Reset `period=30d`, `skill=all`, `mode=all`, `classId=""`, `studentId=""` về mặc định và làm sạch URL (giữ `tab=stats` ở học viên/lớp; giữ nguyên `metric` & `sortBy` hoặc reset nếu muốn URL sạch hoàn toàn — **mặc định: reset 5 bộ lọc dữ liệu**) | Chỉ hiện khi có `≥ 1` bộ lọc dữ liệu khác mặc định | Cả 3 điểm vào | — |

### Quy tắc thời gian, sắp xếp & liên kết chéo bộ lọc

1. **Tính khoảng thời gian theo giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7 — `BR-06`):** Dùng `vietnamTodayISO` / `addDaysISO`:
   - `7d`: 7 ngày gần nhất kể cả hôm nay (`addDaysISO(todayVN, -6) 00:00+07:00` → hết hôm nay).
   - `30d`: 30 ngày gần nhất (`addDaysISO(todayVN, -29) 00:00+07:00` → hết hôm nay).
   - `90d`: 90 ngày gần nhất (`addDaysISO(todayVN, -89) 00:00+07:00` → hết hôm nay).
   - `all`: không giới hạn `submitted_at`.
2. **Badge đếm trên chip `Kỹ năng`:** Nếu API trả `facets.bySkill`, hiển thị qua prop `counts` của `ChipFilter` (`tabular-nums`, `aria-hidden="true"`). Chip `0` kết quả vẫn full contrast và bấm được.
3. **Đổi `Lớp học` trên `/analytics` (`AC-07`):** Danh sách `<Select>` `Học viên` tự thu hẹp theo `enrollment.status = 'active'` của lớp mới; nếu `studentId` đang chọn không thuộc lớp mới thì tự động reset `studentId` về `""` trên URL.
4. **Thứ tự sắp xếp đồng bộ Biểu đồ & Bảng (`AC-05`, `po-spec.md §4.1`):**
   - `Sai nhiều nhất` (`incorrect_desc`, mặc định): `incorrectCount DESC` → `errorRate DESC` → `totalQuestions DESC` → `label ASC` (`localeCompare("en", { sensitivity: "base" })`).
   - `Tỉ lệ sai cao nhất` (`error_rate_desc`): `errorRate DESC` → `incorrectCount DESC` → `totalQuestions DESC` → `label ASC`.
   - **Quan trọng:** Các dạng bài có `totalQuestions < 5` **vẫn giữ đúng vị trí theo khóa sort** (không đẩy xuống cuối hay ẩn đi), luôn gắn badge **`"Ít dữ liệu"`** và dấu `*` trên biểu đồ để tránh hiểu nhầm mẫu nhỏ (ví dụ sai `1/1 = 100%`).
5. **Quy tắc URL & Live Region:**
   - Mọi thay đổi dùng `navigate({ replace: true, resetScroll: false })`.
   - **Bỏ giá trị mặc định khỏi URL** (`period=30d`, `skill=all`, `mode=all`, `sortBy=incorrect_desc`, `metric=count`, `classId=""`, `studentId=""`).
   - Validate chặt trong `validateSearch`: giá trị lạ tự rơi về mặc định (`undefined`).
   - Đúng **1 vùng `aria-live="polite"`** (`className="sr-only"`, `data-testid="stats-live-region"`) thông báo sau mỗi lần tải/lọc xong, ví dụ: `"Hiển thị 9 dạng bài, tổng 186 câu đã làm, tỉ lệ đúng 64,5%."`

### Gập bộ lọc dưới `lg` (`< 1024px`, theo `REVIEW.md`)

- Trên desktop (`>= lg`), card bộ lọc mở sẵn 2 hàng gọn (`gap-3`):
  - Hàng 1: `Khoảng thời gian` + `Nguồn bài` (+ nút `Xóa bộ lọc` đẩy phải `ml-auto`).
  - Hàng 2: `Kỹ năng` (+ dropdown `Lớp học`, `Học viên` ở `/analytics` hoặc `Học viên` ở `/classes/$classId`).
- Dưới `lg` (`768×1024`, `375×812`, `320×568`):
  - Card bộ lọc mặc định **đóng** để lộ ngay 4 KPI và Biểu đồ.
  - Header là `<button type="button" aria-expanded={open} aria-controls="stats-filter-panel">`: icon `Filter`, nhãn `"Bộ lọc"`, pill đếm số bộ lọc dữ liệu đang khác mặc định (`aria-hidden="true"` trên số + `<span className="sr-only">đang áp dụng</span>`), chuỗi tóm tắt ngắn (vd. `"30 ngày · Reading"`), và `ChevronDown` xoay `180°` khi mở (`duration-150`).
  - Hai segmented toggle **`Sắp xếp`** và **`Số câu / Tỉ lệ %`** nằm ở header Card Biểu đồ nên luôn thao tác được 1 chạm kể cả khi panel bộ lọc đang gập.

---

## 3. Hàng 4 KPI tổng quan trình độ hiện tại

Thiết kế cho phép giáo viên quét trong **3 giây**. Lưới: `grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-4 sm:gap-4`. Dùng nền `Card` (`rounded-xl border bg-card p-4 sm:p-5 shadow-sm`), giữ đúng thứ tự DOM của `StatCard`: **giá trị nổi bật trước → nhãn chính `text-muted-foreground text-sm` → dòng phụ `text-xs text-muted-foreground`**. Số liệu dùng `tabular-nums`, `Intl.NumberFormat("vi-VN")`.

| # | Nhãn KPI | `data-testid` | Giá trị chính | Dòng phụ (`sub`) | Trạng thái ngữ nghĩa & edge case |
| --- | --- | --- | --- | --- | --- |
| 1 | `Tổng câu đã làm` | `stats-kpi-total-questions` | Số nguyên (vd. `186`) | `{attemptCount} bài làm · {typeCount} dạng bài` (thêm `*` khi `truncated === true`) | Neutral `--foreground`. Ở `0` câu: `0`, sub `"0 bài làm"`. |
| 2 | `Tỉ lệ đúng` | `stats-kpi-accuracy` | `{accuracyRate}%` (1 chữ số thập phân, vd. `64,5%`) | Dòng 1: `{correct} đúng · {wrong} sai · {skipped} trống`<br>Dòng 2: chấm màu + nhãn mức: `≥ 80%` → `bg-success` `"Vững"`; `60–79,9%` → `bg-warn` `"Trung bình"`; `< 60%` → `bg-destructive` `"Cần củng cố"` | Không dùng màu chữ đơn độc. `totalQuestions === 0` → `—`. `totalQuestions < 5` → thêm `(mẫu nhỏ)`. |
| 3 | `Dạng sai nhiều nhất` | `stats-kpi-top-weakness` | Tên dạng bài có `incorrectCount` lớn nhất (`text-base sm:text-lg font-semibold leading-snug line-clamp-2`, có `title` đầy đủ) | `{incorrectCount} chưa đúng ({errorRate}%)` — dòng nhỏ thêm `{wrongCount} sai · {skippedCount} trống` | **0 lỗi (`incorrectCount === 0`):** giá trị `"Không có lỗi"`, sub `"100% chính xác"` (chấm `bg-success`). **Chỉ bỏ trống:** vẫn lấy dạng `incorrectCount` lớn nhất, sub ghi rõ `"0 sai · {skippedCount} bỏ trống"`. |
| 4 | `Mức cần ưu tiên` | `stats-kpi-priority` | `{urgentCount} dạng` (`text-destructive` **chỉ khi** `urgentCount > 0`) | • Ở **Lớp & Toàn trung tâm** (`studentId === ""`): `"{urgentCount} cần ôn ngay · {watchCount} theo dõi"` + dòng nổi bật **`"{attentionCount} HV cần hỗ trợ sớm"`** (khớp `po-spec.md §2.2`)<br>• Ở **Học viên** (hoặc đang lọc 1 HV): `"{urgentCount} cần ôn ngay · {watchCount} cần theo dõi"` | Khi mọi dạng `>= 5` câu đều `Ổn định`: `"0 dạng"`, sub `"Đang ổn định"` (nếu Lớp/Org vẫn ghi `"0 HV cần hỗ trợ sớm"`). Khi mọi dạng đều `< 5` câu: `"Chưa đủ mẫu"`, sub `"Cần ≥ 5 câu mỗi dạng"`. |

### Bảng phân loại 4 mức ưu tiên (`po-spec.md §5.1`, `AC-09`)

| Mức ưu tiên (`priority`) | Nhãn UI | Điều kiện định lượng | Ý nghĩa sư phạm |
| --- | --- | --- | --- |
| `insufficient_data` | `Ít dữ liệu` | `totalQuestions < 5` | Mẫu quá nhỏ, chưa đủ tin cậy để kết luận hổng kiến thức. |
| `urgent` | `Cần ôn ngay` | `totalQuestions >= 5` **và** (`errorRate >= 40` **hoặc** (`errorRate >= 30` **và** `incorrectCount >= 10`)) | Sai cao hoặc sai lặp lại nhiều câu — ưu tiên can thiệp đầu tiên. |
| `watch` | `Cần theo dõi` | `totalQuestions >= 5`, không thuộc `urgent`, **và** `errorRate >= 20` | Chưa đến mức báo động nhưng cần giao thêm bài kiểm chứng. |
| `stable` | `Ổn định` | `totalQuestions >= 5` **và** `errorRate < 20` | Độ chính xác tốt, duy trì nhịp luyện hiện tại. |

*(Điểm biên kiểm chứng: `4/4` sai → `Ít dữ liệu`; `2/5` sai `40,0%` → `Cần ôn ngay`; `9/30` sai `30,0%` → `Cần theo dõi`; `10/30` sai `33,3%` → `Cần ôn ngay`; `2/10` sai `20,0%` → `Cần theo dõi`; `1/10` sai `10,0%` → `Ổn định`.)*

---

## 4. Đặc tả chi tiết Biểu đồ `Horizontal Stacked Bar Chart` (`recharts`)

### Cấu trúc biểu đồ

- **Thư viện:** `recharts` (`^3.10.1`, đã cài sẵn trong `apps/web/package.json`).
- **Component:** `ResponsiveContainer` + `BarChart` với `layout="vertical"` và `stackId="accuracy"`.
- **Tắt animation:** `isAnimationActive={false}` bắt buộc trên cả **3 `<Bar>`** và `<Tooltip isAnimationActive={false} />` (theo `DESIGN.md` & `revenue-chart.tsx`).
- **Trục Y (trên → dưới):** giữ nguyên 100% thứ tự sau sort của bảng chi tiết — mặc định **`incorrectCount` lớn nhất ở trên cùng**, nhỏ nhất ở dưới cùng.
- **Trục X (trái → phải trong mỗi thanh ngang):** xếp cố định để giáo viên quét ngay khối lỗi bắt đầu từ mốc `0`:
  1. **`Sai`** (`wrongCount` / `wrongPct`) → `fill="var(--destructive)"`
  2. **`Bỏ trống`** (`skippedCount` / `skippedPct`) → `fill="var(--warn)"`
  3. **`Đúng`** (`correctCount` / `correctPct`) → `fill="var(--success)"`
  - *(Chế độ `Tỉ lệ %` tính `wrongPct = wrongCount / totalQuestions * 100`, `skippedPct = skippedCount / totalQuestions * 100`, `correctPct = 100 - wrongPct - skippedPct` để tổng chiều dài mọi thanh luôn khít đúng `100%`, không hở mép do làm tròn.)*
- **Tách phân đoạn & hỗ trợ mù màu:** Đặt `stroke="var(--card)" strokeWidth={1}` trên mỗi `<Bar>` để tạo rãnh tách mỏng 1px giữa các phân đoạn trên cả Light lẫn Dark; bổ sung direct label số liệu, tooltip chi tiết và bảng số liệu đầy đủ bên dưới để không phụ thuộc duy nhất vào màu sắc. Bo góc `[0, 4, 4, 0]` chỉ áp ở đầu phải phân đoạn ngoài cùng `> 0`.

### Token màu oklch (`packages/ui/src/styles/globals.css`)

| Vai trò | CSS Variable | Light Mode (`:root`) | Dark Mode (`.dark`) | Tương phản & ghi chú |
| --- | --- | --- | --- | --- |
| Nền Card / rãnh tách bar | `--card` | `oklch(1 0 0)` | `oklch(0.205 0 0)` | Nền chính chứa SVG chart |
| Phân đoạn **Sai** | `--destructive` | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` | Non-text ≥ 3:1 (Light `4.76:1` trên trắng) |
| Phân đoạn **Bỏ trống** | `--warn` | `oklch(0.555 0.163 48.998)` | `oklch(0.828 0.189 84.429)` | Non-text ≥ 3:1 (Light `5.05:1` trên trắng) |
| Phân đoạn **Đúng** | `--success` | `oklch(0.42 0.12 165.6)` | `oklch(0.765 0.177 163.223)` | Non-text ≥ 3:1 (Light `~7.64:1` trên trắng) |
| Chữ nhãn dạng bài | `--foreground` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` | Chữ chính ≥ 4.5:1 |
| Chữ kỹ năng phụ & trục X | `--muted-foreground` | `oklch(0.45 0 0)` | `oklch(0.708 0 0)` | Light `7.44:1` trên background, đạt AA |
| Lưới dọc mờ | `--border` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 10%)` | `strokeDasharray="3 3"` mảnh |
| Con trỏ hover hàng | `--muted` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | `<Tooltip cursor={{ fill: "var(--muted)", opacity: 0.6 }} />` |

> **Tuyệt đối không** hard-code hex, không dùng `--chart-1`/`--chart-2` cho Đúng/Sai và không thêm màu thứ 4.

### Trục, nhãn trực tiếp, chiều cao động & cơ chế Top 10

- **Custom `YAxisTick`:**
  - Dòng 1: tên dạng bài (`fill="var(--foreground)"`, `fontSize={12}`, `fontWeight={500}`, cắt ellipsis kèm `<title>` đầy đủ khi dài).
  - Dòng 2 (khi `skill === "all"`): danh sách kỹ năng gọn từ `skills` (vd. `"Reading"` hoặc `"Reading · Listening"`, `fill="var(--muted-foreground)"`, `fontSize={11}`).
  - Độ rộng `YAxis`: Desktop `210px` · Tablet `168px` · Mobile `124px` (`320px`: `104px`).
- **Trục X:** luôn bắt đầu từ `0`.
  - Chế độ **`Số câu`**: `domain={[0, "dataMax"]}`, `allowDecimals={false}`, `tickFormatter={(v) => v.toLocaleString("vi-VN")}`.
  - Chế độ **`Tỉ lệ %`**: `domain={[0, 100]}`, `ticks={[0, 25, 50, 75, 100]}`, `tickFormatter={(v) => `${v}%`}`.
  - `CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="var(--border)"`.
- **Direct label cuối thanh (`<LabelList>` ở bên phải thanh):**
  - Chế độ **`Số câu`**: Desktop/Tablet `{incorrectCount} / {totalQuestions}` (vd. `21 / 40`, thêm `*` nếu `< 5` câu; `title`/tooltip nói rõ `"chưa đúng"` gồm sai + bỏ trống); Mobile `{incorrectCount} lỗi`.
  - Chế độ **`Tỉ lệ %`**: `{errorRate}% sai` (thêm `*` nếu `< 5` câu).
  - `fill="var(--foreground)"`, `fontSize={11}`, `fontVariantNumeric="tabular-nums"`; chừa `margin.right`: Desktop `92px`, Tablet `84px`, Mobile `64px`.
- **Chiều cao động & thanh:**
  - `barSize={22}` (Tablet `20px`, Mobile `18px`), `barCategoryGap="24%"`.
  - `const chartHeight = Math.max(160, visibleRows.length * 46 + 44);`
  - Ví dụ: 3 dạng → `182px`, 6 dạng → `320px`, 10 dạng → `504px`.
- **Cơ chế Top 10 & nút `"Xem tất cả N dạng bài"`:**
  - Mặc định `showAll = false`: render tối đa **`10` dạng bài đầu tiên** sau sort khi `totalTypes > 10`.
  - Subtitle header chart: `"Top 10 / {N} dạng bài · {sortLabel}"` (khi mở hết: `"Tất cả {N} dạng bài · {sortLabel}"`).
  - Nút toggle đặt dưới legend (**NGOÀI** `role="img"`):
    - Đang thu gọn: **`Xem tất cả {N} dạng bài`** (`aria-expanded="false"`, `data-testid="stats-chart-toggle-all"`)
    - Đang mở rộng: **`Thu gọn về Top 10`** (`aria-expanded="true"`)
  - Ghi chú nhỏ khi có ít nhất 1 dạng `< 5` câu: `"* Dạng có dưới 5 câu hỏi — cần thêm dữ liệu để kết luận chắc chắn."`

### Legend, Tooltip tiếng Việt & Tương tác

- **Legend cố định** (dưới chart, **NGOÀI** `role="img"`): 3 ô màu `h-2.5 w-2.5 rounded-[3px]` (`aria-hidden="true"`):
  - `bg-destructive` → `Sai`
  - `bg-warn` → `Bỏ trống`
  - `bg-success` → `Đúng`
  - Dòng chú thích căn phải (desktop) / xuống dòng (mobile): `"Tỉ lệ sai = (Sai + Bỏ trống) / Tổng · Chỉ gồm bài tự chấm (Reading, Listening, Grammar, Vocabulary)"`.
- **Tooltip tiếng Việt (`QuestionTypeTooltip`):**
  ```text
  True / False / Not Given
  Reading · Ít dữ liệu (< 5 câu)  ← dòng mẫu nhỏ chỉ hiện khi totalQuestions < 5
  ───────────────────────────────
  ■ Sai         18 câu     45,0%
  ■ Bỏ trống     3 câu      7,5%
  ■ Đúng        19 câu     47,5%
  ───────────────────────────────
  Tổng: 40 câu · Chưa đúng: 21 câu
  Tỉ lệ đúng: 47,5% · Tỉ lệ sai*: 52,5%
  Số bài làm: 6 bài
  * Gồm cả câu sai và bỏ trống
  ```
  Container `rounded-md border border-border bg-card px-3 py-2.5 text-card-foreground text-xs shadow-md max-w-[270px]`, con số căn phải `font-mono tabular-nums`.
- **Click hàng thanh biểu đồ:** tự cuộn tới và mở rộng hàng tương ứng trong Bảng chi tiết bên dưới (`prefers-reduced-motion` → `behavior: "auto"`).

### Accessibility của biểu đồ

- **`div[role="img"][aria-label={chartAriaLabel}]`** **CHỈ** bọc `<ResponsiveContainer>...</ResponsiveContainer>`. Tuyệt đối **không** đặt nút `Sắp xếp`, `Số câu / Tỉ lệ %`, hay `Xem tất cả N dạng bài` bên trong `role="img"`.
- Mẫu `chartAriaLabel`:
  `"Biểu đồ thanh ngang xếp chồng đúng, sai và bỏ trống theo dạng bài trong 30 ngày gần nhất, hiển thị 10 trên 14 dạng, sắp xếp theo sai nhiều nhất. Dạng có nhiều câu chưa đúng nhất là True / False / Not Given với 21 trên 40 câu (18 sai, 3 bỏ trống). Xem bảng số liệu chi tiết bên dưới."`
- Bảng chi tiết Tầng 5 luôn hiển thị đầy đủ mọi dạng bài (không cắt Top 10), làm bản thay thế số liệu chuẩn cho screen reader và bàn phím.

---

## 5. Nhận định nhanh, Bảng chi tiết & Học viên cần hỗ trợ sớm

### 5.1. Khối `"Nhận định nhanh & Gợi ý giải pháp sớm"` (`stats-insights-panel`)

*(Ghi chú nhãn: giữ tiêu đề `"Nhận định nhanh & Gợi ý giải pháp sớm"` theo Brief; logic sinh hoàn toàn đồng nhất với `"Nhận định nhanh & Đề xuất giải pháp sớm"` trong `po-spec.md §5.2` — 100% deterministic rule-based, không gọi AI.)*

- **Bố cục:** Full-width (`col-span-12`) ở `/students/$studentId?tab=stats` và khi lọc xuống 1 HV; bên trái (`lg:col-span-7`) cạnh `"Học viên cần hỗ trợ sớm"` (`lg:col-span-5`) ở `/classes/$classId?tab=stats` và `/analytics`.
- **3 kịch bản đầu ra (`AC-10`):**
  1. **Có dạng bài `urgent` hoặc `watch` (`totalQuestions >= 5`):** 1 câu tóm tắt điểm nóng (tổng câu, `%` đúng, số dạng cần ưu tiên) + tối đa **3 thẻ đề xuất** ưu tiên `urgent` trước `watch`, xếp theo `incorrectCount DESC → errorRate DESC → totalQuestions DESC → label ASC`. Mỗi thẻ gồm: tên dạng + tag kỹ năng + số liệu (`"Sai X · Bỏ trống Y / Tổng Z"`), badge nguyên nhân lỗi (3 mẫu hình bên dưới), 1 gợi ý can thiệp cụ thể, và nút **`"Giao bài bổ trợ"`** (`→ /assignments`).
  2. **Mọi dạng `>= 5` câu đều `Ổn định` (gồm cả 100% đúng):** thông điệp tích cực xác nhận chưa có dạng bài nào vượt ngưỡng cảnh báo; gợi ý nâng độ khó hoặc theo dõi kỳ kế tiếp.
  3. **Toàn bộ dạng bài đều `< 5` câu (`Ít dữ liệu`):** thông báo mẫu còn nhỏ, chưa đủ dữ liệu kết luận điểm yếu — gợi ý giao thêm bài để tích lũy tối thiểu `5` câu mỗi dạng.

#### Phân loại nguyên nhân theo `skippedShare` (`po-spec.md §5.2`)

| Mã mẫu hình | Điều kiện | Nhãn badge chẩn đoán | Hướng giải pháp sớm |
| --- | --- | --- | --- |
| `skip_dominant` | `skippedShare >= 0.5` | `Lỗi bỏ trống / thiếu giờ` | Nhấn mạnh chiến thuật quản lý thời gian (pacing), đánh dấu câu kẹt để quay lại sau, tập thói quen đoán có cơ sở thay vì bỏ trống đáp án. |
| `mixed` | `0.25 <= skippedShare < 0.5` | `Sai đáp án & bỏ trống` | Chữa mẫu 3–5 câu điển hình để nắm lại phương pháp, sau đó giao bộ bài ngắn bấm giờ để tăng tốc độ xử lý. |
| `wrong_dominant` | `skippedShare < 0.25` | `Sai đáp án / vướng bẫy` | Mở bài làm sai gần nhất để phân tích lỗi cụ thể, rà bẫy đặc thù theo bảng bên dưới và giao bài bổ trợ đúng dạng. |

#### Gợi ý bẫy đặc thù theo họ dạng bài (áp dụng cho `wrong_dominant` / `mixed`)

| Nhóm `canonicalType` | Gợi ý can thiệp sư phạm |
| --- | --- |
| `tfng`, `ynng` | Phân biệt rõ `False`/`No` (mâu thuẫn) với `Not Given` (không được đề cập), bám paraphrase thay vì từ khóa giống hệt. |
| `notes`, `sent`, `summary`, `tablecomp`, `form`, `flow`, `shortans`, `fill_blank`, `gap` | Rà giới hạn số từ, dạng từ loại (word form), chính tả và số ít/số nhiều. |
| `headings`, `info`, `features`, `match_names`, `sentend`, `matching` | Luyện đọc ý chính (skimming), đối chiếu từ đồng nghĩa/paraphrase thay vì bắt chữ giống nhau. |
| `mcq`, `mcq_many` | Rèn loại trừ đáp án nhiễu (distractors), chú ý từ chỉ mức độ/phủ định. |
| `map`, `diagram` | Ôn từ vựng chỉ phương hướng/vị trí không gian và xác định điểm xuất phát trước khi điền nhãn. |
| `classify` | Rà tiêu chí phân biệt giữa các cột phân loại và đọc/nghe kỹ lại từ khóa dễ nhầm. |
| `transform` | Kiểm tra cấu trúc ngữ pháp đích, thì động từ và từ bắt buộc giữ nguyên. |
| Nhóm còn lại / `other` (`Dạng khác`) | Rà trực tiếp các câu sai gần nhất trong danh sách drill-down bên dưới để phân loại lỗi. |

#### Quy tắc build link sang `/assignments` (Pitfall đã kiểm chứng trong code, `AC-13`)

Trong `apps/web/src/components/assignments/assignment-bank-helpers.ts`, `promptMatchesQuery` khớp `q` theo **`selectedTypeOf(skill, part, type)?.label`** (từ `SKILLS` trong `assignment-presets.ts`, vd. `tfng` là `"True / False / NG"`), **KHÔNG** khớp theo nhãn dài `QUIZ_TYPE_DISPLAY` (`"True / False / Not Given"`).

- Helper `buildPracticeSearchLink(row, activeSkill)`:
  - `skill`: gán khi `activeSkill !== "all"`, hoặc khi `row.skills.length === 1`. Bỏ qua nếu không xác định duy nhất 1 kỹ năng.
  - `q`: tra `canonicalType` (và alias trong `AUTO_SKILL_TYPE_ALIAS_GROUPS`) trong `SKILLS` để lấy `preset.label`; **bỏ qua `q`** nếu `canonicalType === "other"` hoặc không có label khớp (vd. `mcq_many`, `fill_blank`, `match_names`) để tránh mở `/assignments` bị 0 kết quả giả.
  - **Không** ép `status=ready` để giáo viên chọn được cả đề `ready` lẫn đề `used`.
- Với vai trò **`ta`**: vẫn cho điều hướng xem kho đề; quyền ghi/giao bài chịu rào chắn `canPublishGrade` hiện hành trên `/assignments` (`AC-18`).

### 5.2. Bảng chi tiết từng dạng bài (`stats-detail-table` / `stats-detail-mobile-list`)

- **Desktop & Tablet ngang (`>= md`):** Render `<table>` bọc trong `rounded-xl border bg-card overflow-x-auto`. **Hiển thị đầy đủ N dạng bài** (không cắt Top 10), giữ nguyên thứ tự `sortBy` của biểu đồ.

| Cột | Căn lề | Nội dung & định dạng |
| --- | --- | --- |
| `Dạng bài` | Trái | `<button type="button" aria-expanded aria-controls="stats-row-detail-{key}">` (sibling tách khỏi link cột Thao tác): `ChevronRight` xoay `90°` khi mở + tên dạng bài (`font-medium`) + tag kỹ năng muted (`Reading` / `Reading · Listening`) khi `skill === "all"`. |
| `Tổng` | Phải | `totalQuestions` (`tabular-nums`) |
| `Đúng` | Phải | `correctCount` (`tabular-nums`) |
| `Sai` | Phải | `wrongCount` (`tabular-nums font-semibold`, `text-destructive` chỉ khi `> 0`) |
| `Bỏ trống` | Phải | `skippedCount` (`tabular-nums text-muted-foreground`) |
| `Chưa đúng` | Phải | `incorrectCount` (`tabular-nums font-medium`, gồm Sai + Bỏ trống) |
| `Tỉ lệ đúng` | Phải | `{accuracyRate}%` (`tabular-nums`) + thanh mini stacked 3 màu `h-1.5 w-16 rounded-full overflow-hidden` (`aria-hidden="true"`) |
| `Tỉ lệ sai*` | Phải | `{errorRate}%` (`tabular-nums`; header có `title="Tổng (Sai + Bỏ trống) / Tổng câu"`) |
| `Ưu tiên` | Trái | Badge mức ưu tiên AA Light/Dark (xem bảng dưới) |
| `Hành động` | Phải | `<Link to="/assignments" search={...}>Giao bài bổ trợ</Link>` (`Button variant="outline" size="sm" whitespace-nowrap`) |

#### Badge mức ưu tiên (đảm bảo tương phản AA ở cả Light & Dark Mode)

> **Lưu ý:** Không dùng `<Badge variant="destructive">` chữ trắng trên nền đỏ sáng Dark Mode (tụt tương phản); dùng nền `*-soft` + `text-foreground` + chấm màu đậm theo đúng quy ước `DESIGN.md` (`VocabProgress`).

| Mức ưu tiên (`priority`) | Nhãn UI | Class styling chuẩn token | Dot (`aria-hidden="true"`) |
| --- | --- | --- | --- |
| `urgent` | `Cần ôn ngay` | `border-destructive/40 bg-destructive-soft text-foreground` | `size-1.5 rounded-full bg-destructive` |
| `watch` | `Cần theo dõi` | `border-warn/50 bg-warn-soft text-foreground` | `size-1.5 rounded-full bg-warn` |
| `stable` | `Ổn định` | `border-success/40 bg-success-soft text-foreground` | `size-1.5 rounded-full bg-success` |
| `insufficient_data` | `Ít dữ liệu` | `border-border bg-muted text-muted-foreground` | `size-1.5 rounded-full bg-muted-foreground` |

#### Dòng mở rộng drill-down bài làm gần nhất (`AC-12`, `po-spec.md §5.5`)

Khi click nút mở rộng cột 1 (hoặc click thanh trên biểu đồ):
- Hiện panel nền `bg-muted/40 px-4 py-3 sm:px-6`.
- Tiêu đề: `"Lượt nộp gần nhất có dạng bài này (tối đa 10 bài · ưu tiên bài có lỗi)"`.
- **Thứ tự từ API:** ưu tiên lượt nộp có `incorrectCount > 0` ở riêng dạng bài này trước, trong cùng nhóm xếp `submittedAt DESC, attemptId DESC`.
- Mỗi lượt nộp hiển thị:
  - Tên đề bài (nếu `testId IS NULL` trên bài `practice` → nhãn **`"Đề đã xóa"`**).
  - Nhãn nguồn: tên lớp (`assignment`) / `"Self Study Plan"` / `"Tự luyện"` (`practice`).
  - Tên học viên (**ẩn** ở `/students/$studentId?tab=stats` và khi lọc 1 HV).
  - Ngày nộp theo giờ Việt Nam (`dd/MM/yyyy`).
  - Kết quả riêng dạng bài này: `"{correct} đúng · {wrong} sai · {skipped} trống"` (`tabular-nums`).
  - Link **`"Soi bài →"`**: `<Link to="/grading/$attemptId" search={{ from: "student-stats" | "class-stats" | "analytics" }}>` — **khóa/ẩn link** kèm chú thích `"Không mở được (đề đã xóa)"` khi bài `practice` có `testId IS NULL` (`AC-14`).
- Nếu không có lỗi ở mọi bài: vẫn hiển thị các bài gần nhất đã làm đúng hoặc câu nhắc `"Các lượt nộp gần nhất đều trả lời đúng 100% dạng bài này."`

#### Card list trên Mobile (`< md`, `375×812` & `320×568`)

Thay bảng rộng bằng danh sách thẻ dọc (`space-y-3`) để **0 tràn ngang**:
- Hàng 1: tên dạng bài + tag kỹ năng (`min-w-0 break-words`) | Badge mức ưu tiên (`shrink-0`).
- Hàng 2: thanh stacked 3 màu full-width `h-2 rounded-full overflow-hidden`.
- Hàng 3: lưới `grid-cols-3 gap-2 text-xs tabular-nums` (hàng trên: `Đúng` / `Sai` / `Bỏ trống`; hàng dưới: `Tổng` / `% đúng` / `% sai*`).
- Hàng 4: 2 nút vùng chạm `min-h-10`: `"Xem bài làm (K)"` (`aria-expanded`, mở accordion ngay trong thẻ) + `"Giao bài bổ trợ"` (`variant="outline"`).

### 5.3. Khối `"Học viên cần hỗ trợ sớm"` (`stats-students-attention`, `AC-11`)

- **Phạm vi hiển thị:** Chỉ hiện ở `/classes/$classId?tab=stats` và `/analytics` khi **`studentId === ""`**. **Ẩn hoàn toàn** ở `/students/$studentId?tab=stats` và khi đang lọc 1 học viên.
- **Điều kiện đưa vào danh sách:** Học viên hợp lệ trong phạm vi (`active` ở lớp; không phải `demo-student:%` ở org) có `studentTotalQuestions >= 5` **và** (`studentErrorRate >= 35` **hoặc** có `≥ 1` dạng bài mức `urgent`).
- **Mức cảnh báo & thứ tự sắp xếp:**
  - `urgent` (**`Cần hỗ trợ ngay`**): `studentErrorRate >= 40` **hoặc** (cả `studentErrorRate >= 35` và có `≥ 1` dạng `urgent`).
  - `watch` (**`Cần theo dõi`**): phần còn lại.
  - Sort: `urgent` trước `watch` → `studentErrorRate DESC` → `studentIncorrectCount DESC` → `studentName ASC`.
- **Cấu trúc từng hàng** (không lồng interactive element — `<button>`/`<Link>` đứng cạnh nhau):
  - `<Avatar text={initials} size="sm" />` (`aria-hidden="true"`).
  - Cột giữa (`min-w-0 flex-1`):
    - Tên học viên (`font-medium text-sm truncate`) + Badge `Cần hỗ trợ ngay` / `Cần theo dõi` (cùng style `*-soft` + dot + `text-foreground`).
    - Ở `/analytics`: tên lớp `active` (hoặc `"Chưa xếp lớp"` nếu chỉ tự luyện).
    - Dòng phụ: `"{weakestTypeLabel} · {causeTag}"` (`"Hay bỏ trống"` / `"Sai & bỏ trống"` / `"Sai đáp án"`) · `"{correct}/{total} ({accuracyRate}% đúng)"` (`tabular-nums`).
  - Cụm hành động (xuống dòng gọn trên mobile):
    - Ở **`/classes/$classId?tab=stats`**: nút **`"Lọc tại đây"`** (`data-testid="stats-attention-filter-{studentId}"`, gán `studentId` ngay trong tab lớp) + link **`"Xem chi tiết"`** (`→ /students/$studentId?tab=stats`, bảo toàn `period`, `skill`, `mode`).
    - Ở **`/analytics`**: link **`"Xem chi tiết"`** (`→ /students/$studentId?tab=stats`, bảo toàn `period`, `skill`, `mode`; có thể click tên để lọc nhanh tại chỗ).
- **Trạng thái rỗng tích cực:** Khi không có học viên nào vượt ngưỡng cảnh báo (có dữ liệu): thẻ xanh `bg-success-soft border-success/40`: *"Chưa có học viên nào cần cảnh báo sớm trong phạm vi đã chọn."*

---

## 6. Ma trận trạng thái UI đầy đủ

| # | Trạng thái | `data-testid` | Điều kiện hiển thị | Bố cục, màu sắc & copy tiếng Việt | Hành động / CTA |
| --- | --- | --- | --- | --- | --- |
| 1 | **Loading skeleton** | `stats-loading-skeleton` | Lần tải đầu tiên (chưa có cache) | `role="status"` + `sr-only`: `"Đang tải thống kê dạng bài…"`. Skeleton khớp khung 4 KPI + chart (`h-72`) + 2 khối Tầng 4 + 5 hàng bảng, `animate-pulse bg-muted motion-reduce:animate-none`. **Refetch khi đổi lọc:** giữ nguyên dữ liệu cũ, làm mờ `opacity-60 pointer-events-none transition-opacity` + spinner nhỏ ở header chart. | Chờ API |
| 2 | **Empty state** | `stats-empty-state` | `totalQuestions === 0` | Tách 2 nhánh:<br>• **Chưa từng có bài tự chấm:** icon `BarChart3` muted, `"Chưa có dữ liệu bài tự chấm"`, mô tả `"Thống kê hiển thị sau khi học viên nộp bài Reading, Listening, Grammar hoặc Vocabulary tự chấm. (Writing, Speaking tự luận và Shadowing không tính tại đây.)"`<br>• **Không khớp bộ lọc hiện tại:** `"Không có bài làm phù hợp bộ lọc"`, mô tả `"Thử nới rộng khoảng thời gian hoặc đổi kỹ năng/nguồn bài."` | • Nhánh 1: `<Link to="/assignments">Mở ngân hàng bài tập</Link>`<br>• Nhánh 2: `<Button>Xóa bộ lọc</Button>` |
| 3 | **Trạng thái 0 lỗi** | `stats-zero-errors-banner` | `totalQuestions > 0 && incorrectCount === 0` | **Vẫn render đầy đủ KPI & Biểu đồ** (thanh xanh `--success` 100%). Banner xanh `border-success/40 bg-success-soft text-foreground` kèm icon `CheckCircle2` (`text-success`) trên biểu đồ: `"Xuất sắc — không có câu sai hoặc bỏ trống nào trong {periodLabel}. Học viên đang nắm chắc toàn bộ {totalQuestions} câu ở {typeCount} dạng bài đã làm."` (nếu `< 5` câu thêm câu nhắc mẫu nhỏ). | `<Link to="/assignments">Giao bài nâng độ khó</Link>` |
| 4 | **Bỏ trống 100%** | `stats-insights-panel` | `totalQuestions > 0 && wrongCount === 0 && skippedCount === totalQuestions` | Biểu đồ 100% thanh amber `--warn` (`errorRate = 100,0%`), không phát sinh `NaN`. Nếu `>= 5` câu → badge `Cần ôn ngay` và khối nhận định bắt buộc gắn chẩn đoán **`skip_dominant`** (`"Lỗi bỏ trống / thiếu giờ"`). | Nút `"Giao bài bổ trợ"` |
| 5 | **Cảnh báo mẫu nhỏ `< 5` câu** | `stats-low-sample-banner` | `totalQuestions > 0 && totalQuestions < 5` (banner đầu) hoặc dạng lẻ `< 5` câu (nhãn `*` + badge `Ít dữ liệu`) | Banner amber `border-warn/50 bg-warn-soft text-foreground` kèm icon `AlertTriangle` (`text-warn`): `"Dữ liệu mẫu còn ít ({totalQuestions} câu). Kết quả dưới 5 câu mỗi dạng chỉ mang tính tham khảo — hãy giao thêm bài luyện để đánh giá chính xác."` | Không chặn xem biểu đồ hoặc bảng |
| 6 | **Banner đạt trần 500 bài** | `stats-cap-banner` | `truncated === true` (`scannedAttempts === 500`, `scanLimit === 500`) | Thanh thông báo nhẹ trung tính `border-border bg-muted/60 text-foreground` kèm icon `Info` (`text-muted-foreground`): `"Đang thống kê trên 500 bài làm gần nhất để đảm bảo tốc độ tải. Thu hẹp khoảng thời gian hoặc lọc theo lớp/kỹ năng để xem đầy đủ hơn."` | Không dùng màu đỏ, không chặn thao tác |
| 7 | **Error + Thử lại** | `stats-error-state` | Lỗi fetch API | `role="alert"`.<br>• **`401`**: gọi `reauth()`.<br>• **`403`**: `"Bạn không có quyền xem thống kê này."` (ẩn nút Thử lại).<br>• **`404` (`cross-org` / không tồn tại)**: `"Không tìm thấy học viên hoặc lớp học."` (trung tính, không lộ dữ liệu org khác).<br>• **Mạng / `5xx`**: khung `border-destructive/40 bg-destructive-soft/50 text-foreground`, icon `AlertCircle`, `"Không tải được thống kê dạng bài"`. | Nút **`Thử lại`** (`data-testid="stats-retry-btn"`) gọi `refetch()` (nhánh mạng/5xx) |

---

## 7. Spec Responsive, Keyboard / A11y (`REVIEW.md`) & Bảng `data-testid`

### 7.1. Ma trận Responsive (3 Viewport chuẩn + 320px Reflow)

| Thành phần | Desktop (`1440×900`) | Tablet (`768×1024`) | Mobile (`375×812`) & Reflow (`320×568`) |
| --- | --- | --- | --- |
| **Thanh bộ lọc** | Mở sẵn 2 hàng gọn; dropdown rộng `220px–240px` | **Gập mặc định** sau nút `"Bộ lọc"` (`aria-expanded`) | **Gập mặc định**; khi mở xếp 1 cột `w-full`, chip `flex-wrap`, `<Select>` `text-base md:text-sm` (16px chặn iOS zoom) |
| **Hàng 4 KPI** | `grid-cols-4 gap-4` | `grid-cols-2 gap-4` | `375px`: `grid-cols-2 gap-3`; `320px`: `grid-cols-1 gap-3` |
| **Header Card Biểu đồ** | 1 hàng: tiêu đề trái, 2 segmented toggle phải | `flex-wrap`: toggle xuống dòng gọn | Xếp dọc; 2 toggle `w-full` chia đều (`flex-1`), vùng chạm `min-h-10` |
| **Biểu đồ `BarChart`** | `YAxis width={210}`, `margin.right={92}`, `barSize={22}` | `YAxis width={168}`, `margin.right={84}`, `barSize={20}` | `YAxis width={124}` (`320px`: `104px`), `margin.right={64}`, `barSize={18}`, nhãn cuối `{incorrect} lỗi` / `{errorRate}%` |
| **Legend biểu đồ** | 1 hàng ngang trái + phạm vi bên phải | `flex-wrap gap-y-1.5` | `flex-wrap` + dòng phạm vi xuống dưới |
| **Tầng 4 (Nhận định / HV hỗ trợ)** | `grid-cols-12`: `7/5` (`col-span-12` ở HV) | `grid-cols-1 gap-4` | `grid-cols-1 gap-4` |
| **Tầng 5 (Chi tiết dạng bài)** | `<table>` đầy đủ cột (`overflow-x-auto` trong vỏ `rounded-xl border`) | `<table>` cuộn ngang nội bộ trong vỏ card | **Card list** (`md:hidden`), nút `min-h-10`, **0 tràn ngang toàn trang** |

**Bắt buộc kiểm tra:** Không tràn ngang ở cả 4 kích thước (`1440×900`, `768×1024`, `375×812`, `320×568`), không cắt chữ, không chồng control, không dùng `bg-white` hay mã hex cứng.

### 7.2. Keyboard focus ring, thứ tự Tab & checklist `REVIEW.md`

- **Focus ring:** Mọi control (`button`, `a`, `select`) dùng `--focus-ring` / `focus-visible:ring-[3px] focus-visible:ring-ring/50`, hiển thị rõ trên cả Light & Dark Mode; viền `<Select>` và chip chưa chọn dùng `border-input` (≥ 3:1 WCAG 1.4.11).
- **Thứ tự Tab tuyến tính** (không dùng `tabIndex > 0`):
  1. `BackButton` (nếu có) → thanh `<Tabs>` (`ArrowLeft` / `ArrowRight` / `Home` / `End` chuyển tab).
  2. Header gập bộ lọc (dưới `lg`) → chip `Khoảng thời gian` → chip `Kỹ năng` → chip `Nguồn bài` → dropdown `Lớp học` → dropdown `Học viên` → nút `Xóa bộ lọc` (nếu hiện).
  3. Toggle `Sắp xếp` (`Sai nhiều nhất` / `Tỉ lệ sai cao nhất`) → Toggle đơn vị (`Số câu` / `Tỉ lệ %`).
  4. Nút `Xem tất cả N dạng bài` (khi `N > 10`).
  5. Các link `"Giao bài bổ trợ"` trong khối `"Nhận định nhanh & Gợi ý giải pháp sớm"`.
  6. Từng hàng trong `"Học viên cần hỗ trợ sớm"` (nút `"Lọc tại đây"` ở lớp → link `"Xem chi tiết"`).
  7. Từng hàng bảng / thẻ mobile: nút mở rộng (`Enter`/`Space`) → khi mở ra đi qua các link `"Soi bài →"` → link `"Giao bài bổ trợ"`.
- **Checklist a11y & gates (`REVIEW.md`):**
  - [ ] `role="img"` + `aria-label` **chỉ** bọc SVG biểu đồ, không chứa nút focusable.
  - [ ] Badge đếm trên chip, số bộ lọc trên nút gập, icon mũi tên/chấm màu đều có `aria-hidden="true"`.
  - [ ] Chỉ **1** vùng `aria-live="polite"` (`stats-live-region`).
  - [ ] Motion ≤ 150–220ms (`opacity`/`transform`/`color`), `isAnimationActive={false}` trên Recharts, hỗ trợ `motion-reduce:animate-none`.
  - [ ] Screenshot **2 theme (Light + Dark)** × **3 viewport (`1440×900`, `768×1024`, `375×812`)** + chạy `pnpm design:compare`, `pnpm --filter web test`, `pnpm check`, `pnpm run check-types` khi Hải hoàn tất code.

### 7.3. Bảng tổng hợp `data-testid` (dùng thống nhất giữa Hải & Trang)

| Nhóm | `data-testid` | Phần tử | Ghi chú sử dụng / kiểm thử |
| --- | --- | --- | --- |
| **Điểm vào** | `nav-analytics` | `<Link href="/analytics">` | Ưu tiên query theo accessible name `"Thống kê"` (`getByRole("link", { name: "Thống kê" })`). |
| | `student-tab-stats` | `<button role="tab">` | Tab `"Thống kê dạng bài"` ở `/students/$studentId`. |
| | `class-tab-stats` | `<button role="tab">` | Tab `"Thống kê dạng bài"` ở `/classes/$classId` (sau `"Học viên"`). |
| | `stats-dashboard` | `<section>` / `<div>` root | Khung bao toàn bộ component dùng chung (gắn `data-scope="student\|class\|org"`). |
| **Bộ lọc** | `stats-filter-card` | `<div>` | Card chứa thanh bộ lọc. |
| | `stats-filter-toggle` | `<button aria-expanded>` | Nút mở/đóng bộ lọc dưới `lg`. |
| | `stats-filter-period` | `<div role="group">` | Nhóm `ChipFilter` khoảng thời gian (`7d`/`30d`/`90d`/`all`). |
| | `stats-filter-skill` | `<div role="group">` | Nhóm `ChipFilter` kỹ năng. |
| | `stats-filter-mode` | `<div role="group">` | Nhóm `ChipFilter` nguồn bài (`all`/`assignment`/`practice`). |
| | `stats-filter-class` | `<select>` | Dropdown lớp học (chỉ ở `/analytics`). |
| | `stats-filter-student` | `<select>` | Dropdown học viên (ở `/analytics` & `/classes/$classId`). |
| | `stats-filter-reset` | `<button>` | Nút `"Xóa bộ lọc"` (chỉ render khi có filter khác mặc định). |
| | `stats-sort-incorrect-desc` | `<button aria-pressed>` | Sắp xếp `"Sai nhiều nhất"` (`incorrect_desc`). |
| | `stats-sort-error-rate-desc` | `<button aria-pressed>` | Sắp xếp `"Tỉ lệ sai cao nhất"` (`error_rate_desc`). |
| | `stats-metric-count` | `<button aria-pressed>` | Đơn vị `"Số câu"`. |
| | `stats-metric-percent` | `<button aria-pressed>` | Đơn vị `"Tỉ lệ %"`. |
| **KPI** | `stats-kpi-total-questions` | `<div>` | Card KPI `"Tổng câu đã làm"`. |
| | `stats-kpi-accuracy` | `<div>` | Card KPI `"Tỉ lệ đúng"`. |
| | `stats-kpi-top-weakness` | `<div>` | Card KPI `"Dạng sai nhiều nhất"`. |
| | `stats-kpi-priority` | `<div>` | Card KPI `"Mức cần ưu tiên"` (+ dòng HV cần hỗ trợ sớm ở Lớp/Org). |
| **Biểu đồ** | `stats-chart-card` | `<section>` / `<div>` | Card bao tiêu đề + toggle + chart + legend. |
| | `stats-chart-img` | `<div role="img">` | Vùng chart Recharts (KHÔNG bọc control). |
| | `stats-chart-toggle-all` | `<button aria-expanded>` | Nút `"Xem tất cả N dạng bài"` / `"Thu gọn về Top 10"`. |
| | `stats-chart-legend` | `<div>` | Chú giải 3 màu `Sai` / `Bỏ trống` / `Đúng`. |
| | `stats-live-region` | `<div aria-live="polite">` | Vùng thông báo kết quả duy nhất (`sr-only`). |
| **Hành động sớm** | `stats-insights-panel` | `<section>` | Khối `"Nhận định nhanh & Gợi ý giải pháp sớm"`. |
| | `stats-insight-item` | `<li>` | Từng thẻ gợi ý kèm tag nguyên nhân và nút `"Giao bài bổ trợ"`. |
| | `stats-students-attention` | `<section>` | Khối `"Học viên cần hỗ trợ sớm"` (chỉ ở Lớp & Org). |
| | `stats-attention-student-{studentId}` | `<div>` / `<li>` | Hàng học viên trong khối cần hỗ trợ sớm. |
| | `stats-attention-filter-{studentId}` | `<button>` | Nút `"Lọc tại đây"` ở ngữ cảnh lớp. |
| | `stats-attention-link-{studentId}` | `<a>` | Link `"Xem chi tiết"` sang `/students/$studentId?tab=stats`. |
| **Bảng chi tiết** | `stats-detail-table` | `<div>` / `<table>` | Bảng số liệu desktop (`hidden md:block`). |
| | `stats-detail-mobile-list` | `<div>` | Danh sách thẻ mobile (`md:hidden`). |
| | `stats-detail-row-{canonicalType}` | `<tr>` / `<article>` | Hàng/thẻ của 1 dạng bài (khi lọc 1 `skill` chỉ còn dữ liệu kỹ năng đó). |
| | `stats-detail-expand-{canonicalType}` | `<button aria-expanded>` | Nút mở rộng danh sách tối đa 10 lượt nộp gần nhất. |
| | `stats-detail-attempts-{canonicalType}` | `<div>` | Panel hiển thị danh sách lượt nộp drill-down. |
| | `stats-attempt-link-{attemptId}` | `<a>` | Link `"Soi bài →"` tới `/grading/$attemptId?from=...`. |
| | `stats-practice-link-{canonicalType}` | `<a>` | Link `"Giao bài bổ trợ"` tới `/assignments`. |
| **Trạng thái UI** | `stats-loading-skeleton` | `<div role="status">` | Loading skeleton lần đầu. |
| | `stats-empty-state` | `<div>` | Empty state (chưa có bài hoặc rỗng theo filter). |
| | `stats-zero-errors-banner` | `<div>` | Banner khen ngợi khi `incorrectCount === 0`. |
| | `stats-low-sample-banner` | `<div>` | Cảnh báo mẫu nhỏ `< 5` câu. |
| | `stats-cap-banner` | `<div>` | Banner nhẹ khi đạt trần `500` bài (`truncated === true`). |
| | `stats-error-state` | `<div role="alert">` | Lỗi API (`401`/`403`/`404`/mạng/5xx). |
| | `stats-retry-btn` | `<button>` | Nút `"Thử lại"` khi lỗi mạng/5xx. |
