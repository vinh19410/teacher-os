---
phase: 4
title: "Phase 4: Gate kiểm chứng, E2E lẻ, ảnh POT & tài liệu"
status: done
priority: P1
effort: "2h"
dependencies: [3]
---

# Phase 4: Gate kiểm chứng, E2E lẻ, ảnh POT & tài liệu

## Goal
Chạy đầy đủ gate tĩnh + unit của `apps/web`, cập nhật 2 spec E2E bị ảnh hưởng bởi toggle "Thêm nhận xét" rồi chạy 4 spec E2E liên quan (không chạy full suite local), chụp bộ ảnh POT trên cả 2 host ở 3 viewport × Light/Dark, khôi phục ảnh lịch sử bị spec ghi đè và ghi tài liệu lệch thiết kế vào `DESIGN.md`.

## Files to Create / Modify
- Modify: `apps/e2e/specs/placement-ai-grading.spec.ts` (toggle nhận xét `:405-416`; nhánh POT `:453-496`, `:556-589`)
- Modify: `apps/e2e/specs/student-placement-test.spec.ts` (toggle nhận xét `:569,585`; nhánh POT `:553-560`)
- Modify: `DESIGN.md` (mục "Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào")
- Create: `plans/reports/1081-leads-grading-{light,dark}-{desktop-1440x900,tablet-768x1024,mobile-375x812}.png`
- Create: `plans/reports/1081-leads-graded-{light,dark}-desktop-1440x900.png`
- Create: `plans/reports/1081-leads-stickybar-desktop-1440x900.png` (ảnh viewport khi cuộn giữa panel — bằng chứng thanh sticky bám đáy scrollport bên trong `container-type: inline-size`)
- Create: `plans/reports/1081-student-grading-{light,dark}-{desktop-1440x900,tablet-768x1024,mobile-375x812}.png`

`1081` = số issue GitHub. **Điều kiện trước của phase này:** issue đã tạo, frontmatter `plan.md` có `issue: <số>`, và mọi literal `1081` trong file này đã được thay bằng số đó (không để nguyên placeholder khi thực thi).

