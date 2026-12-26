---
phase: 3
title: "Phase 3: Kết quả & xếp lớp, thanh hành động sticky, vỏ panel (TDD)"
status: done
priority: P1
effort: "2h"
dependencies: [2]
---

# Phase 3: Kết quả & xếp lớp, thanh hành động sticky, vỏ panel (TDD)

## Goal
Dựng khối "Kết quả & xếp lớp" (hero CEFR, tóm tắt, "Lộ trình:", lưới form khóa học + nhận xét có bộ đếm), thanh hành động **sticky** kèm checklist tiến độ chấm, header mới (chip version + pill trạng thái) và vỏ panel kiểu thẻ có `container-type`; token hóa 2 ghi chú cảnh báo đang dùng `amber-500/*` — giữ nguyên mọi `data-testid`, câu chữ nút/gợi ý và điều kiện `canSave`.

## Files to Create / Modify
- Create: `apps/web/src/components/leads/placement-grading-action-bar.tsx`
- Modify: `apps/web/src/components/leads/placement-submission-panel.tsx` (root `:1039-1043`, header `:1044-1056`, khối kết quả `:1345-1478`, nhận xét `:1480-1495`, nút `:1497-1539`, PDF `:1541-1595`)
- Modify: `apps/web/src/components/leads/placement-submission-panel.test.tsx` (thêm `describe("PlacementSubmissionPanel — kết quả, thanh hành động & vỏ (redesign)")`)

## Context
- Thiết kế: khối kết quả `open-design/placement-panel-preview.html:435-475`, action bar `:478-489`, PDF card `:492-504`, header `:331-340`, CSS `.result-grid/.result-hero/.note-warn/.form-grid/.actionbar/.checklist/.dirty-dot/.status` (`:168-170,263-284`), checklist `render()` `:782-801`.
- Test đang ghim (phải giữ): `final-band-preview`, `selected-course-preview` text nguyên văn (`placement-submission-panel.test.tsx:744-757`), `placement-score-summary` chứa `"Writing Band 6.5/9"`/`"Speaking —"` (`:714-737`), `save-placement-grade-hint` text nguyên văn và null khi `canSave` (`:741-759`), `save-placement-grade-btn` text 3 trạng thái (`:1184,1209`), `copy-zalo-result-btn`, `placement-result-pdf` chứa `"Phiếu kết quả cho học viên (PDF)"`, `placement-pdf-dirty-warning` `role="note"` chứa `"Bạn có thay đổi chưa lưu"` (`:827-832,1289-1291`), `placement-result-email-status` text nguyên văn (`:830-832`), `placement-course-select`, `legacy-course-note`; mô tả `"Chấm tự động 3 phần"` và **không** chứa `"khách quan"` (`:1055-1062`); `getByLabelText("Nhận xét bài kiểm tra đầu vào")` (`:770`).
- Thanh sticky bám trong **phạm vi panel** (containing block của nó). Ở modal `/leads`, sau panel còn các trường Trạng thái/Ghi chú (`leads/index.tsx:603-641`) → khi cuộn qua phần đó thanh trượt theo; chấp nhận, ghi vào mô tả PR và `DESIGN.md`.
- Focus không bị thanh hành động sticky che: `scroll-margin` áp cho chính phần tử được cuộn vào view → đặt biến thể all-descendant `**:scroll-mb-40` (160px — thanh cao ~60–84px trên desktop, tới ~180px ở 375px khi checklist và gợi ý xuống dòng) trên **root panel** (Task 3.4; tiền lệ `**:text-accent-foreground` ở `packages/ui/src/components/dropdown-menu.tsx:93`). Giới hạn còn lại: khi control đã nằm trong scrollport nhưng dưới thanh (trình duyệt không cuộn) thì vẫn bị che — ghi vào `DESIGN.md`; xử lý tận gốc (scroll-padding trên container cuộn của host) nằm ngoài phạm vi.
- Padding vỏ theo **viewport** như thiết kế (`@media (max-width: 480px) → 16px`, `open-design/placement-panel-preview.html:163-164`): `p-4 min-[480px]:p-6`. Biến thể container (`@lg`, `@3xl`, `@4xl`) chỉ dùng cho **phần tử con** của root — một phần tử không tra cứu chính nó làm container, nên `@[30rem]:p-6` đặt ngay trên root `@container` sẽ không bao giờ khớp.

## Tasks & Steps

