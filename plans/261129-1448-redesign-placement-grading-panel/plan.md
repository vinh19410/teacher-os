---
title: "Redesign panel chấm bài kiểm tra đầu vào theo open-design/placement-panel-preview.html"
description: "Dựng lại PlacementSubmissionPanel (giáo viên chấm Writing & Speaking) theo bản thiết kế mới: thẻ tổng quan 6 chỉ số có thanh tiến độ, bảng đáp án lọc câu sai, khối Writing/Speaking 2 cột với rubric thu gọn nhận xét, khối Kết quả & xếp lớp có hero, thanh hành động sticky kèm checklist tiến độ — giữ nguyên toàn bộ hành vi, API, test id và câu chữ đang bị unit test/E2E ghim."
status: completed
priority: P1
effort: "8h"
issue: 1081
branch: vinh19410/ak-vibe-pipeline-run
tags: [feature, frontend, ux, redesign, placement]
created: 2026-11-29
---

# Plan: Redesign panel chấm bài kiểm tra đầu vào (theo `open-design/placement-panel-preview.html`)

## Overview

Redesign **giao diện** của panel chấm bài kiểm tra đầu vào của giáo viên — `apps/web/src/components/leads/placement-submission-panel.tsx` (1598 dòng, render ở modal chi tiết lead `/leads` — `apps/web/src/routes/_auth/leads/index.tsx:601` — và thẻ "Bài kiểm tra đầu vào" trên `/students/$studentId` — `apps/web/src/routes/_auth/students/$studentId.tsx:408`) — theo bản thiết kế `open-design/placement-panel-preview.html`, dùng token design v2 (`packages/ui/src/styles/globals.css`), component `apps/web/src/components/ui/*` và container query của Tailwind v4 (đã dùng ở `apps/web/src/routes/_auth/assignments/index.tsx:816`).

**Không đổi**: wire contract API, payload `PlacementTeacherGrade`, logic `initialPlacementGrading`/hydration/dirty/`applyAiDraft`, tính điểm `computePlacementFinal`, xuất PDF, copy Zalo, mọi `data-testid` và câu chữ mà unit test + E2E đang ghim.

**Đối chiếu thiết kế ↔ hiện trạng** (bằng chứng đọc từ file thiết kế và panel hiện tại):

| Khối (thiết kế) | Hiện trạng (`placement-submission-panel.tsx`) | Thay đổi |
|---|---|---|
| Header: tiêu đề + chip mono `v3` + phụ đề + pill trạng thái (chấm + chữ) | `:1044-1056` h4 gộp `(v{n})`, `StatusTag` | Tách chip version, pill chấm `--warn`/`--success` |
| "Tổng quan kết quả": 6 tile (L, G&V, R, Writing, Speaking, CEFR đề xuất) có thanh %, dòng "Trung bình 3 phần tự chấm…", chip CEFR, `<details>` đáp án có số câu sai + chevron + chip lọc Tất cả/Chỉ câu sai + thead sticky + icon ✓/✗ | `:1081-1177` 4 thẻ phẳng, không thanh, không lọc, không icon | Toàn khối |
| Writing `.section`: heading "Phần 4 Writing" + badge band + chip số từ; lưới 2 cột (tiêu chí IELTS · Đã nhập n/4 bên phải); nhận xét tiêu chí ẩn sau nút "Thêm nhận xét" | `:1179-1217` h5 uppercase, rubric xếp dọc dưới bài viết, 8 textarea nhận xét luôn hiển thị | Toàn khối |
| Speaking `.section`: toggle "Tính điểm Speaking" có viền, khung player, ghi chú khi không tính điểm | `:1219-1343` checkbox trần, không có ghi chú tắt | Toàn khối (giữ `<audio>/<video controls>`) |
| "Kết quả & xếp lớp": hero CEFR + tóm tắt + "Lộ trình:", lưới form 2 cột (khóa học \| nhận xét + bộ đếm 0/2000) | `:1345-1495` hero dạng inline, nhận xét nằm ngoài khối | Toàn khối |
| Thanh hành động **sticky** dưới đáy: checklist Writing n/4 · Speaking n/4 · Khóa học · chấm "Có thay đổi chưa lưu" + 2 nút + gợi ý | `:1497-1539` hàng nút thường, không checklist | Toàn khối |
| Thẻ PDF (khi đã chốt) | `:1541-1595` nội dung giống thiết kế, màu `amber-500/*` cứng | Đổi sang token `--warn` |
| Vùng ngoài `container-type: inline-size`, `p-6` | `:1040-1043` `rounded-lg bg-muted/20 p-4` | `@container rounded-xl bg-card shadow-sm` |

