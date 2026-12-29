---
title: "fix(server): make ciphertext tampering deterministic in credentials-crypto.test.ts (#1405)"
description: "Loại bỏ flake xác suất 1/256 khi tamper ciphertext trong credentials-crypto.test.ts bằng cách lật ký tự đầu tiên parts[2][0] kèm guard destructuring."
status: completed
priority: P1
effort: "15m"
tags: ["bugfix", "server", "tests", "zoom"]
created: 2026-12-29
---

# Plan: Fix deterministic ciphertext tampering (#1405)

## Overview

Fix flake xác suất `1/256` (~0,39%) tại `apps/server/src/lib/zoom/credentials-crypto.test.ts:33-36` (`"thất bại fail-closed khi sai master key hoặc ciphertext bị chỉnh sửa"`). Plaintext `"secret-xyz-1234"` (15B) + AES-256-GCM tag (16B) = 31B (`31 % 3 === 1`), nên sau khi `toBase64Url` bỏ `==`, 2 ký tự cuối chỉ mang `byte[30]` (8 bit dữ liệu + 4 bit zero-padding). Khi `byte[30] === 0x00`, thay 2 ký tự cuối bằng `"AA"` là no-op.

- **Issue:** https://github.com/vinh19410/teacher-os/issues/1405
- **Branch:** `fix/1405-deterministic-ciphertext-tamper` (base: `origin/develop` @ `e2ef8f541205f0bebcb03a8f4ee496742c73d6a5`)
- **Mode / Route:** `beta` (`develop`, `Refs #1405`) / `bugfix` (`/ak-fix --auto --advice`)
- **Advisor Scope Lock (Kongming Checkpoint 1 — GO):**
  - **Locked Scope:** Chỉ sửa `apps/server/src/lib/zoom/credentials-crypto.test.ts` (dòng 32–36) + plan/journal của workflow.
  - **Explicit Non-Goals:** Không sửa `apps/server/src/lib/zoom/credentials-crypto.ts`; không sửa `apps/server/src/lib/api-ctx-cookie.test.ts` (dòng 341 có rủi ro tiềm ẩn 1/16 nếu đổi fixture, hiện cố định không flake — chỉ ghi chú follow-up); không chạm `CHANGELOG.md` (nhúng vào `/teacher/changelog` và làm mất Turbo cache của `apps/web`); không bump version `package.json`; không chạy full E2E ở local.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Thay tamper ciphertext sang lật ký tự đầu `ct[0]` (`A↔B`) kèm guard destructuring và `expect(tamperedCt).not.toBe(ct)` | P1 |
| 2 | Chứng minh xác định (0/2000 no-op) và pass toàn bộ server tests, `check-types`, `biome check` | P1 |
| 3 | Ship PR beta vào `develop`, xác nhận CI + `Deploy Staging` xanh và đăng POT lên `#1405` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Completed |

## Success Criteria

- [x] `apps/server/src/lib/zoom/credentials-crypto.test.ts` kiểm tra định dạng 3 phần, không dùng non-null assertion `!`, lật `ct[0]` (`A↔B`), assert `expect(tamperedCt).not.toBe(ct)`, và kỳ vọng `decryptZoomSecret` reject `ZoomIntegrationError`.
- [x] Bằng chứng tái hiện đỏ (10/2000 no-op với code cũ) và kiểm chứng xanh (0/2000 no-op, 2000/2000 reject với code mới).
- [x] `pnpm --filter server exec vitest run src/lib/zoom/credentials-crypto.test.ts` (4/4), Zoom regression suite (6/6 files, 140/140), `pnpm check-types` (15/15), và `pnpm exec biome check .` (0 errors) đều exit 0; full 271-file `test-server` (hủy local ở 161/271, 3406/3582 passed, 0 failed) do CI & `Deploy Staging` gate.
- [ ] PR beta vào `develop` dùng `Refs #1405`, đạt chuẩn `pr-body-contract.cjs`, merge và `CI` + `Deploy Staging` xanh; POT đã đăng lên `#1405`.

## TDD Verification Matrix

| Check | Command | Pass Condition |
|-------|---------|----------------|
| Red proof (đã chạy trên code gốc) | `(cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '...')` loop 2000 lần với `${ct.slice(0, -2)}AA` | Đã tái hiện `oldBugNoOpHits: 10` (lần đầu iter 214, giải mã thành công `'secret-xyz-1234'`) |
| Target test (Green) | `pnpm --filter server exec vitest run src/lib/zoom/credentials-crypto.test.ts` | Exit 0, `1 passed (1)`, `4 passed (4)` |
| Deterministic stress (Green) | `(cd apps/server && ../../packages/db/node_modules/.bin/tsx -e '...')` loop 2000 lần với `ct[0]` flip | Exit 0, `noOp: 0`, `rejected: 2000` (mọi lỗi là `ZoomIntegrationError` khớp `/khóa mã hóa không khớp/`) |
| Server regression | `pnpm --filter server exec vitest run src/lib/zoom/ src/routes/admin-zoom.test.ts src/routes/zoom-meeting.test.ts src/routes/student-zoom-join.test.ts` (full 271-file `test-server` chạy trên CI & `Deploy Staging`) | Exit 0, 0 failures |
| Typecheck & Lint | `pnpm check-types && pnpm exec biome check .` | Exit 0, 0 errors |

_Ghi chú: Goal 3 (ship PR beta vào `develop`, theo dõi `CI` + `Deploy Staging`, và đăng POT lên `#1405`) do giai đoạn `/ak-ship beta` + `/ak-review-pr` thực hiện sau khi Phase 1 hoàn tất._

<!-- slug: 1405-deterministic-ciphertext-tamper -->
