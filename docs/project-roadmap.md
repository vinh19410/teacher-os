# Project Roadmap

## Mục đích

Đưa Cô Mỹ Dạy Tiếng Anh (Teacher OS) từ nền tảng dữ liệu đã persist sang vận hành lớp thật qua pilot có kiểm soát. Roadmap này là nguồn trạng thái hiện tại cho người và AI collaborator; mỗi mốc được mirror 1:1 thành GitHub milestone (kèm issue tổng + issue con) trong repo `vinh19410/teacher-os`. Chi tiết tư vấn, kế hoạch thực thi và bằng chứng lịch sử ở `plans/`.

## Nguyên tắc tổ chức

- **Vertical slice theo giá trị**: mỗi mốc kết thúc khi giáo viên dùng được end-to-end một nhóm tính năng, không phải khi hết việc kỹ thuật.
- Mỗi mốc bắt buộc có 3 khối: **DÙNG ĐƯỢC** (hoạt động thật end-to-end), **CHƯA DÙNG ĐƯỢC** (bị loại rõ ràng tại mốc đó), **DOD** (checklist evidence-based).
- M1–M2 chạy trên **staging**; go-live production là mốc riêng (M3); pilot (self-pilot) sau go-live.
- Không đặt deadline theo tuần — tiến độ đo bằng DOD, không bằng lịch.

## Phạm vi đã chốt

- Một người full-time; pilot là **self-pilot** (đổi 2026-09-17): chính tác giả vận hành 2–3 lớp trên production theo nhịp thật — data thật nếu có, nếu không dùng dữ liệu mô phỏng nhưng vẫn vận hành hằng ngày như giáo viên thật (solo dev không tìm được giáo viên ngoài cho pilot).
- Luồng vận hành xuyên suốt: học viên/lớp → buổi học → điểm danh và tiến độ → ghi nhận thu phí.
- Có browser E2E cho luồng lõi, log phản hồi pilot và triage lỗi.

Không thuộc roadmap này: parent login, Zalo/GCal, dark mode. Chỉ thay đổi non-goal khi pilot chứng minh nó đang chặn vận hành lớp.

Đổi định hướng 2026-10-25: mời và quản trị nhiều giáo viên/nhân sự **không còn là non-goal dài hạn** — sản phẩm được phép mở rộng cho trung tâm nhiều nhân sự. Mốc M1–M5 vẫn giữ phạm vi một giáo viên; phần mở rộng nằm ở mục "Định hướng quý sau" bên dưới.

