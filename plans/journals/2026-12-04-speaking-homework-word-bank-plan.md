---
title: Speaking Homework Word Bank plan
date: 2026-12-04
summary: "Planned structured Speaking Word Bank, warm highlight chips, legacy parser, and Answer key filtering for LMS-FB-9 (#1140)."
---

# Speaking Homework Word Bank plan

## What happened

Analyzed Notion feedback item `LMS-FB-9` (*Homework Speaking: Chunks gợi ý (Word Bank) sắp xếp lộn xộn, thiếu màu highlight*, Lesson 1 Homework 5.1) and audited the full Speaking prompt pipeline across DB schema (`assignment_prompt`), `@teacher-os/api` contracts, server routes (`student.ts`, `student-practice.ts`, `grading.ts`, `snapshot.ts`), MCP (`apps/server/src/lib/mcp/server.ts`), Teacher Composer (`PromptComposer`), and Student `QuizPaper`.

Root causes identified:
1. Speaking chunks are currently stored as `·`-delimited plain text inside `note`/`intro` and rendered linearly by `RichTextBody` inside `QuizPaper.tsx` without a dedicated Word Bank card or token highlighting.
2. `apps/server/src/lib/mcp/server.ts` describes `note` as `"Teacher-only note."`, whereas `apps/server/src/routes/student.ts` and `QuizPaper` intentionally surface `note` on Speaking prompts as student-facing additional guidance (`Hướng dẫn thêm`), causing `Answer key:` lines to appear on student screens.

## Decisions

1. **Full-stack structured `wordBank` + legacy parser:** Add `word_bank` (`wordBank: string[]`, Speaking-only, max 40 items) alongside a pure backward-compatible parser (`parseSpeakingGuidance`) so locked/already-assigned legacy prompts render cleanly without DB mutation.
2. **Keep `note` student-visible on Speaking, filter `Answer key:` lines:** Strip `Answer key:` / `Đáp án:` / `Hướng dẫn chấm:` / `Teacher note:` lines on both server routes and client student-preview parsers, while fixing the MCP `note` schema description.
3. **Warm highlight chips (`SpeakingWordBankCard`):** Use existing `globals.css` tokens (`--warn-soft`, `--reading-highlight`, `--reading-highlight-border`) with bold/semibold main phrases and italic muted placeholders (`…`, `sb`, `+ city/country`, preserving natural words like `someone`) compliant with WCAG AA Light/Dark contrast.

## Next steps

- Plan created at `plans/261204-0940-speaking-word-bank-chunks/plan.md` (4 phases).
- GitHub tracking issue: `https://github.com/vinh19410/teacher-os/issues/1140`.
- Ready for user approval to execute via `/ak-cook plans/261204-0940-speaking-word-bank-chunks/plan.md`.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
