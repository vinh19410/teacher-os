---
title: "Fix backup link below opening email CTA button to /student/classes"
description: "Sửa link backup bên dưới nút Mở cổng học viên trong xem trước email khai giảng (ConfirmOpeningModal) sang <origin>/student/classes (fallback https://lms.msmy.io.vn/student/classes) và harden kiểm tra URL tuyệt đối trong classOpeningConfirmedEvents."
status: completed
priority: P1
effort: "1h"
tags: [bugfix, email, opening, web, server]
created: 2026-11-28
---

# Fix backup link below opening email CTA button to /student/classes

## Overview

Khắc phục lỗi link backup hiển thị `/classes` ngay bên dưới nút `Mở cổng học viên` trong khung *Xem trước Email HTML* của modal `Chốt khai giảng` (`apps/web/src/components/modals/confirm-opening-modal.tsx:349` đang hardcode `portalUrl: "/classes"`), đồng thời bổ sung lớp bảo vệ URL tuyệt đối (`http(s)://`, không credentials/query/hash/whitespace/control chars/path traversal) tại `classOpeningConfirmedEvents` (`apps/server/src/lib/notifications/templates.ts:413-417`).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `apps/web/src/components/modals/confirm-opening-modal.tsx`: export `DEFAULT_OPENING_PREVIEW_PORTAL_URL = "https://lms.msmy.io.vn/student/classes"` và `resolveOpeningPreviewPortalUrl(rawOrigin?: string): string` (suy dẫn `${parsed.origin}/student/classes` từ `window.location.origin` khi hợp lệ, fallback `DEFAULT_OPENING_PREVIEW_PORTAL_URL`), truyền vào `renderClassOpeningEmail`.
  2. `apps/server/src/lib/notifications/templates.ts`: thêm helper cục bộ `resolveClassOpeningPortalUrl(studentOrigin?: string): string | undefined` cho `classOpeningConfirmedEvents`.
  3. Bổ sung unit tests tại `apps/web/src/components/modals/confirm-opening-modal.test.tsx` và `apps/server/src/lib/notifications/templates.test.ts`.
  4. Chụp ảnh POT 3 viewport (1440×900, 768×1024, 375×812; light/dark) vào `plans/reports/` và kiểm chứng trực quan, đồng bộ với GitHub issue + ship `--both` (`develop` → `main` cherry-pick sạch).
- **Explicit Non-Goals:**
  - Không sửa `isSafeEmailUrl` hoặc `renderEmailPrimaryCta` trong `packages/api/src/email-html.ts` hay `packages/api/src/class-opening-email.ts`.
  - Không tách URL nút CTA và URL link backup thành 2 địa chỉ khác nhau.
  - Không sửa infra, deploy workflows, các email khác, hoặc chạy full E2E ở local.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Sửa `ConfirmOpeningModal` để link CTA + backup hiển thị đúng `<origin>/student/classes` (prod: `https://lms.msmy.io.vn/student/classes`) | P1 |
| 2 | Harden `classOpeningConfirmedEvents` chỉ nhận `studentOrigin` `http(s)://` tuyệt đối sạch, giữ tương thích test legacy | P1 |
| 3 | Bổ sung unit test TDD, chạy đủ `pnpm check` / `pnpm check-types` / `pnpm test` / `pnpm build`, kiểm chứng POT 3 viewport Light/Dark và ship `--both` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Pending |

## Success Criteria

