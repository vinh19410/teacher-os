---
title: "Tạo ảnh minh họa AI (GLM Image) cho từ vựng tự tạo + Backfill CLI/Workflow"
description: "Bổ sung tính năng tạo ảnh minh họa từ vựng bằng GLM Image API trong app giáo viên (từng từ + hàng loạt), lưu vĩnh viễn trên Cloudflare R2, kèm CLI và GitHub Actions workflow backfill cho toàn bộ bộ từ tự tạo đang có trên Staging & Production."
status: completed
priority: P1
effort: "6h"
issue: 1171
branch: vinh19410/feat-custom-vocab-illustrations
tags: [feature, vocab, ai, glm-image, web, server, db, ci]
created: 2026-12-06
---

# Tạo ảnh minh họa AI (GLM Image) cho từ vựng tự tạo + Backfill CLI/Workflow

## Overview

Các bộ từ vựng tự tạo (`vocab_deck.source_library_deck_id IS NULL`, ví dụ bộ `IELTS BRIDGE` hay các bộ từ giáo viên tự soạn/import CSV) hiện chưa có ảnh minh họa trừ khi giáo viên tải thủ công từng ảnh (#1149). Kế hoạch này triển khai đồng bộ 2 phần:
1. **Trong ứng dụng (Giáo viên & Server):** Tích hợp **GLM Image API** (`model: "glm-image"`, `size: "1280x1280"`, `quality: "hd"`) qua endpoint `POST /api/kernel/vocab/words/:wordId/image/generate`, tải ảnh về ngay (chống SSRF + kiểm tra magic bytes + giới hạn ≤ 5 MB) để lưu vĩnh viễn vào Cloudflare R2 (`vocab-img/{orgId}/{wordId}/{uuid}`), tránh hết hạn link 30 ngày của GLM. Trên UI giáo viên (`VocabWordRow` & `VocabDeckEditorDialog`), bổ sung nút chủ động **"Tạo ảnh AI"** / **"Tạo lại AI"** cho từng từ và **"Tạo ảnh AI (N từ thiếu)"** kèm thanh tiến độ + nút **"Dừng"**.
2. **Backfill hàng loạt cho dữ liệu đang có:** Xây dựng thư viện `packages/db/src/seed/backfill-vocab-images.ts`, CLI `packages/db/scripts/backfill-vocab-images.ts` (`audit` / `dry-run` / `apply`, preimage backup + rollback SQL, tái sử dụng `image_key` trong cùng org, khóa `--allow-prod --confirm-prod prod`) và workflow thủ công `.github/workflows/backfill-vocab-images.yml` (`workflow_dispatch`, `--public-logs`).

## Quyết định kiến trúc & Phạm vi

- **Engine:** GLM Image API (`https://api.z.ai/api/paas/v4` mặc định, có thể ghi đè sang `https://open.bigmodel.cn/api/paas/v4` qua `GLM_IMAGE_API_BASE_URL`).
- **Watermark flag:** Không gửi `watermark_enabled` mặc định (tránh lỗi 400 nếu tài khoản chưa ký miễn trừ watermark); chỉ gửi khi `GLM_IMAGE_WATERMARK_ENABLED` được đặt `"true"` hoặc `"false"`.
- **0 DB migration:** Tái sử dụng cột `vocab_word.image_key`, `vocab_word.image_url`, route đọc ảnh giáo viên/học viên, `deleteUnreferencedVocabMediaKeys`, và component `VocabWordImage` từ `#1149`.
- **Tạo hàng loạt phía UI:** Client gọi tuần tự từng từ tới `POST /api/kernel/vocab/words/:wordId/image/generate` (`{ force: false }`) với `AbortController`, cập nhật `words` tại chỗ để bảo toàn dòng nháp `draft-*` và cho phép dừng giữa chừng mà không lo timeout Worker.
- **Bảo mật & Cách ly E2E:** `boot.ts` inject `createFakeVocabImageGenerator()` offline hoàn toàn. Server chỉ bật GLM khi `GLM_API_KEY` khác rỗng (fail-closed `503 VOCAB_IMAGE_GEN_DISABLED`).

## Phases

| # | Phase | Nội dung | Status |
|---|---|---|---|
| 1 | [Phase 1: Contracts, GLM Client, Server & Infra](./phase-01-api-server-infra.md) | Shared contracts, `glm-vocab-image.ts`, DI + fake generator, `POST .../image/generate`, Alchemy & deploy workflows | Pending |
| 2 | [Phase 2: Teacher UI, Backfill CLI/Workflow, QA & Ship](./phase-02-teacher-ui-backfill-qa.md) | `VocabWordRow` + `VocabDeckEditorDialog`, backfill script + workflow, targeted E2E + POT 3 viewport Light/Dark, review, ship `--both` | Pending |

## Acceptance Criteria

1. `packages/api` có đủ error codes mới, `vocabWordImageGenerateSchema`, prompt builder ngữ cảnh (từ/cụm từ, từ loại, nghĩa tiếng Việt, ví dụ, chủ đề, cấm chữ/watermark), bộ kiểm tra SSRF HTTPS cho URL ảnh GLM, kiểm tra magic bytes PNG/JPEG/WEBP ≤ 5 MB và unit test pass.
2. `apps/server` cung cấp `POST /api/kernel/vocab/words/:wordId/image/generate` có kiểm tra quyền theo `orgId`, trả 409 khi đã có ảnh và `force=false`, ghi R2 `vocab-img/{orgId}/{wordId}/{uuid}`, CAS DB + xóa `imageUrl = NULL`, dọn R2 theo ref-count khi ghi đè, map lỗi 429/422/503/504/502 rõ ràng; `packages/infra/alchemy.run.ts` và 2 deploy workflow khai báo đủ `GLM_*`; `apps/e2e/src/boot.ts` dùng fake generator offline.
3. `apps/web` hiển thị nút **"Tạo ảnh AI"** / **"Tạo lại AI"** trên mỗi `VocabWordRow` và **"Tạo ảnh AI (N từ thiếu)"** + thanh tiến độ + nút **"Dừng"** trong `VocabDeckEditorDialog`; fetch thumbnail với `cache: "no-store"`; cập nhật state tại chỗ không làm mất dòng nháp.
4. `packages/db` + `.github/workflows/backfill-vocab-images.yml` hỗ trợ `audit`, `dry-run`, `apply` cho bộ từ tự tạo (`source_library_deck_id IS NULL`), tái sử dụng `image_key` trong cùng org (không chia sẻ chéo org), sinh preimage JSON + rollback SQL, khóa cứng prod `--allow-prod --confirm-prod prod`, pass `scripts/ci-workflow.test.mjs`.
5. Tất cả gate local (`biome check`, `check-types`, unit/integration tests, `lms build`, targeted E2E `vocab-ai-image-generate.spec.ts` & `vocab-csv-import.spec.ts`), code review độc lập, Beta stage (`develop` + `deploy-staging.yml` xanh) và Stable stage (`main` + `e2e.yml` + `deploy.yml` xanh) hoàn tất kèm POT trên issue.

## Validation & Red-Team Check

- **Validate:** Đã đối chiếu toàn bộ đường dẫn file hiện có (`packages/api/src/contracts.ts`, `packages/api/src/lib/vocab-media.ts`, `apps/server/src/routes/vocab-teacher.ts`, `apps/server/src/lib/vocab/vocab-media.ts`, `apps/web/src/components/vocab/vocab-word-row.tsx`, `apps/web/src/components/vocab/vocab-deck-editor.tsx`, `packages/db/src/seed/promote-vocab.ts`, `scripts/ci-workflow.test.mjs`).
- **Red-Team Findings:**
  1. *SSRF từ URL ảnh trả về của GLM:* Đã khóa cứng `assertSafeGeneratedImageUrl` chặn loopback, private CIDR, link-local metadata `169.254.169.254`, IPv6 private/mapped, và mọi redirect hop.
  2. *Cache ảnh cũ trên trình duyệt sau khi tái tạo ảnh từ thư viện:* `proxyAllowedLibraryMedia` đặt `max-age=86400`, đã bổ sung `cache: "no-store"` khi `VocabWordRow` tải preview ảnh.
  3. *Rò rỉ secret/UUID trên repo public:* Workflow bắt buộc truyền `--public-logs`, không upload artifact backup, `GlmVocabImageError` & CLI luôn redact API key/token.
  4. *Mất dữ liệu nháp khi tạo hàng loạt:* Cập nhật `words` tại chỗ theo `wordId` thay vì reload toàn bảng giữa chừng.
