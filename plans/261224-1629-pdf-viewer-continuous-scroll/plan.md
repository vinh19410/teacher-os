---
title: "PDF viewer cuộn liên tục"
description: "Thay nút Trước/Sau của trình xem PDF dùng chung bằng cuộn dọc liên tục, chỉ render các trang gần vùng nhìn."
status: completed
priority: P1
effort: "3h"
issue: 1339
branch: feat/pdf-viewer-continuous-scroll
tags: [feature, frontend]
created: 2026-12-24
---

# PDF viewer cuộn liên tục

## Overview

`BlobDocumentView` (`packages/ui/src/components/document-preview/blob-document-view.tsx`) hiện render một trang PDF và bắt người dùng bấm «Trước/Sau». Đổi thành cuộn dọc qua mọi trang, giữ zoom và chỉ báo `Trang X / N`.

## Quyết định

- Sửa component dùng chung nên cả 5 nơi dùng đều đổi: tài liệu chung của học viên, modal xem trước (web, student), nhập đề AI, cắt sách.
- Bỏ hẳn nút Trước/Sau. Không thêm ô nhảy trang, tìm kiếm hay fit-width vì không được yêu cầu.
- Chỉ mount canvas của các trang trong vùng nhìn cộng một chiều cao khung mỗi phía: PDF 122 trang không thể giữ 122 canvas trong bộ nhớ.
- Vị trí trang tính bằng số học từ kích thước trang, không dùng IntersectionObserver, để giữ đúng chỗ đang đọc khi đổi zoom hoặc khi kích thước thật của trang về sau.
- Khung cuộn luôn có `max-height` mặc định; nếu không, bốn trong năm nơi không truyền `viewportClassName` sẽ mount toàn bộ trang.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Cuộn liên tục](./phase-01-start.md) | Completed |

## Success Criteria

- [x] Cuộn qua được mọi trang trong một khung; không còn nút «Trang trước»/«Trang sau».
- [x] `Trang X / N` cập nhật theo vị trí cuộn, gồm trang đầu và trang cuối.
- [x] Số canvas không tăng theo số trang của PDF.
- [x] Đổi zoom giữ nguyên trang đang đọc; dải 50–200% không đổi.
- [x] Khung cuộn nhận focus bàn phím.
- [x] Ảnh và thumbnail không đổi hành vi; `data-testid` cũ giữ nguyên.
- [x] Không tràn ngang trang ở 1440, 768, 375 px, light và dark.

## Red Team Review

Một reviewer độc lập, hai góc nhìn (Security Adversary, Assumption Destroyer): 4 High, 4 Medium.

| # | Finding | Xử lý |
|---|---------|-------|
| 1 | Quét kích thước toàn tài liệu không có giới hạn | Nhận: bỏ lượt quét, học kích thước khi mount |
| 2 | Ô trang sai tới khi quét xong; trang 1 hỏng làm hỏng cả khung | Nhận: sửa ngay khi mount, dự phòng A4 |
| 3 | Neo và chỉ báo có thể lệch nhau | Nhận: dùng chung trang đang đọc |
| 4 | Khung đổi kích thước | Nhận: `ResizeObserver` |
| 5 | Trang rộng nhất đẩy lệch các trang khác | Nhận phần căn giữa theo khung; không kẹp kích thước CSS vì hành vi này có từ trước |
| 6 | Cuộn lồng nhau | Nhận: cắt sách truyền `max-h-60`, mặc định trừ phần header/footer của modal |
| 7 | Số canvas theo hình học trang; cuộn nhanh | Nhận trần 24 canvas và trễ 80 ms; không thêm thông báo cho PDF hàng chục nghìn trang |
| 8 | Thiếu ba spec E2E | Nhận |

## Validation Log

- Tier Light. Đã đối chiếu: năm nơi dùng, dải zoom, trần canvas 4096, lệnh test, khung `max-h-72`. Một claim sai (số nơi không truyền `viewportClassName`) đã sửa. «122 trang» lấy từ ảnh chụp trong yêu cầu.
- Không có câu hỏi cần người dùng quyết định. Đã rà lại toàn bộ plan sau khi sửa.
