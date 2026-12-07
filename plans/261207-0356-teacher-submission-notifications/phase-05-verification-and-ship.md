---
title: "Phase 5: Verification, Targeted E2E, Review & Dual-Stage Ship"
status: todo
---

# Phase 5: Verification, Targeted E2E, Review & Dual-Stage Ship

## Goal

Kiểm chứng toàn repo (`biome`, `check-types`, `test`, `build`), chạy spec E2E lẻ + chụp ảnh 3 viewport (1440×900, 768×1024, 375×812), chạy `/ak-code-review --pending --advice` + checkpoints `kongming`, đăng POT lên GitHub Issue, và ship đủ 2 chặng (`--both --advice`: beta → `develop` green → stable → `main` green).

## Files to Create or Modify

- Modify: `apps/e2e/src/boot.ts`
- Modify: `apps/e2e/specs/helpers.ts`
- Create: `apps/e2e/specs/teacher-submission-notifications.spec.ts`
- Create (POT screenshots): `plans/reports/<issue>-teacher-notif-1440.png`, `plans/reports/<issue>-teacher-notif-768.png`, `plans/reports/<issue>-teacher-notif-375.png` <!-- Updated: Red Team Review -->

## Requirements

- [x] Tuyệt đối KHÔNG chạy full E2E ở local (chỉ chạy spec lẻ với port override `8100/8101/8103/8104/8105`).
- [x] Mọi gate local (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`) đều phải pass sau lần sửa cuối cùng.
- [ ] Đăng comment POT đầy đủ trên GitHub Issue với permalink theo commit SHA cho ảnh chụp 3 viewport.
- [ ] Thực hiện đầy đủ checkpoint `--advice` của `kongming` sau implementation, sau code review, và post-PR gate cho cả Beta PR lẫn Stable PR.

## Tasks & Steps

### Task 5.1 — Targeted E2E Spec & 3-Viewport Screenshots

- **Goal:** Viết và chạy 1 spec E2E lẻ kiểm chứng end-to-end luồng học viên nộp bài → giáo viên thấy badge/panel → bấm vào chuyển trang chấm + đọc xong mất badge + `.mail-log.jsonl` có email không PII, kèm ảnh chụp 3 viewport.
- **Target files and symbols:**
  - `apps/e2e/specs/teacher-submission-notifications.spec.ts`
- **Steps:**
  1. Cập nhật `apps/e2e/src/boot.ts` (`recordingMailer`) và `apps/e2e/specs/helpers.ts` (`VerificationEmailEntry`) để ghi thêm `text` (và giữ nguyên `url`/`kind` cho các spec auth hiện có) khi gửi email thông báo ngoài luồng verify/reset.
  2. Tạo `apps/e2e/specs/teacher-submission-notifications.spec.ts` tái sử dụng helpers từ `apps/e2e/specs/helpers.ts` (signUpViaApi, seed lớp + giao bài tập + gán học viên, học viên nộp bài, giáo viên mở `/teacher/dashboard`, kiểm badge `1`, mở panel, chụp screenshot 1440×900 / 768×1024 / 375×812 vào `plans/reports/`, kiểm `Escape`, click item tới `/teacher/grading/:attemptId`, kiểm badge biến mất, kiểm `.mail-log.jsonl` có `text` chứa link đúng và không rò PII).
  3. Chạy spec lẻ với port override:
     `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e teacher-submission-notifications.spec.ts`. <!-- Updated: Red Team Review -->
- **Success criteria:** Spec E2E lẻ pass 100% và sinh đủ 3 ảnh chụp không trống.
- **Verify:** Lệnh `pnpm --filter e2e e2e teacher-submission-notifications.spec.ts` với port override exits 0.

### Task 5.2 — Full Local Gates, Code Review & Advisory Checkpoints

- **Goal:** Chạy đầy đủ local gates, local code review, xử lý mọi finding Critical/Important, và hoàn tất checkpoint `kongming`.
- **Target files and symbols:** Toàn bộ các file đã sửa trong nhánh hiện tại.
- **Steps:**
  1. Chạy `pnpm check && pnpm exec biome check . && pnpm check-types && pnpm test && pnpm build`.
  2. Chạy `/ak-code-review --pending --advice` và sửa mọi finding Critical/Important, sau đó chạy lại toàn bộ gates bước 1.
  3. Gửi tổng hợp kết quả implementation + review + test cho `kongming` xác nhận Go/No-Go trước khi ship.
- **Success criteria:** Không còn Critical/Important finding và toàn bộ 4 gate local đều exit 0 sau lần sửa cuối.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test && pnpm build` exits 0.

### Task 5.3 — Beta Ship (`develop`), POT & Stable Ship (`main`)

- **Goal:** Ship Beta PR vào `develop`, review/fix/merge/chờ CI staging xanh, đăng POT comment trên Issue, rồi ship Stable PR vào `main` và chờ CI/deploy production xanh.
- **Target files and symbols:** GitHub Issue, Beta PR, Stable PR, `ak plan`.
- **Steps:**
  1. Chạy `/ak-ship beta --advice` để commit (bao gồm ảnh POT trong `plans/reports/`), push, và mở Beta PR nhắm `develop`.
  2. Chạy `/ak-review-pr <beta-pr> --fix --reply --advice`, chạy mandatory `kongming` post-PR review gate (comment lên Beta PR & Issue).
  3. Đăng **POT comment** lên GitHub Issue (nhúng ảnh 3 viewport bằng permalink SHA, kèm output các gate và spec E2E lẻ) rồi kiểm tra lại bằng `gh issue view <N> --comments`.
  4. Gắn label `ready to ship beta` (gỡ `in progress`), merge Beta PR vào `develop`, và theo dõi workflow `Deploy Staging` tới khi terminal green (nếu lỗi deterministic trong repo, lặp tối đa 3 lần fix loop).
  5. Kiểm tra `git log origin/main..origin/develop`: nếu có commit ngoài issue này, STOP và hỏi người dùng qua `ask_question`. Nếu sạch, mở Stable PR (`develop` → `main` hoặc `/ak-ship official --advice`), chạy `/ak-review-pr <stable-pr> --fix --reply --advice`, chạy `kongming` post-PR review gate, gắn `ready to ship stable` + gỡ `ready to ship beta`, merge vào `main`, theo dõi `Deploy Production` (`quality` + `e2e` + `deploy`) tới xanh, và chạy `ak plan close`.
- **Success criteria:** Cả Beta (`develop`) lẫn Stable (`main`) đều merge sạch và CI/deploy green; GitHub Issue có đầy đủ POT và assessment.
- **Verify:** `gh run list --branch main --limit 3` và `gh run list --branch develop --limit 3` cho thấy workflow deploy mới nhất của commit merge đều `completed / success`.

## Todo

- [x] Viết và chạy spec E2E lẻ `teacher-submission-notifications.spec.ts` + chụp 3 viewport
- [x] Chạy `pnpm check`, `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`
- [x] Chạy `/ak-code-review --pending --advice` + checkpoint `kongming`
- [ ] Ship Beta PR (`develop`), review, đăng POT lên Issue, merge và chờ `Deploy Staging` green
- [ ] Kiểm tra `origin/main..origin/develop`, ship Stable PR (`main`), review, merge và chờ `Deploy Production` green

## Verification

```bash
E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e teacher-submission-notifications.spec.ts
pnpm exec biome check . && pnpm check-types && pnpm test && pnpm build
```

## Success Criteria

Mọi gate local và CI trên cả `develop` lẫn `main` đều xanh; Issue có đủ POT và báo cáo hoàn tất đúng chuẩn `ak-vibe`.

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
