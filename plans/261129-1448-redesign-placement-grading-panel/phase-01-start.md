---
phase: 1
title: "Phase 1: Trích xuất module + Tổng quan kết quả (TDD)"
status: done
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Trích xuất module + Tổng quan kết quả (TDD)

## Goal
Tách hai component hình ảnh (`IeltsBandField`, `IeltsSkillGradingSection`) ra file riêng mà không đổi hành vi, rồi dựng khối **"Tổng quan kết quả"** mới (6 tile có thanh tiến độ, dòng trung bình, chip CEFR, bảng đáp án có lọc câu sai) thay cho 4 thẻ phẳng + chip + `<details>` hiện tại.

## Files to Create / Modify
- Create: `apps/web/src/components/leads/placement-grading-fields.tsx`
- Create: `apps/web/src/components/leads/placement-overview-section.tsx`
- Modify: `apps/web/src/components/leads/placement-submission-panel.tsx` (bỏ `IeltsBandField`, `IeltsSkillGradingSection`, `SECTION_LABELS`, `formatExpectedAnswer`, `formatStudentAnswer`; thay khối `:1081-1177`)
- Modify: `apps/web/src/components/leads/placement-submission-panel.test.tsx` (thêm `describe("PlacementSubmissionPanel — Tổng quan kết quả (#redesign)")`)

## Context
- Thiết kế: `open-design/placement-panel-preview.html` — khối `<section aria-labelledby="ov-h">` (dòng 343–366), CSS `.tiles/.tile/.bar/.level-chips/details.answers/.filter/.fchip/.table-wrap/.verdict` (dòng 188–219), hàm `tile()`/`renderAnswers()` (dòng 570–584, 738–753).
- Chip lọc: tái dùng `ChipFilter` từ `@/components/ui/chip-filter` (`packages/ui/src/components/web-kit/chip-filter.tsx`: `options`, `value`, `onChange`, `counts` badge `aria-hidden`, `ariaLabel` → `role="group"`), theo DESIGN.md "Chip lọc (ChipFilter)".
- Dữ liệu: `PlacementObjectiveResult` (`packages/api/src/placement-test-contracts.ts:1871`): `listening|vocabGrammar|reading: {correct,total,pct|null}`, `totalCorrect`, `totalQuestions`, `averagePct`, `byLevel: {level,correct,total,pct}[]`, `items: PlacementObjectiveItemResult[]` (`:1847`: `id`, `section`, `type`, `level`, `prompt`, `expected`, `studentAnswer`, `correct`).
- Token verdict: `text-verdict-correct` / `text-verdict-wrong` (`globals.css:81-82`, dark `:177-178`) — DESIGN.md chỉ cho phép cặp này ở màn soi/chấm bài và luôn kèm icon ✓/✗.
- Fixture test: `makeSub()` trong `placement-submission-panel.test.tsx:87` — L 8/10 (80%), G&V 6/10 (60%), R 7/10 (70%), `averagePct` 70, `byLevel: []`, `items: []`, `bands: [BAND]` (0–100, `cefr: "B1"`). Không có Writing/Speaking → `computePlacementFinal` cho `averagePct` 70, `band.cefr` `"B1"`.
- Vitest: file test dùng `// @vitest-environment jsdom`; container query/sticky không kiểm được trong jsdom → chỉ assert DOM/text/attribute.

## Tasks & Steps

### Task 1.1 — Trích xuất `IeltsBandField` + `IeltsSkillGradingSection` (pure move)
- **Goal:** Hai component chạy nguyên vẹn từ file mới; panel import lại; mọi test hiện có xanh.
- **Target files and symbols:** tạo `placement-grading-fields.tsx`; cắt `IeltsBandField` (`placement-submission-panel.tsx:268-419`) và `IeltsSkillGradingSection` (`:421-484`) sang file mới, `export` cả hai. Trong panel: xoá 2 hàm, thêm `import { IeltsSkillGradingSection } from "./placement-grading-fields";`.
- **Steps:**
  1. Tạo `placement-grading-fields.tsx` với imports: `formatBand`, `isBandStep` từ `@teacher-os/api/lib/ielts-band`; `PLACEMENT_CRITERION_COMMENT_MAX`, `type PlacementErrorCategory`, `type PlacementErrorSkill` từ `@teacher-os/api/placement-test-contracts`; `useEffect`, `useRef`, `useState` từ `react`; `BandSlider` từ `@/components/grading/band-slider`; `inputCls`, `Textarea` từ `@/components/ui/field`; `cn` từ `@/lib/cn`; `placementErrorStyle`, `type PlacementErrorCategoryStyle` từ `./placement-error-utils`.
  2. Dán nguyên thân 2 component (không sửa className/logic).
  3. Trong panel, xoá 2 component và các import không còn dùng **sau bước này**: `BandSlider`, `Textarea` (chỉ `IeltsBandField` dùng, `:405`), `placementErrorStyle`, `type PlacementErrorCategoryStyle`, `PLACEMENT_CRITERION_COMMENT_MAX`, `isBandStep`. **Giữ** `inputCls` (vẫn dùng ở textarea nhận xét giáo viên `:1493` tới Phase 3), `Select`, `formatBand`.