### Task 3.1 — Tests Before (đỏ): kết quả, thanh hành động, vỏ
- **Goal:** Có test fail trước khi dựng các khối còn lại.
- **Target files and symbols:** `placement-submission-panel.test.tsx` — thêm `describe` mới cuối file.
- **Steps:** viết 6 case (dùng `makeSub`, `stubFetch`, `renderPanel`, `setBandInput`; chờ panel):
  1. `"Checklist tiến độ chấm"` — `getAllByRole("listitem")` trong `getByTestId("placement-grading-checklist")` có `textContent` = `["Writing 0/4(chưa xong)", "Speaking 0/4(chưa xong)", "Khóa học(chưa xong)"]`; nhập đủ 4 tiêu chí Writing → phần tử đầu `"Writing 4/4(đã xong)"` và chứa `<svg>` có className chứa `text-success`; bấm `toggle-speaking-grading` → `"Speaking không tính(đã xong)"`; chọn khóa (`await screen.findByTestId("placement-course-select")`, `waitFor` enabled, `fireEvent.change(… course-ielts-1)`) → `"Khóa học(đã xong)"`; danh sách có `aria-label="Tiến độ chấm"`.
  2. `"Chấm dirty trong checklist"` — ban đầu không có `<li>` nào chứa `"Có thay đổi chưa lưu"`; sau `setBandInput("writing-task-input","6")` có 1 `<li>` `textContent = "Có thay đổi chưa lưu"`; sau PATCH thành công (stub như case `:634`: server trả `status: "graded"`, `gradedAt`) và `await screen.findByTestId("placement-result-pdf")` → không còn.
  3. `"Header: tiêu đề, chip version, pill trạng thái"` — `getByRole("heading", { level: 4, name: "Bài kiểm tra đầu vào 5 kỹ năng" })`; `placement-version-chip` text `"v2"`; `placement-status` text `"Chờ chấm W&S"` và chứa phần tử `.bg-warn`; fixture `makeSub({ status: "graded", gradedAt: "2026-11-15T10:00:00.000Z" })` → `"Đã chấm"` và `.bg-success`.
  4. `"Bộ đếm nhận xét"` — `placement-feedback-count` text `"0/2000"` và `aria-hidden="true"`; `fireEvent.change(getByLabelText("Nhận xét bài kiểm tra đầu vào"), { target: { value: "Nói khá trôi chảy." } })` → `"18/2000"` (chuỗi dài 18 ký tự).
  5. `"Khối Kết quả & xếp lớp"` — `getByRole("heading", { name: "Kết quả & xếp lớp" })`; `final-band-preview` text `"B1 (70%)"`; textarea nhận xét có `aria-describedby` chứa id của phần tử có text `"Sẽ kèm vào tin nhắn Zalo và phiếu kết quả."`.
  6. `"Thanh hành động sticky"` — `placement-grading-action-bar` chứa `copy-zalo-result-btn`, `save-placement-grade-btn`, `save-placement-grade-hint`; className chứa `"sticky"` và `"bottom-2"`.
- **Success criteria:** 6 case fail vì thiếu test id/chữ/heading, không fail vì lỗi cú pháp.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 với `FAIL` cho đúng 6 case mới; **kết quả mong đợi (red)**.