Giữ nguyên (không có trong thiết kế nhưng là chức năng thật): `PlacementAiStatusBanner`, banner điểm cũ (`legacy-score-banner`), ghi chú danh mục khóa học (lỗi/rỗng/khóa cũ), tải lỗi/thử lại media.

**Số đo container (content-box của panel root, là thứ container query đo):**
- `/leads`: dialog `max-w-4xl` = 896px (`apps/web/src/components/ui/modal.tsx:115`), border 2px, body `p-6` = 48px (`:201`), panel root border 2px + `p-6` 48px → **≈ 796px** khi viewport ≥ 944px.
- `/students/$studentId`: container trong shell rộng 1110px ở 1440 (`DESIGN.md:196`), trừ `Card p-6` và padding vỏ panel → **≈ 1010px** (đạt `@4xl`).
- Hệ quả: ngưỡng thiết kế 56rem (896px) cho lưới 2 cột Writing/Speaking **không bao giờ đạt** trong modal `/leads` → dùng `@3xl` (48rem) với cột rubric `20rem`, nâng lên `24rem` (giá trị thiết kế) từ `@4xl` (56rem).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `apps/web/src/components/leads/placement-submission-panel.tsx` (layout + composition), tách 3 module hình ảnh: `placement-grading-fields.tsx` (mới: `IeltsBandField`, `IeltsSkillGradingSection`, `PlacementBandBadge`), `placement-overview-section.tsx` (mới: `PlacementOverviewSection`), `placement-grading-action-bar.tsx` (mới: `PlacementGradingActionBar`). Panel **giữ nguyên export** `PlacementSubmissionPanel`, `initialPlacementGrading`, `PLACEMENT_AI_POLL_MS` và các type (unit test import trực tiếp: `placement-submission-panel.test.tsx:31-35`).
  - `apps/web/src/components/leads/placement-error-highlighter.tsx`: chỉ đổi thứ tự — chú giải (`PlacementErrorLegend`) lên **trên** khối văn bản; hàng "Thêm lỗi từ đoạn đã chọn" + gợi ý ở dưới.
  - Test: `placement-submission-panel.test.tsx` (thêm case redesign; cập nhật 2 case nhận xét tiêu chí theo toggle mới), `placement-error-highlighter.test.tsx` (thêm assertion thứ tự chú giải).
  - E2E: `apps/e2e/specs/placement-ai-grading.spec.ts:405-416` và `apps/e2e/specs/student-placement-test.spec.ts:569,585` (bấm toggle "Thêm nhận xét" trước khi điền; nhánh POT `CAPTURE_POT_ISSUE` cho issue mới).
  - Docs: `DESIGN.md` (mục "Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào"), commit `open-design/placement-panel-preview.html`, ảnh POT trong `plans/reports/`.
- **Explicit Non-Goals:**
  - Không đổi API/payload/contract (`PlacementTeacherGrade`, `computePlacementFinal`, `buildPlacementZaloText`, `placement-result-pdf*`).
  - Không dựng custom audio player, không render nút play/track giả (giữ `<audio controls>`/`<video controls>` — E2E `profile-placement-test.spec.ts:888-895` ghim `speaking-media-player` là `<audio>` hiển thị, `src` `blob:`; panel còn nhánh video).
  - Không sửa `BandSlider` (giữ vạch 0–9), không đổi `PlacementErrorLegend` sang chấm màu (giữ mẫu kiểu nét để không phụ thuộc màu), không đổi `aria-label="Nhận xét bài kiểm tra đầu vào"` (unit test `:770`, E2E `placement-ai-grading.spec.ts:592`, `profile-placement-test.spec.ts:949`).
  - Không đổi host (`LeadDetailModal`, `Modal`, `Card` ở trang học viên), sidebar, token `globals.css`.
  - Không chạy full E2E local; `pnpm design:compare` chỉ chạy scope màn `t-student-detail` (panel không có màn riêng trong `scripts/design-compare/screens.json`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Panel khớp bố cục/thành phần của `placement-panel-preview.html` ở 3 viewport (1440×900, 768×1024, 375×812) và 320px reflow, Light + Dark, trên cả 2 host, không tràn ngang | P1 |
| 2 | Hành vi, API, `data-testid`, câu chữ đang bị ghim giữ nguyên 100%; 100% unit test `apps/web` pass; 5 spec E2E liên quan pass | P1 |
| 3 | Code panel gọn hơn (tách 3 module), token hóa hết màu cứng (`amber-500/*`), có tài liệu lệch thiết kế + ảnh POT | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Trích xuất module + Tổng quan kết quả (TDD)](./phase-01-start.md) | Done |
| 2 | [Phase 2: Khối Writing/Speaking + rubric thu gọn nhận xét (TDD)](./phase-02-skill-sections-and-rubric-fields.md) | Done |
| 3 | [Phase 3: Kết quả & xếp lớp, thanh hành động sticky, vỏ panel (TDD)](./phase-03-result-action-bar-and-shell.md) | Done |
| 4 | [Phase 4: Gate kiểm chứng, E2E lẻ, ảnh POT & tài liệu](./phase-04-verification-e2e-and-visual-pot.md) | Done |

