---
title: "chore(server): enforce request body size limits on lead JSON routes (#864)"
description: "Bổ sung helper đọc JSON giới hạn byte thực trên stream và áp dụng cho toàn bộ 4 route ghi JSON trong apps/server/src/routes/leads.ts."
status: completed
priority: P2
effort: 1h
issue: 864
branch: chore/enforce-leads-body-limit-864
tags: [server, security, leads, chore]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Giới hạn kích thước request body JSON trên các route lead (#864)

## Outcome
Toàn bộ 4 route ghi JSON trong `apps/server/src/routes/leads.ts` (bao gồm `PATCH /api/leads/:id/placement-submission`, `PATCH /api/leads/:id/placement-submission/draft`, `POST /api/leads/:id/placement-submission/suggest-comment`, và `PATCH /api/leads/:id`) từ chối sớm payload vượt giới hạn bằng HTTP `413` (`{ error: "payload too large", code: "PAYLOAD_TOO_LARGE" }`) theo số byte UTF-8 thật trên stream trước khi `JSON.parse()` và trước khi truy vấn DB, đồng thời kiểm `Content-Type: application/json` (`415`) và xoá sạch `c.req.raw.json()` khỏi toàn bộ `apps/server/src/`.

## Advisor Scope Lock (`--advice`)
- **Locked Scope**:
  - Tạo helper streaming byte-capped `apps/server/src/lib/read-json-body.ts` kèm unit test `apps/server/src/lib/read-json-body.test.ts`.
  - Thay cả 4 lệnh `c.req.raw.json()` trong `apps/server/src/routes/leads.ts` bằng `readJsonBody` với 3 mức trần bám sát Zod schema:
    - `LEAD_PATCH_BODY_MAX_BYTES = 16 * 1024` (`PATCH /:id`)
    - `LEAD_COMMENT_SUGGEST_BODY_MAX_BYTES = 64 * 1024` (`POST /:id/placement-submission/suggest-comment`)
    - `LEAD_PLACEMENT_GRADE_BODY_MAX_BYTES = 512 * 1024` (`PATCH /:id/placement-submission/draft` và `PATCH /:id/placement-submission`)
  - Giữ `invalidJsonError: "invalid body"` cho `leads.ts` để bảo toàn hợp đồng `leads.test.ts:344`.
  - Bổ sung integration test 413/415/guard-order cho cả 4 route trong `leads-placement-submission.test.ts`, `placement-submission-draft.test.ts`, `comment-suggestion.test.ts`, và `leads.test.ts`.
- **Explicit Non-Goals**:
  - Không sửa `POST /:id/placement-submission/ai-retry` (không đọc body; test hiện có gửi POST không kèm body).
  - Không sửa `apps/server/src/routes/kernel.ts` (kể cả `/students/:id/placement-submission*` và `readBody` của `kernel.ts` — ghi nhận làm issue/mục follow-up riêng).
  - Không dùng `hono/body-limit` (vì tin `Content-Length` khi không có `Transfer-Encoding`, dễ bị vượt rào bằng header giả/lỗi và không huỷ reader khi tràn).
  - Không tăng `version` trong `package.json` trên PR beta.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Cài đặt readJsonBody và áp dụng giới hạn cho leads.ts (TDD)](phase-01-read-json-body-and-leads-limits.md) | completed |

## Acceptance Criteria
- [x] `rg -n "c\.req\.raw\.json" apps/server/src/` trả về 0 kết quả.
- [x] Unit test `apps/server/src/lib/read-json-body.test.ts` phủ đủ 7 nhóm edge case (`Content-Type` 415, `Content-Length` fast-fail 413 + cancel, spoof/malformed `Content-Length`, chunked stream không `Content-Length`, ranh giới `maxBytes` vs `maxBytes + 1` và UTF-8 đa byte tách qua 2 chunk, body null/rỗng/stream lỗi/JSON hỏng 400, Zod schema lỗi 400).
- [x] Integration test xác minh `PATCH /api/leads/:id/placement-submission` nhận đúng biên `524.288` bytes (`200`), từ chối `524.289` bytes (`413`) qua cả `Content-Length`, stream không `Content-Length`, và `Content-Length` giả mạo mà không đụng DB; `415` khi sai `Content-Type`; giữ thứ tự `401`/`403` trước bước đọc body.
- [x] Integration test xác minh giới hạn `512 KiB` trên `/draft`, `64 KiB` trên `/suggest-comment` (không gọi suggester, không tiêu quota rate-limit), và `16 KiB` trên `PATCH /api/leads/:id` (giữ pass `leads.test.ts:344`).
- [x] `pnpm exec biome check .`, `pnpm check-types`, và toàn bộ 6 file Vitest liên quan pass 100%.

## Ngoài phạm vi
- Chuyển `readBody` của `apps/server/src/routes/kernel.ts` (bao gồm `/api/students/:id/placement-submission*`) sang `readJsonBody` có giới hạn byte — ghi nhận làm follow-up riêng để tránh đụng file `kernel.ts` 6.686 dòng và tương tác `requireRouteScope`.

## Validation Log
- `ak plan validate plans/261228-2210-864-leads-body-limit` → `[OK] plans/261228-2210-864-leads-body-limit is a valid plan directory`.
- Đối chiếu source trực tiếp trong worktree `chore/enforce-leads-body-limit-864` (đã fast-forward `origin/develop` `3180bcd1`): xác nhận đúng 4 lệnh `c.req.raw.json()` tại `apps/server/src/routes/leads.ts` (`:245`, `:366`, `:434`, `:478`), `leads.test.ts:344` đòi `{ error: "invalid body" }` cho JSON hỏng, toàn bộ caller web và test đều gửi `Content-Type: application/json`.

## Red Team Review
- Reviewer độc lập (read-only, 4 góc nhìn Assumptions / Failure / Scope / Security): **0 Critical, 0 High, 2 Medium, 1 Low**.
  - **Medium #1**: Ghi rõ trong Task 1.2 dùng `decoder.decode(value, { stream: true })` trong vòng lặp và `text += decoder.decode()` sau `done === true` để flush ký tự UTF-8 đa byte tách chunk → đã cập nhật `phase-01`.
  - **Medium #2**: Ghi rõ `.trim()` + `.toLowerCase()` cho `Content-Type` trước `;`, `.trim()` cho `Content-Length` trước `/^\d+$/`, và đặt `const reader = bodyStream.getReader()` trước khối `try / finally { reader.releaseLock(); }` → đã cập nhật `phase-01`.
  - **Low #1**: `Content-Length` đa giá trị (`"10, 999999"`) không khớp `/^\d+$/` và tự fallback xuống đếm byte thực trên stream — an toàn, giữ nguyên thiết kế.
