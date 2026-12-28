---
title: "fix(web,admin): nút ghi bấm lúc mất mạng báo lỗi ngay, không tự gửi lại"
description: "Mutation của TanStack Query mặc định chờ có mạng rồi tự gửi. Đổi mặc định ở client của web và admin sang báo lỗi ngay, và cho mọi nút một câu báo lỗi đọc được."
status: completed
priority: P1
effort: 3h
issue: 1380
branch: vinh19410/nut-ghi-bam-luc-mat-mang-co-the-tu-gui-khi-co-ma
tags: [web, admin, bugfix, offline]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Nút ghi lúc mất mạng báo lỗi ngay

## Outcome
Ở trang giáo viên (`apps/web`) và trang quản trị (`apps/admin`), bấm nút ghi lúc mất mạng thì thấy ngay câu báo lỗi tiếng Việt. Có mạng lại, trình duyệt không tự gửi yêu cầu cũ; người dùng bấm lại thì gửi đúng một lần.

## Nguyên nhân
- `apps/web/src/lib/query-client.ts:50` và `apps/admin/src/lib/query-client.ts:106` chỉ đặt `networkMode` cho `queries`. `mutations` theo mặc định `"online"` của TanStack Query: tạm dừng lúc mất mạng, tự chạy tiếp khi có mạng.
- Tái hiện trên client thật của cả hai app (test tạm, đã xóa):

| networkMode | Lúc mất mạng | Sau khi có mạng lại |
|---|---|---|
| mặc định | 0 lần gửi, `pending`, `isPaused` | tự gửi 1 lần, `success` |
| `"always"` | 1 lần thử, `error` | không gửi thêm |

## Quyết định
- Đặt `mutations: { networkMode: "always" }` ở client của hai app, theo hướng ghi trong issue. Không dùng `"offlineFirst"`: chế độ đó vẫn tạm dừng ở lần thử lại nếu nút nào bật `retry`.
- Bỏ hai chỗ đặt riêng đã có (`share-to-bank-button.tsx:75`, `center-ui.tsx:59`) để chỉ còn một nơi quyết định.
- Chỗ cố ý lưu tạm được giữ nguyên vì không đi qua `useMutation`: tự lưu khi chấm bài (`apps/web/src/hooks/use-grading-auto-save.ts:767`, nghe sự kiện `online`).
- Thu tiền và điểm danh ghi qua luồng riêng (`apps/web/src/lib/repos/kernel.ts:634`), không qua `useMutation`; chỉ kiểm chứng, không sửa.

## Phases
| # | Phase | Status |
|---|---|---|
| 1 | [Đổi mặc định và câu báo lỗi](./phase-01-fail-fast-default-and-messages.md) | Completed |
| 2 | [Thử trên trình duyệt thật](./phase-02-browser-offline-check.md) | Completed |

## Acceptance Criteria
- [x] Client của web và admin: mất mạng thì mutation lỗi ngay, có mạng lại không gửi thêm (test đỏ trước, xanh sau).
- [x] Không nút ghi nào dùng `useMutation` trong hai app hiện `Failed to fetch` hoặc thất bại mà không báo gì. Ngoại lệ có chủ đích: đánh dấu đã đọc một thông báo khi bấm vào nó vẫn im lặng, vì mục đó vẫn hiện là chưa đọc.
- [x] Trang thư viện, Zoom, giao diện giáo viên và khảo sát của admin: mất mạng thì câu báo nói về mạng, không đổ cho dữ liệu hay JSON.
- [x] Tự lưu khi chấm bài vẫn tự gửi bản nháp khi có mạng lại.
- [x] Trình duyệt thật, mất mạng: thu tiền, điểm danh, xóa mẫu tin nhắn, gửi báo cáo tuần đều báo lỗi; có mạng lại không yêu cầu ghi nào tự gửi.

## Ngoài phạm vi
- `apps/student`: có cùng mặc định nhưng issue không nêu, và nộp bài là luồng nhạy cảm cần xét riêng. Báo lại cho người dùng.
- `apps/lms`: không có `useMutation`.
- Nút ghi không dùng `useMutation` nhưng vẫn hiện nguyên `err.message` khi mất mạng (đã lỗi ngay từ trước): `session-zoom-panel.tsx:245,413,437`, `class-sessions-section.tsx:537`, `placement-test/index.tsx:413,485`. Báo lại cho người dùng.
- Mất kết nối giữa chừng (yêu cầu đã tới máy chủ nhưng câu trả lời bị mất): hành vi hiện có giữ nguyên.

## Validation Log
- Đối chiếu nguồn: các dòng trích ở trên khớp. Không mutation nào dùng `isPaused`, `resumePausedMutations` hay `retry`; hai app không có `QueryClient` nào khác ở production. 0 claim sai.
- Không có quyết định nào cần hỏi người dùng: issue đã nêu hướng `networkMode: "always"` và phạm vi.

## Red Team Review
Một reviewer độc lập (`kongming`) chỉ đọc source, gộp góc nhìn giả định, lỗi vận hành, phạm vi và test. Kết luận CONDITIONAL, 7 phát hiện, đều nhận:
- Trung bình: tiêu chí về câu báo lỗi nói quá phạm vi. Đã thu hẹp vào nút dùng `useMutation`.
- Trung bình: lỗi mạng của `apiJson` cần nhận diện được để trang thư viện không đổ cho dữ liệu. Đã thêm lớp `NetworkError`.
- Trung bình: thiếu test cho các trang admin. Đã thêm vào Task 1.3.
- Trung bình: spec E2E phải gắn bộ đếm sau khi câu lỗi hiện. Đã ghi rõ, và viết spec trước khi đổi mặc định.
- Thấp: test đỏ không được `await execute()` vì mutation bị treo. Đã ghi rõ.
- Thấp: `apps/student` để ngoài là đúng, vì nộp bài tự gửi khi có mạng lại là quyết định sản phẩm. Báo lại cho người dùng.
- Thấp: tái dùng câu báo lỗi mạng đã có. Giữ nguyên câu của nút «Đưa vào kho chung».

<!-- slug: 1380-offline-writes-fail-fast -->