- **Success criteria:** `grep -c "function IeltsBandField" apps/web/src/components/leads/placement-submission-panel.tsx` = 0 và `placement-grading-fields.tsx` chứa cả 2 hàm.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 0 (in `Test Files  1 passed`), và `pnpm --filter web check-types` exits 0.

### Task 1.2 — Tests Before (đỏ): khối Tổng quan kết quả
- **Goal:** Có test fail trước khi dựng UI mới.
- **Target files and symbols:** `placement-submission-panel.test.tsx` — thêm `describe("PlacementSubmissionPanel — Tổng quan kết quả (redesign)")` cuối file, dùng `makeSub`, `stubFetch`, `renderPanel`, `isGet`, `setBandInput` có sẵn; thêm import `within` từ `@testing-library/react`. Thêm helper `openAnswers()` = `(screen.getByTestId("placement-answers-details") as HTMLDetailsElement).open = true` (jsdom không đổi `open` khi bấm `<summary>`).
- **Steps:** viết 5 case:
  1. `"Tổng quan kết quả: 6 tile + dòng trung bình 3 phần + chip CEFR"` — fixture `makeSub({ objective: { ...makeSub().objective, byLevel: [{ level: "A1", correct: 3, total: 5, pct: 60 }] } })`; sau `await screen.findByTestId("placement-submission-panel")`: có chữ "Tổng quan kết quả"; `within(getByTestId("placement-overview-tiles")).getAllByTestId(/^placement-tile-(?!bar)/)` dài 6; `placement-tile-listening` chứa `"Listening"`, `"80%"`, `"8/10 câu đúng"`; `placement-tile-vocab-grammar` chứa `"Grammar & Vocab"`, `"60%"`, `"6/10 câu đúng"`; `placement-tile-reading` chứa `"70%"`, `"7/10 câu đúng"`; `placement-tile-writing` chứa `"—"` và `"Chưa chấm"`; `placement-tile-speaking` chứa `"—"`, `"Chưa chấm"`, **không** chứa `"Không tính điểm"`; `placement-tile-cefr` `.textContent` chứa `"CEFR đề xuất"`, `"B1"`, `"Tổng 70%"` và `className` chứa `border-primary`; `getByTestId("placement-tile-bar-listening").getAttribute("style")` chứa `"scaleX(0.8)"` (đọc qua attribute để không phụ thuộc cách jsdom tuần tự hóa `style.transform`) và **`parentElement`** của nó có `aria-hidden="true"` (thanh nằm trong `<div aria-hidden>` như thiết kế); `getByTestId("placement-objective-average").textContent` = `"Trung bình 3 phần tự chấm: 21/30 câu (70%)"`; `getByLabelText("Tỉ lệ đúng theo cấp độ CEFR")` chứa `"A1"` và `"3/5 · 60%"`.
  2. `"Tile Writing/Speaking phản ánh band; dòng trung bình 3 phần không đổi theo điểm W/S"` — `makeSub()`; sau khi `setBandInput` 4 tiêu chí Writing `6/6.5/6/6.5` (helper có sẵn): `placement-tile-writing` chứa `"6.5"` và `"IELTS band"`, `placement-tile-bar-writing` `getAttribute("style")` chứa `"scaleX(0.72)"`; `placement-tile-cefr` chứa `"Tổng 71%"` (trung bình cả 4 kỹ năng có điểm: (80+60+70+72.2)/4); `placement-objective-average` **vẫn** = `"Trung bình 3 phần tự chấm: 21/30 câu (70%)"`; bấm `toggle-speaking-grading`: `placement-tile-speaking` chứa `"Không tính điểm"`.
  3. `"Bảng đáp án: đếm câu sai, lọc Chỉ câu sai / Tất cả"` — fixture `objective.items` 3 hàng: `{ id: "L01", section: "listening", type: "mcq", level: "A1", prompt: "q1", expected: 0, studentAnswer: 0, correct: true }`, `{ id: "G01", section: "vocab-grammar", type: "mcq", level: "A2", prompt: "q2", expected: 2, studentAnswer: 1, correct: false }`, `{ id: "R01", section: "reading", type: "gap", level: "B1", prompt: "q3", expected: ["went"], studentAnswer: null, correct: false }`; `placement-answers-summary` text = `"Xem chi tiết 3 câu hỏi & đáp án đã chọn"`; `placement-wrong-count` = `"2 câu sai"`; gọi `openAnswers()` → 3 `placement-answer-row`, hàng `G01` chữ `"Sai"` có class `text-verdict-wrong` + 1 `<svg>`, hàng `L01` chữ `"Đúng"` có class `text-verdict-correct`, hàng `R01` ô "Học viên" = `"(bỏ trống)"`; bấm `getByRole("button", { name: "Chỉ câu sai" })` → 2 hàng (`G01`, `R01`), nút đó `aria-pressed="true"`, nút `getByRole("button", { name: "Tất cả" })` `aria-pressed="false"`; bấm lại "Tất cả" → 3 hàng.
  4. `"Chip lọc có badge đếm aria-hidden"` — trong `getByRole("group", { name: "Lọc câu hỏi" })`: 2 nút tên truy cập đúng `"Tất cả"` và `"Chỉ câu sai"` (RTL `getByRole` đã loại bỏ `aria-hidden`), textContent chứa `"Tất cả3"`/`"Chỉ câu sai2"` ở phần badge `aria-hidden`.
  5. `"Chú giải lỗi đứng trên khối bài viết"` → viết ở Phase 2 Task 2.1 case 7 (`placement-error-highlighter.test.tsx`); **không viết ở phase này**.
