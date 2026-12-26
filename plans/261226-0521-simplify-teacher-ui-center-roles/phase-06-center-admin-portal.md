---
phase: 6
title: "Khu chủ trung tâm /admin"
status: pending
priority: P1
effort: "L"
dependencies: [5]
---

# Phase 6: Khu chủ trung tâm `/admin`

## Goal
Chủ trung tâm làm trọn tuyển sinh, học phí, học liệu gốc, mẫu tin, nhật ký, khảo sát học viên, lập lớp và gán người ở `/admin`, dùng chung mã màn hình với app giáo viên.

## Cách làm
`/admin` là **bản build thứ hai của `apps/web`** với `VITE_PORTAL=center`, base `/admin/`. Người dùng thấy một khu tách hẳn (địa chỉ, menu, cổng vào riêng) nhưng không có bản sao thứ hai của các màn học phí, tuyển sinh và học liệu.

## Bằng chứng
- `/teacher` ghi cứng ở: `apps/web/vite.config.ts:148`, `src/main.tsx:16`, `src/lib/kernel-load-state.ts:182-206`, `src/lib/repos/teacher-notifications.ts:45-48`, `components/not-found.tsx:6`, `components/verify-email-view.tsx:84`, `components/profile/google-link-card.tsx:29`.
- `apps/lms/scripts/assemble-dist.mjs:164-204` tính thư mục dist theo **package** và dùng chung một env cho mọi lần build, nên chưa build được một package hai lần. Kiểm tra bundle chỉ tìm URL của API, không phát hiện bản sai base.
- Đăng nhập gắn mỗi `user.role` với đúng một prefix (`packages/auth/src/role.ts:20-34`, `:120-143`; `apps/lms/src/lib/post-auth-redirect.ts:10-27`). Chủ trung tâm có `user.role=teacher` nên link `/admin/...` sẽ bị từ chối.
- API khảo sát chỉ dành cho super admin và nhận mã trung tâm do người gọi gửi lên (`apps/server/src/routes/admin-feedback.ts:452`, `:963`). Mở thẳng API này cho chủ trung tâm sẽ lộ học viên của trung tâm khác. Các bảng khảo sát đã có `org_id`.
- Micro chỉ được phép ở `/student` và `/teacher` (`apps/lms/src/security-headers.ts:88-90`).

## Files
- Tạo: `apps/web/src/lib/portal.ts`, `components/layout/center-nav.ts`, `routes/_auth/people/*`, `components/classes/class-teacher-picker.tsx`, `apps/server/src/routes/class-teachers.ts` + test.
- Khảo sát: tạo `apps/server/src/routes/center-feedback.ts` + test cách ly và `apps/web/src/routes/_auth/feedback/*`; tách phần xử lý dùng chung từ `admin-feedback.ts`; chuyển component từ `apps/admin/src/components/feedback/` sang nơi cả hai app dùng được.
- Sửa build: `assemble-dist.mjs` + test, `turbo.json` gốc, `apps/web/turbo.json`, `apps/lms/turbo.json`, `packages/infra/alchemy.run.ts:437-441`, `packages/infra/src/topology.ts`, smoke trong hai workflow deploy, `scripts/topology-drift.test.mjs`, `apps/e2e/playwright.config.ts`, `scripts/design-compare`.
- Sửa điều hướng: các file ghi cứng ở trên, `packages/auth/src/role.ts`, `apps/lms/src/lib/post-auth-redirect.ts`, `apps/lms/src/worker.ts`, `routes-matcher.ts` của web và lms, `security-headers.ts`, `apps/web/src/routes/_auth/route.tsx`, `snapshot.ts`, `contracts.ts`, link trong `apps/server/src/index.ts:163-168` và `apps/server/src/lib/lead-notify.ts:89`.