### Task 3.2 — `PlacementGradingActionBar` + nối vào panel
- **Goal:** Thanh hành động sticky với checklist, 2 nút và gợi ý — thay hàng nút `:1497-1539`.
- **Target files and symbols:** tạo `placement-grading-action-bar.tsx` export `PlacementGradingActionBar`; panel truyền props + thay khối nút cũ.
- **Steps:**
  1. Props: `{ writingFilled: number; writingDone: boolean; speakingIncluded: boolean; speakingFilled: number; speakingDone: boolean; courseDone: boolean; dirty: boolean; canSave: boolean; hint: string | null; copiedZalo: boolean; onCopyZalo: () => void; saving: boolean; saveLabel: string; onSave: () => void }`.
  2. Root: `<div data-testid="placement-grading-action-bar" className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">`.
  3. Hàng: `<div className="flex flex-wrap items-center justify-between gap-3">` → `<ul data-testid="placement-grading-checklist" aria-label="Tiến độ chấm" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">` + `<div className="flex flex-wrap items-center gap-2">` chứa 2 `<Button>` (size mặc định, `className="flex-1 @md:flex-none"`): copy (`variant="outline"`, `data-testid="copy-zalo-result-btn"`, icon `Check` khi copied / `Copy`, chữ `"Đã sao chép Zalo"`/`"Sao chép tin nhắn Zalo"`) và save (`variant="primary"`, `disabled={saving || !canSave}`, `aria-busy={saving}`, `data-testid="save-placement-grade-btn"`, chữ `saveLabel`) — nội dung 2 nút chuyển nguyên văn từ panel.
  4. Mục checklist — hàm `item(done, text)` → `<li className={done ? "inline-flex items-center gap-1.5 whitespace-nowrap text-foreground" : "inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground"}>{done ? <CircleCheck aria-hidden className="size-4 text-success" /> : <Circle aria-hidden className="size-4" />}<span>{text}</span><span className="sr-only">{done ? "(đã xong)" : "(chưa xong)"}</span></li>`; render `item(writingDone, \`Writing ${writingFilled}/4\`)`, `item(speakingDone, speakingIncluded ? \`Speaking ${speakingFilled}/4\` : "Speaking không tính")`, `item(courseDone, "Khóa học")`, và khi `dirty`: `<li className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground"><span aria-hidden className="size-2 rounded-full bg-warn" />Có thay đổi chưa lưu</li>`.
  5. Gợi ý: `{!canSave && hint && (<p data-testid="save-placement-grade-hint" className="text-muted-foreground text-xs">{hint}</p>)}`.
  6. Trong panel: tính `writingFilled`/`speakingFilled` = số tiêu chí `!== null` của `writingRubric`/`speakingRubric`; chuỗi gợi ý = đúng ngoặc 3 nhánh hiện tại (`:1532-1536`); gọi `<PlacementGradingActionBar … onSave={() => gradeMutation.mutate()} onCopyZalo={() => void handleCopyZalo()} saving={gradeMutation.isPending} saveLabel={gradeMutation.isPending ? "Đang chốt kết quả..." : submission.gradedAt !== null ? "Cập nhật kết quả đã chốt" : "Chốt kết quả & gửi học viên"} hint={…} />` đặt **trước** khối PDF card (thứ tự thiết kế). Xoá khối nút cũ và import `Check`, `Copy` nếu không còn dùng.
  7. Import `PlacementGradingActionBar` vào panel; import `Circle`, `CircleCheck` từ `lucide-react` và `Button` vào file mới.
- **Success criteria:** Case 1, 2, 6 (Task 3.1) pass; test cũ `:741-759` (gợi ý) và `:1184,1209` (chữ nút) pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 — chỉ còn fail case 3, 4, 5; `pnpm --filter web check-types` exits 0.

### Task 3.3 — Khối "Kết quả & xếp lớp" + form 2 cột + bộ đếm nhận xét
- **Goal:** Khối kết quả và nhận xét giáo viên gộp theo thiết kế.
- **Target files and symbols:** panel — thay khối `:1345-1495` (kết quả + nhận xét) bằng một `<section>`.
- **Steps:**
  1. Vỏ: `<section aria-labelledby="placement-result-heading" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">` + `<h5 id="placement-result-heading" className="font-semibold text-base tracking-tight">Kết quả &amp; xếp lớp</h5>`.
  2. Lưới hero: `<div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">` → trái `<div className="flex flex-col gap-1 rounded-lg bg-muted px-4 py-3">` chứa `<span className="text-muted-foreground text-xs">Kết quả xếp lớp đề xuất</span>`, `<strong data-testid="final-band-preview" className="font-semibold text-2xl tracking-tight tabular-nums">{previewFinal.band.cefr} ({previewFinal.averagePct}%)</strong>`, `<span data-testid="selected-course-preview" className={selectedDisplayCourse ? "font-semibold text-sm" : "text-muted-foreground text-sm"}>{selectedDisplayCourse ?? "Chưa chọn khóa đề xuất"}</span>` (giữ nguyên logic `selectedDisplayCourse`); phải `<div className="flex min-w-0 flex-col gap-2">` chứa `<p data-testid="placement-score-summary" className="text-muted-foreground text-sm tabular-nums">` (giữ nguyên chuỗi), ghi chú sàn và "Lộ trình:" như hiện trạng nhưng đổi class ghi chú sàn thành `"rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-sm"` (giữ `data-testid="speaking-floor-note"`), "Lộ trình:" → `<p className="text-sm leading-relaxed"><span className="text-muted-foreground">Lộ trình: </span>{previewFinal.band.advice}</p>`.
  3. Lưới form: `<div className="grid grid-cols-1 gap-4 border-border border-t pt-4 @3xl:grid-cols-2">` → cột 1 `<div className="flex flex-col gap-1.5">` chứa nguyên label + `Select` + các ghi chú danh mục (lỗi/rỗng/`legacy-course-note`) hiện hành; cột 2 `<div className="flex flex-col gap-1.5">` chứa hàng `<div className="flex items-center justify-between gap-2"><label htmlFor="placement-teacher-feedback" className="font-medium text-sm">Nhận xét của Cô Mỹ gửi học viên</label><span data-testid="placement-feedback-count" aria-hidden="true" className="whitespace-nowrap font-mono text-muted-foreground text-xs tabular-nums">{teacherFeedback.length}/{PLACEMENT_TEACHER_FEEDBACK_MAX}</span></div>`, `<Textarea id="placement-teacher-feedback" rows={3} maxLength={PLACEMENT_TEACHER_FEEDBACK_MAX} aria-label="Nhận xét bài kiểm tra đầu vào" aria-describedby="placement-feedback-help" value={teacherFeedback} onChange={(e) => { touch(); setTeacherFeedback(e.target.value); }} placeholder="Điểm mạnh, lỗi cần khắc phục…" className="h-auto min-h-0" />`, `<p id="placement-feedback-help" className="text-muted-foreground text-xs">Sẽ kèm vào tin nhắn Zalo và phiếu kết quả.</p>`.
  4. Import trong panel: thêm lại `Textarea`, xoá `inputCls` khỏi `import { … } from "@/components/ui/field"` (chỉ còn `Select`, `Textarea`).
