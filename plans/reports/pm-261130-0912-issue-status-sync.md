# Đối chiếu trạng thái issue — 2026-11-30 (khoảng 09:16 UTC)

Phạm vi: 48 issue đang mở của `vinh19410/teacher-os`, đối chiếu với PR đã merge, nhánh `origin/main` / `origin/develop` và board "Teacher OS" (project 8). Các mục A–D mô tả hiện trạng trước khi đồng bộ; thay đổi đã thực hiện nằm ở mục "Đã thực hiện".

## Đã thực hiện (sau khi chủ repo chọn phương án)

- Đóng 12 issue (nhóm A và #738), mỗi issue có comment nêu PR và gắn `shipped`.
- Gỡ nhãn quy trình cũ khỏi 341 issue đã đóng. Giữ nguyên #960, #969, #981, #1095 vì code mới ở `develop`.
- Board: 12 issue đóng → `Done`; #1091, #1084, #1016 → `Ready to ship`; #634 → `In progress`; #358 → `Backlog`.
- Plan của #1055 và #536 chuyển `completed`, chưa commit. Checkbox chưa xác minh giữ nguyên.
- `Deploy Staging` cho PR #1098 (#1016) đã thành công.

## A. Code đã lên production nhưng issue còn mở (11)

| Issue | PR trên `main` | Nhãn hiện tại | Ghi chú |
|---|---|---|---|
| #1058 | #1062 | ready to ship beta | PR release #1073 ghi "release xong thì đóng"; deploy thành công ở #1074 |
| #1055 | #1063 | ready to ship beta | Comment hoãn stage 2 đã cũ; đã phát hành cùng v0.0.32 |
| #1053 | #1079 | ready to ship beta | v0.0.33 |
| #998 | #1008 | ready to ship beta | |
| #866 | #867, #868 | shipped | |
| #863 | #865 | shipped | |
| #853 | #862 | shipped | |
| #851 | #858 | shipped | |
| #800 | #803 | shipped | |
| #780 | #785 | shipped | |
| #720 | #723 | shipped | |

Nhiều issue trong nhóm còn checkbox chưa tick trong body. Bằng chứng ở đây là PR nằm trên `main` và comment POT, không phải chạy lại từng tiêu chí.

## B. Mới ở `develop` / staging, nên giữ mở (3)

- #1091: PR #1093.
- #1084: PR #1089.
- #1016: PR #1098 merge lúc 09:13 UTC; `Deploy Staging` còn đang chạy khi kiểm tra.

## C. Cần quyết định hoặc kiểm tra thêm (3)

- #738: đổi domain đã chạy (`deploy.yml` dùng `msmy.io.vn`, `api.msmy.io.vn/readyz` trả 200). Các mục thủ công (Google OAuth redirect, redirect rule) chưa xác minh.
- #634: Phase 1 đã lên `main`, body ghi Phase 2 (tách state store) chưa làm. Giữ mở; board đang ghi `Done` là lệch.
- #358: mới có PR #485 gắn issue; trên `main` có dấu hiệu của timer, audio và history, chưa tìm thấy theo tên cho flag câu, feedback, streak (chỉ grep tên, chưa kết luận). Plan còn 80 checkbox mở. Board đang ghi `Done` là lệch.

## D. Còn lại (31)

Không tìm thấy PR đóng issue qua tiêu đề, tên nhánh hoặc từ khoá `Closes/Fixes`. Một số có PR nhắc đến số issue; chưa đọc code để xác nhận có được sửa gián tiếp hay không.

## Lệch khác

- Board: 45/48 issue mở nằm ở `Backlog`, gồm cả các issue đã ship; #634 và #358 ở `Done`; #1016 ở `In progress`.
- Issue đã đóng còn nhãn quy trình cũ (`ready to ship beta`, `ready to review`, `in progress`…). Một số issue đóng khi code mới ở `develop` (#1095, #981, #969), nên quy ước đóng issue chưa nhất quán.
- Plan: `261128-0840-teacher-remove-student-from-class` vẫn `in-progress` dù #1055 đã lên production; `261101-0916-536-…` vẫn `in-progress` dù #536 đã đóng.

## Câu hỏi còn mở

- Đóng issue khi nào: sau khi lên `main`, hay ngay khi merge `develop`?
