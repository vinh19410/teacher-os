---
title: "Trang thông báo bảo trì toàn LMS, bật/tắt từ khu quản trị"
description: "Super admin bật bảo trì tại /platform/maintenance với giờ từ/đến; giáo viên, chủ trung tâm và học viên thấy trang bảo trì ngay, API trả 503."
status: completed
priority: P1
effort: "1d"
issue: 1407
branch: vinh19410/feat-maintenance-notice-page
tags: [feature, admin, server, ui]
created: 2026-12-29
---

# Trang thông báo bảo trì toàn LMS

## Outcome

Super admin mở `/platform/maintenance`, nhập giờ bắt đầu và giờ dự kiến xong (giờ Việt Nam), bấm bật.
Giáo viên (`/teacher`), chủ trung tâm (`/admin`) và học viên (`/student`) thấy trang bảo trì với đúng giờ
đó. Khi super admin tắt, trang tự biến mất mà không cần deploy lại.

## User decisions (2026-12-29, AskUserQuestion)

1. Phạm vi: "Toàn bộ LMS": "Giáo viên, chủ trung tâm, học viên cùng thấy trang bảo trì. /platform và /login vẫn mở để super admin vào tắt được. Không đụng trang profile."
2. Thời điểm: "Bật là hiện ngay": "Trang hiện ngay khi bật và chỉ tắt bằng tay; from/to chỉ để hiển thị."
3. Mức chặn: "Chặn cả API": "API giáo viên/học viên trả 503, nên không ai ghi dữ liệu khi đang bảo trì, kể cả tab mở sẵn. Webhook SePay, đăng nhập và /platform vẫn chạy. Thêm một lần đọc cấu hình (có cache ngắn) cho mỗi request." MCP cũng bị chặn (nêu ở phương án đối lập).

Hệ quả: giờ `đến` không bao giờ tự mở lại hệ thống. Qua giờ đó mà chưa tắt, trang nói việc bảo trì đang kéo dài.

## Non-goals

- Hẹn giờ tự bật/tắt, dải báo trước, chọn từng cổng, sửa nội dung thông báo.
- Trang profile (`apps/profile`), `/public/leads`, `/public/placement-test`, `/pay/$token`, webhook, cron: không đổi.

## Design

- Bảng một dòng `maintenance_setting` (`id = 'global'`), migration sinh bằng `db:generate`.
- `createMaintenanceReader(getDb, now)` trong server: request chỉ đọc dùng cache 5 giây mỗi app instance; request ghi và MCP
  luôn đọc mới, nên không ghi lọt qua isolate khác sau khi bật. Không chia sẻ promise giữa các request. Đọc lỗi: dùng giá trị
  biết gần nhất (chưa có thì coi như không bảo trì) và cũng tính vào 5 giây, để không dội thêm truy vấn khi D1 lỗi.
- Cổng chặn gắn sau CORS + timing, trước `bootstrapMiddleware`. Xét đường dẫn được miễn (`/api/auth`, `/api/admin`, theo segment)
  và `OPTIONS` trước khi đọc cấu hình, để đăng nhập và nút tắt không phụ thuộc lần đọc đó. Chặn mọi `/api/*` còn lại và cả `/mcp`, `/mcp/`.
  Trả `503 {error, code: "MAINTENANCE", startsAt, endsAt}` kèm `Cache-Control: no-store`.
- Bật (`PUT`), sửa giờ (`PATCH`, 409 nếu đang tắt) và tắt (`POST /disable`, vô điều kiện) là ba thao tác riêng, để tab cũ lưu giờ không bật lại bảo trì.
- `GET /public/maintenance` cho client hỏi trạng thái, không cần đăng nhập.
- `MaintenanceGate` dùng chung trong `packages/ui`: nghe mọi `fetch` trả 503 MAINTENANCE, hỏi trạng thái lúc mở trang,
  khi quay lại tab và theo chu kỳ. App bên dưới giữ nguyên (không unmount) để bài đang viết còn đó khi mở lại.
- Trang bảo trì là `<dialog>` mở bằng `showModal()` để nằm trên mọi hộp thoại đang mở và khóa phần dưới.

Biến thể kế tiếp có thể có (chọn từng cổng) chỉ thêm cột và một điều kiện trong cổng chặn; không dựng sẵn gì cho nó.

- Trạng thái bảo trì ở client là một module đăng ký nghe được. Tự lưu bài làm ngừng gửi lại khi đang phủ và gửi một lần khi mở lại;
  phần thi nói dừng đếm giờ, bỏ đoạn đang thu và đọc lại đề khi mở lại, không trừ lượt.
- Bộ phân loại lỗi ghi ở app giáo viên coi 503 `MAINTENANCE` là chắc chắn chưa ghi, nên form không bị khóa ở trạng thái "có thể đã lưu".

## Ngoại lệ đã biết (ghi vào runbook)

