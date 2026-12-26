---
title: "Hide teacher personal email from student class APIs and cards (#967)"
date: 2026-11-30
summary: "Stop selecting/returning teacher login user.email in loadOrgTeacher across all 4 student endpoints and remove email/mailto display from ClassCard, ClassInfoCard, and ClassDetailView"
---

# Hide teacher personal email from student class APIs and cards (#967)

## Bối cảnh
Issue #967 phát hiện thẻ lớp ở khu vực học viên (`/student`) hiển thị địa chỉ Gmail đăng nhập cá nhân của giáo viên. Nguyên nhân gốc nằm ở `loadOrgTeacher` (`apps/server/src/routes/student-class.ts`), vốn truy vấn `user.email` và trả về trong DTO `StudentTeacher` cho 4 endpoint học viên (`/overview`, `/classes/:classId`, `/classes/:classId/sessions/:date`, `/schedule`), rồi hiển thị trên `ClassCard`, `ClassInfoCard` và nút `mailto:` `"Nhắn giáo viên"` ở `ClassDetailView`. Do DB chưa có trường email liên hệ công khai riêng, người dùng đã chốt Phương án A: cắt `user.email` khỏi API học viên và gỡ hiển thị email/`mailto:` phía học viên (tách opt-in `contact_email` sang issue riêng nếu cần về sau).

## Quyết định & Thay đổi chính
- `packages/api/src/contracts.ts`: đổi `studentTeacherSchema.email` sang `z.string().catch("")` để giữ tương thích kiểu và chịu được payload thiếu/`null` mà không đánh rơi `teacher` về `null`.
- `apps/server/src/routes/student-class.ts`: sửa `loadOrgTeacher` chỉ select `{ name: user.name, image: user.image }` và trả `{ name: row.name, email: "", image: row.image }`, bảo đảm các tab trình duyệt cũ đang mở schema `z.string()` không bị mất tên/avatar giáo viên trong lúc rolling deploy.
- `apps/student/src/components/overview/class-card.tsx`, `apps/student/src/components/class/class-info-card.tsx`, `apps/student/src/components/class/class-detail-view.tsx`: gỡ hiển thị email và liên kết `mailto:` / nút `"Nhắn giáo viên"` (defense-in-depth); cập nhật đồng bộ `DESIGN.md`.
- Khoá hồi quy bằng unit test contract (`packages/api`), negative raw-body assertions cho cả 4 endpoint (`apps/server`), unit tests UI (`apps/student`), và E2E `apps/e2e/specs/student-class-detail.spec.ts` kèm 8 ảnh POT 3 viewport × Light/Dark (`plans/reports/967-*.png`).

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
