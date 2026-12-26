# Báo cáo Kiểm định Quality Gate (Đợt 3 & Re-Gate Đợt 3C — BMAD Test Architect): Dạng bài Drag & Drop phân loại theo cột (`classify`)

- **Mã kế hoạch:** `261216-drag-drop-classify-exercise`
- **Nhánh / Worktree kiểm định:** `feat/drag-drop-classify-exercise` tại `/data/projects/teacher-os-feat-drag-drop-classify` (nền `origin/develop` `b0333675`, 99 file sản phẩm/test thay đổi & thêm mới của Đợt 2A+2B+2C; `0` file sản phẩm bị QA sửa đổi)
- **Người thực hiện:** Trang (Test Architect — BMAD Method)
- **Ngày kiểm định:** `2026-12-16`
- **Tài liệu đối chiếu:**
  - [alignment.md](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/alignment.md) (**SSOT**)
  - [test-plan.md](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/test-plan.md) (§3–§7: `BE-01`..`BE-18`, `UI-01`..`UI-13`, `21/21 data-testid`, rubric §7.2 & playbook §7.3)
  - [ux-spec.md](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/ux-spec.md) (§1.2 Design v2 tokens Light/Dark, §7 `data-testid`)
  - [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png)
  - [AGENTS.md](file:///data/projects/teacher-os-feat-drag-drop-classify/AGENTS.md), [REVIEW.md](file:///data/projects/teacher-os-feat-drag-drop-classify/REVIEW.md)

---

## 1. Quyết định Quality Gate (Verdict): **`PASS`** *(cập nhật từ `CONCERNS` Đợt 3 sau Re-Gate Đợt 3C)*

- **Tổng hợp lỗi hiện tại:** **`0 P0`** · **`0 P1`** · **`0 P2`** · **`0 P3`** *(đã đóng `4/4` phát hiện từ Đợt 3: `P2-01`, `P2-02`, `P3-01`, `P3-02`; giữ nguyên ghi chú minh bạch `1` giới hạn môi trường ở `pnpm design:compare` phía `design` tại [fetch-design.sh](file:///data/projects/teacher-os-feat-drag-drop-classify/scripts/design-compare/fetch-design.sh#L147) do không có quyền GitHub clone repo riêng tư `vinh19410/teacheros-design-v2`)*.
- **Tiến trình kiểm định:** `Đợt 3 (CONCERNS: 0 P0 · 0 P1 · 2 P2 · 2 P3)` → `Đợt 3B (Hải vá 4/4 phát hiện + chụp lại 20/20 ảnh POT)` → `Đợt 3C (Re-Gate độc lập: PASS — 0 P0 · 0 P1 · 0 P2 · 0 P3, 35/35 AC PASS, 18/18 EC PASS)`.
- **Cơ sở `PASS` theo ma trận §7.2 `test-plan.md`:**
  - `0` lỗi `P0`, `0` lỗi `P1`, `0` lỗi `P2`, `0` lỗi `P3`. Toàn bộ lõi an toàn/nghiệp vụ (`GET /quiz` 0 leak, `409 in_progress`, `409 PROMPT_CONTENT_LOCKED` kể cả sửa ví dụ sau `\t`, `option_bank_snapshot` bất biến + migration `0135`, `.strict()` rolling-deploy parity, `"\tplace"` trước `.trim()`, chống trùng NFC, `AC-8` mixed-type isolation, `gradeQuiz` bất biến thứ tự + `alts`, ẩn Band IELTS, `7/7` sync-tests, `21/21 data-testid`, IPA typography, anti-spoiler, A11y keyboard/focus, `4/4` Playwright E2E + `20/20` POT screenshots, `216/216` app screens không lỗi ở `design:compare --side app`) và toàn bộ 4 bản vá Đợt 3B (`P2-01`, `P2-02`, `P3-01`, `P3-02`) đều **PASS 100%**.
  - Lưu ý minh bạch về giới hạn môi trường Đợt 3 (không phải lỗi code nhánh này): `pnpm design:compare` phía `design` dừng ở exit `1` tại [fetch-design.sh](file:///data/projects/teacher-os-feat-drag-drop-classify/scripts/design-compare/fetch-design.sh#L147) do môi trường không có quyền GitHub clone repo riêng tư `vinh19410/teacheros-design-v2`; đã bù đắp bằng `pnpm test:design-compare` (`37/37` pass) + `node scripts/design-compare/capture.mjs --side app` (`216 ảnh, 0 lỗi`) + kiểm định trực quan trực tiếp `20/20` ảnh POT.
- **Khuyến nghị gửi `@Minh Teacher OS`:**
  - Đủ điều kiện bàn giao sang **Đợt 4 (PR & Release / CI)** trên nhánh `feat/drag-drop-classify-exercise`.
  - Chạy lại `pnpm design:compare` đầy đủ trên máy/CI có quyền truy cập repo riêng tư `vinh19410/teacheros-design-v2`.

---

## 2. Bảng Kết quả Thực thi Playbook Kiểm chứng (§3)

| STT | Hạng mục / Lệnh thực thi | Exit | Thời lượng | Kết quả tóm tắt quan sát trực tiếp |
| :-: | :--- | :-: | :-: | :--- |
| 1 | `node -v` | `0` | — | `v24.24.0` (đạt yêu cầu Node v24). |
| 2 | `pnpm exec biome check .` | `0` | 10s | `Checked 3023 files in 10s`; `0` errors, `177` pre-existing warnings, `14` infos (`0` errors & `0` new warnings trên các file nhánh `classify`). |
| 3 | `pnpm exec turbo run check-types --concurrency=2` | `0` | 211ms | `Tasks: 14 successful, 14 total` (14 cached). |
| 4 | `pnpm validate:study-packs` | `0` | — | `packs=3, exercises=204, audioManifests=2, referenceDocs=7, Violations: total=0`. |
| 5 | `pnpm --filter @teacher-os/db test` | `0` | 19.61s | `Test Files 23 passed (23)`, `Tests 153 passed (153)`. |
| 6 | `pnpm --filter @teacher-os/api test` | `0` | 13.58s | `Test Files 68 passed (68)`, `Tests 849 passed \| 1 skipped (850)` (`1` skip có sẵn tại `placement-test-contracts.test.ts`). |
| 7 | `pnpm --filter @teacher-os/ui test` | `0` | 34.72s | `Test Files 50 passed (50)`, `Tests 564 passed (564)`. |
| 8 | `pnpm --filter web test` | `0` | 180.49s (3m3s) | `Test Files 257 passed (257)`, `Tests 3047 passed (3047)`. |
| 9 | `pnpm --filter student test` | `0` | 62.05s (1m5s) | `Test Files 97 passed (97)`, `Tests 1007 passed (1007)`. |
| 10 | `pnpm --filter admin test` | `0` | 23.69s (26s) | `Test Files 36 passed (36)`, `Tests 301 passed (301)`. |
| 11a | `pnpm --filter server test` (full concurrency mặc định) | `1` | 328.96s (5m32s) | `192 passed \| 4 failed (197)`, `2339 passed \| 5 failed (2354)`, `1 unhandled worker error`. Toàn bộ test `classify` & `sync-tests` xanh ngay lần đầu; `4` file không liên quan (`src/kernel.test.ts`, `src/routes/holidays.test.ts`, `src/routes/placement-ai-grading.test.ts`, `src/routes/zoom-meeting.test.ts`) dính `Test timed out in 5000ms` do host CPU pause ~78s, và `src/lib/payments/ledger-invariants.test.ts` bị worker exit do tranh chấp RAM. |
| 11b | `pnpm --filter server exec vitest run --maxWorkers=2 src/kernel.test.ts src/routes/holidays.test.ts src/routes/placement-ai-grading.test.ts src/routes/zoom-meeting.test.ts` | `0` | 72.07s (1m14s) | **Xác minh lại 4 file timeout:** `Test Files 4 passed (4)`, `Tests 425 passed (425)`. |
| 11c | `pnpm --filter server exec vitest run --maxWorkers=1 src/lib/payments/ledger-invariants.test.ts` | `0` | 68.36s (1m11s) | **Xác minh lại worker bị exit:** `Test Files 1 passed (1)`, `Tests 9 passed \| 1 expected fail (10)` (tổng hợp `apps/server`: **`197/197` test files xác minh xanh, 0 regression**). |
| 12 | `pnpm exec turbo run build --concurrency=2` | `0` | 3.827s | `Tasks: 7 successful, 7 total` (`4 cached`, `3 built`: `landing`, `profile`, `server`). |
| 13a | `pnpm design:compare` | `1` | 51s | **Environment blocker phía `design`:** `scripts/design-compare/fetch-design.sh:147` lỗi `GraphQL: Could not resolve to a Repository with the name 'vinh19410/teacheros-design-v2'`. Bước build `lms`/`web`/`student` + boot `api`/`lms` + seed chạy xong thành công (`6454ms`). |
| 13b | `pnpm test:design-compare` *(bù đắp #1)* | `0` | 13.54s | `37/37` tests pass. |
| 13c | `node scripts/design-compare/capture.mjs --side app` *(bù đắp #2)* | `0` | 5m48s | `[harness] xong: 216 ảnh, 0 lỗi`; `0` file bẩn trong `git status`. |
| 14 | `CAPTURE_POT_CLASSIFY=1 E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-classify.spec.ts` | `0` | 1.3m (1m23s) | `4 passed`: Test 1 (`3.9s`), Test 2 (`10.3s`), Test 3 (`10.3s`), Test 4 (`10.4s`); sinh đủ `20/20` ảnh POT trong `plans/reports/classify-*.png`. |
| 15 | Grep audit bảo mật / token / code hygiene | `0` | — | `21/21 data-testid` khớp `ux-spec.md` §7; `0` hex cứng, `0` `bg-white`, `0` `uppercase`, `0` `dangerouslySetInnerHTML` trong UI `classify`; `0` `console.log` mới và `0` mẫu secret/token (`sk-`, `ghp_`, `AKIA`) trong diff non-test & source mới. |

---

## 3. Kiểm tra Trực quan 20/20 Ảnh POT (`plans/reports/classify-*.png`)

Đã mở và đối chiếu trực tiếp toàn bộ **20/20 ảnh POT** với [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png) và bảng token Design v2 ([ux-spec.md](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/ux-spec.md) §1.2):

### 3.1 Take Mode — Desktop `1440×900` & Tablet `768×1024` (Light & Dark)
- Ảnh đối chiếu:
  - [classify-take-1440-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-1440-light.png) · [classify-take-1440-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-1440-dark.png)
  - [classify-take-768-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-768-light.png) · [classify-take-768-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-768-dark.png)
- **Khớp bố cục giáo trình:** Trình phát `<audio>` Listening phía trên → câu lệnh `Listen to Track 1.1. Repeat each word and write it in the correct vowel column.` → `Questions 1–10 · Classify into columns · Drag and drop each word into the correct column.` → khung Word Bank nét đứt (`Ngân hàng từ · Còn 10/10 từ`) chứa 10 chip đã xáo trộn tất định (`rock, long, lunch, under, built, strange, say, hundreds, bridge, space`, không có prefix `#1..#10`) → lưới **4 cột ngang đồng đều chiều cao (`items-stretch`)**.
- **IPA Typography:** Các ký tự `/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/` hiển thị sắc nét bằng **Be Vietnam Pro** (`font-sans`), tuyệt đối không bị `uppercase` (không thành `/Eɪ/`) hay `font-mono`.
- **Anti-spoiler:** 4 vùng thả `Kéo từ vào đây` đồng đều chiều cao (`boundingBox.height` chênh `<= 1px`), không lộ chỉ số `3-2-2-3` hay `0/3`. Hàng ví dụ mẫu (`place`, `hot`, `quick`, `up`) gạch chân + nhãn `Ví dụ`, tách biệt rõ ràng, `draggable="false"`, không có nút `×`.
- **Contrast Light vs Dark:** Light dùng thanh tiêu đề `bg-primary text-primary-foreground` mực đen sắc nét; Dark dùng `dark:bg-secondary dark:text-foreground dark:border-t-2 dark:border-t-primary` nền tối thanh lịch không gây chói. *(Ghi nhận `P3-02` test harness: `classify-take-1440-dark.png` và một phần `classify-take-768-dark.png` chụp ngay giữa pha CSS transition `duration-150` sau `setTheme("dark")` nên màu chip/nút trong frame đang ở mức chuyển tiếp; trạng thái nghỉ thực tế được xác nhận sắc nét tại [classify-take-390-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-390-dark.png) và toàn bộ ảnh `review-*-dark.png`.)*

### 3.2 Take Mode — Mobile `375×812`, `390×844` & Reflow `320×812` (Light & Dark)
- Ảnh đối chiếu:
  - [classify-take-375-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-375-light.png) · [classify-take-375-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-375-dark.png)
  - [classify-take-390-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-390-light.png) · [classify-take-390-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-390-dark.png)
  - [classify-take-320-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-320-light.png) · [classify-take-320-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-320-dark.png)
- **`375×812` & `390×844`:** Lưới 4 cột xếp **2×2** gọn gàng; `classify-word-bank` bám sticky (`position: sticky`, `max-h-[28svh] overflow-y-auto`); `0px` horizontal overflow; nút `×` đạt `>= 40px`. Ở [classify-take-390-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-390-dark.png), độ tương phản Dark mode trên chip/cột/ví dụ đạt chuẩn sắc nét.
- **`320×812` reflow:** Lưới cột tự chuyển xuống **1 cột xếp dọc** (`/eɪ/` → `/ɒ/` → `/ɪ/` → `/ʌ/`), `0px` horizontal overflow. *(Ghi chú ngoài phạm vi `classify`: `QuizRuntimeHeader` dùng chung bị chật nhẹ nhãn `"ĐÃ LƯU"` / `"Hạn: 15/01"` ở `320px`; thanh `QuizNavigator` `sticky bottom-0` xuất hiện ở mốc `y ≈ 812px` trên ảnh `fullPage: true` là đặc tính bình thường của ảnh chụp toàn trang Playwright).*

### 3.3 Review Mode — `1440×900`, `768×1024`, `390×844`, `375×812`, `320×812` (Light & Dark)
- Ảnh đối chiếu:
  - [classify-review-1440-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-1440-light.png) · [classify-review-1440-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-1440-dark.png)
  - [classify-review-768-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-768-light.png) · [classify-review-768-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-768-dark.png)
  - [classify-review-390-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-390-light.png) · [classify-review-390-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-390-dark.png)
  - [classify-review-375-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-375-light.png) · [classify-review-375-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-375-dark.png)
  - [classify-review-320-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-320-light.png) · [classify-review-320-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-320-dark.png)
- Mở khóa `Transcript bài nghe` kèm highlight dẫn chứng đáp án (`Câu 1..Câu 9`); thanh `classify-review-summary` hiển thị `✓ Đúng 1 · ✗ Sai 0 · — Bỏ qua 9` + 2 tab `Bài làm của bạn` / `Đáp án chuẩn`.
- Dải `Từ chưa xếp (9)` hiển thị chip viền nét đứt kèm pill sửa màu `--verdict-correct` (`→ /ʌ/`, `→ /ɒ/`, `→ /eɪ/`, `→ /ɪ/`); chip đúng `✓ #1 built` trong cột `/ɪ/` nổi bật đúng token `--verdict-correct` / `--verdict-correct-soft` ở cả Light và Dark.
- Khối `Giải thích chi tiết` (`1. built ✓ Đúng Đáp án: /ɪ/` … `10. strange — Chưa trả lời Đáp án: /eɪ/`) sạch 100% `\t`, không lộ chữ cái `A/B/C/D`, không lộ secret/token, `0px` horizontal overflow trên đủ 5 kích thước × 2 theme (`375px` lưới 2×2, `320px` reflow 1 cột dọc).

---

## 4. Đối chiếu Traceability, Contract, NFR & Security

### 4.1 Acceptance Criteria (`AC-1`..`AC-35`) & Edge Cases (`EC-01`..`EC-18`)
- **`AC-1`..`AC-35`:** **`35/35 PASS`** *(tăng từ `34/35 PASS` ở Đợt 3 sau khi Đợt 3B đóng `P2-01` trên [study-pack-item-viewer.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.tsx), [preview-quiz-simulation.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/assignments/preview-quiz-simulation.tsx) và [quiz-paper.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/quiz-paper.tsx))*.
- **`EC-01`..`EC-18`:** **`18/18 PASS`** *(đã đóng hoàn toàn liên đới `P2-01` ở `EC-17` và `P2-02` sau `EC-11`)*.

### 4.2 Checklist Backend, Contract, DB Migration & Bảo mật (`BE-01`..`BE-18`)
- **`BE-01`..`BE-04` (`PASS`):**
  - Codec `\t` & helper live-typing/canonical trong [classify.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/lib/classify.ts) & [classify.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/lib/classify.test.ts): giữ khoảng trắng đang gõ, giữ `"\t" + example` khi đang gõ ví dụ trước tên cột, chuẩn hóa NFC, `formatClassifyAnswerDisplay` sạch `\t`, `shuffleClassifyIndices` FNV-1a + mulberry32 với anti-identity `n >= 3`, `removeClassifyColumn` & `swapClassifyColumns` cập nhật nhất quán cả `answer` lẫn `alts`.
  - Migration [0135_quiz_attempt_option_bank_snapshot.sql](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/db/src/migrations/0135_quiz_attempt_option_bank_snapshot.sql) (`ALTER TABLE \`quiz_attempt\` ADD \`option_bank_snapshot\` text;`), [_journal.json](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/db/src/migrations/meta/_journal.json) (`idx: 135`), [0135_snapshot.json](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/db/src/migrations/meta/0135_snapshot.json) và [quiz-attempt-option-bank-snapshot-migration.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/quiz-attempt-option-bank-snapshot-migration.test.ts) xác minh chạy xanh trên DB mới và DB có sẵn `quiz_attempt` cũ (`option_bank_snapshot IS NULL`).
- **`BE-05`..`BE-06` (`PASS`):** Write-once snapshot tại [student.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/student.ts) & [student-practice.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/student-practice.ts) (gồm `buildFlattenedPracticeGroups` / `buildPracticeOptionBankSnapshot` tính `startIndex` cộng dồn qua nhiều part) và read precedence `applyOptionBankSnapshot` trên đủ 4 endpoint (`quiz`, `summary`, `detail`, `grading?v=2` trong [grading.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/grading.ts)); kịch bản phá hoại sửa/đảo cột + `DELETE assignment_test` (`test_id = NULL`) được chứng minh xanh tại [student-classify.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/student-classify.test.ts).
- **`BE-07` (`PASS`):** `.strict()` rolling-deploy safety (`stem`, `optionBank`, `groups`, `type: "classify"` chỉ emit khi có câu `classify`; attempt non-classify giữ nguyên 100% shape JSON cũ) được xác minh tại [student-quiz.contracts.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/student-quiz.contracts.test.ts) & [student-classify.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/student-classify.test.ts).
- **`BE-08`..`BE-12` (`PASS`):** `hasLeadingEmptyClassifyTitle` kiểm tra **trước `.trim()`** (gồm cả [contracts.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/contracts.ts), [library-contracts.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/library-contracts.ts), [assignment-service.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/lib/assignments/assignment-service.ts), [composer-transitions.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/assignments/composer-transitions.ts), và [server.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/lib/mcp/server.ts)); chống trùng NFC `normalizeClassifyColumnTitle`; trần cứng `2..8` cột đồng nhất trên cả Web lẫn Admin Library; `allowsOptionBankReuse`; `AC-8` mixed-type isolation; `keepBank` chặn rò `\t` khi chuyển `classify ↔ match`.
- **`BE-13` (`PASS`):**
  - [ielts-band.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/lib/ielts-band.ts): `estimateObjectiveIeltsBand` trả `null` khi `isClassify === true` và giữ rule ẩn cho `classType === "communication"`.
  - [openai-generator.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/lib/quiz-explanation/openai-generator.ts): format `A. /eɪ/ (ví dụ mẫu: place)`, 0 `\t`.
  - [study-pack-clone.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/lib/study-pack-clone.ts) & [admin-library.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/admin-library.ts#L2271) (`optionBank = serializedOptionBank` trong `promptAttemptGuardSql`): propagate & `@superseded` khi sửa ví dụ sau `\t`.
  - [option-bank-list.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/option-bank-list.tsx) phòng vệ gọi `classifyColumnTitle`; MCP catalog & tools pass.
- **`BE-14` (`7/7` Sync-Tests `PASS`):** Toàn bộ 7 file sync-test đã cập nhật và chạy xanh:
  1. [assignment-presets.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/editor/assignment-presets.test.ts)
  2. [assignment-question-schema.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/assignment-question-schema.test.ts)
  3. [library-contracts.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/library-contracts.test.ts)
  4. [admin-library.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/routes/admin-library.test.ts)
  5. [assignment-rich-text-contract.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/assignment-rich-text-contract.test.ts)
  6. [practice-type-catalog.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/lib/practice-type-catalog.test.ts)
  7. [library-quiz-preview.test.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/lib/library-quiz-preview.test.ts)
- **`BE-15`..`BE-18` (`PASS`):** `409 PROMPT_CONTENT_LOCKED` cho sửa ví dụ sau `\t` + `200` cho metadata; `409 in_progress` + 0 leak ở `GET /quiz`; IDOR/RBAC; XSS render hoàn toàn dạng text node (0 `dangerouslySetInnerHTML`).

### 4.3 UI/UX, A11y & 21 `data-testid` (`UI-01`..`UI-13`)
- **`UI-01`..`UI-13`: `13/13 PASS`**, **`21/21 data-testid`** khớp chính xác bảng §7 [ux-spec.md](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/ux-spec.md) (bao gồm `classify-editor-add-word-{colId}`).
- [classify-board.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/classify-board.tsx) (`QuizClassifyBoard`) đặt **ngoài** `AnnotatableTextSurface` trong [quiz-paper.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/quiz-paper.tsx); `0` lồng `<button>` trong `<button>`; focus restoration không rơi về `document.body`; duy nhất `1` `classify-live-region` (`aria-live="polite"`).
- **Vệ sinh repo & bảo mật POT:** `git status -sb` sạch, không có file rác ngoài phạm vi (không có file bẩn từ `design:compare`); không chứa secret/token/log nhạy cảm trong diff, ảnh POT hay báo cáo.

---

## 5. Danh sách Lỗi & Phát hiện (`P0` / `P1` / `P2` / `P3`)

- **Trạng thái sau Re-Gate Đợt 3C:** `0 P0` · `0 P1` · `0 P2` · `0 P3` còn mở (`4/4` phát hiện Đợt 3 đã được xác minh đóng tại Mục 6).
- **`P0 Blocker`:** Không có (`0`).
- **`P1 High`:** Không có (`0`).

### `P2-01` (Medium) — `StudyPackItemViewer` xử lý sai mixed-group `library_test_part` bắt đầu bằng `classify` và chưa đọc `detail.groups` cho `library_exercise` nhiều nhóm — [ĐÃ ĐÓNG — Re-Gate Đợt 3C]
- **Vị trí:**
  - [study-pack-item-viewer.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.tsx#L153-L167), [L465-L466](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.tsx#L465-L466), [L758-L777](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.tsx#L758-L777)
  - Liên quan: [study-pack-clone.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/server/src/lib/study-pack-clone.ts#L1370-L1375), [contracts.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/api/src/contracts.ts#L7208)
- **Nguyên nhân:**
  - *(a)* Dòng `465–466` dùng `const isClassify = isClassifyType(typeId) || isClassifyQuiz(detail.questions, detail.type);`. Với một `library_test_part` trộn nhóm có Nhóm 1 `classify` + Nhóm 2 `tfng`/`mcq` (vốn được `flattenLibraryTestPart` gán `detail.type === "classify"`), `isClassify` trả `true` nên toàn bộ câu của nhóm 2 cũng bị đưa vào `<ClassifyPreviewBoard>` dưới mục `"Từ chưa gán cột"`.
  - *(b)* Với `library_exercise` nhiều nhóm (`groups.length > 0`), `contracts.ts` dòng `7208` quy định top-level `optionBank` phải là `[]` vì cột nằm trên `groups[i].optionBank`. Do `StudyPackItemViewer` chưa đọc `detail.groups`, cả Tab `Đề & Đáp án` (dòng `767`) lẫn `toQuizSimulation` (dòng `153`) nhận `optionBank: []` → hiển thị `"Chưa có cột phân loại."`.
- **Cách tái hiện:**
  1. Tạo `library_test_part` có Nhóm 1 `classify` (`2` câu) + Nhóm 2 `tfng` (`2` câu), gán vào Study Pack rồi mở xem trong `StudyPackItemViewer` → thấy `2` câu `tfng` bị liệt kê ở `"Từ chưa gán cột"`.
  2. Hoặc mở một `library_exercise` có `groups: [{ type: "classify", optionBank: [...] }]`, `optionBank: []` trong `StudyPackItemViewer` → thấy `"Chưa có cột phân loại."`.
- **Đề xuất sửa cho Hải:** Đổi dòng `465` thành `const isClassify = isClassifyQuiz(detail.questions, detail.type);` (chỉ dùng nhánh bảng thuần khi mọi câu đều là `classify`), đồng thời hỗ trợ resolve `optionBank` từ `detail.groups` (hoặc render theo từng group qua `ClassifyPreviewBoard` / `QuestionKeyCard` và truyền `groups` vào `toQuizSimulation`) khi `detail.groups && detail.groups.length > 0`.

### `P2-02` (Medium) — Quick `<Select>` ở khu `"Từ chưa gán cột"` của `ClassifyBoardEditor` chưa gỡ trùng mã cột mới khỏi `alts` — [ĐÃ ĐÓNG — Re-Gate Đợt 3C]
- **Vị trí:** [classify-board-editor.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/editor/classify-board-editor.tsx#L701-L709) (đối chiếu với drawer `Chuyển cột` ở [L525-L534](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/editor/classify-board-editor.tsx#L525-L534)).
- **Nguyên nhân:** Handler `onChange` ở dòng `704–708` chỉ gọi `updateItem(itemIndex, { answer: event.target.value.trim().toUpperCase() })` mà chưa lọc bỏ `nextCol` ra khỏi `item.alts` như logic trong drawer ở dòng `525–534`.
- **Cách tái hiện:** Tạo 3 cột `A`, `B`, `C` và 1 từ có `answer = "A"`, `alts = "C"` → xóa cột `A` (từ chuyển sang khu `"Từ chưa gán cột"` với `answer = ""`, `alts = "B"` sau khi dịch lùi) → dùng quick `<Select>` ngay dưới card từ chưa gán để chọn `"B"` → tạo trạng thái `answer = "B", alts = "B"`, khiến `optionBankIssue` / server từ chối khi bấm Lưu `ready`. *(Workaround hiện có: mở drawer chi tiết từ chọn `Chuyển cột` hoặc bỏ tick cột `"B"` ở phần đáp án phụ).*
- **Đề xuất sửa cho Hải:** Tách helper cập nhật `answer` + lọc trùng `alts` từ dòng `525–534` và dùng chung trong `onChange` dòng `704–708`.

### `P3-01` (Low) — Nhấn `Escape` trong Admin `TestPreviewOverlay` khi đang chọn chip `classify` đóng luôn overlay — [ĐÃ ĐÓNG — Re-Gate Đợt 3C]
- **Vị trí:** [test-preview-overlay.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/admin/src/components/library/test-preview-overlay.tsx#L80-L83) (tương tác với [classify-board.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/classify-board.tsx#L508-L525)).
- **Nguyên nhân:** Listener `keydown` trên `document` của `TestPreviewOverlay` đăng ký trước listener của `QuizClassifyBoard` và không kiểm tra `event.defaultPrevented`, nên phím `Escape` đóng ngay overlay thay vì chỉ hủy chọn chip đang chọn.
- **Đề xuất sửa:** Kiểm tra `if (event.defaultPrevented) return;` trong `TestPreviewOverlay` kết hợp đăng ký listener hủy chọn `Escape` của `QuizClassifyBoard` ở pha capture (hoặc kiểm tra chip `[data-selected="true"]` trong overlay trước khi gọi `onCloseRef.current()`).

### `P3-02` (Low — Test harness) — Ảnh POT `classify-take-1440-dark.png` chụp giữa pha CSS transition `duration-150` — [ĐÃ ĐÓNG — Re-Gate Đợt 3C]
- **Vị trí:** [student-quiz-classify.spec.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/e2e/specs/student-quiz-classify.spec.ts#L152-L166), [L668-L689](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/e2e/specs/student-quiz-classify.spec.ts#L668-L689).
- **Nguyên nhân:** `maybeCapturePot` gọi `page.screenshot(...)` ngay sau `setTheme(page, "dark")` mà chưa tắt animation (`animations: "disabled"` hoặc `page.emulateMedia({ reducedMotion: "reduce" })`), làm frame POT `1440-dark` bắt đúng giữa pha transition `150ms`.
- **Đề xuất sửa:** Thêm `animations: "disabled"` vào `page.screenshot(...)` trong `maybeCapturePot` hoặc gọi `await page.emulateMedia({ reducedMotion: "reduce" })` trước vòng lặp chụp POT.

---

## 6. Re-Gate Đợt 3C — Xác minh Độc lập sau Bản vá Đợt 3B

### 6.1 Phạm vi thay đổi Đợt 3B & tính toàn vẹn gói không chạm
- Kiểm tra timestamp chỉnh sửa thực tế trên worktree `/data/projects/teacher-os-feat-drag-drop-classify`: Đợt 3B chỉ chạm `10` file trong `packages/ui`, `apps/web`, `apps/admin`, `apps/e2e` (`05:19–05:27 UTC` ngày `2026-12-16`); `0` file trong `apps/server`, `packages/db`, `packages/api` bị chỉnh sửa sau Đợt 3 (`04:58 UTC`).
- Do 3 package backend không thay đổi sau Đợt 3, kết quả kiểm định Đợt 3 của `@teacher-os/db` (`23/23` files, `153/153` tests), `@teacher-os/api` (`68/68` files, `849 passed | 1 skipped`), `server` (`197/197` files xác minh xanh), và `pnpm validate:study-packs` (`0` violations) giữ nguyên hiệu lực đối chiếu.
- QA không sửa bất kỳ file mã nguồn sản phẩm nào (`packages/**`, `apps/**`).

### 6.2 Xác nhận trạng thái đóng `4/4` phát hiện

| Mã lỗi | Trạng thái | Bằng chứng xác minh trực tiếp trên mã nguồn, test hồi quy & POT |
| :--- | :---: | :--- |
| **`P2-01`** | **`CLOSED`** | Kiểm tra trực tiếp [study-pack-item-viewer.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.tsx): bổ sung `hasValidGroups` (`L117–128`), `hasGroupedClassify` (`L590–595`), sửa `isClassify = !hasGroupedClassify && isClassifyQuiz(detail.questions, detail.type)` (`L596–597`), render per-group qua `ClassifyPreviewBoard` + `ClassifyExplanationList` cho group `classify` và `QuestionKeyCard` (format `formatClassifyAnswerDisplay` sạch `\t`) cho group khác (`L882–1000`), và truyền `mappedGroups`/`resolvedType`/`hasGroupOptionBank` trong `toQuizSimulation` (`L130–220`). Kiểm tra [preview-quiz-simulation.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/assignments/preview-quiz-simulation.tsx#L113-L157) (`resolveOptionBankForQuestion` & `effectiveType` cho từng câu `classify` trong `AttemptCompactList`) và [quiz-paper.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/quiz-paper.tsx#L862-L878) (`isClassifyPart`/`allPartsClassify`/`showDetailBank`). Xác minh **3 test hồi quy mới** trong [study-pack-item-viewer.test.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/web/src/components/study-packs/study-pack-item-viewer.test.tsx#L756-L1032) covering mixed-type flat `library_test_part`, grouped mixed `classify + tfng`, và grouped `library_exercise` với `optionBank: []` (`web`: `3047 → 3050` tests xanh). |
| **`P2-02`** | **`CLOSED`** | Kiểm tra trực tiếp helper dùng chung `assignWordColumn` ([classify-board-editor.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/editor/classify-board-editor.tsx#L204-L216)) chuẩn hóa `nextCol` và lọc trùng khỏi `item.alts` trước khi gọi `updateItem`, được gọi đồng nhất ở cả drawer `Chuyển cột` (`L539–541`) và quick `<Select>` vùng `"Từ chưa gán cột"` (`L711–713`). Xác minh **1 test hồi quy mới** trong [classify-board-editor.test.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx#L261-L290) (`@teacher-os/ui`: `564 → 565` tests xanh). |
| **`P3-01`** | **`CLOSED`** | Kiểm tra trực tiếp [classify-board.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/packages/ui/src/components/quiz/classify-board.tsx#L506-L545): đăng ký listener ở capture phase (`document.addEventListener("keydown", onDocumentKeyDown, true)` và cleanup khớp `true`), gọi `event.preventDefault()` khi nhấn `Escape` để bỏ chọn chip + trả focus. Kiểm tra [test-preview-overlay.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/admin/src/components/library/test-preview-overlay.tsx#L80-L84): thêm guard `if (event.defaultPrevented) return;`. Xác minh **1 test hồi quy mới** nhấn `Escape` 2 lần (lần 1 bỏ chọn chip, không gọi `onClose`; lần 2 đóng overlay) trong [test-preview-overlay.test.tsx](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/admin/src/components/library/test-preview-overlay.test.tsx#L634-L739) (`admin`: `301 → 302` tests xanh). |
| **`P3-02`** | **`CLOSED`** | Kiểm tra trực tiếp `animations: "disabled"` trong `maybeCapturePot` tại [student-quiz-classify.spec.ts](file:///data/projects/teacher-os-feat-drag-drop-classify/apps/e2e/specs/student-quiz-classify.spec.ts#L159-L167). Mở và kiểm định trực quan trực tiếp ảnh POT mới (`20/20` file cập nhật `2026-12-16 05:34 UTC`): [classify-take-1440-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-1440-dark.png), [classify-take-768-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-768-dark.png), [classify-take-375-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-375-dark.png) cùng spot-check [classify-take-320-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-320-dark.png), [classify-take-1440-light.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-take-1440-light.png), [classify-review-1440-dark.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/reports/classify-review-1440-dark.png) — xác nhận Dark mode ở trạng thái nghỉ hoàn toàn sắc nét (nền thẻ tối, viền chip/cột rõ ràng, thanh tiêu đề cột `dark:bg-secondary dark:border-t-primary`, IPA `/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/` không `uppercase` hay `font-mono`), không còn pha transition `150ms`. |

### 6.3 Bảng Lệnh Kiểm chứng Độc lập Đợt 3C (sau chỉnh sửa cuối)

| STT | Lệnh kiểm chứng thực tế | Exit | Thời lượng | Kết quả quan sát trực tiếp |
| :-: | :--- | :-: | :-: | :--- |
| 1 | `node -v` | `0` | — | `v24.24.0` |
| 2 | `pnpm exec biome check .` | `0` | 8s *(wall 11s)* | `Checked 3023 files in 8s`; `0` errors, `177` pre-existing warnings, `14` infos (`0` errors & `0` warnings trên `10/10` file Đợt 3B khi kiểm tra riêng trong `114ms`). |
| 3 | `pnpm exec turbo run check-types --concurrency=2` | `0` | 806ms | `Tasks: 14 successful, 14 total` (`14 cached`). |
| 4 | `pnpm --filter @teacher-os/ui test` | `0` | 26.84s | `Test Files 50 passed (50)`, `Tests 565 passed (565)`. |
| 5 | `pnpm --filter admin test` | `0` | 18.23s | `Test Files 36 passed (36)`, `Tests 302 passed (302)`. |
| 6 | `pnpm --filter student test` | `0` | 51.45s | `Test Files 97 passed (97)`, `Tests 1007 passed (1007)`. |
| 7 | `pnpm --filter web test` | `0` | 144.52s *(wall 2m27s)* | `Test Files 257 passed (257)`, `Tests 3050 passed (3050)`. |
| 8 | `pnpm exec turbo run build --concurrency=2` | `0` | 438ms | `Tasks: 7 successful, 7 total` (`7 cached`). |
| 9 | `E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-classify.spec.ts` | `0` | 1.3m *(wall 1m24s)* | `4 passed` (`3.9s`, `10.3s`, `5.3s`, `9.5s`). |
| 10 | Đối chiếu gói backend không thay đổi sau Đợt 3 (`@teacher-os/db`, `@teacher-os/api`, `server`, `validate:study-packs`) | `0` | Đợt 3 | Giữ nguyên kết quả xanh Đợt 3 (`db 153/153`, `api 849/850 (1 pre-existing skip)`, `server 197/197 files`, `validate:study-packs 0 violations`). |

### 6.4 Vệ sinh Repo & Chốt Verdict Cuối cùng
- **`git status -sb`:** Sạch file rác (`120` dòng trên nhánh `feat/drag-drop-classify-exercise`, đúng phạm vi file nguồn/test của tính năng, thư mục `plans/261216-drag-drop-classify-exercise/` và đúng `20/20` ảnh POT `plans/reports/classify-*.png`; `0` file tạm ngoài phạm vi).
- **Giới hạn môi trường còn lại (không phải lỗi code):** `pnpm design:compare` phía `design` bị chặn clone repo private `vinh19410/teacheros-design-v2` tại [fetch-design.sh](file:///data/projects/teacher-os-feat-drag-drop-classify/scripts/design-compare/fetch-design.sh#L147) (đã bù đắp bằng `pnpm test:design-compare` `37/37` pass + `capture.mjs --side app` `216 ảnh, 0 lỗi` + kiểm tra trực quan `20/20` ảnh POT).
- **Verdict cuối cùng:** **`PASS`** (`0 P0` · `0 P1` · `0 P2` · `0 P3`).
