---
title: Kế hoạch đơn giản hóa giao diện giáo viên và 4 vai trò
date: 2026-12-26
summary: "Kế hoạch 9 phase được duyệt, quay lại được theo từng đợt; chưa triển khai"
---

# Kế hoạch đơn giản hóa giao diện giáo viên và 4 vai trò

## Chuyện gì đã xảy ra
Giáo viên phản hồi menu quá nhiều và khó vận hành lớp hằng ngày. Sau phỏng vấn và bản xem trước, phạm vi được chốt thành mô hình 4 vai trò: super admin, chủ trung tâm, giáo viên, học viên. Giáo viên chỉ còn 5 mục menu. Kế hoạch gồm 9 phase, 7 bản phát hành, và đã được duyệt. Chưa sửa code ứng dụng, chưa chạy test hay build.

## Quyết định
- Khu chủ trung tâm ở `/admin`, khu nền tảng ở `/platform`. Mọi giáo viên hiện tại gộp vào một trung tâm mới, còn trống, để ai cũng tách ra lại được.
- Học phí sau khi gộp về tài khoản trung tâm. MCP của giáo viên đã gộp tạm tắt. Học liệu cũ giữ riêng.
- Khảo sát học viên thuộc chủ trung tâm, không thuộc super admin.
- Chỉ thêm bảng mới; công tắc giao diện theo từng tài khoản; gộp từng giáo viên kèm sổ ghi giá trị cũ.

## Điều học được
- Bản nháp đầu nói quá lạc quan về khả năng quay lại. Phản biện độc lập chỉ ra 5 nhóm lỗi Critical, trong đó có runner D1 gửi từng câu lệnh riêng lẻ (`packages/db/src/seed/promote-vocab.ts`) nên test cục bộ xanh không chứng minh được tính nguyên tử trên production.
- `/readyz` so tổng số cột bằng `===`, nên mốc quay lại phải là commit sau khi sửa chỗ này.
- Quy tắc khảo sát dùng chung tự gửi cho học viên của mọi trung tâm.

## Bước tiếp theo
- Bắt đầu từ R0 khi người dùng yêu cầu. Thử deploy lại bản cũ trên staging là điều kiện chặn của R0.
- Tính nguyên tử của lô D1 phải thử trên staging trước khi viết công cụ gộp.
- Kế hoạch: `plans/261226-0521-simplify-teacher-ui-center-roles/plan.md`.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
