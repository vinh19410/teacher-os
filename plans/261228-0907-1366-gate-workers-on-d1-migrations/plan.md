---
title: "Không tải Worker lên khi bước migration D1 lỗi"
description: "Mọi Worker chờ bước migration D1 của cùng lần deploy; migration lỗi thì deploy đỏ và phiên bản Worker giữ nguyên."
status: in-progress
priority: P1
effort: "4h"
issue: 1366
branch: vinh19410/fix-infra-do-not-upload-workers-when-the-d1-migr
tags: [bugfix, infra, database, critical]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Không tải Worker lên khi bước migration D1 lỗi

## Outcome

Migration D1 lỗi ⇒ deploy đỏ, không Worker nào đổi phiên bản, và log có kết quả `/readyz` của bản đang phục vụ. Migration thành công ⇒ Worker chỉ lên sau khi migration xong.

## Nguyên nhân gốc (đã chứng minh)

`DB: db` trong `env` của `server` không tạo cạnh phụ thuộc lúc áp dụng:

1. `db` là Effect chưa yield, nên trong `props` nó là lá mờ đục, engine không duyệt vào.
2. Ở binding, Alchemy chỉ giữ `database.databaseId`. Provider D1 khai `stables: ["databaseId", "accountId"]`, nên khi `database` là `update`, planner thay luôn bằng chuỗi hằng. `allUpstreamFqns()` không còn thấy `database`, Worker không chờ.
3. Với `APP_DOMAIN`, `lms`, `landing`, `profile` chỉ nhận URL hằng nên cũng không phụ thuộc gì.

Nguồn: `Plan.ts`, `Apply.ts`, `WorkerAsyncBindings.ts`, `D1/Database.ts` của Alchemy tag `v2.0.0-beta.85`; log run 51929129546; bản tái hiện offline chạy engine thật trên `packages/infra/alchemy.run.ts` với provider giả: `database` lỗi mà cả 4 Worker vẫn `reconcile`.

## Quyết định

| Quyết định | Lý do |
|---|---|
| Cạnh phụ thuộc trong đồ thị Alchemy, không tách bước migration riêng | Bảo vệ cả deploy tay theo runbook, không chỉ CI. Không thêm lệnh deploy thứ hai. |
| Cạnh đi qua `migrationsHashes` (không phải thuộc tính stable), giá trị trả về là hằng `"applied"` | Khi `database` là `noop`, giá trị giải ra ngay lúc plan nên Worker không bị deploy thừa. |
| Chặn cả 4 Worker | Tiêu chí của issue là "phiên bản Worker không đổi"; lần deploy lỗi trở thành không đổi gì với Worker. |
| Diễn tập bằng cách bỏ file migration **cũ nhất** trên runner | File cũ nhất chắc chắn đã áp dụng nên lỗi luôn nổ, và nổ trước khi migration nào được chạy. File mới nhất có thể chưa áp dụng: khi đó diễn tập thành deploy thật thiếu migration. SQL hỏng có thể để lại dòng rác trong `d1_migrations` vì tài liệu D1 không cam kết hoàn tác cả lô qua REST. |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Worker chờ migration](./phase-01-gate-workers-on-migrations.md) | Pending |
| 2 | [Kiểm tra sau deploy lỗi, diễn tập và runbook](./phase-02-failed-deploy-checks-and-rehearsal.md) | Pending |

## Success Criteria

- [x] AC1: test offline chạy `alchemy.run.ts` thật: `database` lỗi ⇒ không Worker nào `reconcile`; test này đỏ trên mã cũ.
- [x] AC2: `database` thành công ⇒ mọi Worker `reconcile` sau `database`; không có migration mới và mã không đổi ⇒ cổng không tự gây deploy (`server`, `lms` là `noop`; `landing`, `profile` vẫn build lại trên runner mới như hiện nay).
- [x] AC3: deploy lỗi ⇒ `/readyz` vẫn được kiểm ở cả `deploy.yml` và `deploy-staging.yml`, run vẫn đỏ.
- [ ] AC4: trên staging, diễn tập migration lỗi làm deploy đỏ, log cho thấy đúng lỗi của `database` và 4 Worker đang chờ `update`, phiên bản Worker trước và sau bằng nhau, lần deploy thường ngay sau đó xanh.

## Ngoài phạm vi

- Hoàn tác migration đã áp dụng (D1 chỉ đi tới).
- Mã cũ chạy trên schema mới trong vài giây trước khi Worker lên; migration phải tương thích ngược như runbook đã yêu cầu.
- Bucket R2 không chờ migration vì không chạy mã.

## Red Team Review

Session 2026-12-28, hai người phản biện độc lập (Security Adversary, Assumption Destroyer) và `kongming` (CONDITIONAL, ba điều kiện đã đưa vào plan). Không có mục Critical.

| # | Phát hiện | Mức | Xử lý |
|---|---|---|---|
| 1 | Bỏ file migration mới nhất có thể thành deploy thật thiếu migration | High | Accept: bỏ file cũ nhất |
| 2 | Test cấm `failure()` mâu thuẫn với bước so sánh phiên bản; vòng lặp `!inputs.dry_run` cũng chặn bước mới | High | Accept: danh sách cho phép theo tên bước và chuỗi `if` chính xác |
| 3 | "Phiên bản không đổi" có thể đạt giả khi deploy lỗi vì lý do khác | High | Accept: bước kiểm đọc log deploy, đòi đúng lỗi và 4 Worker `update` |
| 4 | API Cloudflare trả `author_email` và tên Worker dự án khác; log của repo là public | Medium | Accept: chỉ giữ id phiên bản |
| 5 | Deploy treo tới giới hạn của job thì không có `/readyz` | Medium | Accept: `timeout-minutes: 20` cho bước deploy |
| 6 | Runbook mới có thể nói quá: lỗi sau migration vẫn để Worker lẫn phiên bản | Medium | Accept: tách hai trường hợp |
| 7 | Provider D1 giả che việc `migrationsHashes` trở thành stable khi nâng Alchemy | Medium | Accept: test lấy `stables` từ provider thật |
| 8 | AC2 sai với `landing`, `profile` trên CI | Medium | Accept: sửa lời AC2 |
| 9 | Lỗi thật là typed failure, spike dùng `die` | Medium | Accept: test dùng `Effect.fail` |

## Validation Log

Các khẳng định về đường dẫn, ký hiệu và hành vi Alchemy đã được hai người phản biện đối chiếu với mã nguồn: Failed 0. Không còn quyết định nào cần người dùng trước khi làm. Cần nêu rõ trong POT: diễn tập tạo lỗi bằng lệch lịch sử migration (đúng lỗi của sự cố), không bằng SQL hỏng.

<!-- slug: 1366-gate-workers-on-d1-migrations -->