- [ ] `ConfirmOpeningModal` preview không còn `href="/classes"` hay `>/classes</a>`; trên prod origin hiển thị `https://lms.msmy.io.vn/student/classes` (và fallback về URL này khi origin không hợp lệ).
- [ ] `classOpeningConfirmedEvents` sinh `https://lms.msmy.io.vn/student/classes` cho unified `studentOrigin`, giữ test legacy (`https://student.teacheros.example///` → `https://student.teacheros.example/classes`), và bỏ CTA khi `studentOrigin` chứa relative path/credentials/query/hash/whitespace/control chars/path traversal.
- [ ] Toàn bộ local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`) xanh; POT 3 viewport Light/Dark (cộng check overflow `320px`) rõ nét và không còn bare `/classes`.

## Red Team Review

### Session — 2026-11-28
**Reviewers:** Security Adversary + Assumption Destroyer (2 fresh-context `code-reviewer` subagents)
**Findings:** 8 deduplicated (4 High, 4 Medium) — 6 accepted/adapted into Phase 1, 2 partially scoped:

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `.trim()` trước `hasControlChars` làm sót `\n`/`\r`/`\t` cuối chuỗi ở test `"https://lms.msmy.io.vn\n"` | High | Accept | Phase 1 (Task 1.1, 1.3, 1.4) |
| 2 | Component test tự tham chiếu `resolveOpeningPreviewPortalUrl()` và không verify fallback trên `ConfirmOpeningModal` | High | Accept | Phase 1 (Task 1.1, 1.3) |
| 3 | Task 1.5 POT lẫn URL localhost với URL prod, thiếu cách cuộn iframe `sandbox=""` và `colorScheme: "dark"` | High | Accept | Phase 1 (Task 1.5) |
| 4 | `plan.md` nhắc `ship --both` và `<issue>-*.png` nhưng chưa liên kết issue | High | Accept (tạo issue ở Step 2 `ak-vibe` trước khi code và cập nhật tên file POT theo issue thật) | Phase 1 (Task 1.5) & Workflow |
| 5 | `resolveClassOpeningPortalUrl` thiếu chặn `?`/`#` trần, `\`, `..`, và path lạ (`/teacher`, `/admin`) | Medium | Accept (giữ `normalizedPath` là `""` hoặc `"/student"`, chặn `\`, `?`, `#`, `..`) | Phase 1 (Task 1.2, 1.4) |
| 6 | `resolveOpeningPreviewPortalUrl` chưa chặn path/query/hash trên `rawOrigin` và lưu ý standalone `:8001` dev | Medium | Accept (reject `?`, `#`, `\`, path khác `/` trong `rawOrigin`) | Phase 1 (Task 1.1, 1.3) |
| 7 | Task 1.5 chỉ chạy 3 workspace thay vì `pnpm test` đầy đủ | Medium | Accept (đổi thành `pnpm test` và `pnpm build`) | Phase 1 (Task 1.5) |
| 8 | Sibling builders (`buildInvoiceEmailUrls`, `sessionLinkReminderEvent`) giữ nguyên ngoài scope | Medium | Reject (out-of-scope theo Advisor Scope Lock) | Non-Goals |

## Validation Log

### Session — 2026-11-28 (Auto-verified against codebase)
- `packages/api/src/email-html.ts:14-20,37-56,104-117,179-183` (`hasControlChars`, `isSafeEmailUrl`, `renderEmailPrimaryCta`, dark mode `@media (prefers-color-scheme: dark)`) — VERIFIED
- `apps/web/src/components/modals/confirm-opening-modal.tsx:335-363,812-817` (`portalUrl: "/classes"`, `sandbox=""`) — VERIFIED
- `apps/web/src/components/modals/confirm-opening-modal.test.tsx:1,143-146,188-198` (`jsdom`, `vi.unstubAllGlobals()`, default origin `http://localhost:3000`) — VERIFIED
- `apps/server/src/lib/notifications/templates.ts:122-135,398-448,693-700` (`buildInvoiceEmailUrls`, `classOpeningConfirmedEvents`, `sessionLinkReminderEvent`) — VERIFIED
- `apps/server/src/index.ts:30-38,134-138` (`appendPathPrefix` gắn `/student` cho `studentOrigin`) — VERIFIED
- `package.json:24-31` (`pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm build`) — VERIFIED
- **Consistency Sweep:** Plan, Phase 1, TDD verification commands, and Non-Goals are consistent (`Failed: 0`).

<!-- slug: fix-opening-email-backup-link -->
