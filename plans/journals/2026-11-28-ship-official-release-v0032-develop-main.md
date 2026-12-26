---
title: Ship official release v0.0.32 (develop → main)
date: 2026-11-28
summary: "Chuẩn bị bản phát hành 0.0.32: SePay chuẩn thay Bank Hub, gỡ mềm học viên, redesign email; sửa lỗi đếm đôi giao dịch trước khi release"
---

# Ship official release v0.0.32 (develop → main)

**Ngày**: 2026-11-28 14:07 (Europe/London)
**Mức độ**: High (có 2 migration D1 forward-only và một lỗi đếm đôi tiền học phí tìm thấy ngay trước release)
**Thành phần**: release `develop` → `main`, `apps/server/src/lib/payments`
**Trạng thái**: Đang làm (dừng chờ người dùng backup D1 production)

## Phạm vi

Promote `develop` lên `main`, bump 0.0.31 → 0.0.32. Các thay đổi lần đầu lên production:

- #1052: SePay chuẩn thay Bank Hub (migration `0100`).
- #1055/#1063: giáo viên gỡ mềm học viên đang học khỏi lớp (migration `0101`).
- #1058: redesign template email hoá đơn và nhắc học phí.
- #1059: sửa thẻ hoá đơn học phí (contrast, tiêu đề QR, nháy khi polling, link thông báo).

#1048, #1051, #1054 đã lên `main` từ trước qua cherry-pick. CHANGELOG được ghi bù cho #1048, #1051, #1052, #1055, #1058.

## Quá trình

- Gộp `origin/main` vào `develop` (`ad64e2a3`). Bốn conflict đều do các lần cherry-pick trước. Cả bốn được giải theo phía `develop`. Git tự merge ra một import trùng trong `apps/server/src/lib/notifications/templates.ts`, đã xoá. Cây sau merge giống hệt `develop` trước merge (`7a4fc5b3`), nên merge này không đổi nội dung mã.
- Gate trên cây đã merge, trước khi sửa lỗi: `pnpm exec biome check .` exit 0, `pnpm check-types` 14/14, `pnpm test` 13/13 task turbo, build 7/7.
- Review bằng context mới: 0 Critical, 1 High, 2 Medium, vài Low.

### High: webhook và reconciliation có thể đếm một giao dịch hai lần

Dedupe giao dịch là SELECT rồi mới INSERT. Nếu webhook SePay và nút `Đối soát` (bấm tay) cùng xử lý một giao dịch chuyển khoản, cả hai có thể cùng SELECT thấy chưa có bản ghi, rồi cùng INSERT. Kết quả là một khoản tiền được ghi hai lần vào hoá đơn học phí. Lỗi này nằm trong code tiền của phụ huynh và đã qua mọi gate xanh. Không test nào bắt được, chỉ review mới thấy.

Người dùng chọn sửa trước release và không thêm migration (release đã có hai migration). Cách đã từ chối: unique index ở tầng DB. Lý do: cần migration thứ ba.

Cách sửa trong `ingest-transaction.ts`: ngay sau INSERT, cùng một `db.batch`, chạy một lệnh DELETE xoá dòng vừa chèn nếu đã có giao dịch khớp từ trước. Lệnh này chạy trước bước tính lại hoá đơn. Test mới `apps/server/src/lib/payments/ingest-transaction.test.ts` fail 3/3 trước khi sửa. Sau khi sửa, test payments đạt 44 pass + 1 expected fail.

**Rủi ro còn lại:** nếu webhook và API v2 trả cùng một giao dịch với field định dạng khác nhau, dedupe sẽ không khớp và vẫn có thể đếm đôi. Unit test không chứng minh được điều này. Phải kiểm bằng một giao dịch thật sau deploy.

### #329 H2: hai lệnh gán thủ công đồng thời

`docs-manager` chỉ ra #329 yêu cầu sửa lỗi tiền trước khi bật SePay, trong khi production đã có secret. H2 còn trong code: lệnh UPDATE gán giao dịch chỉ lọc theo `id`. Người dùng chọn sửa trong bản này. UPDATE giờ chỉ nhận dòng còn `unmatched` của đúng tổ chức; test đồng thời fail trước khi sửa (`[200, 200]`), pass sau khi sửa.

Trong lúc chuẩn bị, #1066 được đưa vào `develop` (#1071) và `main` (#1072); cả hai đã được gộp lại vào `develop` (`7695d821`, `456baa9c`).

### Medium: thiếu prefix `TKP` thì bị bỏ qua không báo

Khi tổ chức cấu hình mã VA theo nội dung, giao dịch có mã `MSMY` hợp lệ nhưng thiếu prefix `TKP` bị bỏ qua và không vào hàng đợi chưa khớp. Người dùng chọn giữ hành vi hiện tại. Đã mở issue #1067 để theo dõi. Issue này ghi thêm hai trường hợp: `Đối soát` quét số tài khoản cũ có thể ghi giao dịch của tổ chức khác, và nội dung chuyển khoản bị dính liền chữ.

## Bài học

- Gate xanh không chứng minh code tiền đúng khi có chạy đồng thời. Với mọi luồng ghi tiền có hai nguồn vào (webhook + reconcile), phải có test mô phỏng hai lần ingest cùng một giao dịch trước khi merge.
- SELECT-then-INSERT không phải dedupe. Lần sau thiết kế bảng giao dịch, đặt unique key ngay ở migration đầu tiên để khỏi phải vá bằng DELETE bù.
- Cherry-pick từ `develop` sang `main` gây conflict ở lần merge ngược sau đó. Sau khi giải conflict, luôn diff cây kết quả với `develop` trước merge.

## Việc tiếp theo

Lúc viết, các việc sau **chưa làm**:

1. Chạy lại gate sau khi sửa (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, build) và chạy E2E local.
2. Tạo PR `develop` → `main`.
3. **Dừng trước khi merge**: người dùng phải backup D1 production, vì `0100` và `0101` là migration forward-only, không rollback được.
4. Merge và deploy production.
5. Sau deploy: thực hiện một giao dịch chuyển khoản SePay thật. Kiểm tra hoá đơn chỉ ghi nhận một lần và rủi ro lệch định dạng giữa webhook và API v2 không xảy ra.
6. Theo dõi #1067.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
