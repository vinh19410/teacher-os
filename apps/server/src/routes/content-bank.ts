import {
	CONTENT_BANK_ERROR_CODES,
	type ContentBankShareKind,
	type ContentBankShareResponse,
	contentBankShareSchema,
} from "@teacher-os/api/contracts";
import { canManageContentBank } from "@teacher-os/auth/role";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTest } from "@teacher-os/db/schema/assignment-test";
import { material } from "@teacher-os/db/schema/material";
import { promptOwner } from "@teacher-os/db/schema/prompt-owner";
import { studyPack } from "@teacher-os/db/schema/study-pack";
import { syllabus } from "@teacher-os/db/schema/syllabus";
import { vocabDeck } from "@teacher-os/db/schema/vocab";
import { and, eq, isNull, not, type SQL, type SQLWrapper } from "drizzle-orm";
import { Hono } from "hono";
import type { Db, KernelCtx } from "../app";
import {
	studyPackHasPrivatePromptSql,
	testHasPrivatePromptSql,
} from "../lib/access/class-scope";
import {
	buildPrivateMaterialsOfSyllabusQuery,
	buildPrivatePromptsOfStudyPackQuery,
	buildPrivatePromptsOfTestQuery,
	failureBody,
	privateMaterialsFailure,
	privatePromptsFailure,
	syllabusHasPrivateMaterialSql,
} from "../lib/access/private-prompts";

const SHAREABLE_TABLES = {
	prompt: assignmentPrompt,
	test: assignmentTest,
	material,
	study_pack: studyPack,
	syllabus,
	vocab_deck: vocabDeck,
} as const satisfies Record<ContentBankShareKind, unknown>;

/** Loại chứa nội dung khác: mọi thứ bên trong phải vào kho chung trước. */
const HOLDS_PRIVATE_CONTENT: Partial<
	Record<ContentBankShareKind, (orgId: string, itemId: SQLWrapper) => SQL>
> = {
	test: testHasPrivatePromptSql,
	study_pack: studyPackHasPrivatePromptSql,
	syllabus: syllabusHasPrivateMaterialSql,
};

async function itemExists(
	db: Db,
	orgId: string,
	kind: ContentBankShareKind,
	itemId: string,
): Promise<boolean> {
	const table = SHAREABLE_TABLES[kind];
	const [row] = await db
		.select({ id: table.id })
		.from(table)
		.where(
			and(
				eq(table.id, itemId),
				eq(table.orgId, orgId),
				// Bản của riêng một lớp không bao giờ là mục của kho.
				"classId" in table ? isNull(table.classId) : undefined,
			),
		)
		.limit(1);
	return row !== undefined;
}

/**
 * Đưa nội dung riêng của giáo viên đứng lớp vào kho chung của trung tâm. Sau đó
 * mọi giáo viên thấy được, còn người soạn chỉ còn quyền đọc. Mục vốn đã thuộc
 * kho chung thì trả thành công mà không ghi gì. Bộ đề còn chứa đề riêng, hay giáo
 * trình còn gắn tài liệu riêng, thì bị từ chối kèm tên các mục đó để người dùng chủ
 * động chia sẻ từng mục trước.
 */
export function contentBankRoutes(deps: { getDb(): Db; now?: () => Date }) {
	const routes = new Hono<{ Variables: { kernelCtx: KernelCtx } }>();

	routes.post("/share", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canManageContentBank(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const body = contentBankShareSchema.safeParse(raw);
		if (!body.success) return c.json({ error: "invalid body" }, 400);
		const { kind, itemId } = body.data;

		const db = deps.getDb();
		const holdsPrivateContent = HOLDS_PRIVATE_CONTENT[kind];
		if (!(await itemExists(db, ctx.orgId, kind, itemId))) {
			return c.json(
				{
					error: "Không tìm thấy nội dung cần chia sẻ.",
					code: CONTENT_BANK_ERROR_CODES.ITEM_NOT_FOUND,
				},
				404,
			);
		}
		const markShared = db
			.update(promptOwner)
			.set({
				sharedAt: deps.now ? deps.now() : new Date(),
				sharedBy: ctx.userId,
			})
			.where(
				and(
					eq(promptOwner.kind, kind),
					eq(promptOwner.itemId, itemId),
					eq(promptOwner.orgId, ctx.orgId),
					isNull(promptOwner.sharedAt),
					holdsPrivateContent
						? not(holdsPrivateContent(ctx.orgId, promptOwner.itemId))
						: undefined,
				),
			);
		// Cùng một batch: nội dung riêng ghép vào giữa chừng thì hoặc câu ghi thấy nó,
		// hoặc mục này đã là kho chung khi thao tác ghép chạy.
		if (kind === "syllabus") {
			const [, privateMaterials] = await db.batch([
				markShared,
				buildPrivateMaterialsOfSyllabusQuery(db, ctx.orgId, itemId),
			]);
			if (privateMaterials.length > 0) {
				return c.json(privateMaterialsFailure(privateMaterials), 409);
			}
		} else if (kind === "test" || kind === "study_pack") {
			const [, privatePrompts] = await db.batch([
				markShared,
				kind === "test"
					? buildPrivatePromptsOfTestQuery(db, ctx.orgId, itemId)
					: buildPrivatePromptsOfStudyPackQuery(db, ctx.orgId, itemId),
			]);
			if (privatePrompts.length > 0) {
				const failure = privatePromptsFailure(privatePrompts);
				return c.json(failureBody(failure), failure.status);
			}
		} else {
			await markShared;
		}
		return c.json<ContentBankShareResponse>({ kind, id: itemId, shared: true });
	});

	return routes;
}
