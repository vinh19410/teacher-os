# Code review — release delta `origin/main..develop` (v0.0.36 candidate)

Ngày: 2026-12-02 (Europe/London). Reviewer: code-reviewer (chỉ đọc source).

## Phạm vi
- 34 file (không tính `plans/`), +9292 / -1229 LOC. Commit: #1130 (de-flake), #1132 (đổi tên "Tài liệu mở rộng"), #1134 (MCP vocab), #1136 (MCP giao bài cho buổi học), cùng merge `origin/main`.
- Trọng tâm: `apps/server/src/lib/mcp/{helpers,server,vocab-tools,vocab-catalog,class-assignment-tools}.ts`, `apps/server/src/lib/assignments/class-assignment-service.ts`, `apps/server/src/lib/vocab/vocab-service.ts`, `apps/server/src/routes/{kernel,vocab-teacher,mcp}.ts`, UI ở `apps/web` và `apps/student`, test lms/e2e.
- Không có migration. Không chạy full test suite (controller đang chạy). Đã chạy `biome check` read-only trên 52 file đã đổi: sạch.

## Kết luận
Không có lỗi critical/blocking. Ranh giới org được giữ: mọi query đều lọc theo `principal.orgId`/`ctx.orgId`, các tool vocab ép `bankOnly` (`classId IS NULL`) cả lúc đọc lẫn trong `WHERE` của UPDATE. Quyền MCP vẫn đi qua `token-service` (role `teacher` + `canPublishGrade`, nên TA bị loại). Giao bài theo buổi có guard SQL nguyên tử trong `CASE WHEN … THEN title ELSE NULL`, gồm session hợp lệ, lớp active, chống trùng, trần 200 bài/lớp và đề đang `ready`; batch D1 rollback khi NOT NULL fail. Phần refactor kernel và vocab-teacher giữ nguyên hợp đồng HTTP, chỉ có vài khác biệt nhỏ nêu dưới đây.

## Pass 1 — Critical (bảo mật, auth, mất dữ liệu, race)
Không có.

Các điểm đã kiểm chứng và không phải lỗi:
- IDOR lớp/đề/deck/group: `class-assignment-service.ts:1025-1033, 1090-1103`, `vocab-service.ts:229-289`. Mọi lookup đều kèm `orgId`. `updateVocabDeck` kiểm deck trước group (`vocab-service.ts:1102-1114`) để không lộ việc group có tồn tại hay không.
- Race giao trùng hoặc vượt trần: `class-assignment-service.ts:1310-1363` đặt guard trong cùng câu INSERT. Trên D1 batch là transaction nên request thứ hai thấy hàng của request thứ nhất, ra NULL title và rollback. Có test trên adapter d1 (`mcp-class-assignments.test.ts:1644`).
- Raw SQL alias (`ca_dup`, `ca_cap`, `ap_ready`) dùng đúng tên cột: `org_id`, `class_id`, `prompt_id`, `session_date`, `class_study_pack_id`, `status` (đã đối chiếu schema).
- Đường gửi thông báo: `notificationDepsFrom(deps)` chỉ được gọi sau batch. `mailer` là getter lười, `resolveMailer` bắt lỗi (`mcp.ts:81-84`, `emit.ts:52-64`). `mcpRoutes(deps)` nhận đủ `studentOrigin`, `runInBackground` và `mailer` từ `AppDeps` (`app.ts:508`).
- PII: các output MCP chỉ có số liệu tổng hợp, không có studentId, email hay `audioKey` (`vocab-service.ts:799-809` chỉ trả `hasAudio`).

## Pass 2 — Informational

