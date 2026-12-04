---
title: "Cho phép giáo viên sao chép link bộ từ vựng của lớp gửi cho học viên"
description: "Thêm nút Sao chép link trên DeckListRow cho bộ từ thuộc lớp học, copy URL cổng học viên (/student/practice/vocabulary/<deckId>) kèm phản hồi thị giác và kiểm thử TDD/E2E/POT."
status: completed
priority: P2
branch: vinh19410/feat-teacher-copy-vocab
mode: beta
route: feature
created: 2026-12-04
---

# Plan — Sao chép link bộ từ vựng của lớp gửi cho học viên

## Context & Locked Scope (`--advice`)

- **Mục tiêu:** Ở mode giáo viên (tab "Từ vựng" trong chi tiết lớp `/classes/$classId` và bộ từ thuộc lớp trên `/vocab` hub), giáo viên bấm **"Sao chép link"** để copy thẳng URL trang chi tiết bộ từ phía học viên (ví dụ `<origin>/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d`) vào clipboard.
- **Advisor Scope Lock:**
  - Chỉ hiển thị nút sao chép link trên `DeckListRow` khi `typeof deck.classId === "string" && deck.classId.trim().length > 0`.
  - Tạo helper thuần `apps/web/src/lib/student-portal-url.ts` (`DEFAULT_STUDENT_PORTAL_ORIGIN`, `resolveStudentPortalOrigin`, `buildStudentVocabDeckUrl`) kèm `student-portal-url.test.ts`.
  - Quản lý trạng thái `copiedDeckId`, `copyLiveStatus` và timer 2000ms tập trung tại `VocabDeckList` kèm 1 vùng `aria-live="polite"` duy nhất và `aria-label` đồng bộ WCAG 2.5.3.
- **Explicit Non-Goals:**
  - Không thêm nút vào `VocabDeckEditorDialog`, `VocabSuggestDialog`, `VocabTeacherDecksTab`, hoặc `VocabProgressTab`.
  - Không refactor `apps/web/src/components/modals/confirm-opening-modal.tsx`.
  - Không mở link cho bộ từ ngân hàng riêng (`deck.classId === null`) và không sửa quyền truy cập phía server (`studentCanAccessDeckCondition`).
  - Không gắn `?org=`, không thêm `VITE_STUDENT_URL`, không dùng `document.execCommand("copy")`.

## Phases

| Phase | Name | Status |
|---|---|---|
| 1 | [Student Portal URL Helper (TDD)](./phase-01-student-portal-url-helper.md) | done |
| 2 | [Copy Link Button in VocabDeckList (TDD)](./phase-02-vocab-deck-copy-link-ui.md) | done |
| 3 | [Local Gates, Targeted E2E & POT](./phase-03-verify-e2e-and-pot.md) | done |

## Acceptance Criteria

- [x] Bộ từ gắn lớp (`classId` không rỗng) hiển thị nút **"Sao chép link"** ở `/classes/$classId?tab=vocab` và khi lọc bộ từ theo lớp ở `/vocab`.
- [x] Bộ từ ngân hàng riêng (`classId === null`) không hiển thị nút **"Sao chép link"**.
- [x] Bấm nút copy đúng URL `${origin}/student/practice/vocabulary/${encodeURIComponent(deckId)}` (với origin chuẩn hoá an toàn, fallback `https://lms.msmy.io.vn`).
- [x] Trạng thái nút chuyển sang **"Đã sao chép"** trong 2000ms (chỉ 1 hàng tại một thời điểm), kèm toast thành công, `aria-label` đồng bộ WCAG 2.5.3 và 1 `aria-live="polite"` duy nhất; khi clipboard lỗi/bị chặn báo `toast.error` và không bật **"Đã sao chép"**.
- [x] Học viên ghi danh `active` mở đúng link đã copy (kể cả qua bước `/login?returnUrl=...`) xem được trang chi tiết bộ từ.
- [x] Pass toàn bộ local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter web test`, targeted E2E spec, `pnpm design:compare`) và chụp đủ POT 3 viewport Light/Dark.
