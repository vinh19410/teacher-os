---
title: "Đơn giản hóa giao diện giáo viên và tách 4 vai trò, có đường quay lại từng đợt"
description: "Giáo viên chỉ còn 5 mục menu; việc quản lý chuyển sang chủ trung tâm; mỗi đợt quay lại được mà không khôi phục cả cơ sở dữ liệu."
status: pending
priority: P1
effort: "XL (7 bản phát hành + gộp từng giáo viên)"
branch: vinh19410/simplify-teacher-mode-ui
tags: [feature, frontend, api, auth, database, infra, critical]
blockedBy: []
blocks: []
created: 2026-12-26
---

# Đơn giản hóa giao diện giáo viên và tách 4 vai trò

## Outcome
Giáo viên mở app là vào được buổi dạy bằng một lần bấm và chỉ thấy 5 mục. Tuyển sinh, học phí, học liệu gốc, mẫu tin, nhật ký, khảo sát học viên, lập lớp và gán người thuộc chủ trung tâm ở `/admin`. Khu nền tảng của super admin ở `/platform`.

Lời khuyên gốc: [reports/selected-advice.md](reports/selected-advice.md). Bản xem trước người dùng đã xác nhận: `plans/reports/advise-261226-0521-simplify-teacher-ui-preview.html`.

## Phases

| # | Phase | Bản phát hành | Trạng thái |
|---|---|---|---|
| 1 | [Mốc quay lại và công tắc giao diện](phase-01-rollback-baseline.md) | R0 | Pending |
| 2 | [Menu 5 mục và trang Hôm nay](phase-02-teacher-menu-and-today.md) | R1 | Pending |
| 3 | [Trang lớp 4 tab và khu Bài tập & chấm bài](phase-03-class-page-and-homework-hub.md) | R1 | Pending |
| 4 | [Quyền theo lớp](phase-04-class-scoped-permissions.md) | R2 | Pending |
| 5 | [Trung tâm, lời mời và khu nền tảng](phase-05-center-invitation-and-platform.md) | R3 | Pending |
| 6 | [Khu chủ trung tâm `/admin`](phase-06-center-admin-portal.md) | R4 | Pending |
| 7 | [Công cụ gộp và diễn tập](phase-07-merge-tool-and-rehearsal.md) | R5 | Pending |
| 8 | [Gộp từng giáo viên](phase-08-merge-teachers.md) | Thao tác dữ liệu | Pending |
| 9 | [Gỡ phần cũ](phase-09-remove-legacy-ui.md) | R6 | Pending |

Chạy lần lượt 1 → 9.

## Quay lại bản chưa sửa

| Khi đang ở | Cách quay lại | Dữ liệu | Deploy? |
|---|---|---|---|
| Sau R1 | Tắt công tắc cho một người hoặc tất cả, tải lại trang | Không mất | Không |
| Sau R2 | Chưa ai có vai trò mới nên không ai bị ảnh hưởng; cần thì deploy lại R1 | Không mất | Tùy |
| Sau R3, R4 | Tắt công tắc khu trung tâm. Về hẳn code cũ: **ngưng thành viên bằng công cụ ở phase 5**, chờ hơn 300 giây, rồi deploy | Không mất; lời mời và phân công nằm yên | Chỉ khi về hẳn code cũ |
| Đang phase 8 | `rollback` đúng giáo viên đó theo sổ | Không mất; dữ liệu mới không gắn lớp được liệt kê để xử lý tay | Không |
| Sau phase 8, muốn về code cũ | **Hoàn tác mọi giáo viên, ngưng thành viên, rồi mới lùi code** | Như trên | Có |
| Sau R6 | Deploy lại bản ngay trước R6 | Không mất, nhưng không còn công tắc | Có |

Deploy lại một bản cũ cũng gỡ mọi tính năng khác đã phát hành sau bản đó. Khi chỉ một bản bị lỗi, ưu tiên `git revert` riêng bản đó.

- **Mốc cấm 1:** còn một `owner` hoặc `class_teacher` thật chưa ngưng thì không deploy bản trước R2. Code cũ trả học viên của cả trung tâm cho mọi thành viên (`apps/server/src/routes/snapshot.ts:318`).
- **Mốc cấm 2:** còn một lô gộp chưa hoàn tác thì không deploy bản trước R5.