### Medium
1. **Token MCP cũ tự động có thêm quyền gửi email cho học viên.** Vị trí: `apps/server/src/routes/mcp.ts:130`, `apps/server/src/lib/mcp/class-assignment-tools.ts:383-496`.
   - Kịch bản: giáo viên tạo token trước bản này, lúc docs còn ghi "MCP không giao bài trực tiếp cho lớp" (xem diff `docs/claude-desktop-mcp.md`). Sau deploy, cùng token đó gọi được `assign_prompt_to_class_session`. Hệ quả là tạo bài cho toàn lớp (tối đa 100 HV) và gửi in-app + email ngay, không hoàn tác được qua MCP.
   - `scopes` chỉ là nhãn tĩnh, không lưu theo từng token và không kiểm tra theo từng tool. Docs mới đã ghi rõ đánh đổi này.
   - Khuyến nghị: nêu rõ trong release note hoặc changelog để giáo viên rà lại và thu hồi token cũ. Về sau nên thêm cột scope cho `mcp_token`. Không chặn release vì đây là phạm vi #1135 đã chốt.
2. **Route web `POST /classes/:id/assignments` trả lỗi sai khi giao bài không gắn buổi.** Vị trí: `class-assignment-service.ts:1402-1433`.
   - Sau refactor, `sqlGuards` luôn có ít nhất guard trần 200 và guard đề `ready`. Mọi constraint error (NOT NULL, UNIQUE, FOREIGN KEY) ở mode `explicit_students` đều trả `409 "session no longer available"` với `reason: "invalid-session"`.
   - Kịch bản: giáo viên giao bài chung cấp lớp (`sessionDate = null`). Đúng lúc đó một tab khác chuyển đề về `draft`, hoặc một học viên trong `studentIds` bị xoá nên FK fail. Web nhận "buổi học không còn khả dụng" dù request không gắn buổi nào. Trước refactor, route chỉ map lỗi khi có `validSessionDate`, còn lại trả 500.
   - Khuyến nghị: với `explicit_students`, chỉ trả `invalid-session` khi `validSessionDate != null`. Trường hợp khác nên kiểm lại prompt/class như nhánh `whole_class` (dòng 1435-1483) rồi mới quyết định. Đây không phải mất dữ liệu vì batch đã rollback.

### Low
3. **Import qua CSV của MCP chấp nhận nghĩa tiếng Việt rỗng.** Vị trí: `vocab-tools.ts:540-551`, `vocab-tools.ts:691-712`.
   - Đường JSON ép `translation.min(1)` (`vocab-tools.ts:47-52`). Đường CSV parse xong chỉ validate lại bằng `vocabWordImportItemSchema`, trong khi schema này có `translation` mặc định `""` (`packages/api/src/contracts.ts:4239`).
   - Kịch bản: Claude gửi CSV thiếu cột nghĩa. Bộ từ vẫn được tạo với các thẻ không có nghĩa, trái với catalog và prompt ("Vietnamese translation bắt buộc").
   - Khuyến nghị: sau khi parse CSV, kiểm thêm `translation.trim().length > 0`.
4. **Nhóm từ vựng bị tạo dù import thất bại.** Vị trí: `vocab-tools.ts:606-628` (và `818-828` cho `update_vocab_deck`). `findOrCreateVocabGroupByName` chạy trước `importVocabDecks` và không cùng batch. Nếu `db.batch` của import lỗi (D1 timeout hay lỗi khác), nhóm mới vẫn còn lại dù rỗng. Ảnh hưởng nhỏ vì MCP không có tool xoá; giáo viên xoá được trên web.
5. **`sortOrder` có thể trùng khi append đồng thời.** Vị trí: `vocab-service.ts:1021-1045, 1402-1412`. Hai lần `append_vocab_words` hoặc `upsert_vocab_word` song song trên cùng deck đọc cùng `max(sortOrder)`, nên hai từ nhận cùng thứ tự. Thứ tự vẫn xác định nhờ `createdAt, id`, và lỗi này đã có sẵn ở route web. Không gây mất dữ liệu.
6. **`normalizeOptionalText` đổi hành vi cho route web.** Vị trí: `vocab-service.ts:163-168`. Hàm giờ `trim()` (bản cũ trong `vocab-teacher.ts` thì không). Các schema web đều đã `.trim()` nên hầu như không có khác biệt thực tế; ghi lại để biết.
7. **Phím Escape bị bỏ qua khi `defaultPrevented`.** Vị trí: `student-material-preview.tsx:105`. Nếu một component con (PDF viewer) gọi `preventDefault` cho Escape, dialog sẽ không đóng. Thay đổi này có chủ đích để chống race và đã có E2E 2 lượt (`class-shared-materials.spec.ts`). Chỉ cần lưu ý nếu sau này thêm handler Escape bên trong dialog.

