---
phase: 1
title: "Phase 1: Fix deterministic ciphertext tamper & verify"
status: completed
priority: P1
effort: "15m"
dependencies: []
---

# Phase 1: Fix deterministic ciphertext tamper & verify

## Goal

Loại bỏ hoàn toàn flake xác suất `1/256` trong case tamper ciphertext của `apps/server/src/lib/zoom/credentials-crypto.test.ts` bằng cách lật ký tự đầu tiên `ct[0]` (`A↔B`) kèm guard destructuring 3 phần và assertion `expect(tamperedCt).not.toBe(ct)`.

## Files to Create / Modify

- Modify: `apps/server/src/lib/zoom/credentials-crypto.test.ts` (dòng 32–36)
- Do NOT modify: `apps/server/src/lib/zoom/credentials-crypto.ts`, `apps/server/src/lib/api-ctx-cookie.test.ts`, `CHANGELOG.md`, `package.json`.

## Tasks & Steps

### Task 1.1 — Reproduce flake on unmodified code (TDD red evidence)
- **Goal:** Xác nhận nguyên nhân gốc `1/256` bằng bằng chứng thực nghiệm trước khi sửa.
- **Target files and symbols:** `apps/server/src/lib/zoom/credentials-crypto.test.ts` (test `"thất bại fail-closed khi sai master key hoặc ciphertext bị chỉnh sửa"`).
- **Steps:**
  1. Đã chạy loop 2000 lần với `encryptZoomSecret("secret-xyz-1234", key)` và `${ct.slice(0, -2)}AA` trên mã nguồn chưa sửa.
  2. Ghi nhận `oldBugNoOpHits: 10` (kỳ vọng `7.81`), lần đầu tại iter 214 (`ctLen: 42`, `ctTail: 'NoAA'`), `decryptZoomSecret` giải mã thành công `'secret-xyz-1234'`.
- **Success criteria:** Đã tái hiện đúng failure mode mà CI `Deploy Staging` run `52433534688` gặp phải.
- **Verify:** Đã hoàn tất ở pha điều tra (`oldBugNoOpHits: 10 / 2000`, `flipFirstRejectedCount: 2000 / 2000`).

### Task 1.2 — Flip `ct[0]` with explicit 3-part guard in `credentials-crypto.test.ts`
- **Goal:** Mọi lần chạy test đều biến đổi 6 bit dữ liệu thật của `byte[0]` mà giữ nguyên độ dài base64url hợp lệ, khiến lỗi `ZoomIntegrationError` luôn phát sinh từ kiểm tra GCM auth tag.
- **Target files and symbols:** `apps/server/src/lib/zoom/credentials-crypto.test.ts` (dòng 32–36, trong test `"thất bại fail-closed khi sai master key hoặc ciphertext bị chỉnh sửa"`).
- **Steps:**
  1. Thay khối `const parts = encrypted.split(":"); ...` bằng:
     ```ts
     const parts = encrypted.split(":");
     expect(parts).toHaveLength(3);
     const [version, iv, ct] = parts;
     if (!version || !iv || !ct) {
     	throw new Error("Invalid encrypted secret format");
     }
     const tamperedCt = `${ct[0] === "A" ? "B" : "A"}${ct.slice(1)}`;
     expect(tamperedCt).not.toBe(ct);
     await expect(
     	decryptZoomSecret(`${version}:${iv}:${tamperedCt}`, MASTER_KEY),
     ).rejects.toBeInstanceOf(ZoomIntegrationError);
     ```
  2. Không dùng toán tử non-null assertion `!`, không thêm vòng lặp chậm vào test chính, không đụng file nào ngoài danh sách trên.
- **Success criteria:** Diff đúng khối tamper ciphertext tại dòng 32–36, giữ nguyên các case test khác trong file.
- **Verify:** `pnpm --filter server exec vitest run src/lib/zoom/credentials-crypto.test.ts` exits 0 and prints `4 passed (4)`.

### Task 1.3 — Deterministic stress check and repo quality gates
- **Goal:** Chứng minh 0% no-op trên 2000 lần mã hóa thực tế (mọi lần đều reject bằng `ZoomIntegrationError` do kiểm tra GCM auth tag) và không phát sinh hồi quy ở `apps/server`, typecheck, hay Biome.
- **Target files and symbols:** Toàn bộ `apps/server` (read-only checks) và toàn repo cho `check-types` / `biome check`.
- **Steps:**
  1. Chạy stress check 2000 lần từ `apps/server` bằng binary `tsx` có sẵn trong workspace (`../../packages/db/node_modules/.bin/tsx`; kiểm tra `err instanceof ZoomIntegrationError` và message chứa `"khóa mã hóa không khớp"`):
     ```bash
     (cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '
     import { encryptZoomSecret, decryptZoomSecret } from "./src/lib/zoom/credentials-crypto";
     import { ZoomIntegrationError } from "./src/lib/zoom/zoom-client";
     (async () => {
       const key = "test-master-secret-0123456789abcdef0123456789abcdef";
       let rejected = 0, firstA = 0, noOp = 0;
       for (let i = 0; i < 2000; i++) {
         const enc = await encryptZoomSecret("secret-xyz-1234", key);
         const [version, iv, ct] = enc.split(":");
         if (!version || !iv || !ct) throw new Error("bad format");
         if (ct[0] === "A") firstA++;
         const tamperedCt = `${ct[0] === "A" ? "B" : "A"}${ct.slice(1)}`;
         if (tamperedCt === ct) noOp++;
         try {
           await decryptZoomSecret(`${version}:${iv}:${tamperedCt}`, key);
         } catch (err) {
           if (err instanceof ZoomIntegrationError && err.message.includes("khóa mã hóa không khớp")) {
             rejected++;
           } else {
             throw err;
           }
         }
       }
       console.log({ total: 2000, noOp, firstA, rejected });
       if (noOp !== 0 || rejected !== 2000) process.exit(1);
     })();
     ')
     ```
  2. Chạy `pnpm --filter server exec vitest run src/lib/zoom/ src/routes/admin-zoom.test.ts src/routes/zoom-meeting.test.ts src/routes/student-zoom-join.test.ts` (full 271-file `pnpm --filter server test` đã bị người dùng hủy giữa chừng ở 161/271 files — 3406/3582 passed, 0 failed — để tránh chạy lâu ở local; CI và `Deploy Staging` sẽ verify full suite).
  3. Chạy `pnpm check-types` và `pnpm exec biome check .`.
- **Success criteria:** Tất cả các lệnh trả về exit code `0`, `noOp: 0`, `rejected: 2000`, 0 lint/type error.
- **Verify:**
  - `(cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '...')` (khối lệnh ở bước 1) exits 0 and prints `noOp: 0`, `rejected: 2000`.
  - `pnpm --filter server exec vitest run src/lib/zoom/ src/routes/admin-zoom.test.ts src/routes/zoom-meeting.test.ts src/routes/student-zoom-join.test.ts` exits 0 with 0 failed tests.
  - `pnpm check-types` exits 0.
  - `pnpm exec biome check .` exits 0.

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

## Verification

- [x] `pnpm --filter server exec vitest run src/lib/zoom/credentials-crypto.test.ts`
- [x] `(cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '...')` 2000-iteration check (`noOp: 0`, `rejected: 2000`, `ZoomIntegrationError` / `"khóa mã hóa không khớp"`)
- [x] `pnpm --filter server exec vitest run src/lib/zoom/ src/routes/admin-zoom.test.ts src/routes/zoom-meeting.test.ts src/routes/student-zoom-join.test.ts`
- [x] `pnpm check-types`
- [x] `pnpm exec biome check .`
