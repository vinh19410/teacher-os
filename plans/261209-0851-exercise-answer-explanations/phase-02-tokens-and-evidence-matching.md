---
title: "Phase 2: Tokens & Evidence Matching"
status: done
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: Tokens & Evidence Matching

## Overview

Định nghĩa bộ design token `--evidence-highlight*` (Light/Dark đạt chuẩn WCAG AA ≥ 4.5:1) tách biệt thị giác với `--reading-highlight` vàng ấm của học viên, đồng thời xây dựng thư viện thuần khớp trích dẫn tiếng Anh và tách text leaf theo hai lớp (student annotations + AI evidence spans).

## Goal

Có bộ token đã kiểm chứng tương phản trên CSS và hàm thuần tách/khớp span chính xác cho HTML AST, plain transcript, question stem và text giải thích tiếng Việt.

## Files to Create / Modify

- Modify: `packages/ui/src/styles/globals.css`
- Create: `packages/ui/src/lib/evidence-highlights.ts`
- Create: `packages/ui/src/lib/evidence-highlights.test.ts`

## Requirements

- [x] Thêm `--evidence-highlight`, `--evidence-highlight-border`, `--evidence-highlight-active` vào `:root`, `.dark`, `@theme inline`, và class `mark.evidence-hl` / `mark.reading-hl[data-evidence-overlap="true"]` trong `packages/ui/src/styles/globals.css`.
- [x] Viết `evidence-highlights.ts` không phụ thuộc DOM (thuần TypeScript).
- [x] Viết test đo contrast WCAG AA cho cả Light & Dark và unit tests khớp trích dẫn, disambiguation trùng lặp, tách leaf hai lớp, giải thích tiếng Việt.

## Implementation Steps

### Task 2.1 — Tokens `--evidence-highlight*` trong `globals.css`
- **Goal**: Phân biệt rõ AI evidence highlight (cool teal) với student highlight (warm yellow) ở cả Light và Dark mode, không xung đột specificity với `mark.reading-hl[data-has-note="true"]`.
- **Target files and symbols**: `packages/ui/src/styles/globals.css` (`:root`, `.dark`, `@theme inline`, `@layer base`).
- **Steps**:
  1. Trong `:root`, thêm `--evidence-highlight: oklch(0.93 0.045 200)`, `--evidence-highlight-active: oklch(0.87 0.08 200)` (đều ≥ 4.5:1 với `--foreground`) và `--evidence-highlight-border: oklch(0.52 0.085 205)` (≥ 3.0:1 với `--background`/`--card`, in-gamut sRGB).
  2. Trong `.dark`, thêm `--evidence-highlight: oklch(0.33 0.05 205)`, `--evidence-highlight-active: oklch(0.42 0.07 205)` (đều ≥ 4.5:1 với `--foreground` dark) và `--evidence-highlight-border: oklch(0.74 0.11 200)` (≥ 3.0:1 với `--background` và `--card`).
  3. Map `--color-evidence-highlight`, `--color-evidence-highlight-active`, `--color-evidence-highlight-border` trong `@theme inline`.
  4. Trong `@layer base`, thêm style cho `mark.evidence-hl`, `mark.evidence-hl[data-active="true"]`, `mark.reading-hl[data-evidence-overlap="true"]` (dùng `text-decoration: underline dashed` để không đè `border-bottom` của `data-has-note="true"`), `mark.reading-hl[data-has-note="true"][data-evidence-overlap="true"]`, và `mark.reading-hl[data-evidence-overlap="true"][data-active="true"]` (`outline`).
- **Success criteria**: CSS hợp lệ, Tailwind `@theme` nhận token, không hard-code hex.
- **Verify**: `pnpm --filter student build && pnpm --filter web build` (verified alongside Task 2.2 contrast test).

### Task 2.2 — Thư viện thuần `evidence-highlights.ts` & contrast test (TDD)
- **Goal**: Khớp trích dẫn bền vững qua `blockBreakOffsets` / smart quotes / whitespace / speaker prefixes, hỗ trợ nhiều câu hỏi chồng lấn cùng một câu văn, và tách text leaf đồng thời theo student annotations và evidence spans.
- **Target files and symbols**: `packages/ui/src/lib/evidence-highlights.ts`, `packages/ui/src/lib/evidence-highlights.test.ts` (`evidenceSpanId`, `findEvidenceElements`, `stripLeadingSpeakerPrefixes`, `findBestQuoteMatch`, `resolveEvidenceSpans`, `computeLastEvidenceEndById`, `splitLeafWithAnnotationsAndEvidence`, `splitPlainTextWithEvidence`, `splitExplanationWithRefHighlights`).
- **Steps**:
  1. Viết `evidence-highlights.test.ts` trước cho: contrast math OKLCH → linear sRGB → WCAG (`>= 4.5:1` với `--foreground` cho fills, `>= 3.0:1` với `--background` và `--card` cho border trên `:root` và `.dark` của `globals.css`); `findBestQuoteMatch` hỗ trợ `blockBreakOffsets` (chèn space ảo ở ranh giới block trong khi map ngược offset về raw `canonicalText`); disambiguation bằng `contextText`; `stripLeadingSpeakerPrefixes` (gồm cả `Speaker 1: Agent:`); `resolveEvidenceSpans` **cho phép** các câu khác nhau chồng lấn/trùng span; `computeLastEvidenceEndById` qua nhiều leaf lồng tag `<em>`; `splitLeafWithAnnotationsAndEvidence` trả `evidences[]` và `endingEvidences[]` khi chồng lấn với student highlight + nhiều câu; `splitPlainTextWithEvidence`; `splitExplanationWithRefHighlights` an toàn XSS.
  2. Cài đặt `evidence-highlights.ts` dùng ID thuần `[a-z0-9-]` (`ev-${source}-q${q}-r${idx}`), attribute chuẩn hóa `data-evidence-ids` phân tách bằng khoảng trắng và helper `findEvidenceElements(root, evidenceId)`.
- **Success criteria**: 100% tests pass kể cả WCAG AA contrast test cho Light & Dark và chồng lấn nhiều câu.
- **Verify**: `pnpm --filter @teacher-os/ui test src/lib/evidence-highlights.test.ts src/lib/reading-annotations.test.ts` exits 0.

## Todo

- [x] Task 2.1: Thêm tokens vào `globals.css`
- [x] Task 2.2: Cài đặt `evidence-highlights.ts` và pass test + contrast check

## Success Criteria

- [x] Token Light/Dark đạt ≥ 4.5:1 và bộ hàm thuần `evidence-highlights.ts` pass toàn bộ unit test.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