### Dead code, trùng lặp
8. **Trùng helper.**
   - `chunkItems` có 2 bản: `class-assignment-service.ts:216` và `vocab-service.ts:191`. Bản thứ nhất không có nhánh `length === 0`; kết quả tương đương.
   - `isConstraintError` (`class-assignment-service.ts:203`) gần trùng với `isRollbackableConstraintError` (`routes/holidays`, kernel vẫn dùng ở `kernel.ts:723`).
   - Nên gom về một helper chung khi có dịp.
9. **Export chỉ để test.** `StudentPreviewDialog` được export kèm `@internal` (`student-material-preview.tsx:69-73`) để test. Chấp nhận được, nhưng là bề mặt public mới của module.
10. **Hiệu năng `listOrgClasses`.** Vị trí: `class-assignment-service.ts:327-415`. Hàm đọc toàn bộ lớp của org rồi lọc và phân trang trong bộ nhớ. Với mỗi trang (≤50 lớp), nó đọc toàn bộ `lesson` của các lớp đó, cỡ vài nghìn hàng. Ở quy mô single-org hiện tại thì ổn; khi số lớp tăng nên chuyển sang `EXISTS` hoặc aggregate trong SQL. `listVocabDecks` với query non-ASCII (`vocab-service.ts:614-641`) cũng đọc toàn bộ deck của org.

### Thiếu test
- Không có test cho route web `POST /classes/:id/assignments` khi constraint fail mà không có `sessionDate` (mục 2). Test kernel cũ không đổi, nên chỉ chứng minh happy path và các nhánh có session.
- Không có test cho CSV thiếu `translation` qua MCP (mục 3).
- UI #1131: test unit và e2e đã cập nhật selector `session-extended-materials-*` và `session-assignments-*`. Đã grep: không còn spec nào dùng nhãn cũ "Bài tập buổi học", "Bài tập của buổi" hay `session-homework-*`; chỉ còn một comment ở `apps/e2e/specs/student-class-detail.spec.ts:441`.
- De-flake #1129: chuyển `waitFor` sang `findByText`, rồi assert đồng bộ, và bổ sung assert toast/disabled. Không phải phantom test.

## Kết quả scout edge case
- Lớp legacy chưa có ngày, lớp paused, roster bằng 0 hoặc lớn hơn 100, buổi holiday/cancelled/shifted: cả service lẫn listing đều chặn nhất quán (`listOrgClasses` và `listClassSessionsForAssignment` dùng cùng tiêu chí với `isSessionDateAssignable`).
- Học viên kích hoạt enrollment đúng lúc giao bài: có câu catch-up `INSERT OR IGNORE … RETURNING` sau batch, giữ nguyên hành vi cũ.
- Số lượng bind của D1: target chunk 15×5, word chunk 8×11, `IN` chunk 50 kèm vài điều kiện, đều dưới 100.
- Hàng có `classStudyPackId` bị loại khỏi trần, khỏi kiểm trùng và khỏi listing.

## Đề xuất hành động
1. (Trước khi release, chỉ sửa docs) Thêm vào release note: token MCP hiện có giờ giao được bài và gửi email cho học viên; khuyến nghị thu hồi token không dùng.
2. (Follow-up) Sửa cách map lỗi ở nhánh `explicit_students` khi không có `sessionDate` (mục 2) và thêm test.
3. (Follow-up) Bắt buộc có `translation` cho đường CSV của MCP (mục 3).
4. (Tuỳ chọn) Gom các helper bị trùng, và thêm scope cho từng token MCP.

## Số liệu
- Lint (biome, các file đã đổi): 0 issue.
- Type check, test: không chạy (controller phụ trách).

## Câu hỏi còn mở
- Việc mở quyền giao bài cho mọi token MCP hiện có (thay vì yêu cầu tạo token mới) có được người dùng chấp nhận rõ ràng trong #1135 không? Docs đã ghi nhận nhưng chưa có changelog cảnh báo.
