# Phase 3 — Verification Gates, POT Screenshots & Dual-Stage Ship

## Goal
Chạy đầy đủ local verification gates (`pnpm --filter web test`, `pnpm check`, `pnpm check-types`), chụp screenshot POT 3 viewport Light/Dark, review code cục bộ, đăng POT trên issue và ship dual-stage (`--ship --both`: beta → `develop`, sau đó promotion → `main`).

## Verification
- `pnpm --filter web test` exits 0.
- `pnpm check` exits 0.
- `pnpm check-types` exits 0.
- `pnpm --filter e2e e2e apps/e2e/specs/material-bank.spec.ts` (với port override 8100–8105) exits 0.
- Beta PR (`develop`) và Stable PR (`main`) đều pass CI/deploy và merge sạch.
