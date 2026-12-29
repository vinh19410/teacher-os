---
date: 2026-12-29
issue: 1405
branch: fix/1405-deterministic-ciphertext-tamper
type: bugfix
---

# Journal: Deterministic Ciphertext Tampering in `credentials-crypto.test.ts` (#1405)

## Bối cảnh & Nguyên nhân gốc

- `Deploy Staging` run `52433534688` (commit `e2ef8f54`, attempt 1) gặp flake ở test `apps/server/src/lib/zoom/credentials-crypto.test.ts:33-36` (`"thất bại fail-closed khi sai master key hoặc ciphertext bị chỉnh sửa"`): `AssertionError: promise resolved "'secret-xyz-1234'" instead of rejecting`.
- Plaintext `"secret-xyz-1234"` (15 bytes) + AES-256-GCM tag (16 bytes) = **31 bytes** (`31 % 3 === 1`). `toBase64Url` bỏ padding `==`, nên 2 ký tự cuối của `parts[2]` chỉ mang `byte[30]` + 4 bit zero-padding.
- Khi `byte[30] === 0x00` (xác suất `1/256 ≈ 0,39%`), `parts[2]` kết thúc bằng `"AA"`, biến `${parts[2]?.slice(0, -2) ?? ""}AA` thành no-op.
- Tái hiện thực nghiệm (2000 vòng trên code gốc): `oldBugNoOpHits: 10` (kỳ vọng `7,81`), lần đầu tại iter 214 (`ctLen: 42`, `ctTail: 'NoAA'`, giải mã lại đúng `'secret-xyz-1234'`).

## Giải pháp & Quyết định kỹ thuật

- Chỉ sửa `apps/server/src/lib/zoom/credentials-crypto.test.ts:32-42`:
  - `expect(parts).toHaveLength(3)` + guard tường minh `if (!version || !iv || !ct)` (không dùng non-null assertion `!`).
  - Lật ký tự đầu tiên `ct[0]` (`"A"` → `"B"`, khác `"A"` → `"A"`): luôn đảo bit `0x04` của `byte[0]`, không đụng bit padding ở mọi độ dài ciphertext ≥ 1 byte, giữ nguyên độ dài 42 và alphabet base64url hợp lệ nên luôn fail ở kiểm tra GCM auth tag.
  - Assert `expect(tamperedCt).not.toBe(ct)` và kỳ vọng reject `ZoomIntegrationError` (giữ convention của file ở dòng 28–30 và 38–40).
- **Non-goals đã khóa:** không sửa `credentials-crypto.ts`, không gộp `api-ctx-cookie.test.ts:341` (dữ liệu cố định không flake hiện tại; có rủi ro tiềm ẩn `1/16` nếu fixture đổi làm `sigB64` kết thúc bằng `"A"`, ghi nhận làm follow-up), không chạm `CHANGELOG.md` (nhúng vào `/teacher/changelog` và làm vỡ Turbo cache của `apps/web`), không bump `package.json`.

## Kiểm chứng local

- `pnpm --filter server exec vitest run src/lib/zoom/credentials-crypto.test.ts`: **1/1 file, 4/4 passed (478ms)**.
- Stress check 2000 vòng (`(cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '...')`): **`{ total: 2000, noOp: 0, firstA: 26, rejected: 2000 }`** (tất cả đều ném `ZoomIntegrationError` khớp `"khóa mã hóa không khớp"`).
- `pnpm --filter server exec vitest run src/lib/zoom/ src/routes/admin-zoom.test.ts src/routes/zoom-meeting.test.ts src/routes/student-zoom-join.test.ts`: **6/6 files, 140/140 passed (15.57s)**.
- `pnpm exec biome check .`: **Checked 3579 files in 3s, 0 errors**.
- `pnpm check-types`: **Tasks: 15 successful, 15 total**.
- Full 271-file `pnpm --filter server test` đã bị hủy ở local tại 161/271 files (3406/3582 passed, 0 failed); GitHub Actions `CI` và uncached `Deploy Staging` đảm nhận kiểm chứng full suite trên Node 24.

## Review & Rủi ro

- Red-team plan review: `PASS` (phát hiện `tsx` không có trong `apps/server`, chuyển sang `../../packages/db/node_modules/.bin/tsx`).
- Local code review (`code-reviewer`): `Critical: 0 / Important: 0 / Minor: 1 / Informational: 2`.
- Merge risk (`code-reviewer` scorer): `Rating: low` (5/5 tiêu chí `clear`).
