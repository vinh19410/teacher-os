---
title: "Ngân hàng mẫu tin nhắn: Gửi học phí, Xin feedback, Gửi bài học daily"
description: "Xây dựng kho mẫu tin nhắn theo tổ chức (CRUD, nhân bản, khôi phục mặc định an toàn, điền biến tự động từ dữ liệu thật và sao chép 1-click), trang /templates trên Sidebar và nút mở nhanh tại Chi tiết hóa đơn, Buổi học của lớp và Chi tiết học viên."
status: completed
priority: P1
branch: vinh19410/feat-template-bank
mode: beta
route: feature
created: 2026-12-05
---

# Plan — Ngân hàng mẫu tin nhắn (Message Template Bank)

## Outcome

Giáo viên và nhân sự trung tâm có một **Ngân hàng mẫu tin nhắn** dùng chung theo tổ chức tại `/templates` ("Mẫu tin nhắn") và 3 điểm mở nhanh ngữ cảnh (Chi tiết hóa đơn, Buổi học của lớp, Chi tiết học viên) để chọn/tạo/sửa mẫu thuộc 3 nhóm cố định (`Gửi học phí`, `Xin feedback`, `Gửi bài học daily`), tự động điền biến `{{...}}` từ dữ liệu thật và sao chép nhanh 1-click gửi qua Zalo/Messenger.

## Advisor Scope Lock (`--advice`)

- **In-scope (locked):**
  1. Schema `message_template` + `message_template_seed` và migration `0119` (đồng bộ `/readyz`).
  2. Shared contracts, 9 mẫu mặc định giọng "Cô Mỹ Dạy Tiếng Anh", catalog biến và pure single-pass renderer trong `packages/api/src/message-template-contracts.ts`.
  3. Sub-router `/api/message-templates` gắn trong `kernelRoutes` (CRUD, duplicate, reset-defaults `missing_only` / `restore_all`) kèm guard RBAC độc lập (`canReadMessageTemplates`, `canWriteMessageTemplates`) và chặn `tuition` ở cả server lẫn client theo `canAccessFinance` (TOS-17).
  4. Route `/templates` trên Sidebar (cuối nhóm "Giảng dạy") với URL filter `?category=&q=` (debounce 300ms), `ChipFilter` (`aria-hidden` counts), chip chèn biến nhanh, CRUD dialogs.
  5. `<TemplateComposerModal>` dùng chung (chỉ fetch khi `open === true`) gắn vào `/tuition/$invoiceId`, `ClassSessionsSection` (`/classes/$classId`), và `/students/$studentId`.
  6. Test TDD đơn vị/tích hợp, targeted E2E `apps/e2e/specs/message-templates.spec.ts` + ảnh POT 3 viewport Light/Dark, và đồng bộ `docs/codebase-summary.md` + `DESIGN.md` + `CHANGELOG.md`.
- **Explicit Non-Goals:**
  - Không gửi tin tự động (không Email/Resend, không Zalo OA/Messenger API, không ghi `notification_record`).
  - Không thêm/sửa/xóa danh mục tùy chỉnh (cố định 3 danh mục).
  - Không rich-text/HTML/Markdown editor hay đính kèm ảnh QR/file.
  - Không DSL điều kiện/vòng lặp (`{{#if}}`), không kéo-thả sắp xếp, không lịch sử phiên bản, không thống kê lượt dùng, không mẫu riêng theo từng user.
  - Không chạm bảng tombstone `workspace_settings`, `comment_bank`, `InvoicePaymentModal`, hoặc luồng `/debts`.

## Phases

| Phase | Name | Status |
|---|---|---|
| 1 | [Auth RBAC Helpers & Shared Contracts (TDD)](./phase-01-auth-and-contracts.md) | done |
| 2 | [Database Schema & Migration 0119](./phase-02-db-schema-and-migration.md) | done |
| 3 | [Server API, Lazy Seed & RBAC Matrix (TDD)](./phase-03-server-api-and-rbac.md) | done |
| 4 | [Web Routing, Shell & Pure Context Builders (TDD)](./phase-04-web-routing-and-data-layer.md) | done |
| 5 | [/templates Workspace & Shared TemplateComposerModal (TDD)](./phase-05-templates-page-and-composer-modal.md) | done |
| 6 | [Contextual Triggers on Invoice, Session & Student Pages (TDD)](./phase-06-contextual-triggers.md) | done |
| 7 | [Targeted E2E, 3-Viewport POT & Full Quality Gates](./phase-07-e2e-pot-and-verification.md) | done |

## Acceptance Criteria

- [x] `GET/POST/PATCH/DELETE /api/message-templates`, `POST /:id/duplicate`, `POST /reset-defaults` hoạt động đúng, lazy-seed idempotent 9 mẫu mặc định (3 mẫu/nhóm) cho org mới.
- [x] Phân quyền TOS-17 fail-closed ở cả server lẫn client: `class_teacher` và `ta` không thấy nhóm `tuition`, nhận `403 MESSAGE_TEMPLATE_FORBIDDEN` khi gọi API `tuition`, và `ta` nhận `403` trên mọi route ghi.
- [x] Engine render `{{key}}` thay thế một lượt (single-pass), giữ nguyên token thiếu và trả danh sách `missingKeys` để UI cảnh báo.
- [x] Trang `/templates` hỗ trợ lọc URL `?category=&q=` (debounce 300ms), tạo/sửa/nhân bản/xóa, chèn biến nhanh, khôi phục mặc định (`missing_only` mặc định, `restore_all` tùy chọn, giữ mẫu tự tạo) và dùng/copy 1-click.
- [x] Ba điểm mở nhanh (`/tuition/$invoiceId`, `ClassSessionsSection`, `/students/$studentId`) chỉ fetch khi mở modal (0 request thừa lúc mount, 0 duplicate polling hóa đơn) và tự điền đúng dữ liệu thật.
- [x] Toàn bộ local gates (`biome check`, `check-types`, unit/integration tests, targeted E2E `message-templates.spec.ts`, POT 3 viewport Light/Dark) đều xanh.