## Success Criteria

- [x] Khối "Tổng quan kết quả" render đúng 6 tile (`placement-tile-listening|vocab-grammar|reading|writing|speaking|cefr`) với giá trị `%`/band/CEFR, dòng phụ `c/t câu đúng` và thanh tiến độ `scaleX(pct/100)`; dòng `Trung bình 3 phần tự chấm: {totalCorrect}/{totalQuestions} câu ({objective.averagePct}%)` (không đổi theo điểm W/S); tile CEFR `Tổng {previewFinal.averagePct}%`; chip CEFR `{c}/{t} · {pct}%`.
- [x] `<details>` đáp án hiện `{n} câu sai`, chevron xoay khi mở, chip lọc `Tất cả`/`Chỉ câu sai` (`aria-pressed`, badge đếm `aria-hidden`) lọc đúng hàng, `thead` sticky, verdict ✓/✗ dùng `text-verdict-correct|wrong`.
- [x] Khối Writing/Speaking: heading `<Phần 4|5> <kỹ năng>`, badge band (`Chưa chấm` → `Band x/9 • pct%` nền `bg-primary`; Speaking `Không tính` khi bỏ chọn), chip số từ, lưới 2 cột (tiêu chí | `20rem`→`24rem`) khi container ≥ `48rem`, header rubric `Đã nhập n/4`.
- [x] Nhận xét tiêu chí ẩn sau nút "＋ Thêm nhận xét" (`aria-expanded`, `aria-controls`); textarea hiện + focus ngay khi bấm; tự hiện khi nhận xét đã lưu khác rỗng; xóa chữ của nhận xét đã lưu **không** tự thu gọn giữa lúc gõ; ẩn lại sau khi blur và rỗng — đóng hoãn tới khi kết thúc cú click/phím để không nhảy layout giữa mousedown–mouseup; re-hydrate (sau khi lưu) đưa rubric về trạng thái canonical; payload PATCH vẫn trim và giữ nguyên giá trị.
- [x] Speaking: toggle "Tính điểm Speaking" dạng nút viền; bỏ chọn → ẩn rubric + transcript và hiện ghi chú `Speaking không được tính vào kết quả…`; `<audio>`/`<video controls>` giữ nguyên `data-testid="speaking-media-player"`.
- [x] "Kết quả & xếp lớp": hero (`final-band-preview` `CEFR (avg%)`, `selected-course-preview` nguyên văn), tóm tắt `placement-score-summary` (đúng format cũ), ghi chú sàn `border-warn/60 bg-warn-soft`, "Lộ trình:", lưới form 2 cột (khóa học | nhận xét + bộ đếm `{n}/2000` + dòng trợ giúp).
- [x] Thanh hành động `sticky bottom-2` chứa checklist `placement-grading-checklist` (Writing n/4 · Speaking n/4 | "Speaking không tính" · Khóa học, trạng thái xong có `(đã xong)`), chấm "Có thay đổi chưa lưu" khi `dirty`, 2 nút và `save-placement-grade-hint`; nút chốt vẫn đúng điều kiện `canSave`; root panel mang `**:scroll-mb-80` để control vừa focus không bị thanh che khi trình duyệt cuộn (kể cả 375px và 320px).
- [x] Vỏ panel `@container rounded-xl border bg-card shadow-sm p-4 min-[480px]:p-6`; header chip `v{testVersion}`; pill `placement-status` (`Chờ chấm W&S` chấm `bg-warn` / `Đã chấm` chấm `bg-success`); không còn class `amber-500/*` trong panel.
- [x] `pnpm exec biome check .`, `pnpm --filter web check-types`, `pnpm --filter web test` exit 0; 5 spec E2E `placement-ai-grading`, `student-placement-test`, `course-catalog-placement`, `profile-placement-test`, `placement-lead-org-drift` pass với port override 8100–8105.
- [x] Bộ 15 ảnh POT `1081-leads-grading-{light,dark}-{desktop-1440x900|tablet-768x1024|mobile-375x812}.png`, `1081-student-grading-{light,dark}-{desktop-1440x900|tablet-768x1024|mobile-375x812}.png`, `1081-leads-graded-{light,dark}-desktop-1440x900.png`, `1081-leads-stickybar-desktop-1440x900.png` trong `plans/reports/` (chụp trọn phần tử panel), không trắng/lỗ, không tràn ngang; ảnh lịch sử bị spec ghi đè được khôi phục bằng `git checkout --`, ảnh thừa cùng tiền tố bị xoá.
- [x] `DESIGN.md` có mục "Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào".

