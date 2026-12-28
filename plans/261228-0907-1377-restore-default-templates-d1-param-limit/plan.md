---
title: "Khôi phục mẫu tin mặc định không vượt 100 tham số của D1"
description: "Nhánh missing_only chèn mẫu thiếu theo từng câu tối đa 9 mẫu trong một db.batch và vẫn đếm đúng số mẫu vừa thêm."
status: completed
priority: P1
effort: "1h"
branch: vinh19410/fix-server-restoring-default-message-templates-e
tags: [bugfix, api, d1]
issue: 1377
created: 2026-12-28
---

# Khôi phục mẫu tin mặc định không vượt 100 tham số của D1

## Outcome

`POST /api/message-templates/reset-defaults` với `mode: "missing_only"` và đủ mọi nhóm mẫu trả 200 trên D1, và `restoredCount` bằng đúng số mẫu vừa được thêm. Nguồn yêu cầu: issue #1377.

## Nguyên nhân đã chứng minh

`resetDefaultMessageTemplates` (`apps/server/src/lib/message-templates.ts`) chèn cả 10 mẫu bằng một câu `INSERT`, mỗi mẫu 11 tham số, tức 110 tham số; D1 nhận tối đa 100. Khi file test của route chạy trên `createD1TestDatabase`, test `missing_only` sẵn có nhận 500 với `D1_ERROR: too many SQL variables`; 12 test còn lại vẫn xanh.

## Phạm vi

- Sửa: `apps/server/src/lib/message-templates.ts` (nhánh `missing_only`), `apps/server/src/routes/message-templates.test.ts`.
- Không đổi: hợp đồng API, schema, nhánh `restore_all` (mỗi câu một mẫu, dưới giới hạn), `ensureDefaultMessageTemplates`, nội dung mẫu.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Chèn mẫu thiếu theo lô](./phase-01-batch-missing-template-inserts.md) | Completed |

## Acceptance criteria

- [x] `missing_only` với đủ mọi nhóm trả 200 trên DB test có giới hạn 100 tham số.
- [x] `restoredCount` đúng khi một phần mẫu đã có sẵn, khi thiếu toàn bộ, và khi không thiếu mẫu nào.
- [x] Mẫu đã sửa và mẫu tự tạo không bị đụng tới.
- [x] `pnpm check-types` và biome xanh; test của package `server` xanh.

## Quay lại bản cũ

Không có migration hay đổi dữ liệu; revert commit là đủ.

## Red Team Review

### Session — 2026-12-28
**Findings:** 0 (góc bảo mật và góc giả định, mỗi góc một người soát độc lập).

- Phân quyền theo vai trò và nhóm học phí nằm ở route, trước khi chèn; chia lô không đổi điều này. `admitWrites` xét quyền một lần cho cả lô, giống một câu lệnh hiện nay.
- `.returning()` trong `db.batch` trả một mảng dòng cho mỗi câu: đã dùng ở `apps/server/src/lib/access/membership-suspension.ts` và `apps/server/src/lib/feedback/management-routes.ts`.
- Chưa kiểm tra trên staging hay production.

## Validation Log

### Session 1 — 2026-12-28
**Câu hỏi cho người dùng:** 0. Issue đã chốt cách sửa và điều kiện xong; không còn quyết định nào để ngỏ.

**Verification Results:** số liệu 10 × 11 = 110, giới hạn 9 mẫu mỗi câu, nhánh `restore_all` 17 tham số mỗi câu, và hai nơi gọi `insertSeedStatements` đều khớp mã nguồn. Failed: 0.

**Bằng chứng test đỏ:** `2 failed | 12 passed (14)`, cả hai đều nhận 500 với `D1_ERROR: too many SQL variables`.

**Bằng chứng sau khi sửa:** test của route `14 passed`. Type check, biome, build và toàn bộ test của `server` xanh trên CI của PR #1387; máy local hết RAM nên không chạy xong hai bước này.
