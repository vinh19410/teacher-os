---
title: "fix(server): từ khóa tìm kiếm dài vượt giới hạn 50 byte của mẫu LIKE trên D1"
description: "Đổi các chỗ tìm bằng LIKE theo từ khóa người dùng sang instr, giữ nguyên kết quả với từ khóa ngắn."
status: completed
priority: P2
issue: 1376
effort: 1h
branch: vinh19410/fix-server-long-search-terms-exceed-d1s-50-byte
tags: [server, d1, bug]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Từ khóa tìm kiếm dài vượt giới hạn mẫu LIKE của D1

## Outcome
Từ khóa dài hơn 50 byte trả kết quả bình thường ở mọi chỗ tìm theo từ khóa người dùng. Từ khóa ngắn cho kết quả y như trước.

## Nguyên nhân (đã tái hiện)
D1 đặt `SQLITE_LIMIT_LIKE_PATTERN_LENGTH = 50`. Mã ghép từ khóa vào `%…%` nên mẫu dài hơn 50 byte bị từ chối với `LIKE or GLOB pattern too complex`. Test chạy trên `createD1TestClient()` cho 11 trên 14 ca đỏ, đều vì lỗi này.

| Chỗ tìm | Vào từ đâu | Từ khóa hỏng |
|---|---|---|
| `listAssignmentPrompts`, `listAssignmentTests` (`apps/server/src/lib/assignments/assignment-service.ts`) | công cụ MCP | tiếng Việt và ASCII |
| `listVocabDecks` (`apps/server/src/lib/vocab/vocab-service.ts`) | công cụ MCP | chỉ ASCII; từ khóa có dấu đã lọc bằng JS |
| `GET /api/leads` (`apps/server/src/routes/leads.ts`) | màn khách tiềm năng | tiếng Việt và ASCII |
| `buildNotificationQFilter` (`apps/server/src/lib/notifications/requeue.ts`) | nhật ký thông báo và nút gửi lại hàng loạt | tiếng Việt và ASCII |

## Quyết định
1. Dùng chung một hàm `containsText(cột, từ khóa)` = `instr(lower(cột), lower(từ khóa)) > 0`.
2. Giữ nguyên `toLowerCase()` của JS ở khách tiềm năng, nhật ký và bộ từ vựng, và giữ nguyên các biến thể hoa thường ở đề và bộ đề. `lower()` của SQLite chỉ đổi chữ ASCII, nên bỏ bước JS sẽ đổi kết quả của từ khóa có chữ hoa mang dấu, trái với tiêu chí thứ hai của issue.
3. `lower()` phải bọc cả hai vế. `LIKE` không phân biệt hoa thường ASCII còn `instr` thì có, trong khi biến thể viết hoa vẫn chứa chữ ASCII hoa.
4. Bỏ `coalesce(…, '')`: `instr` trên NULL cho NULL, và các điều kiện này chỉ nối bằng `OR` trong `WHERE`, không bị phủ định.

## Ngoài phạm vi
- Không thêm khả năng tìm không phân biệt hoa thường cho chữ có dấu.
- Không đổi các `LIKE` có mẫu cố định (`demo-student:%`, `libword-%`…): chúng ngắn và không chứa từ khóa người dùng.
- Không sửa các chỗ đã dùng `instr`.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Đổi LIKE sang instr](./phase-01-replace-like.md) | completed |

## Tiêu chí nghiệm thu
- [x] Từ khóa tiếng Việt 60 ký tự và từ khóa ASCII 60 ký tự tìm đúng bản ghi ở cả bốn nơi, trên cơ sở dữ liệu thử có giới hạn như D1; hai route HTTP trả 200.
- [x] Gửi lại hàng loạt với từ khóa dài chọn đúng thông báo.
- [x] Từ khóa ngắn cho kết quả không đổi: các test tìm kiếm sẵn có vẫn xanh, và phép so vị từ cũ với vị từ mới không lệch ca nào.
- [x] Không còn `LIKE` nào nhận từ khóa người dùng trong `apps/server/src`.

## Red Team Review

### Phiên 2026-12-28
Hai reviewer độc lập (giả định, bảo mật) và một lượt tư vấn của kongming: **GO**.

| # | Phát hiện | Mức | Kết luận | Áp dụng |
|---|---|---|---|---|
| 1 | Nhánh gửi lại hàng loạt theo email hiện tại của học viên được viết lại nhưng chưa có test | Medium | Nhận | Task 1.1 |
| 2 | Khách tiềm năng và bộ từ vựng chưa có test từ khóa ngắn với `%`, `_`, `\` và hoa thường | Đề xuất | Nhận | Task 1.1 |
| 3 | Chú thích của `containsText` cần nói rõ cột NULL cho NULL | Đề xuất | Nhận | Task 1.2 |
| 4 | Thêm test khẳng định chữ hoa có dấu không khớp chữ thường | Đề xuất | Bỏ | Đó là hạn chế sẵn có, không nên khóa lại bằng test; phép so ở Task 1.4 đã phủ |

Ký tự NUL trong từ khóa là khác biệt duy nhất: `LIKE` cắt mẫu tại NUL nên khớp sai mọi dòng, `instr` thì đúng. Phép so ở Task 1.4 không dùng NUL.

## Validation Log

### Phiên 2026-12-28
- Đã đối chiếu tên file, hàm và danh sách `LIKE` với mã: 0 sai.
- Không còn câu hỏi nào cần người dùng quyết: phạm vi và cách sửa đã có trong issue.
- Đã rà `plan.md` và phase 1: không mâu thuẫn.