## Ràng buộc chung
- Chỉ thêm bảng hoặc index mới. Không `ADD COLUMN`, `DROP` hay sửa bảng cũ ở bất kỳ phase nào.
- Công tắc nằm trong cơ sở dữ liệu, mặc định là giao diện cũ cho giáo viên hiện tại, và chỉ đổi giao diện. Quyền đi theo vai trò và do server chặn.
- Giữ `user.role=admin` là super admin. Chủ trung tâm là `user.role=teacher` + `membership.role=owner`. Giáo viên sau khi gộp là `class_teacher`. Vai trò `teacher` giữ nguyên hành vi cũ tới phase 9.
- Mỗi bản phát hành là PR riêng vào `develop`, chờ xanh, rồi lên `main`. Không giữ nhánh dài. Bản có migration: dừng trước khi vào `main` để người dùng sao lưu D1, và so danh sách migration giữa `develop` và `main`.
- Repo công khai: không ghi email, tên thật, mã trung tâm hay số tài khoản vào plan, issue, log.
- UI theo `DESIGN.md`, kiểm 3 viewport. Không chạy full E2E ở local.

## Acceptance Criteria
- [ ] AC1: Giáo viên thấy đúng 5 mục: Hôm nay, Lịch dạy, Lớp học, Học viên, Bài tập & chấm bài. Nhóm "Quản lý" tạm đã gỡ.
- [ ] AC2: Từ Hôm nay bấm một lần là vào đúng buổi; có Mở Zoom, Điểm danh và việc cần làm.
- [ ] AC3: Trang lớp có 4 tab. Mọi link `?tab=` cũ vẫn mở đúng nội dung.
- [ ] AC4: Tắt công tắc rồi tải lại trang là về giao diện cũ, không cần deploy.
- [ ] AC5: Test chứng minh `class_teacher` bị từ chối với lớp không được gán, dữ liệu học phí và sửa kho gốc. Số route và số ID chưa khai báo phạm vi bằng 0.
- [ ] AC6: Chủ trung tâm làm trọn tuyển sinh, học phí, học liệu gốc, mẫu tin, nhật ký, khảo sát học viên, lập lớp và gán người trong `/admin`. Super admin không còn trang khảo sát.
- [ ] AC7: Mọi giáo viên hiện tại ở một trung tâm. Số lớp, buổi, điểm danh, bài nộp, hóa đơn và tổng tiền khớp trước và sau.
- [ ] AC8: Tạo được trung tâm thứ hai từ đầu đến cuối; test chứng minh hai trung tâm không đọc được dữ liệu của nhau.
- [ ] AC9: Giáo viên thấy nhãn Đã đóng / Chưa đóng, không thấy số tiền ở bất kỳ màn hay API nào; thêm được đề và tài liệu riêng cho lớp mình; gửi được tin từ mẫu.
- [ ] AC10: Mỗi bản phát hành có biên bản diễn tập quay lại trên staging trước khi lên production.

## Quyết định đã chốt (2026-12-26)

| # | Quyết định | Người dùng chọn | Áp dụng |
|---|---|---|---|
| 1 | Tài khoản nhận học phí sau khi gộp | Tài khoản trung tâm. Tiền theo mã QR cũ vẫn được khớp, hai bên tự quyết toán | Phase 7, 8 |
| 2 | Trung tâm đích | Trung tâm mới, còn trống | Phase 7, 8 |
| 3 | MCP của giáo viên đã gộp | Tạm tắt | Phase 4, 7 |
| 4 | Học liệu giáo viên đã soạn | Giữ riêng; chủ trung tâm chọn món đưa vào kho chung | Phase 4, 7 |
| 5 | Khảo sát học viên | Thuộc chủ trung tâm, không thuộc super admin. Đây là khảo sát về trung tâm, không phải về nền tảng | Phase 5–9 |

Ở quyết định 2, bản tư vấn gốc khuyên dùng trung tâm đang nhận đăng ký website; người dùng chọn khác để dễ quay lại.

Giả định, sửa nếu sai: đóng một phần hiện "Chưa đóng"; giáo viên vẫn được sắp xếp, dời, hủy, thêm buổi của lớp mình; tạm dừng lớp, chốt khai giảng và ghi danh thuộc chủ trung tâm; học viên đang học không nhận lời mời làm giáo viên bằng cùng email; giáo viên không xem kết quả khảo sát; trang khảo sát cũ ở `/platform` chỉ còn tạm tới khi gộp xong người cuối, vì trước đó các trung tâm cũ chưa có chủ để quản.

## Ngoài phạm vi
Chấm công, tính lương, nhiều cơ sở, gói cước nền tảng, khách tự đăng ký, tùy biến menu, form website riêng cho từng trung tâm.