## Risk & Rollback

- **Rủi ro chính:** (1) thanh hành động sticky che control/obstruction trong Playwright — giảm bằng `**:scroll-mb-80` trên root panel, kiểm bằng assertion E2E focus ở 1440px, 375px và 320px; (2) toggle nhận xét đổi hợp đồng tương tác — 2 spec E2E + 2 unit test cập nhật trong cùng PR; (3) layout 2 cột trong modal `/leads` hẹp hơn thiết kế — ngưỡng `@3xl` với cột phải `20rem`, kiểm bằng ảnh POT; (4) jsdom không đo được container query/sticky — bù bằng ảnh POT và kiểm tràn ngang ở E2E.
- **Rollback:** toàn bộ thay đổi nằm trên một nhánh PR; nếu Phase 4 fail sau khi đã vào nhánh → **không merge**, sửa tiếp trên nhánh hoặc revert commit của PR (`git revert`), `develop` không nhận code cho tới khi PR merge. Không có migration/schema thay đổi.

## Advisory Log (`--advice`)

- **Checkpoint investigation (2026-11-29, `kongming`):** GO cho scope + cách đọc design. Đã tiếp nhận: (1) `student-placement-test.spec.ts:569-606` cũng điền nhận xét tiêu chí trên host `/students/:id` → phải sửa + chạy, và là chỗ chụp POT host học viên; (2) giữ export cũ từ file panel; (3) ngưỡng 2 cột đổi từ ~50rem → `@3xl` 48rem vì content-box panel trong modal `/leads` ≈ 796px (thiết kế 56rem không đạt); (4) `scroll-margin` để focus/Playwright không bị thanh sticky che — sau red-team chuyển thành `**:scroll-mb-40` trên root (áp cho chính phần tử được cuộn); (5) `key` theo lần hydrate để state mở nhận xét reset; (6) thanh sticky chỉ bám trong phạm vi panel (modal `/leads` còn trường phía sau) — ghi vào mô tả PR. Lưu ý host: `kongming` chạy fallback cùng model (`zai/glm-5.3-flash:high`), không pin được Fable/Astra.

## Handover Note (`--advice`)

Kế hoạch đạt chuẩn bàn giao (`advice-handover-plan.md`): mỗi phase phân rã thành task có Goal / Target files and symbols / Steps / Success criteria / Verify cơ học, kèm nguyên khối `## Failure Protocol` — executor phải DỪNG và hỏi `kongming` khi bất kỳ bước Verify nào không đạt điều kiện pass (test đỏ ở bước "Tests Before" là kết quả mong đợi, đã ghi rõ trong pass condition).

## Red Team Review