## Steps
1. **Bước thử, làm trước tiên:** build `apps/web` hai lần, mở màn Doanh thu và Giáo trình dưới `/admin` trên staging. Nếu phải sửa nhiều hơn danh sách trên, dừng và chuyển sang tách gói dùng chung.
2. Mỗi cổng trong `assemble-dist` có `outDir` và env riêng (`dist-center`). `VITE_PORTAL` nằm trong khóa cache của turbo. Assemble và smoke đều kiểm `index.html` trỏ đúng `/<cổng>/assets/`.
3. `portal.ts` là nguồn duy nhất cho base path.
4. **Đăng nhập:** `teacher` được giữ `returnUrl` thuộc `/teacher` hoặc `/admin`; khu đích tự chặn tiếp theo `membership.role`. Thêm `viewer.portal` vào snapshot. Chuyển khu giữ nguyên path, query và hash, để link trong email vẫn mở đúng.
5. **Cổng vào:** `owner` của trung tâm có `portal_enabled` vào `/teacher` thì sang `/admin`; `teacher` và `class_teacher` vào `/admin` thì về `/teacher`. Server vẫn chặn theo vai trò.
6. **Link cũ của super admin:** worker tiếp tục chuyển hướng các địa chỉ riêng của khu nền tảng (`/admin/library`, `/admin/zoom`, `/admin/teacher-ui`) sang `/platform`. `/admin/feedback` từ nay là trang khảo sát của chủ trung tâm. Test chặn trùng tên route giữa hai khu.
7. **Menu chủ trung tâm:** Tổng quan, Lớp học, Giáo viên, Học viên, Tuyển sinh (Đăng ký mới, Bài test đầu vào, Khóa học), Học phí (Doanh thu, Công nợ), Học liệu (Giáo trình, Tài liệu, Từ vựng, Đề), Tin nhắn (Mẫu tin, Nhật ký), Khảo sát học viên.
8. **Lập lớp:** tên, lịch, giáo trình, gán một hoặc nhiều giáo viên, thêm học viên. Gán và gỡ giáo viên có ở cả trang lớp và trang giáo viên.
9. Đưa nội dung riêng của giáo viên vào kho chung từ màn Học liệu. Chủ trung tâm chấm và phản hồi bài bằng giọng nói được, nên `/admin` được phép dùng micro.
10. **Khảo sát học viên:** chủ trung tâm tạo biểu mẫu, đặt quy tắc tự gửi, gửi tay và xem kết quả. Server lấy mã trung tâm từ phiên đăng nhập, bỏ qua mọi mã trung tâm do trình duyệt gửi; chủ trung tâm không tạo được biểu mẫu hay quy tắc dùng chung. Có nút sao chép biểu mẫu cũ của nền tảng về trung tâm. Trang khảo sát ở `/platform` giữ tạm cho các trung tâm cũ chưa gộp, và không còn thấy trung tâm nào có trong bảng `center`.
11. Giáo viên hiện tại (`teacher`) giữ nhóm "Quản lý" tới khi được gộp, nên học phí và học liệu luôn có người quản.
12. Phát hành R4 với `portal_enabled` tắt; bật cho trung tâm thử trước.

## Verification
- E2E lẻ: chủ trung tâm thử chạy trọn từng nhóm việc, lập lớp, gán hai giáo viên, thêm học viên; giáo viên thử thấy đúng lớp đó.
- Khảo sát: chủ trung tâm A không đọc, gửi hay sửa được biểu mẫu, học viên, kết quả của trung tâm B, kể cả khi gửi kèm mã của B; `class_teacher` bị từ chối.
- Ma trận vai trò × `returnUrl` × `portal_enabled`; không có vòng lặp chuyển hướng.
- Hết phiên ở `/admin/tuition/...`, đăng nhập lại, về đúng trang đó.
- Build có và không có chế độ rebuild đều cho đúng bốn cổng.
- 3 viewport; `pnpm design:compare`.
- Staging: lùi về R3 theo quy trình ngưng thành viên, ghi biên bản.

## Quay lại
Tắt `portal_enabled`: chủ trung tâm dùng lại `/teacher` với đủ quyền `owner`. Về hẳn code cũ thì ngưng thành viên bằng công cụ ở phase 5, chờ hơn 300 giây, rồi deploy. Khi lùi về trước R3, tắt các quy tắc khảo sát dùng chung trước, nếu không học viên của trung tâm mới sẽ nhận khảo sát. Lớp, hóa đơn, học viên tạo trong khu mới nằm ở bảng cũ nên vẫn còn.