Đổi định hướng 2026-10-31: app chạy **single-org theo chính sách** (allowlist `TEACHER_EMAILS`, [plan #513](../plans/261031-1759-513-single-org-owner-mode/plan.md)) — chỉ chủ app dùng app giáo viên và chỉ học viên của chủ app dùng portal. Schema multi-org (`organization`, `membership`, `orgId`) được giữ để thương mại hoá sau.

## Các mốc

Trạng thái: `Chưa bắt đầu` → `Đang thực hiện` → `Hoàn thành` hoặc `Blocked`. Mỗi mốc có GitHub milestone tương ứng (số issue tổng ghi kèm).

### M1 — Vận hành lớp học được (Class operations) · GitHub milestone: M1

Trạng thái: **Hoàn thành** (2026-08-23) — evidence bằng E2E CI harness (Playwright + local D1). Staging smoke org-mới chuyển vào M3 khi #41 unblock.

**DÙNG ĐƯỢC khi hoàn thành** (staging):
- Đăng nhập Google/email + bootstrap org.
- Tạo lớp với loại lớp + lịch structured; thêm học viên + enroll vào lớp.
- Syllabus CRUD (module → lesson).
- Tạo/sửa/hủy buổi học sinh từ lịch lớp.
- Check-in/điểm danh buổi học; tiến độ lớp derive từ lesson thật.
- Dashboard "buổi hôm nay" + học viên rủi ro từ data thật; nav tuần lịch hoạt động.

**CHƯA DÙNG ĐƯỢC tại M1**: tạo invoice (modal no-op), tạo assignment, tạo/gửi report, settings persist, chưa live production, E2E chỉ có luồng lớp.

**DOD**:
- [x] Org mới trên staging: tạo lớp có lịch → sinh buổi tương ứng, hiển thị đúng trên /schedule, nav tuần hoạt động. *(evidence: E2E spec #76 cover luồng; staging smoke defer M3 vì #41)*
- [x] Sửa/hủy buổi không làm hỏng buổi khác; check-in đúng trạng thái sau hard reload. *(evidence: PR #71 API + PR #76 E2E reload path)*
- [x] Dashboard 0 con số hardcode trong pilot view. *(evidence: PR #72)*
- [x] E2E CI xanh: login → tạo lớp có lịch → thấy buổi → check-in → reload giữ data. *(evidence: PR #76 merged 2026-08-22; workflow E2E xanh nhiều lần liên tiếp)*
- [x] 0 CTA no-op trong luồng classes/schedule. *(evidence: PR #74 gỡ fake chrome + PR #75 wire nav thật)*

### M2 — Thu học phí được (Money loop) · GitHub milestone: M2

Trạng thái: **Hoàn thành** (2026-08-30) — evidence bằng E2E CI workflow xanh trên develop (@53fd2f2, PR #137) + server tests cho idempotency mark-paid.

**DÙNG ĐƯỢC khi hoàn thành**: tất cả M1 + tạo invoice cho enrollment (amount, due, note), mark-paid, tổng thu/chưa thu từ data thật.

**CHƯA DÙNG ĐƯỢC tại M2**: tạo assignment, tạo/gửi report, settings persist, chưa live production.

**DOD**:
- [x] AddInvoiceModal tạo invoice thật; hiện trong bảng sau reload. *(evidence: PR #136 — E2E spec `create-invoice.spec.ts` test 1: submit → POST /api/invoices 201 → row hiện, giữ sau reload)*
- [x] Mark-paid idempotent, đúng trạng thái sau reload. *(evidence: server test `kernel.test.ts` "mark-paid persists through snapshot and paid replay overwrites method" — replay 200, vẫn paid; E2E assert trạng thái paid + KPI giữ nguyên sau reload)*
- [x] Totals tuition = tổng từ invoice thật. *(evidence: PR #137 — E2E assert KPI Đã thu/Còn nợ từ invoice thật, baseline 0đ, flip sau mark-paid, giữ sau reload; unit test `tuition-from-kernel.test.ts`)*
- [x] E2E CI xanh: tạo invoice → mark paid → reload. *(evidence: workflow E2E success trên develop @53fd2f2 — `apps/e2e/specs/create-invoice.spec.ts` chạy trong `e2e.yml`)*
- [x] 0 CTA no-op trong luồng tuition. *(evidence: 3 CTA duy nhất trên /tuition đều wired thật — row gói navigate, "+ Tạo hóa đơn" mở modal POST thật, "Đã nhận" chạy `mark-invoice-paid` qua command bus; E2E đếm POST xác nhận)*

### M3 — Go-live production · GitHub milestone: M3

Trạng thái: **Hoàn thành** (2026-08-31) — GO trên release `235275c` sau r2 + r2.1; evidence [UAT r2 (2026-08-30)](../plans/260819-2034-production-readiness/reports/uat-evidence-phase-06-r2-2026-08-30.md) + [UAT r2.1 (2026-08-31)](../plans/260819-2034-production-readiness/reports/uat-evidence-phase-06-r2.1-2026-08-31.md). Ghi chú: Google OAuth leg theo deviation operator-approved (email-auth evidence + authorize precheck pass); vòng Google round-trip thật được verify khi pilot đầu tiên sign-in Google production (M4 — nay là self-pilot).

**DÙNG ĐƯỢC khi hoàn thành**: M1+M2 live trên production domain HTTPS, Google OAuth production (redirect URI đăng ký + precheck pass; round-trip thật chờ M4 theo deviation), có runbook hỗ trợ/rollback.

**CHƯA DÙNG ĐƯỢC tại M3**: pilot chưa bắt đầu; tạo assignment, tạo/gửi report, settings persist.

**DOD**:
- [x] 5 operator inputs #41 đóng (domain/APP_DOMAIN, Google redirect URI, UAT account, Safari runner, sign-off). *(evidence: r2 topology gate + sign-off row pre-deploy `24132d9`; Safari runner unlocked 2026-08-31 qua Accessibility grant — r2.1)*
- [x] D1 migration drill pass có evidence (phase 2 production-readiness). *(evidence: phase-02 success criteria [x] — throwaway-D1 proof repaired `0006`, ledger 2026-08-20 + runbook RPO/RTO section)*
- [x] Live UAT phase 6 re-run: GO — sign-in → bootstrap org → CRUD kernel → reload pass trên production. *(evidence: r2.1 — Chrome r2 + Safari r2.1 đều 6/6 pass incognito; unified GO table toàn pass)*
- [x] Deploy Alchemy production thành công + rollback rehearsed. *(evidence: deploy CI run 33313994693 `/readyz` smoke pass r2; rollback rehearsed = phase-02 restore drill + runbook code-rollback path)*
- [x] #28, #30, #41, #48 đóng với evidence. *(evidence: các issue comment + close kèm link r2/r2.1, 2026-08-31)*

### M4 — Pilot vận hành (self-pilot) · GitHub milestone: M4

Trạng thái: **Đang thực hiện** (2026-09-18) — #67 labeled in progress; board In progress. DOD chưa đạt.

Đổi phạm vi 2026-09-17: từ "1 giáo viên ngoài" sang **self-pilot** — solo dev không tìm được giáo viên nào cho pilot; người vận hành là chính tác giả trên production. Evidence self-pilot mang author bias (không phát hiện được friction UX mà chỉ người ngoài mới gặp) → decision record M5 phải ghi rõ provisional.

**DÙNG ĐƯỢC khi hoàn thành**: tác giả tự vận hành M1–M3 hằng ngày trên production như giáo viên; pilot log chạy.

**CHƯA DÙNG ĐƯỢC tại M4**: pilot vận hành chưa bắt đầu. Tạo assignment, tạo/gửi report, settings persist đã lên production (release 0.0.4, 2026-09-18). *(Cập nhật 2026-10-05: feature settings persist đã bị gỡ — trang `/settings` + API `/api/kernel/settings` xoá theo issue #321 vì không tính năng nào dùng; bảng DB giữ nguyên.)*

**DOD**:
- [ ] Org thật trên production do tác giả onboard và vận hành ≥2 lớp theo lịch (data thật nếu có, nếu không dữ liệu mô phỏng vận hành theo nhịp thật); sign-in Google production thành công (đóng deviation OAuth từ M3).
- [ ] Hoạt động ≥8/10 ngày làm việc, liên tục ≥2 tuần.
- [ ] Pilot log có severity/frequency/workflow impact (ghi rõ evidence là self-pilot).
- [ ] 0 mất dữ liệu xác nhận sau reload.
- [ ] 0 pilot blocker mở quá 1 ngày làm việc.

### M5 — Ổn định & quyết định · GitHub milestone: M5

Trạng thái: **Đang thực hiện** (2026-09-21) — DOD-1 (#69) có evidence; metrics + decision record (#70) chưa bắt đầu.

**DÙNG ĐƯỢC khi hoàn thành**: bản ổn định sau pilot + decision record quý sau.

**CHƯA DÙNG ĐƯỢC tại M5**: feature mới theo quyết định (ứng viên đầu: assignment create, report create — ứng viên "settings persist" đã loại 2026-10-05, feature bị gỡ theo issue #321 — chỉ thêm nếu pilot chứng minh blocker).

**DOD**:
- [x] Toàn bộ pilot blocker fix; regression E2E xanh. *(evidence: pilot log 0 blocker — pilot chưa bắt đầu nên không có blocker nào để fix, triage 5 nguồn trong [evidence report](../plans/260921-0505-issue69-m5-pilot-blockers-regression-e2e/reports/evidence-regression-e2e.md); regression E2E xanh — local 66 pass/0 fail tại `beda711` + CI workflow E2E xanh trên develop `e41c0a3` và trên PR của issue này; ghi chú: DOD-1 được đóng ở dạng vacuous — nếu pilot (#67) bắt đầu và ghi blocker, dòng này mở lại)*
- [ ] Metrics pilot tổng hợp (completion, support burden, critical errors).
- [ ] Decision record 1 trang: mở rộng / lặp pilot / đổi hướng + top 3 blockers theo frequency. Evidence là self-pilot → ghi rõ provisional; nếu chọn mở rộng, bước kế tiếp là pilot với giáo viên thật.
- [ ] `docs/project-roadmap.md` cập nhật phạm vi quý sau theo quyết định.

## Mini project: Admin console & Thư viện đề (plan #413)

Trạng thái: **Hoàn thành** (2026-10) — mini project chạy song song M5, không thuộc DOD mốc nào.

Console quản trị độc lập (`apps/admin`, origin riêng `admin.<domain>` / dev 8004, E2E 8104) để vận hành soạn đề Reading/Listening dùng chung cho cả hệ thống:

- Ba lớp gate: sign-up chỉ cho email trong `ADMIN_EMAILS` (`ADMIN_SIGNUP_FORBIDDEN`), `requireAdmin` kiểm `role='admin'` ∧ `email_verified` ∧ email ∈ `ADMIN_EMAILS` mỗi request, CSRF write theo `ADMIN_ORIGINS`.
- API `/api/admin/library` nằm ngoài kernel tree; audio đề Listening lưu bucket R2 riêng `library-audio` (dev/E2E: FS store).
- Màn hình: danh sách/filter bộ đề, soạn part theo slot catalog (Reading 3 passage, Listening 4 section), upload + phát audio, kiểm điều kiện xuất bản (`validateTestReady`), xuất bản/hạ nháp/xóa.
- E2E: `apps/e2e/specs/admin-auth.spec.ts`, `admin-library-reading.spec.ts`, `admin-library-listening.spec.ts`.

## Định hướng quý sau (đề xuất, chưa có milestone GitHub)

Quyết định 2026-10-25: (1) mở rộng được cho trung tâm nhiều nhân sự; (2) đưa AI vào roadmap. Nguồn đối chiếu: [so sánh feature Selfomy One vs Cô Mỹ Dạy Tiếng Anh (Teacher OS)](../plans/reports/research-261025-2315-selfomy-vs-teacher-os-feature-gap.md). Mục này chưa mirror thành milestone; khi chốt phạm vi từng giai đoạn thì tạo milestone + issue và chuyển thành mốc có DOD.

- **Giai đoạn A — AI trợ giảng:** nhập đề bằng AI, tạo bài tập bằng AI, chấm Writing/Speaking bằng AI, trợ giảng chat. Nhà cung cấp LLM chưa chọn (nên có lớp trừu tượng nhà cung cấp). **A0 (gói subscription/credit theo org) hoãn** tới khi qua cổng thương mại hoá; trong chế độ single-org hiện tại, AI dùng cho chủ app và không tính tiền theo gói. Khi mở thương mại hoá, chi phí AI do hệ thống trả và tính vào gói subscription của giáo viên (đo lượng dùng AI theo org, hạn mức theo gói; gói đề xuất 200–500 nghìn đồng/tháng: Cơ bản 200.000 đ/70 credit, Chuyên nghiệp 350.000 đ/130 credit, Nâng cao 500.000 đ/200 credit; chi tiết tại [báo cáo tư vấn AI](../plans/reports/advise-261025-2328-ai-model-selection-cost-and-pricing.md)).
- **Giai đoạn B — Vận hành lớp mở rộng:** phòng thi ảo và đề thử công khai cho khách vãng lai, dashboard bài chờ chấm/lớp chưa điểm danh, màn điểm danh theo ngày, lịch tháng/ngày + lịch nghỉ, công nợ theo học viên, thông báo gửi thật.
- **Giai đoạn C — Nhiều nhân sự (hoãn tới khi qua cổng thương mại hoá):** mời giáo viên/nhân sự vào org, phân quyền theo vai trò, gán giáo viên cho lớp (hiện bảng `class` chưa có cột giáo viên), sau đó mới tới chấm công, nhân viên chăm sóc/mục tiêu bán hàng, đa cơ sở. Đã có phần nền: trung tâm do super admin tạo, lời mời chủ trung tâm và giáo viên đứng lớp, phân lớp và quyền theo lớp.
- **Để sau:** CMS website cho từng trung tâm, tổng đài, sổ thu chi đầy đủ, biểu mẫu.

### Cổng thương mại hoá

Tiêu chí đề xuất để chuyển từ chế độ single-org (phục vụ chủ app) sang mở đăng ký/thương mại hoá cho giáo viên khác (user chỉnh lại ngưỡng khi cần):

1. Chủ app vận hành lớp thật liên tục ít nhất **8 tuần** trên production.
2. **4 tuần liền** không có lỗi chặn vận hành (lỗi khiến phải quay về làm tay).
3. Các việc lặp lại hằng tuần (điểm danh, thu phí, giao và chấm bài) đều làm trên app, không còn sổ tay hay bảng tính song song.

Khi qua cổng: bỏ ràng buộc fail-closed của `TEACHER_EMAILS` trên production, sau đó mở lại **A0 (subscription/credit theo org)** và **Giai đoạn C (nhiều nhân sự)**.

## Thước đo thành công

- Staging UAT pass toàn bộ luồng sign-in → lớp/học viên/enrollment → buổi học → reload.
- CI có ít nhất hai E2E workflow xanh: vận hành lớp và tạo/thu invoice.
- Không còn CTA no-op trong luồng đã chọn (classes/schedule/tuition).
- Người self-pilot có hoạt động vận hành ít nhất 8 trong 10 ngày làm việc pilot.
- Không có mất dữ liệu được xác nhận sau reload trong pilot.
- Cuối M5 có quyết định viết rõ "mở rộng / lặp pilot / đổi hướng" kèm top 3 blockers theo frequency.

## Quy ước cập nhật

Mỗi lần hoàn thành một mốc hoặc một hạng mục có thể ảnh hưởng DOD:

1. Cập nhật trạng thái mốc trong file này (`Chưa bắt đầu` → `Đang thực hiện` → `Hoàn thành` hoặc `Blocked`).
2. Tick mục DOD kèm link bằng chứng (E2E run, UAT evidence, deploy record); đồng bộ trạng thái GitHub milestone tương ứng (đóng milestone khi mọi mục DOD có evidence).
3. Ghi blocker hoặc thay đổi phạm vi chỉ khi chúng ảnh hưởng mục tiêu pilot; không ghi nhật ký triển khai vụn vặt vào tài liệu này.
4. Cập nhật [docs index](./index.md) nếu đường dẫn hoặc authority của roadmap thay đổi.

Không đánh dấu `Hoàn thành` chỉ vì code đã merge: DOD phải có bằng chứng tương ứng. Khi roadmap đổi hướng vì evidence pilot, cập nhật phạm vi, non-goal và thước đo trước khi thêm mốc mới.

## Nguồn quyết định

- [Project Overview PDR](./project-overview-pdr.md) — product contract và invariant bền vững.
- [System Architecture](./system-architecture.md) — request/data boundaries hiện tại.
- [Pilot-first advisory report](../plans/reports/advise-2026-08-19-pilot-first-90-day-roadmap.md) — rationale pilot-first gốc (đã xác nhận 2026-08-19).
- [Milestone-based roadmap advisory](../plans/reports/advise-2026-08-21-milestone-based-roadmap-github-mirroring.md) — tái khung theo vertical slice + GitHub mirroring (đã xác nhận 2026-08-21).
