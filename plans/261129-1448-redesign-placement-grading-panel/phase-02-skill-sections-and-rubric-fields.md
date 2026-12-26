---
phase: 2
title: "Phase 2: Khối Writing/Speaking + rubric thu gọn nhận xét (TDD)"
status: done
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Khối Writing/Speaking + rubric thu gọn nhận xét (TDD)

## Goal
Dựng lại 2 khối kỹ năng theo thiết kế: heading "Phần 4/5 + tên kỹ năng" kèm badge band và chip số từ, lưới 2 cột (bài viết/transcript + lỗi bên trái, rubric "Tiêu chí IELTS · Đã nhập n/4" bên phải), nhận xét từng tiêu chí thu gọn sau nút "Thêm nhận xét", toggle "Tính điểm Speaking" có viền kèm ghi chú khi không tính điểm — không đổi payload PATCH, `data-testid`, id slider/input và class màu tiêu chí.

## Files to Create / Modify
- Modify: `apps/web/src/components/leads/placement-grading-fields.tsx` (thêm `PlacementBandBadge`, header rubric, restyle `IeltsBandField`, toggle nhận xét)
- Modify: `apps/web/src/components/leads/placement-submission-panel.tsx` (khối Writing `:1179-1217`, Speaking `:1219-1343`, `formEpoch`)
- Modify: `apps/web/src/components/leads/placement-error-highlighter.tsx` (chú giải lên trên văn bản)
- Modify: `apps/web/src/components/leads/placement-submission-panel.test.tsx` (case mới + cập nhật 2 case nhận xét tiêu chí)
- Modify: `apps/web/src/components/leads/placement-error-highlighter.test.tsx` (assertion thứ tự chú giải)

## Context
- Thiết kế: khối Writing `open-design/placement-panel-preview.html:369-396`, Speaking `:399-432`; CSS `.section/.h3/.part/.band-badge/.wc/.skill-grid/.crit/.crit-head/.crit.overall/.add-comment/.check-toggle/.player/.s-off-note` (`:165-167,221-261`); `fieldHtml()`/`overallHtml()` (`:616-634`), hành vi toggle nhận xét (`:686-697`), ẩn/hiện Speaking (`:767-771`).
- Lưới 2 cột: thiết kế `56rem` với cột phải `24rem` (`:223`). Trong modal `/leads` content-box panel ≈ 796px (xem `plan.md` "Số đo container") → dùng `@3xl` (48rem) cột phải `20rem`, `@4xl` (56rem) cột phải `24rem`. Tailwind 4.3.3: `@3xl` = `48rem`, `@4xl` = `56rem` (`node_modules/.pnpm/tailwindcss@4.3.3/node_modules/tailwindcss/dist/default-theme.js`, bảng `container`).
- Test đang ghim (phải giữ): `writing-<crit>-input|comment|slider`, `writing-overall-input|slider`, `speaking-*` tương tự (`placement-submission-panel.test.tsx:705-737,1433-1462`); field className chứa `border-l-4 border-l-class-*`, slider `accent-class-*`, overall không accent (`:1340-1385`); `toggle-speaking-grading` (`:1010`); `speaking-media-player` là `<audio>` có `src` blob (`:990-996`, E2E `profile-placement-test.spec.ts:888-895`).
- E2E đang ghim: `placement-ai-grading.spec.ts:405-416`, `student-placement-test.spec.ts:569,585` điền trực tiếp `<crit>-comment` → sẽ cập nhật ở Phase 4 sau khi component có toggle.
- Focus không bị thanh hành động sticky (Phase 3, cao ~60–84px) che: `scroll-margin` áp cho **chính phần tử được cuộn vào view** (element vừa focus/`scrollIntoView`), không kế thừa từ wrapper → đặt biến thể all-descendant `**:scroll-mb-40` (160px) trên **root panel** (Phase 3 Task 3.4; tiền lệ `**:text-accent-foreground` ở `packages/ui/src/components/dropdown-menu.tsx:93`). Không rắc `scroll-mb-*` lên wrapper không focus được.
- Focus sau khi mở textarea: `Textarea` của web-kit (`packages/ui/src/components/web-kit/field.tsx:151-163`) không nhận `ref` trong kiểu props (`TextareaHTMLAttributes` không gồm `ClassAttributes` — `@types/react` 19.2.18 `index.d.ts:2794,3529`) → focus bằng `useEffect` + `document.getElementById(commentProps.id)?.focus()` chỉ đúng lần mở bằng chuột (cờ `openedByClickRef`); không dùng `autoFocus` (biome `noAutofocus`, và hydrate sẽ ăn focus trang).