## Đánh đổi đã biết
- Người dùng chọn gộp về một trung tâm và tách khu `/admin`, khác khuyến nghị ban đầu (giữ riêng có nút chuyển; một app với menu theo vai trò). Kế hoạch làm đúng lựa chọn này. Cái giá là phase 7–8, phần lớn nhất và rủi ro nhất, cùng một bản build thứ hai.
- Hai giao diện cùng tồn tại tới R6, nên sửa lỗi ở menu, Hôm nay và trang lớp phải kiểm cả hai.
- Việc này mở sớm phần nhiều nhân sự mà `docs/project-roadmap.md` đang hoãn; R3 cập nhật tài liệu đó và `docs/system-architecture.md`.
- Kế hoạch không còn phù hợp nếu kiểm đếm cho thấy nhiều học viên học với nhiều giáo viên, hoặc giáo viên không đồng ý chuyển dòng tiền. Khi đó dừng trước phase 8.

## Red Team Review

### Session — 2026-12-26
Bốn người phản biện độc lập, chỉ đọc source. 35 phát hiện, gộp trùng còn 15; nhận cả 15. Các lỗi mức Critical đã được kiểm lại trong code.

| # | Phát hiện | Mức | Áp dụng |
|---|---|---|---|
| 1 | Đăng ký trước bằng email được mời để chiếm tài khoản chủ trung tâm | Critical | Phase 5 |
| 2 | Runner D1 theo tiền lệ không nguyên tử, test cục bộ vẫn xanh | Critical | Phase 7 |
| 3 | Không có cách ngưng thành viên; đổi vai trò hoặc xóa dòng đều không an toàn | Critical | Phase 5, 6 |
| 4 | `class_teacher` mặc định nhận menu cũ; thiếu giao diện cho nhãn đóng phí và nội dung riêng | Critical | Phase 1, 4 |
| 5 | Đăng nhập không cho chủ trung tâm quay lại `/admin/...` | Critical | Phase 6 |
| 6 | Registry chỉ kiểm path, bỏ lọt ID trong body | High | Phase 4 |
| 7 | Tạo lại Zoom ngắt phòng đang dạy của mọi trung tâm | High | Phase 4 |
| 8 | Thông báo dùng chung cả trung tâm; số tiền lọt qua chuỗi | High | Phase 4 |
| 9 | Khóa ghi và 300 giây chờ đặt sai phía của `apply` | High | Phase 7, 8 |
| 10 | Luồng tiền sót email, đối soát, hàng chờ; phương án tiền xây trước khi người dùng quyết | High | Phase 7 |
| 11 | Hoàn tác để lại tham chiếu chéo tới kho chung; sót ràng buộc trùng theo học viên | High | Phase 7 |
| 12 | Sau khi gộp phải giữ sàn R5, không phải R2 | High | `plan.md`, phase 7 |
| 13 | `assemble-dist` chưa build được một package hai lần; dùng lại `/admin` làm hỏng link cũ | High | Phase 5, 6 |
| 14 | `?session=`, khung 4 tab và menu gọn cần sửa nhiều chỗ hơn đã liệt kê | High | Phase 2, 3 |
| 15 | Hệ thống mời học viên bị làm hai lần; người đã có tài khoản; tác vụ nền và học viên đang làm bài khi `apply` | Medium | Phase 5, 7 |

Chưa xác minh, đã có bước kiểm trong kế hoạch: Alchemy khi deploy lại commit thiếu file migration (phase 1); giới hạn và tính nguyên tử của lô D1 (phase 7); cách better-auth liên kết Google với tài khoản tạo trước (phase 5).

## Validation Log

### Session 1 — 2026-12-26
Năm câu hỏi, đều đã trả lời; kết quả ở mục "Quyết định đã chốt". Bốn câu theo đề xuất. Câu 5 người dùng trả lời khác các phương án đưa ra và đổi phạm vi: chuyển toàn bộ khảo sát sang chủ trung tâm.

Đã kiểm trong code cho câu 5: các bảng khảo sát có sẵn `org_id` nên không cần sửa bảng cũ; API hiện chỉ dành cho super admin và nhận mã trung tâm từ người gọi (`apps/server/src/routes/admin-feedback.ts:452`, `:963`); quy tắc dùng chung tự gửi cho học viên của mọi trung tâm (`apps/server/src/lib/feedback/trigger-engine.ts:181`, `:464`).

Rà lại toàn bộ sau khi áp dụng: `plan.md` và phase 4–9 đã đồng bộ, không còn mâu thuẫn chưa giải quyết.