### Session — 2026-11-29
**Reviewers:** 3 `code-reviewer` (Security Adversary, Failure Mode Analyst, Assumption Destroyer), tier Standard (Fact Checker + Contract Verifier).
**Findings:** 28 thô → 20 sau dedupe (19 accepted, 1 rejected)
**Severity breakdown (sau dedupe):** 1 Critical, 5 High, 13 Medium, 1 Low

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Case test thứ tự chú giải dùng bitmask `DOCUMENT_POSITION_PRECEDING` ngược (đỏ trước, xanh sau khi sửa đúng là ngược lại) | Critical | Accept → `DOCUMENT_POSITION_FOLLOWING` | Phase 2 Task 2.1 |
| 2 | Textarea nhận xét đã lưu unmount ngay khi giáo viên xóa chữ (`hasComment` false) | High | Accept → state mở tách khỏi nội dung, chỉ đóng qua blur + test đỏ | Phase 2 Task 2.1/2.3 |
| 3 | `ref` trên web-kit `Textarea` không qua `check-types` (ngoài Locked Scope) | High | Accept → `useEffect` + `getElementById().focus()` | Phase 2 Task 2.3 |
| 4 | Phase 1 xoá `inputCls` còn dùng ở `:1493`, quên xoá `Textarea` | High | Accept → sửa danh sách import | Phase 1 Task 1.1 |
| 5 | Dòng "Trung bình 3 phần tự chấm" bị nối vào `previewFinal.averagePct` (gồm cả W/S) thay vì `objective.averagePct` như thiết kế (`objPct`) | High | Accept → thêm prop `objectiveAveragePct` + assertion | Phase 1 Task 1.2/1.3 |
| 6 | Env `CAPTURE_POT_ISSUE` làm các nhánh `if (potIssue)` khác sinh ~13 ảnh cùng tiền tố | High | Accept → xoá ngoài whitelist, kiểm theo tên file | Phase 4 Task 4.3/4.4 |
| 7 | Blur → đóng textarea ngay làm layout nhảy ~62px giữa mousedown–mouseup, nuốt click | Medium | Accept (modified) → đóng hoãn tới `pointerup`/`keydown` kế tiếp | Phase 2 Task 2.3 |
| 8 | `scroll-mb-24` đặt trên wrapper không focus được → không có tác dụng | Medium | Accept → `**:scroll-mb-40` trên root + assertion E2E | Phase 2/3/4 |
| 9 | `"17/2000"` sai (chuỗi dài 18) | Medium | Accept → `"18/2000"` | Phase 3 Task 3.1 |
| 10 | `@[30rem]:p-6` ngay trên phần tử `@container` là tự tra — không bao giờ khớp | Medium | Accept → `min-[480px]:p-6` theo viewport như thiết kế | Phase 3 Task 3.4 |
| 11 | `<ISSUE>` chưa có nguồn (frontmatter chưa có `issue:`) | Medium | Accept → điều kiện trước Phase 4 + ghi `issue:` khi tạo issue | Phase 4 |
| 12 | POT 12 vs 14 (student dark chỉ desktop) | Medium | Accept → dark đủ 3 viewport (+1 ảnh stickybar = 15) | Phase 4 |
| 13 | POT chỉ chụp một màn trong khi panel cao hơn viewport | Medium | Accept → `panel.screenshot()` chụp trọn phần tử | Phase 4 Task 4.2 |
| 14 | Kill process phiên khác / `git checkout --` diện rộng, lọc không neo | Medium | Accept → foreign owner: DỪNG; khôi phục theo hiệu `comm -13`, lọc neo `^??` | Phase 4 Task 4.3/4.5 |
| 15 | `check:fix` không hoàn tác ngoài phạm vi; thiếu rollback | Medium | Accept → snapshot/hoàn tác + mục Risk & Rollback | Phase 4 Task 4.1, plan.md |
| 16 | Thiếu kiểm 320px trên host học viên; thiếu spec `placement-lead-org-drift` | Medium | Accept → thêm cả hai (5 spec) | Phase 4 |
| 17 | `aria-hidden` được assert trên `<span>` thanh nhưng nằm trên `<div>` bọc | Medium | Accept → assert `parentElement` | Phase 1 Task 1.2 |
| 18 | Sticky bên trong `container-type: inline-size` chưa có bằng chứng chạy thật | Medium | Accept → assertion bám đáy + ảnh viewport `leads-stickybar` | Phase 4 Task 4.2 |
| 19 | `ak plan check/uncheck` không áp dụng (file phase không có checkbox) | Low | Accept → `ak plan phase close` | Phase 4 Task 4.5 |
| 20 | Cite `globals.css:81-82`, `default-theme.js` "không tồn tại/sai dòng" | — | Reject: đã grep trực tiếp, cả hai đường dẫn/dòng đúng | — |

**Key risks addressed:** hợp đồng test E2E/unit giữ nguyên (Contract Verifier của 3 reviewer đều khớp toàn bộ test id/câu chữ); không có XSS/URL/data-exposure (mọi chuỗi render qua React children; blob/Zalo/PDF không đổi); rollback = không merge nhánh PR.

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-skill-sections-and-rubric-fields.md`, `phase-03-result-action-bar-and-shell.md`, `phase-04-verification-e2e-and-visual-pot.md`
- Decision deltas checked: 19
- Reconciled stale references: 23 (`scroll-mb-24`→`scroll-mb-40`, `@min-[30rem]`→`min-[480px]`, `forcedOpen`→`open`+`closePending`, `PRECEDING`→`FOLLOWING`, `17/2000`→`18/2000`, 4→5 spec, 12/14→15 ảnh, `getByTestId(...-slider)`→`#id`, `page.screenshot`→`panel.screenshot`, `inputCls` giữ tới Phase 3, `averagePct` tách `objectiveAveragePct`, `980px`→`1010px`)
- Unresolved contradictions: 0