## Tasks & Steps

### Task 2.1 — Tests Before (đỏ): khối kỹ năng + rubric
- **Goal:** Có test fail trước khi đổi UI khối kỹ năng.
- **Target files and symbols:** `placement-submission-panel.test.tsx` — thêm `describe("PlacementSubmissionPanel — khối Writing/Speaking (redesign)")` cuối file; `placement-error-highlighter.test.tsx` — thêm 1 case vào `describe` hiện có.
- **Steps:** viết các case (dùng `makeSub`, `stubFetch`, `renderPanel`, `setBandInput`; chờ `await screen.findByTestId("placement-submission-panel")` trước):
  1. `"Heading khối kỹ năng: Phần 4 Writing / Phần 5 Speaking"` — `getByTestId("placement-writing-heading").textContent` chứa `"Phần 4"` và `"Writing"`; `placement-speaking-heading` chứa `"Phần 5"` và `"Speaking"`; `getByTestId("placement-writing-word-count").textContent` = `"7 từ"` (`writingWordCount: 7` trong `makeSub`).
  2. `"Header rubric đếm tiêu chí đã nhập"` — `placement-writing-rubric-filled` text = `"Đã nhập 0/4"`; `setBandInput("writing-task-input","6")`, `setBandInput("writing-coherence-input","6.5")` → `"Đã nhập 2/4"`; `placement-speaking-rubric-filled` = `"Đã nhập 0/4"`.
  3. `"Badge band Writing/Speaking"` — `placement-writing-band-badge` text `"Chưa chấm"`, className **không** chứa `bg-primary`; sau khi nhập đủ 4 tiêu chí `6/6.5/6/6.5` → text `"Band 6.5/9 • 72%"`, className chứa `bg-primary`; `placement-speaking-band-badge` = `"Chưa chấm"`; bấm `toggle-speaking-grading` → `"Không tính"`.
  4. `"Nhận xét tiêu chí ẩn sau nút Thêm nhận xét"` — `makeSub()`: `queryByTestId("writing-task-comment")` null; nút `writing-task-add-comment` có `aria-expanded="false"`, `aria-controls="writing-task-comment"`, tên truy cập chứa `"Thêm nhận xét"`; `fireEvent.click` → `getByTestId("writing-task-comment")` tồn tại và `document.activeElement === textarea`; `queryByTestId("writing-task-add-comment")` null; `fireEvent.change(textarea, { target: { value: "Đủ ý." } })` → textarea vẫn còn; `fireEvent.change(textarea, { target: { value: "" } })` → textarea vẫn còn; `fireEvent.blur(textarea)` → textarea **vẫn còn** (đang chờ kết thúc cú click/phím); `fireEvent.pointerUp(document.body)` → textarea null, nút `writing-task-add-comment` quay lại.
  5. `"Nhận xét đã lưu khác rỗng mở sẵn textarea; xóa chữ không tự thu gọn giữa lúc gõ"` — `makeSub({ writingCriterionComments: { task: "Đủ ý chính.", coherence: "", lexical: "", grammar: "" } })`: `writing-task-comment` giá trị `"Đủ ý chính."`, `queryByTestId("writing-task-add-comment")` null, `writing-coherence-add-comment` tồn tại; `fireEvent.focus(taskComment)` rồi `fireEvent.change(taskComment, { target: { value: "" } })` → textarea **vẫn còn** và `document.activeElement === taskComment`; `fireEvent.blur(taskComment)` → vẫn còn; `fireEvent.keyDown(document.body, { key: "Tab" })` → textarea null, `writing-task-add-comment` quay lại.
  6. `"Bỏ tính điểm Speaking hiện ghi chú và ẩn rubric"` — bấm `toggle-speaking-grading`: `placement-speaking-off-note` text bắt đầu bằng `"Speaking không được tính vào kết quả."`; `queryByTestId("speaking-fluency-input")` null; bấm lại → `queryByTestId("placement-speaking-off-note")` null, `speaking-fluency-input` tồn tại.
  7. (ở `placement-error-highlighter.test.tsx`) `"Chú giải lỗi đứng trên khối bài viết"` — render `PlacementErrorHighlighter` với `text` có nội dung, `errors=[]`; `const legend = screen.getByLabelText("Chú giải loại lỗi")`, `const textBlock = screen.getByTestId("writing-highlight-text")`; `expect(legend.compareDocumentPosition(textBlock) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)` (kết quả mô tả `textBlock` **so với** `legend`: FOLLOWING = textBlock đứng sau legend = đúng thứ tự mới; thứ tự hiện tại cho FOLLOWING = 0 nên case này đỏ trước Task 2.4).
