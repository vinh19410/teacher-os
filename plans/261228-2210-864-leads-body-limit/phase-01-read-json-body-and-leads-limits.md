# Phase 1: Cài đặt `readJsonBody` và áp dụng giới hạn cho `leads.ts` (TDD)

## Goal
Xây dựng helper đọc JSON giới hạn byte thực trên stream (`apps/server/src/lib/read-json-body.ts`) và thay thế toàn bộ 4 lệnh `c.req.raw.json()` trong `apps/server/src/routes/leads.ts`, có đầy đủ unit test và integration test theo quy trình TDD (Red → Green).

## Files to Create or Modify
- Tạo mới: `apps/server/src/lib/read-json-body.ts`
- Tạo mới: `apps/server/src/lib/read-json-body.test.ts`
- Chỉnh sửa: `apps/server/src/routes/leads.ts`
- Chỉnh sửa: `apps/server/src/routes/leads-placement-submission.test.ts`
- Chỉnh sửa: `apps/server/src/routes/placement-submission-draft.test.ts`
- Chỉnh sửa: `apps/server/src/routes/comment-suggestion.test.ts`
- Chỉnh sửa: `apps/server/src/routes/leads.test.ts`

## Tasks & Steps

### Task 1.1 — Viết unit test (TDD Red) cho `readJsonBody`
- **Goal**: Định nghĩa toàn bộ hợp đồng hành vi và 7 nhóm edge case cho `readJsonBody` trước khi viết implementation.
- **Target files and symbols**: `apps/server/src/lib/read-json-body.test.ts` (test `readJsonBody`).
- **Steps**:
  1. Dựng test app `new Hono()` gọi `readJsonBody(c, schema, options)`.
  2. Viết test cho 7 nhóm: `Content-Type` 415 (`application/json`, `APPLICATION/JSON`, `application/json; charset=utf-8` pass; thiếu/`text/plain`/`application/jsonish` → 415); `Content-Length` fast-fail 413 (`maxBytes + 1`, `"9".repeat(400)`) kèm spy `cancel()`/`pull()`; spoof/malformed `Content-Length` (`"10"`, `"abc"`, `"-1"`, `"10.5"`) với stream vượt trần → 413 + `cancel()`; chunked stream không `Content-Length` → 413 + `cancel()`; đúng biên `maxBytes` (200) vs `maxBytes + 1` (413) + UTF-8 đa byte (`"ệ"` tách qua 2 chunk); `body === null` / rỗng / stream lỗi / JSON hỏng → 400 theo `invalidJsonError`; sai Zod schema → 400 `"invalid body"`.
- **Success criteria**: File test được tạo và thất bại do chưa có module `read-json-body.ts`.
- **Verify**: `pnpm --filter server exec vitest run src/lib/read-json-body.test.ts` thoát mã khác 0 do thiếu `./read-json-body` (pass ở pha Red là thất bại).

### Task 1.2 — Cài đặt `readJsonBody` (TDD Green)
- **Goal**: Triển khai `readJsonBody` đọc 1 lượt trên stream, đếm byte UTF-8 thật, huỷ reader khi tràn.
- **Target files and symbols**: `apps/server/src/lib/read-json-body.ts` (`ReadJsonBodyOptions`, `readJsonBody`).
- **Steps**:
  1. Kiểm media type thuần trước `;` (`split(";", 1)[0]?.trim().toLowerCase()`) phải bằng `"application/json"` → sai trả `415 { error: "content-type must be application/json" }`.
  2. Fast-fail nếu `Content-Length` sau `.trim()` khớp `/^\d+$/` và `Number(raw) > maxBytes` → `await c.req.raw.body?.cancel().catch(() => undefined)` và trả `413 { error: "payload too large", code: "PAYLOAD_TOO_LARGE" }`.
  3. Nếu `!c.req.raw.body` → trả `400 { error: invalidJsonError }`.
  4. Lấy `const reader = bodyStream.getReader()` trước `try / catch / finally { reader.releaseLock(); }`, dùng `new TextDecoder("utf-8")`; trong vòng lặp cộng `value.byteLength`, nếu `> maxBytes` thì `await reader.cancel().catch(() => undefined)` và trả `413` trước khi decode/parse; ngược lại gọi `text += decoder.decode(value, { stream: true })`; sau `done === true` gọi `text += decoder.decode()` để flush byte đệm cuối.
  5. `JSON.parse(text)` lỗi → `400 { error: invalidJsonError }`; `schema.safeParse(raw)` lỗi → `400 { error: "invalid body" }`.
