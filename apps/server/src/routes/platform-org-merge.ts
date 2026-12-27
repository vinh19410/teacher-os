import { Hono } from "hono";
import type { Db } from "../app";
import { probeBatchAtomicity } from "../lib/org-merge/batch-atomicity-probe";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { SessionUser } from "../session";

export interface PlatformOrgMergeDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	/** Chỉ bật ở staging. Thiếu giá trị thì route không tồn tại. */
	batchProbeEnabled?: boolean;
}

/** Công cụ gộp của super admin. */
export function platformOrgMergeRoutes(deps: PlatformOrgMergeDeps) {
	const router = new Hono<AdminEnv>();
	const allowedOrigins = [deps.adminOrigins].flat();

	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (c.req.method === "GET") return next();
		if (!allowedOrigins.includes(c.req.header("Origin") ?? "")) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		return next();
	});

	/** Thử trên D1 thật xem một lô hỏng giữa chừng có để lại dòng nào không. */
	router.post("/batch-atomicity-probe", async (c) => {
		if (deps.batchProbeEnabled !== true) {
			return c.json({ error: "not found" }, 404);
		}
		return c.json(await probeBatchAtomicity(deps.getDb()));
	});

	return router;
}
