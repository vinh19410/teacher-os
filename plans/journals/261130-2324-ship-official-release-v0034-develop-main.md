# Journal: Chuẩn bị official release v0.0.34 (`develop` → `main`)

- **Date:** 2026-11-30 23:24 (Europe/London)
- **Severity:** Medium
- **Component:** Release `develop` → `main` (quiz, classes, zoom, notifications, student, web, lms, db migrations)
- **Review:** `plans/reports/code-reviewer-261130-2312-release-v0034-review.md`
- **Status:** Ongoing — gate local xong, PR release chưa tạo, chưa backup D1, chưa merge, chưa deploy

## Đã gom vào release

`git log origin/main..HEAD` gồm các PR #1085–#1109: xác nhận trước khi nộp bài (#1085), lời chào đủ tên học viên (#1087), sửa lịch lớp trước ngày khai giảng (#1088), làm mới prompt study pack cũ (#1089), tối ưu tải portal giáo viên (#1092), shadowing (#1093, #1096), giải thích AI dùng chung có cache (#1097), Zoom reupload/trash (#1098, #1101), chuyển hướng sai vai trò (#1100), ẩn band cho lớp Giao tiếp (#1104), logo (#1105), MCP staging (#1106), design-compare (#1107), chặn câu trả lời onboarding mâu thuẫn (#1108), khoá idempotency Resend theo epoch gửi lại (#1109), cùng #1099, #1103.

Version 0.0.33 → 0.0.34 (patch, theo tiền lệ 0.0.x). `CHANGELOG.md` đã bổ sung đủ mục ngày 2026-11-30.

Năm migration D1: `0104_quiz_explanation_cache`, `0105_zoom_recording_reup_lease_partial_uuid`, `0106_zoom_trash_retry_backoff`, `0107_clear_communication_class_syllabus_level`, `0108_notification_record_resend_epoch`. Khác v0.0.33 (chỉ thêm index), lần này `0107` là một `UPDATE` xoá `level` của lớp/giáo trình Giao tiếp. Không lùi được.

## Merge `origin/main` vào `develop`

Merge commit `2c4a7daf` conflict ở `apps/server/src/lib/class-start-date-reschedule.ts` và `apps/web/src/components/modals/edit-class-modal.tsx`. Nguyên nhân: #1090 là cherry-pick của #1088 lên `main`, nên cùng một thay đổi tồn tại dưới hai SHA. `main` không có nội dung riêng nào, nên giữ bản `develop`; tree sau merge bằng đúng `origin/develop`. Mất thời gian đối chiếu cho một conflict không chứa gì mới.

## Gate local trên tree đã merge

- `pnpm install --frozen-lockfile`: ok.
- Biome trên `apps/`, `packages/`, `scripts/`: ok. `biome check .` chỉ fail ở một file local bị gitignore trong `docs/self-study-data` — CI không thấy, không sửa.
- `pnpm check-types`: ok (cached).
- `pnpm test`: exit 0. web 2737, student 893, admin 258, auth 149, db 116, lms 62, server 2031 (+1 expected fail), cùng các script node test ở root.
- Build: ok.

## Sự thật khó chịu

Review chấp thuận có điều kiện: 0 Critical/High, 3 Medium, 4 Low. Gate xanh không nói gì về ba Medium, vì cả ba là rủi ro vận hành:

1. **M1:** runbook thiếu mục cho 0104, 0106 và quan trọng nhất 0107. Quên backup D1 lần này là mất dữ liệu thật, không phải chỉ phiền.
2. **M2:** giải thích AI tự bật trên production ngay khi có `OPENAI_API_KEY` (đã có sẵn từ #730). Không có cờ tắt riêng, job `failed` được thử lại mỗi 2 phút không trần, không `max_output_tokens`. Muốn dập chi phí thì phải gỡ key, kéo theo tắt chấm nháp placement.3. **M3:** khoá cache dùng chung chưa bao phủ hết đầu vào của bước sinh. Ảnh hưởng hiện có giới hạn; chi tiết trao đổi ngoài repo public.

Máy dev còn khoảng 2.3 GB trống trong lúc chạy toàn bộ test và build. Một lần build nữa là có thể đỏ vì lý do không liên quan code.

## Quyết định

Chuẩn bị PR release. Không có Critical/High, migration chạy được trên dữ liệu cũ, DB tương thích khi rolling deploy. Quyết định merge còn chờ người dùng sau khi làm các bước trước-merge trong review.

## Bài học

- Migration `UPDATE`/`DELETE` dữ liệu phải có mục runbook ngay trong PR đưa nó vào, không đợi review release phát hiện.
- Tính năng gọi API trả phí phải có cờ tắt riêng, trần số lần thử và trần token trước khi merge vào `develop`.
- Cherry-pick hotfix lên `main` thì merge ngược lại sẽ conflict; ghi rõ cặp PR (#1088/#1090) để người sau khỏi phải đoán.

## Bước tiếp theo

1. Người dùng backup D1 production (Time Travel bookmark hoặc export) trước khi merge — bắt buộc vì 0107. Nên ghi số dòng bị ảnh hưởng bằng truy vấn chỉ đọc.
2. Đặt trần chi tiêu OpenAI, xác nhận key dùng được model; xác nhận scope Zoom cho xoá recording.
3. Tạo PR release (gate E2E đầy đủ đầu tiên) và chờ CI xanh. Sau đó merge, deploy, kiểm `/readyz`, chạy `audit-1084.yml` với `stage=prod`, theo dõi log giải thích AI và chi phí 24 giờ đầu.
4. Mở issue forward-fix cho M1, M2, M3 và L2. Người làm: maintainer, sau release.
5. Dọn đĩa máy dev trước lần build tiếp theo.