- **Success criteria**: Toàn bộ unit test trong `read-json-body.test.ts` pass.
- **Verify**: `pnpm --filter server exec vitest run src/lib/read-json-body.test.ts` thoát mã 0 và tất cả test pass.

### Task 1.3 — Viết integration test (TDD Red) cho 4 route ghi JSON của `leads.ts`
- **Goal**: Chứng minh cả 4 route hiện chưa chặn 413/415 trước khi sửa `leads.ts`.
- **Target files and symbols**:
  - `apps/server/src/routes/leads-placement-submission.test.ts` (`PATCH /api/leads/:id/placement-submission`)
  - `apps/server/src/routes/placement-submission-draft.test.ts` (`PATCH /api/leads/:id/placement-submission/draft`)
  - `apps/server/src/routes/comment-suggestion.test.ts` (`POST /api/leads/:id/placement-submission/suggest-comment`)
  - `apps/server/src/routes/leads.test.ts` (`PATCH /api/leads/:id`)
- **Steps**:
  1. Thêm test 524.288 bytes (200), 524.289 bytes (413 qua `Content-Length`, chunked stream, spoof `Content-Length: 10`), xác minh DB không đổi, 415 sai `Content-Type`, và thứ tự 401/403 trước đọc body trong `leads-placement-submission.test.ts`.
  2. Thêm test > 512 KiB (413, DB draft không đổi) và 415 trong `placement-submission-draft.test.ts`.
  3. Thêm test > 64 KiB (413, suggester không bị gọi, không tiêu quota rate-limit) trong `comment-suggestion.test.ts`.
  4. Thêm test > 16 KiB (413, DB lead không đổi) và 415 trong `leads.test.ts`, giữ nguyên test JSON hỏng trả `"invalid body"`.
- **Success criteria**: Các test mới đỏ trước khi sửa `leads.ts`.
- **Verify**: `pnpm --filter server exec vitest run src/routes/leads.test.ts src/routes/leads-placement-submission.test.ts src/routes/placement-submission-draft.test.ts src/routes/comment-suggestion.test.ts` thoát mã khác 0 với assertion lỗi 413/415.

### Task 1.4 — Thay 4 lệnh `c.req.raw.json()` trong `leads.ts` (TDD Green)
- **Goal**: Mọi route ghi JSON trong `leads.ts` đều đi qua `readJsonBody` với trần byte tương ứng, không còn `c.req.raw.json()` trong toàn bộ server.
- **Target files and symbols**: `apps/server/src/routes/leads.ts` (`LEAD_PATCH_BODY_MAX_BYTES`, `LEAD_COMMENT_SUGGEST_BODY_MAX_BYTES`, `LEAD_PLACEMENT_GRADE_BODY_MAX_BYTES`, `leadRoutes`).
- **Steps**:
  1. Export 3 hằng số `16 * 1024`, `64 * 1024`, `512 * 1024` và import `readJsonBody`.
  2. Tạo wrapper nội bộ `readLeadBody(c, schema, maxBytes)` truyền `invalidJsonError: "invalid body"`.
  3. Thay 4 khối `c.req.raw.json()` + `safeParse` ở `PATCH /:id`, `POST /:id/placement-submission/suggest-comment`, `PATCH /:id/placement-submission/draft`, và `PATCH /:id/placement-submission`.
  4. Không chạm `POST /:id/placement-submission/ai-retry`.
- **Success criteria**: 0 lệnh `c.req.raw.json` còn lại; toàn bộ 6 file Vitest, `biome check .` và `check-types` đều xanh.
- **Verify**:
  - `! rg -n "c\.req\.raw\.json" apps/server/src/` thoát mã 0.
  - `pnpm --filter server exec vitest run src/lib/read-json-body.test.ts src/routes/leads.test.ts src/routes/leads-placement-submission.test.ts src/routes/placement-submission-draft.test.ts src/routes/placement-ai-grading.test.ts src/routes/comment-suggestion.test.ts` thoát mã 0.
  - `pnpm exec biome check .` thoát mã 0.
  - `NODE_OPTIONS=--max-old-space-size=6144 pnpm check-types` thoát mã 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