## Validation Log

### Session 1 — 2026-11-29
**Trigger:** Gate validation trước triển khai (Fact Checker + Contract Verifier tier Standard, sau red-team).

#### Verification Results
- **Tier:** Standard (Fact Checker + Contract Verifier)
- **Claims checked:** 41
- **Verified:** 29 | **Failed (now fixed in plan):** 9 | **Unverified → chuyển sang kiểm E2E:** 3

#### Failures (đã sửa trong plan)
1. [Fact Checker] `phase-01` Task 1.1 — `inputCls` không còn dùng: SAI, còn dùng ở `placement-submission-panel.tsx:1493` tới Phase 3.
2. [Fact Checker] `phase-02` Task 2.3 — `ref` trên `Textarea`: SAI, `TextareaHTMLAttributes` không gồm `ClassAttributes` (`@types/react` 19.2.18 `index.d.ts:2794,3529`).
3. [Fact Checker] `phase-02` Task 2.1 — mask `DOCUMENT_POSITION_PRECEDING`: SAI chiều (jsdom 26.1.0, 2 reviewer chạy thực nghiệm).
4. [Fact Checker] `phase-03` Task 3.1 — `"17/2000"`: SAI, chuỗi dài 18.
5. [Fact Checker] `phase-03` Task 3.4 — `@[30rem]:p-6` trên root `@container`: tự tra, không khớp.
6. [Contract Verifier] `phase-01` — dòng "Trung bình 3 phần" phải dùng `objective.averagePct` (thiết kế `objPct`, `open-design/placement-panel-preview.html:557`).
7. [Fact Checker] `phase-04` — đếm POT 14 không đạt với nhánh chụp 12 + ảnh thừa từ nhánh `if (potIssue)` khác.
8. [Fact Checker] `phase-04` — `<ISSUE>` không có trong frontmatter.
9. [Fact Checker] `phase-04` — `getByTestId("speaking-pronunciation-slider")` không tồn tại (slider chỉ có `id`).

#### Unverified (chuyển sang kiểm E2E/ảnh POT)
1. `position: sticky` bên trong `container-type: inline-size` ở cả 2 host → assertion bám đáy + ảnh `leads-stickybar` (Phase 4 Task 4.2).
2. Playwright tôn trọng `scroll-margin-bottom` khi cuộn → 5 spec E2E (Phase 4 Task 4.3).
3. `@3xl`/`@4xl` sinh đúng CSS trong build `apps/web` → kiểm CSS build (Phase 3 Task 3.4).

#### Questions & Answers
**Questions asked:** 4 (1 lượt `ask` gộp: duyệt red-team + 3 quyết định sản phẩm; mọi lựa chọn khuyến nghị được chọn).

1. **[Red-Team]** Áp dụng các phát hiện red-team đã accept (19/20)?
   - Options: `(Khuyến nghị) Đồng ý — áp dụng` | `Xem và duyệt chi tiết từng phát hiện` | `Bỏ qua toàn bộ, giữ plan ban đầu`
   - **Answer:** `Đồng ý — áp dụng`
   - **Rationale:** Mỗi finding có bằng chứng `file:line`; 1 finding reject vì cite sai (đã grep trực tiếp).
2. **[Tradeoffs]** Audio player phần Speaking: native `<audio>/<video controls>` trong khung player của thiết kế hay custom player?
   - Options: `(Khuyến nghị) Giữ native` | `Dựng custom player (~70 dòng JS, phải sửa E2E ghim `<audio>`)`
   - **Answer:** `Giữ native`
   - **Rationale:** E2E `profile-placement-test.spec.ts:888-895` ghim `<audio>` hiển thị + `src` blob; native có sẵn play/seek/volume/a11y; nhánh video giữ nguyên.
3. **[Scope / UX]** Nhận xét từng tiêu chí IELTS: thu gọn sau "Thêm nhận xét" (theo thiết kế) hay luôn hiển thị?
   - Options: `(Khuyến nghị) Thu gọn như thiết kế (cập nhật 2 spec E2E + 2 unit test)` | `Giữ 8 textarea luôn hiển thị`
   - **Answer:** `Thu gọn như thiết kế`
   - **Rationale:** Cột rubric ngắn hơn đáng kể; hợp đồng tương tác mới đã được plan hoá (Task 2.1/2.3/2.5, Phase 4 Task 4.2).