## Context
- E2E chỉ chạy lẻ theo `AGENTS.md`: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/<spec>.spec.ts`; cổng 8000/8001/8003 (và 8100–8105) phải trống; playwright config `workers: 1`, `globalTimeout` 30 phút, `maxFailures` 10 (`apps/e2e/playwright.config.ts:42-50`).
- 5 spec liên quan: `placement-ai-grading.spec.ts` (chấm trong modal `/leads`, có kiểm không tràn ngang 3 viewport + 320px `:481-485`), `student-placement-test.spec.ts` (chấm trên `/students/:id` `:550-604`), `course-catalog-placement.spec.ts` (luồng chấm trong modal `/leads` + không tràn ngang `:295-362`), `profile-placement-test.spec.ts` (`speaking-media-player` là `<audio>` blob + không tràn ngang `:888-904`), `placement-lead-org-drift.spec.ts` (`:400-414` render panel trong `/leads` + kiểm tràn ngang).
- Spec ghi đè ảnh lịch sử đã tracked trong `plans/reports/` mỗi lần chạy (`800-*`, `853-*`, `863-*`, `748-*`, `851-*`, `781-*`…). Chỉ khôi phục **những file lần chạy này làm đổi**: chụp `git status --porcelain plans > /tmp/placement-pot-before.txt` trước khi chạy, sau chạy lấy hiệu `comm -13` để có danh sách file mới đổi rồi `git checkout --` đúng danh sách đó (tiền lệ plan #958 Task 3.2). Không revert thay đổi có sẵn của người khác/phiên khác.
- `CAPTURE_POT_ISSUE` là env sẵn có của các spec để chọn nhánh ảnh POT (`placement-ai-grading.spec.ts:453`, `student-placement-test.spec.ts:555`).
- `pnpm design:compare` hỗ trợ `--screens <id> --side app --force` (`scripts/design-compare/capture.mjs:6-24`); panel không có màn riêng → chỉ chạy scope `t-student-detail` (trang host `/students/:id`).

## Tasks & Steps

### Task 4.1 — Gate tĩnh + unit `apps/web`
- **Goal:** 0 lỗi biome, 0 lỗi TypeScript, 100% unit test `apps/web` pass.
- **Target files and symbols:** không sửa file (chỉ chạy lệnh; nếu biome báo format → `pnpm check:fix` rồi kiểm lại).
- **Steps:**
  1. Chụp `git status --porcelain > /tmp/placement-lint-before.txt`; `pnpm exec biome check .` — nếu chỉ lỗi format trong file của plan: `pnpm check:fix` rồi chạy lại cho tới exit 0; sau đó lấy hiệu `comm -13` với snapshot và `git checkout --` mọi file **ngoài phạm vi plan** mà `check:fix` đã đụng (không để formatting lạ đi theo PR).
  2. `pnpm --filter web check-types`.
  3. `pnpm --filter web test`.
- **Success criteria:** Cả 3 lệnh exit 0.
- **Verify:** `pnpm exec biome check . && pnpm --filter web check-types && pnpm --filter web test` exits 0.

### Task 4.2 — Cập nhật 2 spec E2E theo toggle "Thêm nhận xét" + nhánh POT
- **Goal:** Spec phản ánh hợp đồng UI mới và tự chụp ảnh POT của issue này khi đặt `CAPTURE_POT_ISSUE`.
- **Target files and symbols:** `placement-ai-grading.spec.ts:405-416,453-496,556-589`; `student-placement-test.spec.ts:553-560,569-590`.
- **Steps:**
  1. `placement-ai-grading.spec.ts` `:405-416`: trước **mỗi** `.fill(...)` thêm `await page.getByTestId("<skill>-<crit>-add-comment").click();` cho 5 cặp: `writing-task`, `writing-coherence`, `writing-grammar`, `speaking-fluency`, `speaking-pronunciation`.
  2. Nhánh POT leads (trong vòng `VIEWPORTS` `:455-478`): thêm `const isRedesignPot = potIssue === "1081";`; khi `isRedesignPot`: light → `expectNoHorizontalOverflow` + **`panel.screenshot({ path: reportPath(\`${potIssue}-leads-grading-light-${vp.label}.png\`) })`** (chụp trọn phần tử panel, cao hơn viewport — thay `page.screenshot` chỉ chụp một màn); dark (sau `classList.add("dark")` + `expectNoHorizontalOverflow`) → `panel.screenshot({ path: reportPath(\`${potIssue}-leads-grading-dark-${vp.label}.png\`) })`; các nhánh `863`/mặc định giữ nguyên hành vi cũ, nhưng điều kiện sau vòng lặp `if (potIssue !== "863")` (`:488`) đổi thành `if (!potIssue)` để không ghi đè `800-leads-grading-desktop-dark.png`; vòng PDF card (`:556-589`): điều kiện `potIssue !== "863"` của 2 screenshot `853-*` đổi thành `!potIssue`, và thêm nhánh `isRedesignPot` chụp bằng `panel.screenshot` file `${potIssue}-leads-graded-{light,dark}-${vp.label}.png` (chỉ với `vp.label === "desktop-1440x900"`). Ngoài vòng lặp, khi `isRedesignPot` ở `1440×900` light: `writingHighlighter.scrollIntoViewIfNeeded()` rồi `page.screenshot({ path: reportPath(\`${potIssue}-leads-stickybar-desktop-1440x900.png\`) })` — ảnh **viewport** cho thấy thanh hành động bám đáy scrollport giữa panel.
  3. `student-placement-test.spec.ts` `:569,585`: thêm `await teacherPage.getByTestId("writing-task-add-comment").click();` và `await teacherPage.getByTestId("speaking-pronunciation-add-comment").click();` trước 2 `.fill(...)`; điều kiện screenshot `748-web-student-grade-desktop-1440x900.png` (`:556`) đổi thành `if (!potIssue)`.
  4. Nhánh POT student host (ngay trước khi `selectOption({ label: "Foundation" })` `:590`): `const panel = teacherPage.getByTestId("placement-submission-panel")` (file này chưa định nghĩa `panel`); khi `potIssue === "1081"`, lặp `VIEWPORTS`: light → `expect(overflow).toBe(false)` bằng `page.evaluate` như `:638-646` (file này không có helper `expectNoHorizontalOverflow`) + `panel.screenshot({ path: reportPath(\`${potIssue}-student-grading-light-${vp.label}.png\`) })`; dark (`classList.add("dark")`, kiểm không tràn ngang) → `panel.screenshot({ path: reportPath(\`${potIssue}-student-grading-dark-${vp.label}.png\`) })`; sau vòng lặp trả về light + `setViewportSize({ width: 1440, height: 900 })`.
  5. Trong `placement-ai-grading.spec.ts`, thêm 2 assertion tại `1440×900` light (đặt ngay trước ảnh stickybar ở bước 2): (a) thanh **đang bám**: `const bar = (await page.getByTestId("placement-grading-action-bar").boundingBox()) as { y: number; height: number }; expect(bar.y + bar.height).toBeGreaterThanOrEqual(890)` (`bottom-2` = 8px trên đáy scrollport cao 900 — chứng minh `position: sticky` hoạt động bên trong `@container`); (b) focus không bị che: cuộn panel về đầu (`panel.evaluate((el) => el.scrollIntoView({ block: "start" }))`), rồi `await page.locator("#speaking-pronunciation-slider").focus()` (slider chỉ có `id` = `sliderId`, không có `data-testid`; slider cuối rubric nên bắt buộc trình duyệt cuộn) → `const activeBottom = await page.evaluate(() => document.activeElement?.getBoundingClientRect().bottom ?? 0)`; `expect(activeBottom).toBeLessThanOrEqual(bar.y)` (`scroll-margin-bottom` giữ control vừa focus phía trên thanh; lấy lại `boundingBox()` của thanh sau khi focus để so sánh).
  6. Trong nhánh POT student host (bước 4), sau vòng lặp thêm kiểm 320px: `setViewportSize({ width: 320, height: 812 })` → `expect(overflow).toBe(false)` bằng cùng `page.evaluate` → trả về `1440×900`.
- **Success criteria:** `pnpm --filter e2e check-types` exits 0.
- **Verify:** `pnpm --filter e2e check-types` exits 0.

### Task 4.3 — Chạy 5 spec E2E (port override) + khôi phục ảnh lịch sử
- **Goal:** Chứng minh end-to-end luồng chấm trên 2 host không vỡ, không tràn ngang, có ảnh POT.
- **Target files and symbols:** không sửa file.
- **Steps:**
  1. Kiểm cổng trống: `lsof -i :8100 -i :8101 -i :8103 -i :8104 -i :8105` (không có dòng LISTEN). Nếu cổng bận: chỉ dừng process **do phiên này khởi động**; nếu là process của phiên/người khác → DỪNG và báo (không kill).
  2. Chụp `git status --porcelain plans > /tmp/placement-pot-before.txt`. Chạy làm 2 lệnh để fail-fast (2 assertion sticky/scroll-margin nằm ở spec đầu): (i) `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 CAPTURE_POT_ISSUE=1081 pnpm --filter e2e e2e specs/placement-ai-grading.spec.ts` → đọc kết quả trước; (ii) nếu (i) pass: cùng env, `pnpm --filter e2e e2e specs/student-placement-test.spec.ts specs/course-catalog-placement.spec.ts specs/profile-placement-test.spec.ts specs/placement-lead-org-drift.spec.ts`.
<!-- Updated: Validation Session 1 - tách lệnh E2E chạy placement-ai-grading trước -->
  3. Chụp `git status --porcelain plans > /tmp/placement-pot-after.txt`. (a) Khôi phục ảnh lịch sử: danh sách = `comm -13 <(sort /tmp/placement-pot-before.txt) <(sort /tmp/placement-pot-after.txt) | grep -v "^?? plans/reports/1081-"` (lọc **có neo `^??`**) → `git checkout -- <danh sách file>`; (b) Xoá ảnh thừa do các nhánh `if (potIssue)` khác trong cùng 2 spec sinh ra với tiền tố số issue này nhưng **không thuộc 15 file kỳ vọng** ở Task 4.4 (`student-speaking-prep-*`, `student-speaking-answer-*`, `profile-speaking-prep-*`, `entry-test-result-*`, `placement-no-level-*`, `profile-reading-*` — xem `student-placement-test.spec.ts:741-805`, `profile-placement-test.spec.ts:559-565,781-785,1392-1396,1457-1460`): `rm` đúng các file đó.
  4. Nếu spec fail vì `"element … is covered by … placement-grading-action-bar"` hoặc tương tự → ghi lại đúng thông báo, chuyển sang Failure Protocol.
- **Success criteria:** Playwright in `5 passed` (`0 failed`); `git status --porcelain plans/reports` chỉ còn đúng các dòng `?? plans/reports/1081-…` của 15 file kỳ vọng.
- **Verify:** Lệnh ở bước 2 exits 0; `git status --porcelain plans/reports | grep -v "^?? plans/reports/1081-"` in rỗng; `ls plans/reports/1081-*.png | wc -l` in `15`.

### Task 4.4 — Soi ảnh POT + reflow 320px
- **Goal:** Xác nhận bằng mắt bộ ảnh không trắng/lỗ, không cắt chữ, tương phản đủ ở Light & Dark, thanh sticky không che control.
- **Target files and symbols:** các PNG `1081-*.png` trong `plans/reports/`.
- **Steps:**
  1. Kiểm đúng 15 file theo tên (không đếm bằng glob): `for f in leads-grading-light leads-grading-dark student-grading-light student-grading-dark; do for vp in desktop-1440x900 tablet-768x1024 mobile-375x812; do test -s "plans/reports/1081-$f-$vp.png"; done; done && for f in leads-graded-light-desktop-1440x900 leads-graded-dark-desktop-1440x900 leads-stickybar-desktop-1440x900; do test -s "plans/reports/1081-$f.png"; done` → exit 0; `ls -la plans/reports/1081-*.png` → mỗi file > 20KB.
  2. Mở từng ảnh bằng công cụ đọc ảnh (vision): ảnh chụp trọn panel nên thấy đủ 6 tile, chip CEFR, bảng đáp án, heading + badge band, chú giải trên bài viết, rubric 2 cột ở desktop (1 cột ở tablet/mobile), hero CEFR, "Lộ trình:", form 2 cột, thanh hành động có checklist + 2 nút, PDF card ở trạng thái đã chốt; ảnh stickybar: thanh bám đáy viewport, nội dung cuộn bên dưới, không che control đang focus; dark: chữ phụ đọc được, thanh tiến độ thấy rõ, badge `bg-primary` rõ.
  3. Nếu ảnh mobile/tablet cho thấy nút hoặc chữ bị cắt/tràn → ghi lại và sửa class ở phase tương ứng rồi chạy lại Task 4.3.
- **Success criteria:** 15 ảnh hợp lệ; không phát sinh lỗi bố cục.
- **Verify:** Lệnh ở bước 1 exits 0; nhận xét từng ảnh được ghi vào báo cáo POT.

### Task 4.5 — `pnpm design:compare` scope `t-student-detail` + tài liệu `DESIGN.md`
- **Goal:** Đổi hết gate `REVIEW.md` cho PR đụng UI; ghi lại các lệch có chủ đích.
- **Target files and symbols:** `DESIGN.md` (thêm mục mới sau mục "Trang Từ vựng học viên"), `plans/reports/`, `plans/**/screenshots` (chỉ khôi phục nếu bị ghi đè).
- **Steps:**
  1. Chụp `git status --porcelain plans > /tmp/placement-dc-before.txt`; chạy `pnpm design:compare --screens t-student-detail --side app --force` → exit 0; sau chạy lấy hiệu với `comm -13` như Task 4.3 bước 3 và `git checkout --` đúng các file tracked bị ghi đè do lần chạy này (dưới `plans/**/screenshots`, `plans/reports`).
  2. Thêm mục `## Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào` vào `DESIGN.md` với: nguồn đối chiếu `open-design/placement-panel-preview.html`; các quy ước triển khai (chip lọc dùng `ChipFilter`, verdict dùng `text-verdict-*` + icon, chú giải lỗi giữ mẫu kiểu nét, `**:scroll-mb-40` trên root panel để control vừa focus không bị thanh sticky che khi trình duyệt cuộn — kèm giới hạn còn lại, re-hydrate reset trạng thái mở nhận xét, đóng nhận xét hoãn tới kết thúc cú click/phím); và các lệch: (a) giữ `<audio>/<video controls>` native trong khung player, không dựng custom player; (b) giữ vạch 0–9 của `BandSlider`; (c) ngưỡng 2 cột Writing/Speaking `@3xl` 48rem (cột phải `20rem`, `24rem` từ `@4xl`) thay vì 56rem vì content-box panel trong modal `/leads` ≈ 796px; (d) chip lọc hiện `Tất cả 3` (badge đếm) thay vì `Tất cả (3)`; (e) thanh hành động sticky chỉ bám trong phạm vi panel; (f) giữ `aria-label="Nhận xét bài kiểm tra đầu vào"` (test/E2E ghim) trong khi nhãn hiển thị theo thiết kế; (g) padding vỏ theo viewport `min-[480px]:p-6` thay vì container query.
  3. Cập nhật trạng thái phase trong store sau khi phase xong thật: `ak plan phase close teacher-os/261129-1448 <N>` cho từng phase 1–4 và đổi `status:` trong frontmatter file phase tương ứng sang `completed` (file phase không dùng danh sách checkbox, nên không có bước `ak plan check/uncheck`).
- **Success criteria:** `design:compare` exit 0 (hoặc lỗi được ghi nhận là ngoài phạm vi kèm bằng chứng); `DESIGN.md` có mục mới; `git status` không còn ảnh lịch sử bị sửa.
- **Verify:** `pnpm design:compare --screens t-student-detail --side app --force` exits 0; `grep -c "Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào" DESIGN.md` in `1`; `pnpm exec biome check .` exits 0.

## Verification
- Toàn bộ lệnh Verify của Task 4.1–4.5 đạt điều kiện pass nêu trên.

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