- Request ghi đã vào trước lúc bật và việc chạy nền của nó vẫn chạy nốt, có thể vài phút (nhập đề AI tối đa 2 phút).
- `/api/auth/*` vẫn ghi: đăng ký, xác minh email, đăng nhập Google lần đầu tạo hồ sơ học viên.
- Cron, webhook SePay/GitHub, form trang profile vẫn ghi.
- Đồng hồ bài có giới hạn thời gian tính theo giờ bắt đầu nên vẫn chạy khi bảo trì; hết giờ chỉ hiện thông báo, không tự nộp bài.
- Cờ nằm trong D1: khôi phục D1 về mốc trước lúc bật sẽ tự tắt bảo trì.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Maintenance API](./phase-01-maintenance-api.md) | Completed |
| 2 | [Phase 2: Maintenance screens](./phase-02-maintenance-screens.md) | Completed |

## Success Criteria

- [x] AC1: super admin bật với từ/đến hợp lệ; thiếu giờ hoặc đến ≤ từ thì bị từ chối 400; tài khoản khác nhận 401/403.
- [x] AC2: khi bật, API giáo viên, học viên, lời mời nhân sự và MCP trả 503 `MAINTENANCE`; đăng nhập, `/api/admin/*`, webhook, `/public/*` không bị chặn.
- [x] AC3: `/teacher`, `/admin`, `/student` hiện trang bảo trì với đúng giờ Việt Nam, kể cả tab đang mở và khi có hộp thoại đang mở.
- [x] AC4: tắt thì trang bảo trì biến mất, nội dung đang nhập trong tab cũ còn nguyên.
- [x] AC5: `/login` báo đang bảo trì kèm giờ và vẫn đăng nhập được; super admin vào `/platform` bình thường.
- [x] AC7: form giáo viên bị 503 lúc bật gửi lại được sau khi mở; tab làm bài không gửi lặp khi đang phủ; tab chuyển trang lúc bảo trì tự hồi phục.
- [x] AC6: đọc cấu hình lỗi không làm sập LMS.

## Rollback

Tắt bảo trì trong `/platform/maintenance`. Lùi code: bảng mới chỉ thêm, bản cũ không đọc nên không cần lùi migration.
Khẩn cấp không vào được khu quản trị: `UPDATE maintenance_setting SET enabled = 0 WHERE id = 'global'` trên D1.

## Red Team Review (2026-12-29)

Hai reviewer (Security Adversary, Assumption Destroyer), 11 phát hiện, 9 nhận, 1 nhận một phần, 1 bác.

| Phát hiện | Mức | Xử lý |
|---|---|---|
| Ghi lọt sau khi bật (request dở, isolate khác) | High | Nhận: request ghi đọc cờ mới; phần còn lại ghi runbook |
| Cờ nằm trong DB đang bảo trì | High | Nhận một phần: ghi runbook; không thêm biến môi trường ép bảo trì vì ngoài phạm vi |
| `/mcp/` lọt | Medium | Nhận: dùng `isMcpEndpointPath`, test cả hai dạng |
| Lưu giờ có thể bật lại | Medium | Nhận: tách PATCH, 409 |
| `/api/auth` vẫn ghi | Medium | Bác việc chặn đăng ký: đăng nhập Google lần đầu cũng tạo hồ sơ và quyết định 3 giữ đăng nhập mở; ghi thành ngoại lệ |
| 503 bị hiểu là "chưa bật tính năng" (bank link) | Medium | Nhận (cả hai reviewer nêu): ném lỗi khi mã là MAINTENANCE |
| Form khóa ở "có thể đã lưu" | High | Nhận: `classifyWriteFailure` |
| Tự lưu bài lặp mỗi 600 ms | High | Nhận: ngừng khi đang phủ |
| Route lỗi không tự hồi phục | High | Nhận: `router.invalidate()` khi có match lỗi |
| Phần thi nói vẫn chạy dưới trang phủ | Medium | Nhận |

Kongming: CONDITIONAL. Đã đưa vào plan: cache cả lần đọc lỗi, xét miễn trừ trước, `OPTIONS` cho MCP, test chống khóa super admin và CORS,
nội dung runbook, soi migration, ghi mốc thời gian staging trước khi merge.

## Validation Log

Phiên 1 (2026-12-29): 3 câu hỏi về phạm vi, thời điểm và mức chặn đã được người dùng trả lời trước khi viết plan (mục User decisions).
Các đường dẫn và ký hiệu trong plan đã đối chiếu với code; Failed: 0. Đã rà lại toàn plan, không còn mâu thuẫn giữa `plan.md` và hai phase.

<!-- slug: lms-maintenance-notice-page -->

## Kết quả (2026-12-29)

- Rà soát code: 0 Critical, 3 Important, 7 Minor. Đã sửa hết phần code; khoảng trống test còn lại là
  `recoverAfterMaintenance` và thông báo ở `/login`, mới chỉ được kiểm tra trên trình duyệt thật.
- Lệch so với plan: cổng chặn đọc lại trạng thái trước khi từ chối request đọc, để vừa tắt là vào được ngay.
- Trình duyệt thật (Chromium, đủ API và LMS ở máy): 21/21 kiểm tra đạt.
- AC2 với webhook và AC6 chỉ được chứng minh bằng test tự động.
