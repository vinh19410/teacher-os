---
title: "Thông báo giáo viên khi học viên nộp bài & Cloudflare Email Service"
description: "Thêm thông báo in-app (chuông topbar tương tác) + email ở teacher mode khi học viên nộp bài, đồng thời tích hợp Cloudflare Email Service (send_email binding) theo cơ chế hybrid cho verified addresses và MAILER_IMPL=cloudflare."
status: in-progress
priority: P1
effort: "L"
tags: [notifications, cloudflare-email, teacher-mode, vibe]
created: 2026-12-07
---

# Thông báo giáo viên khi học viên nộp bài & Cloudflare Email Service

## Overview

Triển khai đồng thời hai năng lực cho hệ thống Teacher OS:
1. **Thông báo teacher mode khi học viên nộp bài:** Tạo bảng `teacher_notification` tách biệt (migration `0121`), phát sự kiện in-app + email (không PII, idempotent, fail-open) từ 3 luồng nộp bài (`POST /api/student/attempts/:attemptId/submit`, `POST /api/student/placement-test/submissions`, `POST /public/placement-test/submissions`; loại trừ `mode=practice` và `demo-student:*`), phục vụ API `/api/teacher-notifications` có RBAC parity, và nâng cấp chuông topbar giáo viên (`TopbarActions` + `NotifPanel`) thành hộp thư tương tác có polling, badge số chưa đọc, đánh dấu đã đọc khi click và "Đánh dấu tất cả đã đọc".
2. **Tích hợp Cloudflare Email Service:** Bổ sung `createCloudflareEmailMailer` và `createHybridMailer` trong `@teacher-os/auth`, gắn conditional binding `EMAIL: Cloudflare.Email.SendEmail("EMAIL")` trong `packages/infra/alchemy.run.ts` (fail-open khi chưa đặt `CLOUDFLARE_EMAIL_FROM` và `MAILER_IMPL !== "cloudflare"`), và hỗ trợ định tuyến lai ưu tiên Cloudflare Email Service cho các địa chỉ nằm trong `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` (như email giáo viên) trong khi email học viên/auth tiếp tục dùng `resend` hoặc `log`.

## Architecture / Flow

```mermaid
flowchart LR
    Sub["Student / Public Submit"] --> DB["INSERT teacher_notification (ON CONFLICT DO NOTHING)"]
    DB -->|new row| Mail["resolveMailer + Sequential Non-PII Email"]
    Mail -->|to in VERIFIED_ADDRESSES| CF["Cloudflare send_email binding"]
    Mail -->|other recipients| Primary["Resend / Log Mailer"]
    CF -->|error & primary=resend| Primary
    Bell["Teacher Topbar Bell (15s poll)"] --> API["/api/teacher-notifications (RBAC filter)"]
    API --> DB
```

## Advisor Scope Lock

- **Locked Scope:**
  - Bảng `teacher_notification` + migration `0121` + cập nhật `/readyz` tests.
  - `createCloudflareEmailMailer` + `createHybridMailer` + `resolveServerMailer` + conditional `EMAIL` binding + deploy workflow env vars + runbook.
  - Service `notifyTeacherSubmission` + `/api/teacher-notifications` (`GET /`, `POST /:id/read`, `POST /read-all`) + 3 trigger nộp bài.
  - Nâng cấp `TopbarActions` + `NotifPanel` + repo hooks + kernel test harness + targeted E2E spec.
- **Explicit Non-Goals:**
  - KHÔNG sửa bảng `notif`, `loadSnapshot()` (`/api/kernel`), `holidays.ts`, `notification_record`, `/notifications`, hoặc `lead-notify.ts`.
  - KHÔNG thông báo cho `mode === "practice"`, `demo-student:*`, hoặc gọi thông báo lần 2 ở `PUT .../speaking-media` / `PUT .../speaking`.
  - KHÔNG tạo join table per-user read state, WebSocket/SSE realtime, hoặc UI cấu hình email trong app.
  - KHÔNG chạy full E2E ở local.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Bảng `teacher_notification` và migration `0121` pass `/readyz` schema/column probe | P1 |
| 2 | Cloudflare Email Service (`send_email`) + hybrid mailer + conditional infra wiring | P1 |
| 3 | Backend teacher notifications + 3 trigger nộp bài idempotent, fail-open, đúng RBAC | P1 |
| 4 | Chuông topbar teacher mode tương tác với badge unread, polling 15s, navigate & mark-read | P1 |
| 5 | Gates xanh (`check`, `check-types`, `test`, `build`), spec E2E lẻ, POT, ship beta → stable | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Database Schema & Migration](./phase-01-db-migration.md) | Pending |
| 2 | [Phase 2: Cloudflare Email Service, Hybrid Mailer & Infra](./phase-02-cloudflare-email-and-infra.md) | Pending |
| 3 | [Phase 3: Backend Teacher Notifications & Submission Triggers](./phase-03-teacher-notifications-backend.md) | Pending |
| 4 | [Phase 4: Teacher Mode Interactive Bell UI](./phase-04-teacher-notifications-ui.md) | Pending |
| 5 | [Phase 5: Verification, Targeted E2E, Review & Dual-Stage Ship](./phase-05-verification-and-ship.md) | Pending |

