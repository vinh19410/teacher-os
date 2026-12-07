---
title: "Phase 2: Cloudflare Email Service, Hybrid Mailer & Infra"
status: todo
---

# Phase 2: Cloudflare Email Service, Hybrid Mailer & Infra

## Goal

Cung cấp adapter gửi email qua Cloudflare Email Service (`send_email` binding), cơ chế hybrid routing theo danh sách địa chỉ đã verify (`CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES`), hỗ trợ `MAILER_IMPL=cloudflare`, nối vào `apps/server/src/index.ts`, và cấu hình infra/CI fail-open trong `packages/infra` + `.github/workflows`.

## Files to Create or Modify

- Modify: `packages/auth/src/mail/mailer.ts`
- Modify: `packages/auth/src/mail/mail.test.ts`
- Create: `apps/server/src/lib/mail-factory.ts`
- Create: `apps/server/src/lib/mail-factory.test.ts`
- Modify: `apps/server/src/index.ts`
- Modify: `apps/server/src/routes/public-leads.ts`
- Modify: `packages/infra/src/topology.ts`
- Modify: `packages/infra/src/topology.test.ts`
- Modify: `packages/infra/alchemy.run.ts`
- Modify: `packages/infra/.env.example`
- Modify: `.github/workflows/deploy-staging.yml`
- Modify: `.github/workflows/deploy.yml`
- Modify: `scripts/topology-drift.test.mjs`
- Modify: `docs/production-release-runbook.md`

## Requirements

- [x] Cloudflare `send_email` payload dùng `"X-Idempotency-Key"` (không dùng `"Idempotency-Key"`), `from` chỉ truyền `{ email, name }` khi `name` khác rỗng, `replyTo` là plain string đã sanitize, và mọi trường header (`subject`, `to`, `replyTo`, `from.name`, `X-Idempotency-Key`) đều đi qua `sanitizeHeaderValue`.
- [x] `createCloudflareEmailMailer` ném lỗi tường minh nếu `verifiedAddresses` khác rỗng và `to` không nằm trong danh sách.
- [x] `createHybridMailer` chỉ fallback sang `primary` (kèm `console.error` đã redact Bearer/`re_*`/token và không log `input.to`) khi `fallbackOnCloudflareError === true` (tức `primary` là provider thật như `resend`, KHÔNG fallback khi `primary` là `log`).
- [x] `resolveCloudflareEmailConfig` và `resolveServerMailer` chuẩn hóa `MAILER_IMPL=""` / whitespace về `"log"` và validate định dạng `CLOUDFLARE_EMAIL_FROM` ngay lúc deploy.
- [x] `packages/infra/alchemy.run.ts` gắn `EMAIL: Cloudflare.Email.SendEmail("EMAIL")` CHỈ khi `CLOUDFLARE_EMAIL_FROM` khác rỗng hoặc `MAILER_IMPL === "cloudflare"`.
- [x] `apps/server/src/routes/public-leads.ts` dùng `resolveMailer(deps)` thay vì đọc trực tiếp `deps.mailer` để không ném 500 khi mailer cấu hình lỗi. <!-- Updated: Red Team Review -->

## Tasks & Steps

### Task 2.1 — Cloudflare Email Mailer & Hybrid Mailer (`@teacher-os/auth`)

- **Goal:** Hiện thực `createCloudflareEmailMailer` và `createHybridMailer` với đầy đủ unit tests TDD.
- **Target files and symbols:**
  - `packages/auth/src/mail/mail.test.ts`
  - `packages/auth/src/mail/mailer.ts` (`CloudflareEmailAddress`, `CloudflareSendEmailMessage`, `CloudflareSendEmailBinding`, `parseEmailAddressList`, `parseCloudflareFrom`, `createCloudflareEmailMailer`, `createHybridMailer`)
