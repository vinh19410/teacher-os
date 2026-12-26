---
title: "Fix student /teacher silent redirect (#966)"
date: 2026-11-30
summary: "Show area-specific WrongRoleNotice across /student, /student/onboarding, un-shelled StudentErrorView, and foreign returnUrl redirects"
---

# Fix student /teacher silent redirect (#966)

## Bối cảnh
Issue #966 ghi nhận học viên mở `/teacher` hoặc `/teacher/` bị chuyển thầm về `/student` không có thông báo. Dù PR #1069 (#891) đã thêm `WrongRoleNotice`, vẫn còn 6 lỗ hổng thực tế: thông điệp chung chung không nêu quyền truy cập khu vực giáo viên, mất banner khi học viên chưa onboarding (`/student/onboarding`), mất banner ở 5 nhánh `StudentErrorView` không bọc `StudentShell`, bỏ qua cờ khi đăng nhập từ `/login?returnUrl=%2Fteacher...` hoặc `redirectToLoginForWrongRole`, và chưa có E2E phủ `/teacher` / `/teacher/`.

## Quyết định & Thay đổi chính
- Mở rộng `markWrongRoleNotice(deniedArea?)` (`packages/auth/src/wrong-role-notice.ts`) để lưu `"teacher" | "student" | "admin"` (mặc định `"1"` tương thích ngược) và thêm `resolvePostAuthRedirectWithNotice` (`packages/auth/src/role.ts`) chặn `..`, `%2e%2e`, `.%2e`, `%2e.`, `\\` trên pathname trước `new URL()`.
- Nâng cấp `<WrongRoleNotice />` (`packages/ui/src/components/wrong-role-notice.tsx`) với câu thông báo theo khu vực, icon `ShieldAlert`, và token `border-warn/60 bg-warn-soft text-foreground`.
- Gắn `deniedArea` ở 3 guard `_auth/route.tsx`, `redirectToLoginForWrongRole`, 4 điểm chuyển hướng của `apps/lms` qua `redirectAfterAuth`, đồng thời hiển thị banner trên `/onboarding` và 5 nhánh `StudentErrorView` không bọc shell.
- Bổ sung 3 ca E2E mới trong `apps/e2e/specs/lms-unified-domain.spec.ts` và chụp 5 ảnh POT 3 viewport Light/Dark.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
