import { questionTypeStatsQuerySchema } from "@teacher-os/api/question-type-stats-contracts";
import { canReadAnalytics } from "@teacher-os/auth/role";
import { type Context, Hono } from "hono";
import type { Db, KernelCtx } from "../app";
import { classScopeOf } from "../lib/access/class-scope";
import { loadQuestionTypeStats } from "../lib/question-type-stats-service";

type Env = { Variables: { kernelCtx: KernelCtx } };
type AnalyticsContext = Context<Env>;

function optionalQueryParam(raw: string | undefined): string | undefined {
	if (raw === undefined || raw === "") return undefined;
	return raw;
}

export function questionTypeStatsRoutes(deps: {
	getDb(): Db;
	now?: () => Date;
}) {
	const routes = new Hono<Env>();

	routes.get("/question-types", async (c: AnalyticsContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canReadAnalytics(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}

		const parsed = questionTypeStatsQuerySchema.safeParse({
			studentId: optionalQueryParam(c.req.query("studentId")),
			classId: optionalQueryParam(c.req.query("classId")),
			skill: optionalQueryParam(c.req.query("skill")),
			mode: optionalQueryParam(c.req.query("mode")),
			period: optionalQueryParam(c.req.query("period")),
			sortBy: optionalQueryParam(c.req.query("sortBy")),
		});
		if (!parsed.success) {
			return c.json(
				{
					error: "invalid query parameters",
					issues: parsed.error.issues,
				},
				400,
			);
		}

		const result = await loadQuestionTypeStats(
			deps.getDb(),
			ctx.orgId,
			parsed.data,
			{
				now: deps.now ? deps.now() : new Date(),
				classScope: classScopeOf(ctx),
			},
		);
		c.header("Cache-Control", "private, no-store");
		if (!result.ok) {
			return c.json({ error: result.error }, result.status);
		}
		return c.json(result.data);
	});

	return routes;
}
