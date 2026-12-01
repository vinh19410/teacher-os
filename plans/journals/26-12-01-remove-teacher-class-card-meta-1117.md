# Journal: Gỡ cụm metadata trên card lớp học teacher mode (#1117)

- **Ngày:** 2026-12-01
- **Issue:** #1117 (`https://github.com/vinh19410/teacher-os/issues/1117`)
- **Branch:** `vinh19410/remove-teacher-class-card`

## Bối cảnh & quyết định
- Người dùng yêu cầu gỡ cụm metadata (`Band 5.5 · Writing, Speaking, Reading, Listening · Offline`) ở góc phải trên của card lớp học trong teacher mode (`/classes`).
- Kiểm tra toàn repo xác nhận chỉ `apps/web/src/routes/_auth/classes/index.tsx` render cụm này trên card lớp phía giáo viên thông qua `classMeta(c)`.
- Giữ nguyên `classMeta(c)` trong `apps/web/src/lib/mock-data.ts` vì `apps/web/src/routes/_auth/students/$studentId.tsx` và `apps/web/src/routes/_auth/students/index.tsx` vẫn dùng.
- Bộ lọc `Trực tuyến` / `Trực tiếp` đọc `c.mode` trực tiếp từ kernel state nên không bị ảnh hưởng khi gỡ chuỗi text này khỏi card.
- Lưu ý test contract: `classCreateSchema` trong `packages/api/src/contracts.ts` yêu cầu lớp `communication` phải có `skills: []` (`Lớp Giao tiếp không chọn kỹ năng`); E2E test đã đồng bộ theo contract này.

## Kiểm chứng
- TDD unit test (`apps/web/src/routes/_auth/classes/index.test.tsx`, `src/lib/mock-data.test.ts`): pass 7/7.
- Targeted E2E (`apps/e2e/specs/class-operations.spec.ts`): pass 3/3, kiểm tra cả IELTS + Giao tiếp, bộ lọc, keyboard focus, 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×568`) và chụp 6 ảnh POT Light/Dark.
- Lint & Typecheck (`biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`): exit 0 (14/14 tasks).
