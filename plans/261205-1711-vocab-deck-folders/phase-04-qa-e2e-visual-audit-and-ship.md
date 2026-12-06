---
phase: 4
title: "Phase 4: QA Gates, E2E, Visual Audit & Ship Beta"
status: completed
priority: P1
effort: "1h"
dependencies: [2, 3]
---

# Phase 4: QA Gates, E2E, Visual Audit & Ship Beta

## Goal
Kiểm chứng toàn bộ luồng Giáo viên & Học viên bằng 4 spec E2E mục tiêu, visual audit 4 viewport Light/Dark, `design:compare`, isolated code review, cập nhật `DESIGN.md`, mở PR vào `develop`, merge, hội tụ CI/deploy staging, và đăng POT đầy đủ lên GitHub issue.

## Files to Create / Modify
- Modify: `apps/e2e/specs/vocab-deck-groups.spec.ts`
- Modify: `DESIGN.md`
- Create (POT screenshots): `plans/reports/1164-vocab-folders-*.png`

## Tasks & Steps

### Task 4.1 — Mở rộng E2E & chụp ảnh POT 3 viewport Light/Dark
- **Goal:** Xác minh end-to-end luồng GV (thư mục đóng/mở, thêm bộ từ vào thư mục, chọn nhiều bộ → chuyển thư mục hàng loạt) và HV (thư mục read-only khớp nhóm GV, ưu tiên thư mục đến hạn, lọc `?g=` giữ qua reload, đóng/mở thư mục), không overflow ở 4 viewport Light/Dark.
- **Target files and symbols:**
  - `apps/e2e/specs/vocab-deck-groups.spec.ts`
- **Steps:**
  1. Giữ nguyên hoàn toàn block `test(...)` hiện có và mọi assertion cũ trong `apps/e2e/specs/vocab-deck-groups.spec.ts`; **tách thêm 2 `test(...)` mới độc lập** (mỗi test dùng user/org mới và `BrowserContext` sạch để không đụng trạng thái cộng dồn `"1 / 2"` hay `"41 bộ từ"` và không xung đột cookie role GV/HV):
     - **Test mới 1 (GV folder & bulk move):** kiểm tra `vocab-folder-section-${groupId}` mở sẵn, toggle thu gọn/mở rộng + `vocab-folders-toggle-all`, nút `vocab-folder-add-deck-${groupId}` ("Thêm bộ từ") tạo bộ từ tự điền nhóm, chọn nhiều bộ từ qua checkbox/tri-state checkbox và chuyển sang nhóm khác (và `Chưa phân nhóm`) qua `vocab-bulk-move-modal`. Audit 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×640`) Light & Dark trên `/vocab`; khi đặt `CAPTURE_POT_DIR`, chụp `plans/reports/1164-vocab-folders-teacher-{desktop,tablet,mobile}-light.png` và `desktop-dark.png`.
     - **Test mới 2 (HV read-only folders & `?g=` chips):** seed `student`, `enrollment`, `vocab_group`, `vocab_deck`, `vocab_word`, `vocab_card` (có từ đến hạn ở 1 nhóm) **trước khi** học viên đăng nhập vào `BrowserContext` riêng; mở `/student/practice/vocabulary`, kiểm tra thứ tự folder đến hạn nổi trên & mở sẵn, bấm chip lọc `vocab-folder-filter` kiểm tra `?g=` giữ nguyên sau `page.reload()`, kiểm tra đóng/mở folder. Audit 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×640`) Light & Dark trên `/practice/vocabulary`; khi đặt `CAPTURE_POT_DIR`, chụp `plans/reports/1164-vocab-folders-student-{desktop,tablet,mobile}-light.png` và `desktop-dark.png`.
  2. Kiểm tra port `8100..8105` trống, sau đó chạy 4 spec E2E mục tiêu (KHÔNG chạy full E2E suite).
  3. Đọc trực tiếp các ảnh POT vừa chụp bằng `read_file` để kiểm tra lỗi bố cục/tương phản.
