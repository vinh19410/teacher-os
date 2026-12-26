# 2026-11-30 — Sửa lời chào trang chủ học viên hiển thị «Chào Student» thay vì tên đầy đủ (#969)

## Bối cảnh & Nguyên nhân
- Issue #969 báo cáo `/student` chào `«Chào Student»` cho tài khoản mang tên `"Grok Test Student"`.
- Nguyên nhân nằm ở `apps/student/src/components/overview/greeting-header.tsx`: component cắt `studentName.trim().split(/\s+/)` và chỉ lấy từ cuối cùng (`nameParts[nameParts.length - 1]`). Cách giả định thứ tự `Họ [Đệm] Tên` này biến `"Grok Test Student"` → `"Chào Student"`, `"John Smith"` → `"Chào Smith"`, `"Học viên A"` → `"Chào A"`, và để rỗng `"Chào "` khi tên chỉ có khoảng trắng.

## Quyết định & Thay đổi
- Tách và export helper thuần `resolveStudentGreetingName(studentName, fallbackName)` trong `apps/student/src/components/overview/greeting-header.tsx`: chuẩn hoá khoảng trắng (`trim().replace(/\s+/g, " ")`) và giữ nguyên tên đầy đủ thay vì cắt token cuối, fallback lần lượt `studentName` → `fallbackName` (`me.user?.name`) → `"bạn"`.
- Bổ sung `break-words [overflow-wrap:anywhere]` cho `<h1>` trong `GreetingHeader` (khớp dashboard giáo viên) và chuẩn hoá `userName` truyền vào `StudentShell` tại `apps/student/src/routes/_auth/index.tsx`.
- Bổ sung unit test TDD trong `apps/student/test/overview.test.tsx` và E2E test kiểm chứng `"Chào Grok Test Student"` qua 4 viewport × Light/Dark trong `apps/e2e/specs/student-portal-onboarding.spec.ts`.

## Kiểm chứng
- `pnpm exec biome check --diagnostic-level=error .` → 2688 files checked, 0 errors.
- `pnpm check-types` → 14/14 tasks passed.
- `pnpm --filter student test` → 83 test files, 868/868 tests passed.
- `pnpm build` → 7/7 tasks passed.
- `CAPTURE_POT_ISSUE=969 ... pnpm --filter e2e e2e student-portal-onboarding.spec.ts` → 3/3 passed; kiểm tra 6 ảnh POT (`1440×900`, `768×1024`, `375×812` × Light/Dark).