- **Steps:**
  1. Thêm unit tests trong `packages/auth/src/mail/mail.test.ts` cho:
     - `parseEmailAddressList`: tách dấu phẩy, trim, lowercase, dedupe, bỏ mục rỗng.
     - `parseCloudflareFrom`: `"Cô Mỹ" <notify@msmy.io.vn>` → `{ email: "notify@msmy.io.vn", name: "Cô Mỹ" }`; `notify@msmy.io.vn` không `fromName` → `"notify@msmy.io.vn"`; `fromName` ghi đè tên nhúng và strip `\r\n\0`; ném lỗi khi `from` rỗng/thiếu `@`.
     - `createCloudflareEmailMailer`: gửi qua `binding.send(...)`, sanitize toàn bộ `subject`/`to`/`replyTo`/`from.name`/`X-Idempotency-Key`, map `idempotencyKey` thành `headers: { "X-Idempotency-Key": ... }` (không có `Idempotency-Key`), truyền `replyTo`, cho phép mọi `to` khi `verifiedAddresses` rỗng, ném lỗi khi `verifiedAddresses` khác rỗng và `to` không khớp, wrap lỗi `binding.send()` rõ ràng.
     - `createHybridMailer`: địa chỉ trong `verifiedAddresses` (không phân biệt hoa/thường) đi qua `cloudflare`; địa chỉ ngoài đi qua `primary`; khi `fallbackOnCloudflareError: true` và `cloudflare` lỗi → gọi `primary` + log `console.error` đã redact `Bearer`/`re_*` và không chứa `input.to`; khi `fallbackOnCloudflareError: false` và `cloudflare` lỗi → ném lỗi, KHÔNG gọi `primary`.
  2. Chạy `pnpm --filter @teacher-os/auth test` (xác nhận Red).
  3. Cài đặt các symbol trên trong `packages/auth/src/mail/mailer.ts` (bổ sung `sanitizeMailError` dùng chung cho `createHybridMailer`). <!-- Updated: Red Team Review -->
- **Success criteria:** Tất cả test mới và cũ trong `mail.test.ts` pass.
- **Verify:** `pnpm --filter @teacher-os/auth test` exits 0 and prints `mail.test.ts` passing.

### Task 2.2 — Server Mail Factory & Entrypoint (`apps/server`)

- **Goal:** Tách pure helper `resolveServerMailer` kiểm tra cấu hình mailer (`log`, `resend`, `cloudflare`, hybrid) và nối vào `apps/server/src/index.ts`.
- **Target files and symbols:**
  - `apps/server/src/lib/mail-factory.ts` (`resolveServerMailer`, `ServerMailConfig`)
  - `apps/server/src/lib/mail-factory.test.ts`
  - `apps/server/src/index.ts` (`getMailer`)
  - `apps/server/src/routes/public-leads.ts` (`notifyNewLead` callsite)
- **Steps:**
  1. Viết `apps/server/src/lib/mail-factory.test.ts` bao phủ:
     - `MAILER_IMPL=""` / whitespace / `"log"` chuẩn hóa về `"log"`.
     - `MAILER_IMPL=resend` thiếu `RESEND_API_KEY` → throw.
     - `MAILER_IMPL=cloudflare` thiếu `emailBinding` hoặc `cloudflareEmailFrom` → throw (không fallback sang `MAIL_FROM`).
     - `MAILER_IMPL=cloudflare` đầy đủ → trả về Cloudflare mailer, không in cảnh báo LOG-ONLY.
     - `MAILER_IMPL=resend` + đủ `emailBinding`, `cloudflareEmailFrom`, `cloudflareVerifiedAddresses` → hybrid mailer với `fallbackOnCloudflareError=true`.
     - `MAILER_IMPL=log` + đủ `emailBinding`, `cloudflareEmailFrom`, `cloudflareVerifiedAddresses` → hybrid mailer với `fallbackOnCloudflareError=false` (khi Cloudflare lỗi thì reject, không fallback sang `log`).
     - `MAILER_IMPL=log` (hoặc `""`) không đủ cấu hình Cloudflare → `createLogMailer()` + log cảnh báo LOG-ONLY.
  2. Chạy `pnpm --filter server test src/lib/mail-factory.test.ts` (Red).
  3. Tạo `apps/server/src/lib/mail-factory.ts` cài đặt `resolveServerMailer`.
  4. Cập nhật `getMailer()` trong `apps/server/src/index.ts` để gọi `resolveServerMailer(...)` và cập nhật `apps/server/src/routes/public-leads.ts` dùng `resolveMailer(deps)` thay vì đọc trực tiếp `deps.mailer`. <!-- Updated: Red Team Review -->
- **Success criteria:** `getMailer()` hỗ trợ cả 3 mode + hybrid routing đúng rule fallback và giữ lazy evaluation.
- **Verify:** `pnpm --filter server test src/lib/mail-factory.test.ts` exits 0.

### Task 2.3 — Infra Alchemy Binding, CI Workflows, Drift Tests & Runbook