- **Success criteria:** 7 case mới fail vì thiếu test id/chữ hoặc vì thứ tự DOM hiện tại (chú giải đang nằm dưới văn bản), không fail vì lỗi cú pháp.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement` exits 1 với `FAIL` cho đúng các case mới; **kết quả mong đợi (red)**. Case cũ phải còn pass.

### Task 2.2 — `PlacementBandBadge` + hàng đầu khối kỹ năng + lưới 2 cột
- **Goal:** Hàng đầu mỗi khối giống thiết kế; khối kỹ năng chia 2 cột theo container.
- **Target files and symbols:** `placement-grading-fields.tsx` — thêm `export function PlacementBandBadge`; panel — thay 2 khối `:1179-1217` và `:1219-1343`.
- **Steps:**
  1. `PlacementBandBadge({ done, testId, children }: { done: boolean; testId: string; children: ReactNode })` → `<span data-testid={testId} className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-medium text-xs tabular-nums", done ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground")}>{children}</span>`.
  2. Vỏ khối: `<section aria-labelledby="placement-writing-heading" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">`; hàng đầu `<div className="flex flex-wrap items-center justify-between gap-2">` → trái `<div className="flex flex-wrap items-center gap-2">` chứa `<h5 id="placement-writing-heading" data-testid="placement-writing-heading" className="font-semibold text-base tracking-tight"><span className="mr-1.5 font-normal text-muted-foreground text-sm">Phần 4</span>Writing</h5>` + `<PlacementBandBadge testId="placement-writing-band-badge" done={writingScore !== null}>{writingScore !== null ? \`Band ${formatBand(writingScore)}/9 • ${previewFinal.writingPct ?? 0}%\` : "Chưa chấm"}</PlacementBandBadge>`; phải `<span data-testid="placement-writing-word-count" className="rounded-md bg-muted px-2 py-0.5 font-mono text-muted-foreground text-xs">{submission.writingWordCount} từ</span>`.
  3. Lưới: `<div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">`; cột trái `<div className="flex min-w-0 flex-col gap-3">` chứa nguyên `<PlacementErrorHighlighter …/>` (props như hiện trạng); cột phải `<div className="flex min-w-0 flex-col gap-2">` chứa `<IeltsSkillGradingSection key={formEpoch} …/>` (props như hiện trạng).
  4. Speaking: vỏ + hàng đầu tương tự (`Phần 5`, `placement-speaking-heading`, `placement-speaking-band-badge`, `done={activeSpeakingScore !== null}`, text `activeSpeakingScore !== null ? Band… : includeSpeaking ? "Chưa chấm" : "Không tính"`); bên phải thay checkbox hiện tại bằng `<label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-2.5 text-sm transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-accent">` bọc `<input type="checkbox" checked={includeSpeaking} onChange=… data-testid="toggle-speaking-grading" className="size-4 accent-primary" />` + chữ `Tính điểm Speaking` (giữ nguyên `touch()` + `setIncludeSpeaking`).
  5. Lưới Speaking: `className={cn("grid grid-cols-1 gap-4", includeSpeaking && "@3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}`; cột trái `flex min-w-0 flex-col gap-3` chứa (giữ thứ tự hiện trạng): khung player + meta (bước 6), ghi chú trạng thái (khi `speakingStatus !== "uploaded"`), transcript (khi `includeSpeaking && hasSpeakingTranscriptArea`), ghi chú tắt (bước 7); cột phải: rubric khi `includeSpeaking` với `key={formEpoch}`.
  6. Khung player (thay khối `space-y-2` hiện tại khi `speakingStatus === "uploaded"`): `<div data-testid="speaking-player-frame" className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2">` chứa, theo thứ tự: `mediaLoading` → `<p className="text-muted-foreground text-xs">Đang tải file Speaking...</p>`; `mediaError` → khối lỗi + nút "Thử lại" nguyên văn hiện trạng; `mediaBlobUrl` → `<audio|video controls preload="metadata" src={mediaBlobUrl} data-testid="speaking-media-player" …>` **giữ nguyên** mọi attribute/`biome-ignore` hiện hành, chỉ đổi `className` của `<audio>` thành `"h-10 w-full"` (video giữ `max-h-64 w-full rounded border border-border bg-black`); dòng meta `Thời lượng ghi: … giây · mime` giữ nguyên chữ, đặt trong khung. **Không** thêm nút play/track giả.
  7. Ghi chú tắt: khi `!includeSpeaking` thêm `<p data-testid="placement-speaking-off-note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs">Speaking không được tính vào kết quả. Bật “Tính điểm Speaking” để chấm 4 tiêu chí.</p>` sau ghi chú trạng thái.
  8. Trong panel thêm `const [formEpoch, setFormEpoch] = useState(0);` và trong nhánh re-hydrate của effect (chỗ `setDirty(false); setDraftPending(false);`, `:667-668`) thêm `setFormEpoch((n) => n + 1);` để state mở nhận xét của rubric reset về canonical sau khi lưu/đổi bài.
