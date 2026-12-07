# Phase 02 — E2E Geometric Verification, Visual QA & Dual-Stage Ship

## Files
- Modify: `apps/e2e/specs/class-assign.spec.ts`, `DESIGN.md`, `CHANGELOG.md`
- Create (POT artifacts): `plans/reports/<ISSUE_NUM>-teacher-assigned-layout-*.png`

## Steps
1. Bổ sung test case hình học đa viewport (`1440×900`, `1280×800`, `768×1024`, `375×812`, `320×812`, Light & Dark) vào `apps/e2e/specs/class-assign.spec.ts`:
   - Kiểm tra không overflow trang & thẻ, tiêu đề không `text-overflow: ellipsis` hay `scrollWidth > clientWidth + 1`, không chồng lấn bounding box giữa title/meta/tags/progress/chevron, thanh progress luôn hiển thị.
   - Chụp ảnh POT khi đặt `POT_SCREENSHOT_DIR` & `POT_ISSUE_NUM`.
2. Chạy targeted E2E `class-assign.spec.ts` với port override `8100`–`8105` và kiểm tra trực quan từng file PNG chụp được.
3. Chạy `node scripts/design-compare/capture.mjs --screens t-class-detail --side app --force` và dọn diff phát sinh ở `plans/261020-1446-378-redesign-design-v2/`.
4. Chạy `pnpm --filter web test`, `pnpm check-types`, `pnpm exec biome check .`.
5. Chạy `code-reviewer` (fresh context), khắc phục nếu có Critical/Important, cập nhật `DESIGN.md`, `CHANGELOG.md`, `plan.md`.
6. **Beta stage (`develop`):** Commit, push, tạo Beta PR vào `develop`, đăng POT comment lên GitHub issue, review/fix PR, gắn nhãn `ready to ship beta`, merge vào `develop`, theo dõi `CI` và `Deploy Staging` tới xanh.
7. **Stable stage (`main`):** Tạo worktree tạm từ `origin/main`, cherry-pick commit của issue, chạy gates local, mở Stable PR vào `main`, review PR, đợi `CI` + `E2E` (6 shards) xanh, gắn nhãn `ready to ship stable`, merge vào `main`, theo dõi `CI` và `Deploy Production` tới xanh, cập nhật issue và dọn worktree tạm.