- **Goal:** Khai báo helper `resolveCloudflareEmailConfig`, gắn conditional `EMAIL` binding + 2 biến env vào `server` Worker, cập nhật `deploy-staging.yml`, `deploy.yml`, `.env.example`, `topology-drift.test.mjs`, và `docs/production-release-runbook.md`.
- **Target files and symbols:**
  - `packages/infra/src/topology.ts` (`resolveCloudflareEmailConfig`)
  - `packages/infra/src/topology.test.ts`
  - `packages/infra/alchemy.run.ts` (`server.env`)
  - `packages/infra/.env.example`
  - `.github/workflows/deploy-staging.yml`
  - `.github/workflows/deploy.yml`
  - `scripts/topology-drift.test.mjs`
  - `docs/production-release-runbook.md`
- **Steps:**
  1. Thêm unit tests cho `resolveCloudflareEmailConfig` vào `packages/infra/src/topology.test.ts` (rỗng hết kể cả `mailerImpl: ""` → `mailerImpl: "log"`, `attachSendEmailBinding: false`; có `from` hợp lệ → `attachSendEmailBinding: true`; `from` sai định dạng thiếu `@`/domain hoặc ngoặc lệch → throw ngay lúc deploy; `mailerImpl: "cloudflare"` thiếu `from` → throw; `mailerImpl` lạ ngoài `log|resend|cloudflare` → throw; chuẩn hóa `verifiedAddresses` lowercase/comma-separated).
  2. Cài đặt `resolveCloudflareEmailConfig` trong `packages/infra/src/topology.ts` (chuẩn hóa `(mailerImpl ?? "").trim().toLowerCase() || "log"`, kiểm tra cú pháp email trong `from` khi khác rỗng).
  3. Cập nhật `packages/infra/alchemy.run.ts`: đọc `process.env.MAILER_IMPL`, `process.env.CLOUDFLARE_EMAIL_FROM`, `process.env.CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` qua `resolveCloudflareEmailConfig`, giữ `MAILER_IMPL` config trên `server.env`, thêm `...(cloudflareEmail.attachSendEmailBinding ? { EMAIL: Cloudflare.Email.SendEmail("EMAIL") } : {})`, `CLOUDFLARE_EMAIL_FROM`, `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES`.
  4. Cập nhật `.github/workflows/deploy-staging.yml` và `.github/workflows/deploy.yml` để truyền `CLOUDFLARE_EMAIL_FROM: ${{ vars.CLOUDFLARE_EMAIL_FROM }}` và `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES: ${{ vars.CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES }}` trong bước `Deploy to Cloudflare`.
  5. Cập nhật `packages/infra/.env.example` và mục Secret inventory / Email Service trong `docs/production-release-runbook.md` (nhắc rõ staging dùng hybrid `MAILER_IMPL=log` + `CLOUDFLARE_EMAIL_*` để auth smoke `@smoke.teacheros.internal` vẫn đi log mailer, và cảnh báo không đặt `MAILER_IMPL=cloudflare` trên prod khi chưa onboard domain cho tất cả học viên). <!-- Updated: Red Team Review -->
  6. Thêm test vào `scripts/topology-drift.test.mjs` kiểm tra `alchemy.run.ts` và 2 deploy workflow wiring đúng.
- **Success criteria:** Toàn bộ infra tests, typecheck `@teacher-os/infra`, `topology-drift.test.mjs`, và `ci-workflow.test.mjs` pass.
- **Verify:** `pnpm --filter @teacher-os/infra test && pnpm --filter @teacher-os/infra check-types && node --test scripts/topology-drift.test.mjs scripts/ci-workflow.test.mjs` exits 0.

## Todo

- [x] Viết test + cài đặt `createCloudflareEmailMailer` & `createHybridMailer`
- [x] Viết test + cài đặt `resolveServerMailer` và nối `apps/server/src/index.ts`
- [x] Cài đặt `resolveCloudflareEmailConfig`, cập nhật `alchemy.run.ts`, deploy workflows, `.env.example`, `topology-drift.test.mjs`, và runbook

## Verification

```bash
pnpm --filter @teacher-os/auth test
pnpm --filter server test src/lib/mail-factory.test.ts
pnpm --filter @teacher-os/infra test && pnpm --filter @teacher-os/infra check-types
node --test scripts/topology-drift.test.mjs scripts/ci-workflow.test.mjs
```

## Success Criteria

Toàn bộ unit test mailer, mail-factory, infra topology/typecheck và CI drift tests exit 0.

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