- **Success criteria:** Case 1, 3, 6 (Task 2.1) pass; layout 2 cột xuất hiện ở class (không đo trong jsdom).
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 — chỉ còn fail case 2, 4, 5, 7 (thuộc Task 2.3/2.4); `pnpm --filter web check-types` exits 0.

### Task 2.3 — Header rubric, restyle field, toggle "Thêm nhận xét"
- **Goal:** Rubric giống `.crit` của thiết kế, có header "Tiêu chí IELTS · Đã nhập n/4", nhận xét thu gọn sau nút bật/tắt.
- **Target files and symbols:** `placement-grading-fields.tsx` — `IeltsSkillGradingSection`, `IeltsBandField`.
- **Steps:**
  1. `IeltsSkillGradingSection`: tính `const filled = criteria.filter((c) => rubric[c.key] !== null && rubric[c.key] !== undefined).length;` (kiểu `rubric: Record<string, number | null>`); root `<div className="flex flex-col gap-2">` → hàng `<div className="flex items-center justify-between text-xs"><span className="font-semibold">Tiêu chí IELTS</span><span data-testid={`${skill}-rubric-filled`} className="text-muted-foreground tabular-nums">{`Đã nhập ${filled}/${criteria.length}`}</span></div>` → `<div className="flex flex-col gap-1.5">` chứa các field như hiện trạng. Thêm `addTestId: \`${skill}-${item.key}-add-comment\`` vào mỗi `commentProps`.
  2. `commentProps` thêm trường `addTestId: string`.
  3. `IeltsBandField` root: thay 2 chuỗi className highlight/thường bằng `highlight ? "flex flex-col gap-1.5 rounded-md border border-primary/30 bg-muted px-3 py-2.5" : "flex flex-col gap-1.5 rounded-md border border-border bg-muted/50 px-3 py-2"`. Giữ `data-criterion-key`, `data-testid`.
  4. Hàng label giữ nguyên; hàng slider + input số giữ nguyên (`BandSlider hideValue` + `inputCls` + `"w-20 shrink-0 text-right font-mono tabular-nums"`).
  5. Toggle nhận xét — trạng thái mở tách khỏi nội dung (textarea không tự unmount khi giáo viên xóa chữ của nhận xét đã lưu) và **đóng hoãn tới khi kết thúc cú click/phím** (tránh nhảy layout giữa mousedown và mouseup làm nuốt click vào nút ngay bên dưới): `const openedByClickRef = useRef(false);` `const hasComment = commentProps ? commentProps.value.trim().length > 0 : false;` `const [open, setOpen] = useState(() => hasComment);` `const [closePending, setClosePending] = useState(false);` `const commentOpen = Boolean(commentProps) && (hasComment || open);`. Effect đóng:
     ```ts
     useEffect(() => {
     	if (!closePending) return;
     	const close = () => { setOpen(false); setClosePending(false); };
     	window.addEventListener("pointerup", close, { once: true });
     	window.addEventListener("keydown", close, { once: true });
     	return () => { window.removeEventListener("pointerup", close); window.removeEventListener("keydown", close); };
     }, [closePending]);
     ```
     Thay khối `{commentProps && (<Textarea …/>)}` bằng:
     - `{commentProps && !commentOpen && (<button type="button" data-testid={commentProps.addTestId} aria-controls={commentProps.id} aria-expanded="false" onClick={() => { openedByClickRef.current = true; setOpen(true); }} className="inline-flex min-h-8 items-center gap-1 self-start rounded-md px-1.5 text-muted-foreground text-xs transition-colors duration-150 ease-[var(--ease-standard)] hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"><Plus aria-hidden className="size-3.5" /><span>Thêm nhận xét</span><span className="sr-only"> cho {label}</span></button>)}`.
     - `{commentOpen && commentProps && (<Textarea id=… data-testid=… rows={2} maxLength aria-label={`Nhận xét cho ${label}`} placeholder value onChange onFocus={() => setClosePending(false)} onBlur={() => { if (!commentProps.value.trim()) setClosePending(true); }} className="h-auto min-h-14 bg-background py-1.5 dark:bg-input/30" />)}` — giữ nguyên mọi prop hiện hành của Textarea, chỉ thêm `onFocus`, `onBlur` (`onFocus` hủy lệnh đóng hoãn nếu giáo viên focus lại vào chính textarea).
     - Focus sau khi mở bằng chuột: `const commentId = commentProps?.id;` rồi `useEffect(() => { if (!commentOpen || !commentId || !openedByClickRef.current) return; openedByClickRef.current = false; document.getElementById(commentId)?.focus(); }, [commentOpen, commentId]);` (deps là `commentId` nguyên thủy — `commentProps` là object literal tạo mới mỗi render).
