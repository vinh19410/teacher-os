# Technical Journal: Dọn 3 điểm Minor hậu-review PR #1045 (#1046)

- **Ngày:** 2026-11-30
- **Issue:** https://github.com/vinh19410/teacher-os/issues/1046
- **Branch:** `vinh19410/chore-assignments-d-n-3-i-m-minor-h-u-review-pr`
- **Plan:** `plans/261130-0915-1046-assignments-minor-post-review-cleanup/plan.md`

## Tóm tắt thay đổi
1. **`PromptStudentPaper` (`apps/web/src/components/assignments/prompt-student-paper.tsx`):**
   - Nguyên nhân gốc: Chỉ kiểm tra `isBankableType(skillId, typeId)` và `kindOf(typeId)` ở cấp prompt, nên đề trộn dạng (prompt non-bankable có câu con bankable) không hiển thị `OptionBankList`.
   - Quyết định: Dùng trực tiếp `optionBankKindFor(skillId, typeId, questions.map((item) => item.type))` từ `@teacher-os/api/contracts` làm nguồn sự thật duy nhất (khớp `assignmentPromptCreateSchema` và `StudentPreviewPaper`), tự suy ra đúng `letter` / `roman` hoặc `undefined` và bỏ import thừa `isBankableType`, `kindOf`.
2. **Drawer `< 1360px` (`apps/web/src/routes/_auth/assignments/index.tsx`, `apps/web/src/components/assignments/prompt-preview-panel.tsx`):**
   - Nguyên nhân gốc: Khi đang lọc `status === "ready"` trên `< 1360px` và giao đề thành công, đề rời danh sách khiến `activePrompt` thành `null`, `PromptPreviewPanel` return `null` nhưng `drawerOpen` vẫn bằng `true` (và listener `keydown` vẫn gắn khi `prompt === null`). Nếu người dùng đổi/xóa bộ lọc ngay sau đó, drawer cũ tự bật lại.
   - Quyết định: Dẫn xuất `effectiveDrawerOpen = drawerOpen && activePrompt !== null`, đồng bộ `isDrawerActiveRef.current = !isWide && effectiveDrawerOpen`, và dùng `useEffect` reset `drawerTriggerIdRef.current = null; setDrawerOpen(false)` khi `drawerOpen && activePrompt === null` mà **không** gọi `.focus()` (bảo vệ focus trong `AssignPromptToClassesModal` khi gặp partial failure). Trong `PromptPreviewPanel`, bổ sung `isDrawerVisible = !isWide && drawerOpen && prompt !== null` cho cả 2 effect của drawer.
3. **Dọn định dạng & comment (`CHANGELOG.md`, `apps/e2e/specs/class-assign.spec.ts`):**
   - Thêm dòng trống trước `### Fixed` dưới mục `## 2026-11-27` (đã dịch xuống dòng 85 từ khi mở issue #1046) và thêm mục `#1046` dưới `## 2026-11-30`.
   - Cập nhật cả 2 dòng JSDoc (22–23) trong `apps/e2e/specs/class-assign.spec.ts` từ `"Đã dùng 1 lớp"` sang `"Đã giao 1 lớp"`.

## Kiểm chứng
- TDD Red Phase xác nhận 6 test mới fail đúng nguyên nhân gốc trước khi sửa code.
- Sau hoàn thiện và áp dụng 2 gợi ý Minor từ `code-reviewer` (`prompt-preview-aside.test.tsx` + `index-drawer.test.tsx`), `pnpm exec biome check` và targeted vitest (4 file, 38 test) pass 100%, chuẩn bị hợp nhất `origin/develop` và chạy full gate (`biome check .`, `check-types`, `pnpm build`, `pnpm --filter web test`).