- **Success criteria:** Các case 1–4 fail với thông báo thiếu test id/chữ (ví dụ `Unable to find an element by: [data-testid="placement-tile-listening"]`), không fail vì lỗi cú pháp.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 và output chứa `FAIL` cho 4 case mới; **đây là kết quả mong đợi (red)**. Nếu 4 case này pass ngay → test lỗi (assert quá lỏng): sửa test trước khi sang Task 1.3.

### Task 1.3 — Dựng `PlacementOverviewSection` và thay khối cũ trong panel
- **Goal:** Khối "Tổng quan kết quả" khớp thiết kế; 4 case mới xanh; mọi case cũ vẫn xanh.
- **Target files and symbols:** `placement-overview-section.tsx` export `PlacementOverviewSection`; trong panel thay toàn bộ khối `:1081-1177` ("3 điểm tự động", "Thống kê CEFR theo level", "Chi tiết câu trả lời") bằng `<PlacementOverviewSection objective={objective} writingScore={writingScore} speakingScore={activeSpeakingScore} includeSpeaking={includeSpeaking} writingPct={previewFinal.writingPct} speakingPct={previewFinal.speakingPct} averagePct={previewFinal.averagePct} objectiveAveragePct={objective.averagePct} cefr={previewFinal.band.cefr} />`.
- **Steps:**
  1. Props của `PlacementOverviewSection`: `{ objective: PlacementSubmissionDetail["objective"]; writingScore: number | null; speakingScore: number | null; includeSpeaking: boolean; writingPct: number | null; speakingPct: number | null; averagePct: number; objectiveAveragePct: number; cefr: string }` — `averagePct` là trung bình **tất cả kỹ năng có điểm** (cho tile CEFR "Tổng x%"), `objectiveAveragePct` là trung bình **3 phần tự chấm** (cho dòng "Trung bình 3 phần tự chấm", đúng như thiết kế dùng `objPct` — `open-design/placement-panel-preview.html:557`).
  2. Chuyển `SECTION_LABELS`, `formatExpectedAnswer`, `formatStudentAnswer` từ panel sang file mới (giữ nguyên thân hàm).
  3. Root: `<section aria-labelledby="placement-overview-heading" className="flex flex-col gap-3">` + `<h5 id="placement-overview-heading" className="font-medium text-sm">Tổng quan kết quả</h5>`.
  4. Lưới tile: `<div data-testid="placement-overview-tiles" className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-6">` (đúng ngưỡng thiết kế 32rem/48rem). Mỗi tile: `<div data-testid="placement-tile-{key}" className={cn("flex flex-col gap-1 rounded-lg border border-border bg-background px-3 py-2.5", emph && "border-primary bg-muted")}>` với `<span className="truncate text-muted-foreground text-xs">{label}</span>`, `<span className="font-semibold text-xl tracking-tight whitespace-nowrap tabular-nums">{value}</span>`, `<span className="truncate text-muted-foreground text-xs tabular-nums">{sub}</span>` và khi `pct !== undefined`: `<div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-muted"><span data-testid="placement-tile-bar-{key}" className="block h-full origin-left rounded-full bg-primary transition-transform duration-200 ease-[var(--ease-standard)] motion-reduce:transition-none" style={{ transform: `scaleX(${(pct ?? 0) / 100})` }} /></div>`.
     - 3 tile đầu: `pct = section.pct ?? 0`, `value = \`${pct}%\``, `sub = \`${correct}/${total} câu đúng\``.
     - Writing: `value = writingScore === null ? "—" : formatBand(writingScore)`, `sub = writingScore === null ? "Chưa chấm" : "IELTS band"`, `pct = writingPct`.
     - Speaking (dùng `speakingScore` đã là điểm đang tính): `value` như Writing; `sub = speakingScore !== null ? "IELTS band" : includeSpeaking ? "Chưa chấm" : "Không tính điểm"`; `pct = speakingPct`.
     - CEFR: `label "CEFR đề xuất"`, `value = cefr`, `sub = \`Tổng ${averagePct}%\``, `emph`, không thanh.
  5. Dòng trung bình: `<p data-testid="placement-objective-average" className="text-muted-foreground text-xs tabular-nums">{`Trung bình 3 phần tự chấm: ${objective.totalCorrect}/${objective.totalQuestions} câu (${objectiveAveragePct}%)`}</p>`.
  6. Chip CEFR (chỉ khi `byLevel.length > 0`, như hiện trạng): `<ul aria-label="Tỉ lệ đúng theo cấp độ CEFR" className="flex flex-wrap gap-1.5">` → `<li className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs tabular-nums"><strong className="font-semibold">{level}</strong><span className="whitespace-nowrap text-muted-foreground">{correct}/{total} · {pct}%</span></li>`.
  7. Bảng đáp án: `<details data-testid="placement-answers-details" className="group rounded-lg border border-border bg-background">`; `<summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2.5 font-medium text-foreground text-sm transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-muted [&::-webkit-details-marker]:hidden">` chứa `<span data-testid="placement-answers-summary">Xem chi tiết {n} câu hỏi & đáp án đã chọn</span>` và `<span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs"><span data-testid="placement-wrong-count" className="tabular-nums">{wrong} câu sai</span><ChevronDown aria-hidden className="size-4 transition-transform duration-150 ease-[var(--ease-standard)] group-open:rotate-180" /></span>`; `wrong = items.filter((i) => !i.correct).length`.
  8. Filter: `const [onlyWrong, setOnlyWrong] = useState(false);` → `<div className="border-border border-t px-3 py-2"><ChipFilter options={["Tất cả", "Chỉ câu sai"]} value={onlyWrong ? "Chỉ câu sai" : "Tất cả"} onChange={(v) => setOnlyWrong(v === "Chỉ câu sai")} counts={{ "Tất cả": items.length, "Chỉ câu sai": wrong }} ariaLabel="Lọc câu hỏi" /></div>`.
  9. Bảng: `<div className="max-h-80 overflow-auto border-border border-t"><table className="w-full border-collapse text-left text-xs">`; `thead th` `sticky top-0 z-10 bg-muted px-3 py-2 text-muted-foreground font-medium whitespace-nowrap`; 6 cột như hiện trạng; `tbody tr` `data-testid="placement-answer-row"` `border-border border-t`; ô Học viên giữ `formatStudentAnswer`, ô Đáp án đúng giữ `formatExpectedAnswer`; verdict: `<span className={cn("inline-flex items-center gap-1 font-medium whitespace-nowrap", item.correct ? "text-verdict-correct" : "text-verdict-wrong")}>{item.correct ? <Check aria-hidden className="size-3.5" /> : <X aria-hidden className="size-3.5" />}{item.correct ? "Đúng" : "Sai"}</span>`. Hàng render: `items.filter((i) => !onlyWrong || !i.correct)`.
  10. Import `Check`, `X`, `ChevronDown` từ `lucide-react`; `ChipFilter` từ `@/components/ui/chip-filter`; `cn` từ `@/lib/cn`; `formatBand` từ `@teacher-os/api/lib/ielts-band`.
- **Success criteria:** 4 case ở Task 1.2 pass; panel không còn chuỗi `"Trung bình 3 phần"` dạng thẻ cũ (`grep -n "Trung bình 3 phần</div>" apps/web/src/components/leads/placement-submission-panel.tsx` rỗng).
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 0 (tất cả case pass), `pnpm --filter web check-types` exits 0, `pnpm exec biome check apps/web/src/components/leads` exits 0.

## Tests Before
- Task 1.2 (4 case đỏ) — viết trước khi sửa UI.

## Refactor
- Task 1.1: di chuyển 2 component không đổi hành vi.

## Tests After
- Không có (các case Task 1.2 chính là test hành vi mới; chúng phải xanh sau Task 1.3).

## Regression gate
- `pnpm --filter web exec vitest run src/components/leads/placement` exits 0 (bao gồm `placement-error-highlighter.test.tsx`, `placement-error-utils.test.ts`).

## Verification
- Toàn bộ lệnh Verify của Task 1.1, 1.2, 1.3 và Regression gate đạt điều kiện pass nêu trên.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