- **Success criteria:** Cả 4 spec E2E mục tiêu pass 100%, 0 tràn ngang trên 4 viewport, ảnh Light/Dark rõ nét.
- **Verify:**
  `CAPTURE_POT_DIR=/root/orca/workspaces/teacher-os/acornworm/plans/reports E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-deck-groups.spec.ts specs/vocab-hub-suggestion.spec.ts specs/vocab-library-clone.spec.ts specs/vocab-srs.spec.ts` exits 0.

### Task 4.2 — Chạy full local gates, `design:compare`, local code review & `DESIGN.md`
- **Goal:** Bảo đảm chất lượng mã nguồn, tài liệu thiết kế và visual regression sạch trước khi ship.
- **Target files and symbols:**
  - `DESIGN.md`
- **Steps:**
  1. Chạy `pnpm design:compare --screens s-vocab,s-practice-vocabulary --side app --force` (lưu ý `scripts/design-compare/screens.json` hiện chỉ có màn `/practice/vocabulary` trạng thái nền/rỗng với `design-seed.ts`, nên đây là regression check cho nền học viên; kiểm chứng thị giác dữ liệu thư mục thật thực hiện bằng screenshot 4 viewport Light/Dark ở Task 4.1).
  2. Chạy fresh-context `code-reviewer` cho toàn bộ diff hiện tại (`/ak-code-review --pending --advice`), sửa sạch toàn bộ Critical & Important findings, gọi `kongming` checkpoint sau review.
  3. Cập nhật ngắn gọn `DESIGN.md` ghi quy ước thư mục bộ từ vựng (GV + HV) theo chuẩn design v2.
  4. Chạy lại toàn bộ local gates đầy đủ theo `AGENTS.md` sau chỉnh sửa cuối cùng: `pnpm exec biome check . && pnpm check-types && pnpm test`.
  5. Gọi `kongming` checkpoint sau testing/docs.
- **Success criteria:** Mọi gate xanh 100%, 0 Critical/Important review findings còn tồn đọng.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm design:compare --screens s-vocab,s-practice-vocabulary --side app` exits 0.

### Task 4.3 — Ship Beta PR, Review PR, Merge vào `develop`, Hội tụ CI & Đăng POT
- **Goal:** Đưa thay đổi lên PR targeting `develop`, hoàn tất review + mandatory post-PR `kongming` gate, squash-merge, theo dõi CI + staging deploy xanh, và đăng POT lên GitHub issue.
- **Target files and symbols:**
  - `plans/261205-1711-vocab-deck-folders/plan.md`
- **Steps:**
  1. Cập nhật `plan.md` (`status: completed`, check Success Criteria) và chạy `ak plan update` nếu khả dụng.
  2. Chạy quy trình `/ak-ship beta --advice`: `kongming` checkpoint trước commit/push/PR, fetch + kiểm tra xung đột `origin/develop`, stage & conventional commit (kèm ảnh POT trong `plans/reports/`), push `vinh19410/feat-vocab-folders`, mở PR vào `develop` với `Closes #1164` và release-train note về `.strict()`.
  3. Chạy `/ak-review-pr <PR> --fix --reply --advice`: đợi checks terminal-green, xử lý mọi review comment nếu có, và chạy **mandatory post-PR `kongming` gate** (đăng assessment + next steps lên PR và source issue).
  4. Áp label `ready to ship beta` lên issue & PR, gỡ `in progress`; squash-merge PR vào `develop`; theo dõi CI & `deploy-staging.yml` trên commit merge đến khi xanh; chạy `ak plan close` sau merge.
  5. Đăng comment POT lên issue `#1164` dùng SHA permalink cho ảnh trong `plans/reports/` và kiểm tra lại bằng `gh issue view 1164 --json comments`.
- **Success criteria:** PR đã merge vào `develop`, CI & `deploy-staging.yml` xanh, POT đầy đủ trên issue.
- **Verify:** `gh pr view <PR> --json state,mergedAt` shows `MERGED` and `gh run list --branch develop --limit 3` shows `completed` + `success`.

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
