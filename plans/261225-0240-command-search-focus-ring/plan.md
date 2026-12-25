---
title: "fix(ui): bỏ focus ring bị cắt trong ô nhập command palette"
description: "CommandInput thừa hưởng focus ring global và bị popup overflow-hidden cắt mép."
status: completed
priority: P3
effort: 30m
issue: 1341
branch: fix/command-search-focus-ring
tags: [ui, web, bugfix]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Plan: Bỏ focus ring bị cắt trong ô nhập command palette

## Outcome
Mở palette ⌘K ở cổng giáo viên thì ô nhập không còn khung xám dính vào mép dialog.

## Nguyên nhân
- `packages/ui/src/styles/globals.css:347` đặt `box-shadow: var(--focus-ring)` cho mọi `:focus-visible`.
- `packages/ui/src/components/command.tsx:72` chỉ có `outline-none`, không tắt `box-shadow`.
- Ring rộng 4px quanh ô cao 40px trong hàng cao 44px, nên bị `overflow-hidden` của popup (`command.tsx:45`) và của `Command` (`command.tsx:23`) cắt ở mép trên.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Tắt ring trên CommandInput](phase-01-remove-clipped-ring.md) | completed |

## Acceptance Criteria
- [x] Ô nhập đang focus có `box-shadow` với mọi lớp bằng 0px; test E2E đỏ trước khi sửa và xanh sau khi sửa.
- [x] Các hành vi palette sẵn có (⌘K, Escape, Enter) vẫn chạy đúng.
- [x] Rule `:focus-visible` toàn cục và các control khác không đổi.
- [x] Ảnh 3 viewport ở light và dark không còn khung bị cắt.

## Ngoài phạm vi
Không đổi token `--focus-ring`, layout palette hay control khác.

## Validation Log
- Đối chiếu source: rule global nằm trong `@layer base` (`globals.css:330`), `CommandInput` chỉ có một nơi dùng (`command-search.tsx:167`), không màn nào của `design:compare` mở palette.
- Không có quyết định nào cần hỏi người dùng. Kết quả: 0 claim sai còn tồn tại.

## Red Team Review
Một reviewer độc lập, chỉ đọc source, gộp hai góc nhìn giả định và bảo mật/a11y. 0 Critical, 0 High, 2 Low, đều đã nhận:
- `REVIEW.md:30` yêu cầu ring trên mọi control: đã ghi chú ngoại lệ.
- Vị trí `overflow-hidden` trong phần nguyên nhân bị ghi lệch dòng và thiếu lớp cắt thứ hai: đã sửa.