- **Success Criteria:**
- [ ] `teacher_notification` schema & migration `0121_teacher_notification.sql` khớp `/readyz` probe và test migration pass.
- [ ] `createCloudflareEmailMailer` dùng `X-Idempotency-Key` (không dùng `Idempotency-Key`), sanitize toàn bộ header (`subject`, `to`, `replyTo`, `from.name`, `X-Idempotency-Key`), xử lý đúng `from` string vs `{ email, name }`, ném lỗi với địa chỉ ngoài allowlist khi allowlist khác rỗng.
- [ ] `createHybridMailer` định tuyến verified addresses qua Cloudflare; khi `primary=resend` tự fallback kèm log đã redact không PII/token nếu Cloudflare lỗi; khi `primary=log` không fallback sang `log`.
- [ ] `resolveCloudflareEmailConfig` và `resolveServerMailer` chuẩn hóa `MAILER_IMPL=""` về `"log"` và validate định dạng `CLOUDFLARE_EMAIL_FROM` ngay lúc deploy; `packages/infra/alchemy.run.ts` chỉ gắn `EMAIL: Cloudflare.Email.SendEmail("EMAIL")` khi `CLOUDFLARE_EMAIL_FROM` không rỗng hoặc `MAILER_IMPL=cloudflare`; `deploy-staging.yml` và `deploy.yml` truyền `CLOUDFLARE_EMAIL_FROM` và `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES`.
- [ ] Cả 3 điểm nộp bài (bài tập lớp, bộ đề tự học, placement logged-in & public) phát đúng 1 thông báo in-app + email không PII (subject an toàn, tên được sanitize, pacing 550ms và `idempotencyKey` tách theo từng người nhận), idempotent, fail-open; `practice` và `demo-student:*` không phát thông báo.
- [ ] RBAC parity: `ta`/`class_teacher` không thấy `public_placement_submitted`, và `ta` không thấy `student_placement_submitted` trong `GET /`, `unread` không đếm chúng, `POST /:id/read` trả `404`, `POST /read-all` không đánh dấu read các dòng đó; email chỉ gửi thành viên `user.role` không phải `student`/`admin`.
- [ ] Chuông topbar teacher mode hiển thị badge unread chuẩn (không sáng từ legacy `data.notifs`), click item đánh dấu đã đọc (nếu chưa đọc) + đóng popover + mở đúng route đích + invalidate cache liên quan, xử lý `Escape` phân tầng (`preventDefault()` + trả focus), hỗ trợ "Đánh dấu tất cả đã đọc".
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`, và spec E2E lẻ `teacher-submission-notifications.spec.ts` pass; POT đăng trên GitHub Issue; beta và stable CI xanh.

## Red Team Review

### Session — 2026-12-07
**Findings:** 22 raw across 3 lenses → 13 deduplicated (2 Critical, 8 High, 3 Medium) — 12 accepted/scoped, 1 partially rejected (không thêm honeypot bắt buộc lên `POST /public/placement-test/submissions` để không phá contract `apps/profile` & test cũ; không lọc `user.emailVerified = true` vì phá `AUTH_ASSUME_EMAIL_VERIFIED` ở staging và test fixtures).

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Shared `getMailer()` conflict (`MAILER_IMPL=log` + hybrid vs `MAILER_IMPL=cloudflare`) | Critical | Accept (clarify in runbook) | Phase 2 |
| 2 | Public placement `lead.name` control chars / URL injection in email subject | Critical | Accept (sanitize name + static email subject, no breaking schema change) | Phase 3 |
| 3 | Existing `student-placement-test.test.ts` & `placement-ai-grading.test.ts` assert `sentEmails` length 1 | Critical | Accept | Phase 3 |
| 4 | `ta` RBAC asymmetry on `student_placement_submitted` (403 on target panel + org-wide read_at) | High | Accept | Phase 3 |
| 5 | Multi-recipient email loop shares `idempotencyKey` (Resend 409) & lacks 550ms pacing (Resend 429) | High | Accept | Phase 3 |
| 6 | `createCloudflareEmailMailer` header sanitization & `createHybridMailer` PII/token redaction | High | Accept | Phase 2 |
| 7 | Query org recipients missing `user.role` guard (`student`/`admin` excluded; keep `emailVerified` flexible) | High | Accept (partial) | Phase 3 |
| 8 | `student.ts` submit trigger missing post-`db.batch` self-heal branch, `hasGradableTask` hybrid status, `title`/`className` query | High | Accept | Phase 3 |
| 9 | `MAILER_IMPL=""` in GitHub Actions breaks strict enum check & deploy-time `CLOUDFLARE_EMAIL_FROM` validation | High | Accept | Phase 2 |
| 10 | `app-shell.test.tsx` URL-blind `fetchSpy` breaks on `/api/teacher-notifications` | High | Accept | Phase 4 |
| 11 | `recordingMailer` in `apps/e2e/src/boot.ts` discards `text`/`html` for notification emails | High | Accept | Phase 5 |
| 12 | `public_placement_submitted` hardcoded `/leads?status=new` misses merged `contacted` leads | Medium | Accept | Phase 3 |
| 13 | Layered `Escape` (`preventDefault` + focus return), already-read click, mutation 401 `reauth()`, `staleTime: Infinity` invalidation, & `public-leads.ts` `resolveMailer` | Medium | Accept | Phase 2, Phase 4 |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-db-migration.md`, `phase-02-cloudflare-email-and-infra.md`, `phase-03-teacher-notifications-backend.md`, `phase-04-teacher-notifications-ui.md`, `phase-05-verification-and-ship.md`
- Decision deltas checked: 13
- Reconciled stale references: Updated `plan.md` and phases 2–5 inline (`<!-- Updated: Red Team Review -->`).
- Unresolved contradictions: 0

<!-- slug: teacher-submission-notifications -->