4. **[Architecture]** Ngưỡng chia 2 cột Writing/Speaking?
   - Options: `(Khuyến nghị) 48rem, cột phải 20rem → 24rem từ 56rem` | `Giữ đúng 56rem của thiết kế`
   - **Answer:** `48rem`
   - **Rationale:** Content-box panel trong modal `/leads` ≈ 796px nên 56rem không bao giờ đạt; ghi lệch có chủ đích vào `DESIGN.md`.

#### Confirmed Decisions
- Áp dụng toàn bộ finding red-team đã accept — bằng chứng riêng cho từng finding.
- Giữ `<audio>/<video controls>` native trong khung player — không dựng custom player.
- Thu gọn nhận xét tiêu chí sau "Thêm nhận xét" theo thiết kế — cập nhật E2E/unit test trong cùng PR.
- Ngưỡng 2 cột `@3xl` (48rem) — cả modal `/leads` và trang học viên đều xếp 2 cột.

#### Action Items
- [x] Ghi nhận quyết định vào plan (không đổi nội dung phase — plan đã phản ánh đúng các lựa chọn).
- [x] Tiếp nhận `kongming` plan-gates checkpoint (GO): tách lệnh E2E chạy `placement-ai-grading.spec.ts` trước (fail-fast cho 2 assertion sticky/scroll-margin), effect focus phụ thuộc `commentId` thay vì object `commentProps`.

#### Impact on Phases
- Phase 2 Task 2.3: effect focus dùng `commentId` trong deps (`commentProps` là object literal tạo mới mỗi render).
- Phase 4 Task 4.3: chạy `placement-ai-grading.spec.ts` riêng trước, đọc kết quả, rồi chạy 4 spec còn lại.