<!-- Updated: Validation Session 1 - effect focus phụ thuộc commentId -->
  6. Import `Plus` từ `lucide-react`, `type ReactNode` từ `react` (hooks `useEffect`/`useRef`/`useState` đã import).
- **Success criteria:** Case 2, 4, 5 (Task 2.1) pass; test `:1340-1385` (class màu tiêu chí) vẫn pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 1 — chỉ còn fail các case cũ `"hydrates per-criterion comments…"` (`:1388`) và `"omits speaking criterion comments…"` (`:1503`) vì chúng gọi `getByTestId` trên textarea đang thu gọn; `pnpm --filter web check-types` exits 0.

### Task 2.4 — Chú giải lỗi lên trên văn bản
- **Goal:** Thứ tự khối highlighter: chú giải → văn bản → (gợi ý + nút "Thêm lỗi từ đoạn đã chọn") → form → danh sách lỗi.
- **Target files and symbols:** `placement-error-highlighter.tsx` — JSX `:277-491`.
- **Steps:**
  1. Root `className="flex flex-col gap-3"` (thay `space-y-2`).
  2. Đưa `{hasText && <PlacementErrorLegend skill={skill} />}` lên ngay trước khối văn bản (`textRef`).
  3. Hàng dưới văn bản: gộp `<p … aria-live="polite">` (gợi ý chọn) và nút `Thêm lỗi từ đoạn đã chọn` vào một `<div className="flex flex-wrap items-center justify-between gap-2">`: `<p className="min-w-0 flex-1 text-muted-foreground text-xs" aria-live="polite">…</p>` + `<Button …>` nguyên văn.
  4. Giữ nguyên `ErrorForm`, danh sách lỗi, mọi `data-testid`, `aria-label`.
- **Success criteria:** Case 7 (Task 2.1) pass; toàn bộ case cũ của `placement-error-highlighter.test.tsx` pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement-error-highlighter.test.tsx` exits 0.

### Task 2.5 — Cập nhật 2 case cũ theo hợp đồng toggle mới, chạy xanh toàn bộ
- **Goal:** Test phản ánh hành vi mới (textarea thu gọn) mà vẫn chứng minh payload PATCH trim đúng.
- **Target files and symbols:** `placement-submission-panel.test.tsx:1460-1462` và `:1526-1531`.
- **Steps:**
  1. Case `:1388` ("hydrates per-criterion comments…"): trước `fireEvent.change(screen.getByTestId("speaking-grammar-comment"), …)` thêm `fireEvent.click(screen.getByTestId("speaking-grammar-add-comment"));`. Không đổi assertion payload.
  2. Case `:1503` ("omits speaking criterion comments…"): trước khi `fireEvent.change(writingCoherenceComment, …)` thêm `fireEvent.click(screen.getByTestId("writing-coherence-add-comment"));` và `const writingCoherenceComment = screen.getByTestId("writing-coherence-comment") as HTMLTextAreaElement;` đặt **sau** dòng click; trước `fireEvent.change(screen.getByTestId("speaking-fluency-comment"), …)` thêm `fireEvent.click(screen.getByTestId("speaking-fluency-add-comment"));`. Giữ assertion `queryByTestId("speaking-fluency-comment")` null sau khi bỏ chọn Speaking.
- **Success criteria:** Toàn bộ file test pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/leads/placement` exits 0; `pnpm --filter web check-types` exits 0; `pnpm exec biome check apps/web/src/components/leads` exits 0.

## Tests Before
- Task 2.1 (7 case đỏ) — viết trước khi sửa UI.

## Refactor
- Task 2.2–2.4 là thay đổi được bảo vệ bởi toàn bộ test cũ (`data-testid`, class màu tiêu chí, payload PATCH).

## Tests After
- Không có thêm; các case Task 2.1 phải xanh sau Task 2.5.

## Regression gate
- `pnpm --filter web exec vitest run src/components/leads/placement` exits 0.

## Verification
- Toàn bộ lệnh Verify của Task 2.1–2.5 đạt điều kiện pass nêu trên.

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