- **Success criteria:** Case 4, 5 (Task 3.1) pass; test cũ về `selected-course-preview`, `placement-score-summary`, `legacy-course-note`, `save-placement-grade-btn` qua `getByLabelText` vẫn pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 — chỉ còn fail case 3; `pnpm --filter web check-types` exits 0.

### Task 3.4 — Header, vỏ panel, PDF card, token cảnh báo
- **Goal:** Header và vỏ panel giống thiết kế; hết màu `amber-500/*`.
- **Target files and symbols:** panel — root `:1039-1043`, header `:1044-1056`, PDF card `:1541-1595`.
- **Steps:**
  1. Root: `className="@container flex flex-col gap-5 rounded-xl border border-border bg-card p-4 shadow-sm min-[480px]:p-6 **:scroll-mb-40"` (giữ `data-testid="placement-submission-panel"`). Sau lần build/kiểm tra đầu tiên (CSS của `apps/web`), xác nhận CSS sinh có rule `@container` cho lưới con (`@3xl`/`@4xl`) và rule `scroll-margin-bottom` của `**:scroll-mb-40`.
  2. Header: `<header className="flex flex-wrap items-start justify-between gap-3">` → trái `<div className="flex flex-col gap-1"><div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold text-base tracking-tight">Bài kiểm tra đầu vào 5 kỹ năng</h4><span data-testid="placement-version-chip" className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs">{\`v${submission.testVersion}\`}</span></div><p className="text-muted-foreground text-sm">Chấm tự động 3 phần • giáo viên chấm Writing &amp; Speaking</p></div>`; phải `<span data-testid="placement-status" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2.5 py-0.5 font-medium text-xs"><span aria-hidden className={cn("size-2 rounded-full", submission.status === "graded" ? "bg-success" : "bg-warn")} />{submission.status === "graded" ? "Đã chấm" : "Chờ chấm W&S"}</span>`. Xoá import `StatusTag` (`@/components/assignments/status-tag`).
  3. Khối "3 điểm tự động" cũ đã thay ở Phase 1; chuyển `PlacementAiStatusBanner` + `legacy-score-banner` giữ nguyên vị trí ngay dưới header.
  4. PDF card: `className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-xs"` (giữ `data-testid="placement-result-pdf"`), nội dung giữ nguyên; ghi chú dirty → `className="rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs"` (giữ `role="note"`, `data-testid="placement-pdf-dirty-warning"`, nguyên văn chữ).
- **Success criteria:** Case 3 (Task 3.1) pass; `grep -n "amber-" apps/web/src/components/leads/placement-submission-panel.tsx` rỗng.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement` exits 0; `pnpm --filter web check-types` exits 0; `pnpm exec biome check apps/web/src/components/leads` exits 0; `grep -c "amber-" apps/web/src/components/leads/placement-submission-panel.tsx` in `0`.

## Tests Before
- Task 3.1 (6 case đỏ) — viết trước khi sửa UI.

## Refactor
- Task 3.2–3.4 được bảo vệ bởi test cũ (`data-testid`, câu chữ nút/gợi ý, `canSave`).

## Tests After
- Không có thêm; các case Task 3.1 phải xanh sau Task 3.4.

## Regression gate
- `pnpm --filter web exec vitest run src/components/leads/placement` exits 0.

## Verification
- Toàn bộ lệnh Verify của Task 3.1–3.4 đạt điều kiện pass nêu trên.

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