### Whole-Plan Consistency Sweep (sau Validation Session 1)
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-skill-sections-and-rubric-fields.md`, `phase-03-result-action-bar-and-shell.md`, `phase-04-verification-e2e-and-visual-pot.md`
- Decision deltas checked: 4
- Reconciled stale references: 2 (effect deps, thứ tự chạy E2E)
- Unresolved contradictions: 0

### Advisory Log bổ sung
- **Checkpoint plan gates (2026-11-29, `kongming`, fallback cùng model):** GO. Đã xác nhận bằng code: effect đóng-hoãn không leak/kẹt; `**:scroll-mb-40` không xung đột; `key={formEpoch}` chèn đúng nhánh re-hydrate (`placement-submission-panel.tsx:664-668`); số liệu assertion sticky đúng (overlay `fixed inset-0 … overflow-y-auto` là scroller, đáy scrollport = 900 → bar đáy 892 ≥ 890); thứ tự phase giữ các cổng đỏ TDD trung thực. Rủi ro cần canh: 2 giả định chưa chạy thật (sticky trong `container-type`, Chromium tôn trọng `scroll-margin` khi focus) — cả hai được kiểm bởi assertion ở Phase 4 Task 4.2 bước 5.
- **Checkpoint failed-verification — E2E Task 4.3 (2026-11-29, `kongming`):** xác nhận root cause của lần chạy 1 là fragility E2E **có sẵn từ #506** (link Zalo trong ô SĐT có `stopPropagation` tại `leads/index.tsx:409-418`, click tâm dòng không mở modal — E2E không chạy cho PR vào `develop` nên chưa bị bắt); redesign không liên quan. Sửa 4 chỗ click sang ô đầu `.locator("td").first().click()`.
- **Checkpoint implementation + testing/docs (2026-11-29, `kongming`):** GO — không defect chặn trong 4 file component + panel (deferred-close, `**:scroll-mb-40`, `formEpoch`, `Textarea` feedback, dark mode đều xác nhận bằng code); assertion sticky sai ngưỡng do overlay modal `py-8` (đáy thanh = 900 − 32 − 8 = 860) → sửa sang tính từ `paddingBottom` của scroll container.

## Execution Notes (2026-11-29)

- **Kết quả gate:** `pnpm exec biome check .` exit 0; `pnpm --filter web check-types` exit 0; `pnpm --filter web test` 229 file / 2686 test pass (61 test folder `leads` pass lại sau simplifier); build `apps/web` sinh đủ rule `@container (width>=32rem|48rem|56rem)`, `@media (width>=480px)` và `scroll-margin-bottom` của `**:scroll-mb-40`.
- **E2E (port 8100–8105, `CAPTURE_POT_ISSUE=1081`):** 5 spec / 11 test pass — `placement-ai-grading` 2, `student-placement-test` 3, `course-catalog-placement` 1, `profile-placement-test` 4, `placement-lead-org-drift` 1; 2 assertion mới (thanh sticky bám đáy, control vừa focus nằm trên thanh) pass.
- **Lệch so với plan (đề cập trong PR):**
  1. Fragility E2E có sẵn (link Zalo `stopPropagation`) — sửa cách click ở 4 spec trong phạm vi chạy (`placement-ai-grading`, `course-catalog-placement`, `placement-lead-org-drift`, `profile-placement-test`); `profile-lead-intake.spec.ts:152` cùng mỏi nhưng ngoài phạm vi, để lại.
  2. `panel.screenshot()` cho panel cao hơn viewport trong modal bị clip → thêm helper `captureFullElement` (`apps/e2e/specs/helpers.ts`) tạm nâng chiều cao viewport rồi trả về; ngưỡng 8000px fail-loud. Nhờ vậy thanh sticky trong ảnh trọn panel nằm ở vị trí tự nhiên — ảnh `1081-leads-stickybar-desktop-1440x900.png` (viewport thật) là bằng chứng thanh đang bám.
  3. Assertion sticky tính từ `paddingBottom` của scroll container thay vì hằng 890 (overlay modal `py-8` → 860).
  4. Test id header rubric dùng tiền tố `placement-` (`placement-writing-rubric-filled`) để đồng bộ với các test id mới khác.
  5. `code-simplifier` (ngưỡng simplify của cook) gom `OPTION_LETTERS` và `criterionId` — không đổi hành vi; unit test pass lại.
  6. Vòng code review (fresh-context `code-reviewer`: 0 Critical / 2 Important / 5 Minor) — sửa toàn bộ: assertion sticky chuyển sang bound chặt ±2px, chạy ở mọi lượt (không chỉ POT) và thêm lượt 375px; `expectNoHorizontalOverflow` kiểm thêm dialog/overlay của modal (overlay modal là scroll container nên tràn ngang bên trong không đẩy `scrollWidth` document) ở 2 spec có helper; `captureFullElement` `try/finally`; a11y parity với design (`aria-describedby` nút lưu, `<section aria-label>` root, `aria-live` checklist); `scroll-mb-40` → `scroll-mb-80` (mục 7); bỏ export thừa `IeltsBandField`; thêm 2 unit test (hủy đóng khi focus lại trước pointerUp, re-hydrate canonical sau lưu). Gating `if (!potIssue)` quanh ảnh #800/#863 để chạy POT #1081 không ghi đè ảnh lịch sử.
- **POT:** 15 ảnh `plans/reports/1081-*.png` (leads/student × light/dark × 3 viewport, leads-graded desktop light/dark, leads-stickybar desktop); 31 ảnh lịch sử bị spec ghi đè đã khôi phục bằng `git checkout --`, 9 ảnh thừa cùng tiền tố đã xoá.
- **Gate sau vòng review (cùng revision cuối):** `pnpm exec biome check .` 0 error; `pnpm --filter web check-types` exit 0; `pnpm --filter web test` 229 file / 2688 test pass (+2 test mới); 5 spec / 11 test E2E pass trên port 8100–8105 (`placement-ai-grading` chạy lại sau khi siết assertion). Hai phát hiện thêm khi chạy: (a) Chromium không cuộn khi `focus()` lại phần tử đang giữ focus → assertion blur trước khi focus, rồi kéo control xuống đáy scrollport bằng `scrollIntoView({ block: "end" })` để kiểm `scroll-margin-bottom` thật (thanh cao ≈190px ở 375px, đáy scrollport 812 − 32 − 8); (b) `div role="region"` bị biome `useSemanticElements` báo error → root đổi thành `<section aria-label="Bài kiểm tra đầu vào">`. Kongming (fallback cùng model) GO ở checkpoint code review.
  7. Vòng review PR #1082 (fresh-context `code-reviewer`: Approve, 0 Critical / 0 Important / 5 Suggestion) — gom `expectNoHorizontalOverflow` vào `apps/e2e/specs/helpers.ts` (2 bản sao → 1); thêm assertion ngay sau `focus()` và lượt 320×568; lượt 320 đo thanh cao ≈216px nên `scroll-mb-64` chỉ vừa khít ranh giới (256 = 32 + 8 + 216, lệch 0.03px) → nâng `scroll-mb-80`; `hint: string` (panel luôn truyền chuỗi); bảng Phases → Done; bỏ "trang kết quả học viên" khỏi danh sách nơi render (panel chỉ ở `/leads` và `/students/:id`).
