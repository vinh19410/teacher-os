---
phase: 1
title: "Lõi chấm điểm và chuỗi tiến độ"
status: pending
priority: P1
effort: "4h"
dependencies: []
---

# Phase 1: Lõi chấm điểm và chuỗi tiến độ

## Goal
`packages/api` chấm được theo phiên âm và lưu được phán quyết mà vẫn đọc đúng bản cũ.

## Files
- Create: `packages/api/src/lib/shadowing-phonetic.ts`, `packages/api/src/lib/shadowing-phonetic.test.ts`
- Modify: `packages/api/src/lib/shadowing.ts`, `packages/api/src/lib/shadowing.test.ts`

## Tasks

### Task 1.1 — Test đỏ cho bộ chấm mới
- Goal: có bảng trường hợp cố định kèm điểm mong đợi.
- Steps: viết `shadowing-phonetic.test.ts` với hàm tra IPA nhỏ trong test (không đọc tệp 2,8 MB). Trường hợp: đúng hoàn toàn 100; `their`/`there` 100; `a lot`/`alot` cả hai chiều 100; `ship`/`sheep` gần đúng, `vowel`; `think`/`sink` gần đúng, `consonant`; thiếu từ; thừa từ không trừ điểm; `U.S.`/`US`, `it's`/`its`, `9-to-5`/`nine to five` 100; `state-of-the-art` nói đúng 100; `now here`/`nowhere` và `we'll`/`well` không được tính đúng; `thinking`/`think in` ra cùng một lý do mỗi lần; `bit bat`/`bet` tính cho từ bên trái; từ không có phiên âm so chữ; `lookupIpa = null` so chữ toàn câu; 8 đúng + 2 gần đúng = 90 đạt; 7 đúng + 1 gần đúng + 2 thiếu = 75 chưa đạt; chuỗi rỗng = 0.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/lib/shadowing-phonetic.test.ts` thoát khác 0 vì module chưa có.

### Task 1.2 — Bộ chấm
- Goal: Task 1.1 xanh.
- Symbols: `ShadowingIpaLookup`, `splitPhones`, `comparePhones`, `scoreShadowingPhonetic`, `SHADOWING_PASS_SCORE = 80`, `SHADOWING_LEGACY_PASS_SCORE = 75`, `SHADOWING_SIMILAR_DISTANCE = 0.34`.
- Steps: theo mục Chấm điểm trong `plan.md`. Tra phiên âm bằng chữ gốc của từ trước (`Mr.`, `'em`), rồi tới từng phần đã chuẩn hóa.
- Verify: lệnh ở Task 1.1 thoát 0.

### Task 1.3 — Chuỗi tiến độ
- Goal: `k`, `l.w`, `bp` ghi và đọc được; bản cũ không đổi.
- Steps:
  1. `scoreShadowingAttempt` dùng `SHADOWING_LEGACY_PASS_SCORE`.
  2. `commitShadowingAttempt` nhận `verdicts`, đánh dấu `scoring: 2`, tính `legacyPass`. `commitShadowingSelfAssessment` cũng đánh dấu và giữ `legacyPass`.
  3. `shadowingPassScore(progress)` trả 75 hoặc 80; `summarizeShadowingProgress` dùng nó và trả thêm `passScore` (`null` khi trộn hai ngưỡng).
  4. `readShadowingVerdicts(stem, progress, lookupIpa)` trả phán quyết từng từ cho màn hình: bản cũ chấm bằng LCS, bản mới đọc `w`.
  5. Test: chuỗi bản cũ chép nguyên văn vẫn đọc ra như trước; bản mới được một bản sao của parser cũ đọc đúng; bản mới bị code cũ ghi lại vẫn đọc được; 78% cũ rồi 60% mới không thành câu yếu; 78% mới rồi tự đánh giá đạt là câu yếu; chuỗi dài nhất ≤ 500.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/lib` thoát 0 và `pnpm --filter @teacher-os/api check-types` thoát 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
