# 2026-12-28 — Giới hạn kích thước body JSON trên API lead và chấm bài placement (#864)

## Ngữ cảnh
Issue #864 (tách từ review #863) chỉ ra `PATCH /api/leads/:id/placement-submission` gọi `c.req.raw.json()` trực tiếp mà chưa có giới hạn kích thước request body để từ chối sớm bằng HTTP 413 trước khi parse JSON.

## Thay đổi chính
- Bổ sung helper `readJsonBody` tại `apps/server/src/lib/read-json-body.ts` kiểm `Content-Type: application/json` (`415`), fast-fail `Content-Length` hợp lệ vượt trần (`413`), và đọc 1 lượt trên `ReadableStream` đếm byte UTF-8 thật (huỷ stream ngay khi vượt ngưỡng, chống spoof/malformed `Content-Length` và chunked transfer không có `Content-Length`).
- Thay toàn bộ 4 lệnh `c.req.raw.json()` trong `apps/server/src/routes/leads.ts` bằng `readLeadBody` (`invalidJsonError: "invalid body"` giữ tương thích `leads.test.ts:344`):
  - `PATCH /:id`: `16 KiB`
  - `POST /:id/placement-submission/suggest-comment`: `64 KiB`
  - `PATCH /:id/placement-submission/draft` & `PATCH /:id/placement-submission`: `512 KiB`
- Xoá sạch `c.req.raw.json()` khỏi toàn bộ `apps/server/src/` (0 kết quả `rg`), giữ nguyên `POST /:id/placement-submission/ai-retry` và giữ `kernel.ts` ngoài phạm vi (ghi nhận follow-up riêng).

## Kiểm chứng
- 6/6 file Vitest (91/91 test) pass, gồm `read-json-body.test.ts` (7/7) và 5 file route test.
- `pnpm exec biome check .` (0 lỗi) và `pnpm check-types` (15/15 workspace) pass.
- `code-reviewer` độc lập: Approve (0 Critical / 0 Important / 2 Minor).
