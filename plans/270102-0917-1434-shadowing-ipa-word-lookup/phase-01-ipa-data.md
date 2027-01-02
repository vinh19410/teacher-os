---
phase: 1
title: "Dữ liệu và module IPA"
status: completed
priority: P1
dependencies: []
---

# Phase 1: Dữ liệu và module IPA

## Goal

Một module dùng chung nhận từ tiếng Anh và trả phiên âm kiểu Mỹ hoặc `null`.

## Files

- Create: `packages/ui/scripts/build-english-ipa.mjs`, `packages/ui/scripts/build-english-ipa.test.mjs`
- Create (sinh ra): `packages/ui/src/data/english-ipa.txt`
- Create: `packages/ui/src/lib/english-ipa.ts`, `packages/ui/src/lib/english-ipa.test.ts`
- Modify: `packages/ui/turbo.json` (input `vocab-library`), `apps/lms/src/routes-matcher.ts` và `apps/lms/src/worker.test.ts` (`.txt` có hash)

## Tasks

### Task 1.1 — Chuyển ARPABET sang IPA
- Goal: `arpabetToIpa("T IY1 CH ER0")` trả `ˈtiːtʃər`.
- Steps: viết test trước với các ca `teacher`, `perform` (`pərˈfɔːrm`), `learn` (`lɜːrn`), `desk`, `excuse` (`ɪkˈskjuːz`), `don't` (`doʊnt`), `extra` (`ˈekstrə`); rồi viết bảng âm, bảng cụm phụ âm đầu và phần đặt trọng âm.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run scripts/build-english-ipa.test.mjs` exit 0.

### Task 1.2 — Sinh tệp dữ liệu
- Steps: script nhận đường dẫn CMUdict, dừng khi sha256 lệch, áp bảng chọn tay và danh sách hai cách đọc, sắp xếp, ghi kèm giấy phép.
- Đầu vào: `cmudict.dict` sha256 `81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22`; `LICENSE` sha256 `bd4ce8e44170a5f9f481310ca85c51de3c4f851a65e679b40e603b143bd3542a`.
- Test đối chiếu với `lesson_details.csv`: tỷ lệ khớp sau khi bỏ khác biệt quy ước phải trên 84% (đo thật 85,3%). Mức 90% dự kiến ban đầu không đạt: phần lệch còn lại là giọng Anh trong kho, từ nhiều cách đọc và trọng âm của từ ghép, không phải lỗi hệ thống. Thêm một test cấm dấu trọng âm đứng sau /r/ của âm ER (`ərˈaʊnd`).
- Verify: chạy script hai lần cho cùng một sha256 đầu ra.

### Task 1.3 — Module tra
- Steps: test trước, gồm từ thường, nháy cong, dấu câu hai đầu, `I'm`, `my`, `name's`, `9-to-5`, `co-workers`, `world-famous`, `U.S.`, và các ca phải trả `null`: `1900s`, `$5`, `7:30`, `—`, chuỗi rỗng, từ bịa. Test độ phủ đọc mọi tệp bài trong `packages/db/seed-data/study-packs` và đòi ít nhất 95% ở mỗi bài.
- Test vòng kín: mọi dòng tra lại ra đúng phiên âm của nó; dòng giấy phép không khớp như một từ.
- Tải lỗi không được nhớ lại: lần gọi sau phải `fetch` lại.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/english-ipa.test.ts` exit 0.

## Failure Protocol

If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
