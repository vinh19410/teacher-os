import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { mcpTokenCreateResponseSchema } from "@teacher-os/api/mcp-token-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { TEACHER_MCP_INSTRUCTIONS } from "../lib/mcp/server";
import type { SessionUser } from "../session";
import { buildMcpNoStoreResponse } from "./mcp";

const ORIGIN = "http://localhost:8001";
const APP_ORIGIN = "http://localhost:8001/teacher";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const USERS: Record<string, SessionUser> = {
	"teacher-1": {
		userId: "u-t1",
		userName: "Cô Mỹ",
		email: "my@test.local",
		emailVerified: true,
		role: "teacher",
	},
	"teacher-2": {
		userId: "u-t2",
		userName: "Thầy Nam",
		email: "nam@test.local",
		emailVerified: true,
		role: "teacher",
	},
};

function parseStructured<T>(result: {
	isError?: boolean;
	content: Array<{ type: string; text?: string }>;
	structuredContent?: Record<string, unknown>;
}): T {
	expect(result.isError).not.toBe(true);
	if (result.structuredContent) return result.structuredContent as T;
	const textBlock = result.content.find((c) => c.type === "text");
	expect(textBlock?.text).toBeTruthy();
	return JSON.parse(textBlock?.text ?? "{}") as T;
}

describe("Remote Streamable HTTP MCP endpoint (/mcp)", () => {
	let app: ServerApp;
	let db: Db;
	let nowMs = Date.UTC(2026, 10, 27, 7, 0, 0);
	let teacher1Token = "";
	let teacher2Token = "";
	let teacher1TokenId = "";
	const teacherEmails = ["my@test.local", "nam@test.local"];

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const rawDb = drizzle(client, { schema });
		await migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
		db = rawDb as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-t1",
				name: "Cô Mỹ",
				email: "my@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-t2",
				name: "Thầy Nam",
				email: "nam@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-stu",
				name: "Học viên",
				email: "sv@test.local",
				emailVerified: true,
				role: "student",
			},
			{
				id: "u-adm",
				name: "Admin",
				email: "adm@test.local",
				emailVerified: true,
				role: "admin",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-1", orgId: "org-1", userId: "u-t1", role: "teacher" },
			{ id: "m-2", orgId: "org-2", userId: "u-t2", role: "teacher" },
		]);
		await db.insert(schema.student).values({
			id: "st-1",
			orgId: "org-1",
			name: "Minh",
			email: "sv@test.local",
			phone: "0901111111",
		});
		await db.insert(schema.classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "IELTS 6.5",
			level: "IELTS 6.5",
			mode: "Online",
			schedule: "T3 & T6",
			sessionsDone: 0,
			sessionsTotal: 20,
			status: "active",
		});

		app = buildApp({
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails,
			appOrigin: APP_ORIGIN,
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (USERS[key] ?? null) : null;
			},
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
		});

		const res1 = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Claude Desktop", expiresInDays: 90 }),
		});
		expect(res1.status).toBe(201);
		const parsed1 = mcpTokenCreateResponseSchema.parse(await res1.json());
		teacher1Token = parsed1.rawToken;
		teacher1TokenId = parsed1.token.id;

		const res2 = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-2",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Org 2 Device", expiresInDays: 90 }),
		});
		expect(res2.status).toBe(201);
		teacher2Token = mcpTokenCreateResponseSchema.parse(
			await res2.json(),
		).rawToken;
	});

	async function connectMcpAt(
		path: "/mcp" | "/mcp/",
		token: string,
		targetApp: ServerApp = app,
	) {
		const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
		const transport = new StreamableHTTPClientTransport(
			new URL(`http://localhost:8000${path}`),
			{
				fetch: async (input, init) => {
					const req =
						input instanceof Request ? input : new Request(input, init);
					return targetApp.fetch(req);
				},
				requestInit: {
					headers: { Authorization: `Bearer ${token}` },
				},
			},
		);
		await client.connect(transport);
		return {
			client,
			close: async () => {
				await client.close();
			},
		};
	}

	async function connectMcp(token: string) {
		return connectMcpAt("/mcp", token);
	}

	async function snapshot(userKey: "teacher-1" | "teacher-2") {
		const res = await app.request("/api/kernel", {
			headers: { "x-test-user": userKey },
		});
		expect(res.status).toBe(200);
		return (await res.json()) as KernelSnapshot;
	}

	test("enforces HTTP auth (401/403), Origin check (403), and payload limit (413)", async () => {
		const noAuth = await app.request("/mcp", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(noAuth.status).toBe(401);
		expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");

		const badToken = await app.request("/mcp", {
			method: "POST",
			headers: {
				authorization: "Bearer tos_mcp_invalid_token_value",
				"content-type": "application/json",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(badToken.status).toBe(401);

		const badOrigin = await app.request("/mcp", {
			method: "POST",
			headers: {
				origin: "https://evil.example",
				authorization: `Bearer ${teacher1Token}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(badOrigin.status).toBe(403);

		const tooLarge = await app.request("/mcp", {
			method: "POST",
			headers: {
				authorization: `Bearer ${teacher1Token}`,
				"content-type": "application/json",
				"content-length": String(600 * 1024),
			},
			body: "{}",
		});
		expect(tooLarge.status).toBe(413);

		// Expired & revoked tokens fail closed with 401
		const expRes = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Short lived", expiresInDays: 30 }),
		});
		const expToken = mcpTokenCreateResponseSchema.parse(await expRes.json());
		await db
			.update(schema.mcpToken)
			.set({ expiresAt: new Date(nowMs - 1000) })
			.where(eq(schema.mcpToken.id, expToken.token.id));
		const expiredRes = await app.request("/mcp", {
			method: "POST",
			headers: {
				authorization: `Bearer ${expToken.rawToken}`,
				"content-type": "application/json",
			},
			body: "{}",
		});
		expect(expiredRes.status).toBe(401);

		// Revoked token -> 401
		const revRes = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				"x-test-user": "teacher-1",
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "To revoke", expiresInDays: 30 }),
		});
		const revParsed = mcpTokenCreateResponseSchema.parse(await revRes.json());
		await app.request(`/api/mcp-tokens/${revParsed.token.id}`, {
			method: "DELETE",
			headers: { "x-test-user": "teacher-1", origin: ORIGIN },
		});
		const revokedCall = await app.request("/mcp", {
			method: "POST",
			headers: {
				authorization: `Bearer ${revParsed.rawToken}`,
				"content-type": "application/json",
			},
			body: "{}",
		});
		expect(revokedCall.status).toBe(401);

		// Student & Admin role tokens fail closed with 403
		const { hashMcpToken } = await import("../lib/mcp/token-service");
		for (const [userId, raw] of [
			["u-stu", "tos_mcp_student_token_0001"],
			["u-adm", "tos_mcp_admin_token_0001"],
		] as const) {
			await db.insert(schema.mcpToken).values({
				id: crypto.randomUUID(),
				orgId: "org-1",
				userId,
				name: "Forbidden",
				tokenPrefix: raw.slice(0, 14),
				tokenHash: await hashMcpToken(raw),
				createdAt: new Date(nowMs),
			});
			const res = await app.request("/mcp", {
				method: "POST",
				headers: {
					authorization: `Bearer ${raw}`,
					"content-type": "application/json",
				},
				body: "{}",
			});
			expect(res.status).toBe(403);
		}

		// User removed from TEACHER_EMAILS allowlist -> 403
		teacherEmails.splice(1, 1); // remove nam@test.local temporarily
		const disallowed = await app.request("/mcp", {
			method: "POST",
			headers: {
				authorization: `Bearer ${teacher2Token}`,
				"content-type": "application/json",
			},
			body: "{}",
		});
		expect(disallowed.status).toBe(403);
		teacherEmails.push("nam@test.local");
	});

	test("lists exact 23 tools (no delete/remove tools), reads catalog resources, and resolves prompts", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const tools = await client.listTools();
			const names = tools.tools.map((t) => t.name).sort();
			expect(names).toEqual([
				"append_vocab_words",
				"assign_prompt_to_class_session",
				"create_assignment_prompt",
				"create_assignment_test",
				"create_vocab_group",
				"get_assignment_catalog",
				"get_assignment_prompt",
				"get_assignment_test",
				"get_vocab_catalog",
				"get_vocab_deck",
				"import_vocab_decks",
				"list_assignment_prompts",
				"list_assignment_tests",
				"list_class_assignments",
				"list_class_sessions",
				"list_classes",
				"list_vocab_decks",
				"list_vocab_groups",
				"set_assignment_test_parts",
				"update_assignment_prompt",
				"update_assignment_test",
				"update_vocab_deck",
				"upsert_vocab_word",
			]);
			expect(
				names.some((n) => n.includes("delete") || n.includes("remove")),
			).toBe(false);

			const createTool = tools.tools.find(
				(t) => t.name === "create_assignment_prompt",
			);
			const qSchema = (
				createTool?.inputSchema as {
					properties?: {
						questions?: { items?: { properties?: Record<string, unknown> } };
					};
				}
			)?.properties?.questions?.items?.properties;
			expect(qSchema?.stem).toBeDefined();
			expect(qSchema?.answer).toBeDefined();

			const catRes = await client.callTool({
				name: "get_assignment_catalog",
				arguments: { skill: "reading" },
			});
			const cat = parseStructured<{ skills: Array<{ skill: string }> }>(
				catRes as never,
			);
			expect(cat.skills).toHaveLength(1);
			expect(cat.skills[0]?.skill).toBe("reading");

			const resource = await client.readResource({
				uri: "teacheros://catalog/assignments",
			});
			const firstContent = resource.contents[0];
			expect(firstContent?.mimeType).toBe("application/json");
			expect(
				firstContent && "text" in firstContent ? firstContent.text : "",
			).toContain("tfng");

			const vocabResource = await client.readResource({
				uri: "teacheros://catalog/vocab",
			});
			const vocabContent = vocabResource.contents[0];
			expect(vocabContent?.mimeType).toBe("application/json");
			expect(
				vocabContent && "text" in vocabContent ? vocabContent.text : "",
			).toContain("Word / Chunk");

			const promptTpl = await client.getPrompt({
				name: "create_ielts_prompt",
				arguments: { skill: "writing", topic: "Urban transport", band: "7.0" },
			});
			expect(promptTpl.messages[0]?.content).toBeDefined();

			const testTpl = await client.getPrompt({
				name: "create_ielts_full_test",
				arguments: {
					skill: "reading",
					title: "Test 1",
					topic: "Renewable Energy",
				},
			});
			expect(testTpl.messages[0]?.content).toBeDefined();

			const vocabTpl = await client.getPrompt({
				name: "import_vocab_decks",
				arguments: {
					topic: "Environment",
					groupName: "IELTS Reading",
					lessonCount: "2",
				},
			});
			expect(vocabTpl.messages[0]?.content).toBeDefined();

			const assignSessionTpl = await client.getPrompt({
				name: "assign_homework_to_session",
				arguments: {
					class_name: "IELTS 6.5",
					topic_or_prompt: "Solar Microgrids",
					session_hint: "Buổi 1",
				},
			});
			expect(assignSessionTpl.messages[0]?.content).toBeDefined();
		} finally {
			await close();
		}
	});

	test("creates and reads back all 6 skills, optionBank, hybrid writing, and media draft downgrade", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			// 1. Writing (default draft)
			const writingRes = parseStructured<{
				id: string;
				status: string;
				previewUrl: string;
				editUrl: string;
			}>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "writing",
						part: "task2",
						type: "discuss",
						title: "Remote work vs Office",
						prompt: "<p>Discuss both views and give your own opinion.</p>",
					},
				})) as never,
			);
			expect(writingRes.status).toBe("draft");
			expect(writingRes.previewUrl).toContain(
				`${APP_ORIGIN}/assignments/preview?id=${writingRes.id}`,
			);
			expect(writingRes.editUrl).toContain(
				`${APP_ORIGIN}/assignments/new?promptId=${writingRes.id}`,
			);

			// 2. Reading (ready, TFNG + explanation)
			const readingP1 = parseStructured<{ id: string; status: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p1",
						type: "tfng",
						title: "Solar Microgrids",
						band: "6.5",
						status: "ready",
						passage:
							"<p>Solar microgrids bring clean electricity to villages.</p>",
						questions: [
							{
								stem: "Microgrids supply clean electricity to rural areas.",
								answer: "TRUE",
								explanation: "Mentioned directly in paragraph 1.",
							},
						],
					},
				})) as never,
			);
			expect(readingP1.status).toBe("ready");

			// 3. Reading P2 with optionBank (headings)
			const readingP2 = parseStructured<{ id: string; status: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p2",
						type: "headings",
						title: "Urban Forests",
						status: "ready",
						passage: "<p>Paragraph A describes cooling effects.</p>",
						optionBank: ["Cooling cities", "Biodiversity loss", "Soil erosion"],
						questions: [{ stem: "Paragraph A", answer: "i" }],
					},
				})) as never,
			);
			expect(readingP2.status).toBe("ready");

			// 4. Listening without audio requested as ready -> auto-downgrades to draft with mediaNotice
			const listeningRes = parseStructured<{
				id: string;
				status: string;
				downgradedToDraft: boolean;
				mediaNotice: string | null;
			}>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "listening",
						part: "s1",
						type: "form",
						title: "Library Membership Form",
						status: "ready",
						questions: [{ stem: "Surname: ____", answer: "Harrison" }],
					},
				})) as never,
			);
			expect(listeningRes.status).toBe("draft");
			expect(listeningRes.downgradedToDraft).toBe(true);
			expect(listeningRes.mediaNotice).toContain("đã lưu ở trạng thái nháp");

			// 5. Reading diagram without image/pin requested as ready -> auto-downgrades to draft
			const diagramRes = parseStructured<{
				id: string;
				status: string;
				downgradedToDraft: boolean;
			}>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p1",
						type: "diagram",
						title: "Wind Turbine Diagram",
						status: "ready",
						passage: "<p>The rotor turns a generator.</p>",
						questions: [{ stem: "Main blade", answer: "rotor" }],
					},
				})) as never,
			);
			expect(diagramRes.status).toBe("draft");
			expect(diagramRes.downgradedToDraft).toBe(true);

			// 6. Speaking part 2
			const speakingRes = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "speaking",
						part: "part2",
						type: "place",
						title: "A quiet park",
						cueTopic: "Describe a quiet place you like to visit",
						cuePoints: "Where it is\nHow often you go there",
						status: "ready",
					},
				})) as never,
			);
			expect(speakingRes.id).toBeTruthy();

			// 7. Grammar gap (exact 1 ____) + hybrid writing
			const grammarRes = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "grammar",
						part: "g1",
						type: "gap",
						title: "Conditionals + Short Essay",
						status: "ready",
						questions: [
							{
								stem: "If I ____ earlier, I would not be late.",
								answer: "left",
							},
						],
						writing: {
							part: "task1",
							type: "chart",
							prompt: "<p>Summarize the chart below.</p>",
						},
					},
				})) as never,
			);
			expect(grammarRes.id).toBeTruthy();

			// 8. Vocabulary mcq
			const vocabRes = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "vocabulary",
						part: "v1",
						type: "mcq",
						title: "Academic Collocations",
						status: "ready",
						questions: [
							{
								stem: "Choose the best verb: ____ research.",
								opts: ["conduct", "make", "create", "invent"],
								answer: "A",
							},
						],
					},
				})) as never,
			);
			expect(vocabRes.id).toBeTruthy();

			// Invalid gap question (missing ____) returns actionable isError: true
			const badGap = await client.callTool({
				name: "create_assignment_prompt",
				arguments: {
					skill: "grammar",
					part: "g1",
					type: "gap",
					title: "Broken gap",
					status: "ready",
					questions: [{ stem: "No blank here.", answer: "is" }],
				},
			});
			expect(badGap.isError).toBe(true);
			expect((badGap.content[0] as { text?: string })?.text).toContain("____");

			// Verify via GET /api/kernel and list_assignment_prompts
			const kernel = await snapshot("teacher-1");
			expect(kernel.assignmentPrompts.length).toBeGreaterThanOrEqual(8);
			expect(
				kernel.assignmentPrompts.find((p) => p.id === readingP2.id)?.optionBank,
			).toEqual(["Cooling cities", "Biodiversity loss", "Soil erosion"]);
			expect(
				kernel.assignmentPrompts.find((p) => p.id === grammarRes.id)?.writing
					?.part,
			).toBe("task1");

			const listRes = parseStructured<{
				prompts: Array<{ id: string }>;
				total: number;
			}>(
				(await client.callTool({
					name: "list_assignment_prompts",
					arguments: { skill: "reading" },
				})) as never,
			);
			expect(listRes.prompts.some((p) => p.id === readingP1.id)).toBe(true);
		} finally {
			await close();
		}
	});

	test("enforces prompt ready checks, CONTENT_LOCKED, Full Test assembly, IDOR, and PARTS_LOCKED", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		const { client: client2, close: close2 } = await connectMcp(teacher2Token);
		try {
			// Draft listening without audio cannot be updated to ready
			const draftListening = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "listening",
						part: "s1",
						type: "form",
						title: "Hotel Booking",
						questions: [{ stem: "Guest name: ____", answer: "Smith" }],
					},
				})) as never,
			);
			const failReady = await client.callTool({
				name: "update_assignment_prompt",
				arguments: { prompt_id: draftListening.id, status: "ready" },
			});
			expect(failReady.isError).toBe(true);
			const failReadyText =
				(failReady.content[0] as { text?: string })?.text ?? "";
			expect(failReadyText).toContain("audio");
			expect(failReadyText).not.toContain("đã lưu ở trạng thái nháp");
			expect(failReadyText).toContain(
				`${APP_ORIGIN}/assignments/new?promptId=${draftListening.id}`,
			);
			const listeningAfterReject = parseStructured<{
				prompt: { status: string };
			}>(
				(await client.callTool({
					name: "get_assignment_prompt",
					arguments: { prompt_id: draftListening.id },
				})) as never,
			);
			expect(listeningAfterReject.prompt.status).toBe("draft");

			// Draft reading diagram without image/pin cannot be updated to ready and uses update-specific copy
			const draftDiagram = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p1",
						type: "diagram",
						title: "Engine Diagram Draft",
						passage: "<p>Piston drives crankshaft.</p>",
						questions: [{ stem: "Main shaft", answer: "crankshaft" }],
					},
				})) as never,
			);
			const failDiagramReady = await client.callTool({
				name: "update_assignment_prompt",
				arguments: { prompt_id: draftDiagram.id, status: "ready" },
			});
			expect(failDiagramReady.isError).toBe(true);
			const failDiagramText =
				(failDiagramReady.content[0] as { text?: string })?.text ?? "";
			expect(failDiagramText).toContain("Diagram/Map");
			expect(failDiagramText).not.toContain("đã lưu ở trạng thái nháp");
			expect(failDiagramText).toContain(
				`${APP_ORIGIN}/assignments/new?promptId=${draftDiagram.id}`,
			);
			const diagramAfterReject = parseStructured<{
				prompt: { status: string };
			}>(
				(await client.callTool({
					name: "get_assignment_prompt",
					arguments: { prompt_id: draftDiagram.id },
				})) as never,
			);
			expect(diagramAfterReject.prompt.status).toBe("draft");

			// Create 2 Reading prompts and assemble a Full Test atomically
			const p1 = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p1",
						type: "tfng",
						title: "Test Reading P1",
						status: "ready",
						passage: "<p>Passage 1 text.</p>",
						questions: [{ stem: "Q1", answer: "TRUE" }],
					},
				})) as never,
			);
			const p2 = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p2",
						type: "summary",
						title: "Test Reading P2",
						status: "ready",
						passage: "<p>Passage 2 text.</p>",
						questions: [{ stem: "Q2", answer: "growth" }],
					},
				})) as never,
			);
			const p3 = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "reading",
						part: "p3",
						type: "ynng",
						title: "Test Reading P3",
						status: "ready",
						passage: "<p>Passage 3 text.</p>",
						questions: [{ stem: "Q3", answer: "YES" }],
					},
				})) as never,
			);

			const fullTest = parseStructured<{
				id: string;
				partCount: number;
				status: string;
			}>(
				(await client.callTool({
					name: "create_assignment_test",
					arguments: {
						title: "IELTS Reading Full Paper",
						skill: "reading",
						timeLimitSeconds: 3600,
						collection: "Practice Set",
						testGroup: "Test 1",
						parts: [
							{ part: "p1", promptId: p1.id },
							{ part: "p2", promptId: p2.id },
						],
					},
				})) as never,
			);
			expect(fullTest.status).toBe("draft");
			expect(fullTest.partCount).toBe(2);

			// Update full test to ready + replace parts to include p3
			await client.callTool({
				name: "update_assignment_test",
				arguments: { test_id: fullTest.id, status: "ready" },
			});
			const setPartsRes = parseStructured<{ partCount: number }>(
				(await client.callTool({
					name: "set_assignment_test_parts",
					arguments: {
						test_id: fullTest.id,
						parts: [
							{ part: "p1", promptId: p1.id },
							{ part: "p2", promptId: p2.id },
							{ part: "p3", promptId: p3.id, qStartOverride: 27 },
						],
					},
				})) as never,
			);
			expect(setPartsRes.partCount).toBe(3);

			const detail = parseStructured<{
				test: {
					status: string;
					parts: Array<{ part: string; promptId: string }>;
				};
			}>(
				(await client.callTool({
					name: "get_assignment_test",
					arguments: { test_id: fullTest.id },
				})) as never,
			);
			expect(detail.test.status).toBe("ready");
			expect(detail.test.parts).toHaveLength(3);

			// IDOR: Teacher 2 cannot read Teacher 1's prompt or attach it to a test
			const crossGet = await client2.callTool({
				name: "get_assignment_prompt",
				arguments: { prompt_id: p1.id },
			});
			expect(crossGet.isError).toBe(true);
			const crossAttach = await client2.callTool({
				name: "create_assignment_test",
				arguments: {
					title: "Cross Org Test",
					skill: "reading",
					parts: [{ part: "p1", promptId: p1.id }],
				},
			});
			expect(crossAttach.isError).toBe(true);

			// Simulate a student quiz attempt against fullTest -> locks prompt p1 content & test parts
			await db.insert(schema.quizAttempt).values({
				id: "att-1",
				orgId: "org-1",
				testId: fullTest.id,
				studentId: "st-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: "{}",
			});

			const lockedPromptPatch = await client.callTool({
				name: "update_assignment_prompt",
				arguments: {
					prompt_id: p1.id,
					passage: "<p>Tampered passage</p>",
				},
			});
			expect(lockedPromptPatch.isError).toBe(true);
			expect(
				(lockedPromptPatch.content[0] as { text?: string })?.text,
			).toContain("PROMPT_CONTENT_LOCKED");

			// Metadata update on locked prompt still succeeds
			const metaOk = await client.callTool({
				name: "update_assignment_prompt",
				arguments: { prompt_id: p1.id, title: "Updated Meta Title" },
			});
			expect(metaOk.isError).not.toBe(true);

			// Changing test parts fails with TEST_PARTS_LOCKED
			const lockedTestParts = await client.callTool({
				name: "set_assignment_test_parts",
				arguments: {
					test_id: fullTest.id,
					parts: [{ part: "p1", promptId: p1.id }],
				},
			});
			expect(lockedTestParts.isError).toBe(true);
			expect((lockedTestParts.content[0] as { text?: string })?.text).toContain(
				"TEST_PARTS_LOCKED",
			);

			// Hybrid prompt attached to a class assignment -> WRITING_SECTION_LOCKED
			const hybridPrompt = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "grammar",
						part: "g1",
						type: "gap",
						title: "Hybrid Locked Prompt",
						status: "ready",
						questions: [{ stem: "She ____ home.", answer: "went" }],
						writing: {
							part: "task2",
							type: "opinion",
							prompt: "<p>Write an opinion essay.</p>",
						},
					},
				})) as never,
			);
			await db.insert(schema.classAssignment).values({
				id: "ca-lock-1",
				orgId: "org-1",
				classId: "cls-1",
				promptId: hybridPrompt.id,
				title: "Hybrid Locked Prompt",
				due: "2026-12-10",
			});
			const lockedWriting = await client.callTool({
				name: "update_assignment_prompt",
				arguments: { prompt_id: hybridPrompt.id, writing: null },
			});
			expect(lockedWriting.isError).toBe(true);
			expect((lockedWriting.content[0] as { text?: string })?.text).toContain(
				"WRITING_SECTION_LOCKED",
			);

			// Verify lastUsedAt was updated on teacher1TokenId
			const [tokRow] = await db
				.select({ lastUsedAt: schema.mcpToken.lastUsedAt })
				.from(schema.mcpToken)
				.where(eq(schema.mcpToken.id, teacher1TokenId));
			expect(tokRow?.lastUsedAt).not.toBeNull();
			const firstTouch = tokRow?.lastUsedAt?.getTime() ?? 0;

			// Call within 60s keeps lastUsedAt throttled; call after >60s updates it
			nowMs += 30_000;
			await client.callTool({
				name: "list_assignment_tests",
				arguments: {},
			});
			const [tokAfter30s] = await db
				.select({ lastUsedAt: schema.mcpToken.lastUsedAt })
				.from(schema.mcpToken)
				.where(eq(schema.mcpToken.id, teacher1TokenId));
			expect(tokAfter30s?.lastUsedAt?.getTime()).toBe(firstTouch);

			nowMs += 65_000;
			await client.callTool({
				name: "list_assignment_tests",
				arguments: {},
			});
			const [tokAfter95s] = await db
				.select({ lastUsedAt: schema.mcpToken.lastUsedAt })
				.from(schema.mcpToken)
				.where(eq(schema.mcpToken.id, teacher1TokenId));
			expect(tokAfter95s?.lastUsedAt?.getTime()).toBe(nowMs);
		} finally {
			await close();
			await close2();
		}
	});

	test("enforces AUTH_ASSUME_EMAIL_VERIFIED parity and Cache-Control: no-store across /mcp responses", async () => {
		const { hashMcpToken } = await import("../lib/mcp/token-service");
		const unverifiedAllowlistedToken = "tos_mcp_unverified_allowlist_0001";
		const unverifiedOutsiderToken = "tos_mcp_unverified_outsider_0001";
		const unverifiedTaToken = "tos_mcp_unverified_ta_0001";
		const studentToken = "tos_mcp_student_parity_0001";

		await db.insert(schema.user).values([
			{
				id: "u-t-unverified",
				name: "QA Teacher Unverified",
				email: "qa-unverified@test.local",
				emailVerified: false,
				role: "teacher",
			},
			{
				id: "u-t-outsider",
				name: "Outsider Unverified",
				email: "outsider@test.local",
				emailVerified: false,
				role: "teacher",
			},
			{
				id: "u-ta-unverified",
				name: "TA Unverified",
				email: "ta-unverified@test.local",
				emailVerified: false,
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{
				id: "m-unv-1",
				orgId: "org-1",
				userId: "u-t-unverified",
				role: "teacher",
			},
			{
				id: "m-unv-2",
				orgId: "org-1",
				userId: "u-t-outsider",
				role: "teacher",
			},
			{ id: "m-unv-3", orgId: "org-1", userId: "u-ta-unverified", role: "ta" },
		]);
		await db.insert(schema.mcpToken).values([
			{
				id: "tok-unv-1",
				orgId: "org-1",
				userId: "u-t-unverified",
				name: "QA Unverified",
				tokenPrefix: unverifiedAllowlistedToken.slice(0, 14),
				tokenHash: await hashMcpToken(unverifiedAllowlistedToken),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-unv-2",
				orgId: "org-1",
				userId: "u-t-outsider",
				name: "Outsider",
				tokenPrefix: unverifiedOutsiderToken.slice(0, 14),
				tokenHash: await hashMcpToken(unverifiedOutsiderToken),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-unv-3",
				orgId: "org-1",
				userId: "u-ta-unverified",
				name: "TA Unverified",
				tokenPrefix: unverifiedTaToken.slice(0, 14),
				tokenHash: await hashMcpToken(unverifiedTaToken),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-stu-parity",
				orgId: "org-1",
				userId: "u-stu",
				name: "Student Parity",
				tokenPrefix: studentToken.slice(0, 14),
				tokenHash: await hashMcpToken(studentToken),
				createdAt: new Date(nowMs),
			},
		]);

		const parityEmails = [
			"my@test.local",
			"qa-unverified@test.local",
			"ta-unverified@test.local",
		];
		const baseDeps = {
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails: parityEmails,
			appOrigin: APP_ORIGIN,
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
		};
		const failClosedApp = buildApp(baseDeps);
		const stagingApp = buildApp({ ...baseDeps, assumeEmailVerified: true });

		const initBody = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: "vitest", version: "1.0.0" },
			},
		});
		const mcpHeaders = (token: string) => ({
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		});

		// Default (assumeEmailVerified omitted/false) fails closed with 403 forbidden_teacher
		const deniedDefault = await failClosedApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(unverifiedAllowlistedToken),
			body: initBody,
		});
		expect(deniedDefault.status).toBe(403);
		expect(await deniedDefault.json()).toEqual({ error: "forbidden_teacher" });
		expect(deniedDefault.headers.get("cache-control")).toBe("no-store");

		// Staging (assumeEmailVerified: true) allows unverified allowlisted teacher
		const okInit = await stagingApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(unverifiedAllowlistedToken),
			body: initBody,
		});
		expect(okInit.status).toBe(200);
		expect(okInit.headers.get("cache-control") ?? "").toContain("no-store");
		expect(okInit.headers.get("x-content-type-options")).toBe("nosniff");

		// Notification (202) and disallowed HTTP methods (405) also carry no-store
		const okNotify = await stagingApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(unverifiedAllowlistedToken),
			body: JSON.stringify({
				jsonrpc: "2.0",
				method: "notifications/initialized",
			}),
		});
		expect(okNotify.status).toBe(202);
		expect(okNotify.headers.get("cache-control") ?? "").toContain("no-store");

		const get405 = await stagingApp.request("/mcp", {
			method: "GET",
			headers: {
				authorization: `Bearer ${unverifiedAllowlistedToken}`,
				accept: "text/event-stream",
			},
		});
		expect(get405.status).toBe(405);
		expect(get405.headers.get("cache-control") ?? "").toContain("no-store");

		const del405 = await stagingApp.request("/mcp", {
			method: "DELETE",
			headers: {
				authorization: `Bearer ${unverifiedAllowlistedToken}`,
			},
		});
		expect(del405.status).toBe(405);
		expect(del405.headers.get("cache-control") ?? "").toContain("no-store");

		// Security boundaries stay enforced even when assumeEmailVerified: true
		const outsiderRes = await stagingApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(unverifiedOutsiderToken),
			body: initBody,
		});
		expect(outsiderRes.status).toBe(403);
		expect(await outsiderRes.json()).toEqual({ error: "forbidden_teacher" });
		expect(outsiderRes.headers.get("cache-control")).toBe("no-store");

		const taRes = await stagingApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(unverifiedTaToken),
			body: initBody,
		});
		expect(taRes.status).toBe(403);
		expect(await taRes.json()).toEqual({ error: "forbidden_membership" });
		expect(taRes.headers.get("cache-control")).toBe("no-store");

		const studentRes = await stagingApp.request("/mcp", {
			method: "POST",
			headers: mcpHeaders(studentToken),
			body: initBody,
		});
		expect(studentRes.status).toBe(403);
		expect(await studentRes.json()).toEqual({ error: "forbidden_role" });
		expect(studentRes.headers.get("cache-control")).toBe("no-store");

		const noAuthRes = await stagingApp.request("/mcp", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: initBody,
		});
		expect(noAuthRes.status).toBe(401);
		expect(noAuthRes.headers.get("cache-control")).toBe("no-store");
	});

	test("buildMcpNoStoreResponse preserves no-transform and null-body statuses cleanly", async () => {
		const sseRes = buildMcpNoStoreResponse(
			new Response("event: message\ndata: {}\n\n", {
				status: 200,
				headers: {
					"content-type": "text/event-stream",
					"cache-control": "no-cache, no-transform",
				},
			}),
		);
		expect(sseRes.status).toBe(200);
		expect(sseRes.headers.get("cache-control")).toBe("no-store, no-transform");

		const noContentRes = buildMcpNoStoreResponse(
			new Response(null, { status: 204 }),
		);
		expect(noContentRes.status).toBe(204);
		expect(noContentRes.body).toBeNull();
		expect(noContentRes.headers.get("cache-control")).toBe("no-store");

		const notModifiedRes = buildMcpNoStoreResponse(
			new Response(null, { status: 304 }),
		);
		expect(notModifiedRes.status).toBe(304);
		expect(notModifiedRes.body).toBeNull();
		expect(notModifiedRes.headers.get("cache-control")).toBe("no-store");
	});

	test("exposes Speaking wordBank catalog rules, CRUD, readyCheck, non-Speaking rejection, and PROMPT_CONTENT_LOCKED", async () => {
		const { client, close } = await connectMcp(teacher1Token);
		try {
			const catalog = parseStructured<{
				wordBankMaxItems: number;
				rules: { plainTextFields: string[] };
			}>((await client.callTool({ name: "get_assignment_catalog" })) as never);
			expect(catalog.wordBankMaxItems).toBe(40);
			expect(catalog.rules.plainTextFields).toContain("wordBank");

			// Reject non-Speaking wordBank on create
			const nonSpeakingRes = await client.callTool({
				name: "create_assignment_prompt",
				arguments: {
					skill: "reading",
					part: "p1",
					type: "tfng",
					title: "Invalid Reading Word Bank",
					passage: "<p>Passage.</p>",
					questions: [{ stem: "Q1", answer: "TRUE" }],
					wordBank: ["chunk one", "chunk two"],
				},
			});
			expect(nonSpeakingRes.isError).toBe(true);

			// Create Speaking prompt as draft with wordBank
			const created = parseStructured<{ id: string }>(
				(await client.callTool({
					name: "create_assignment_prompt",
					arguments: {
						skill: "speaking",
						part: "part1",
						type: "hometown",
						title: "MCP Speaking Word Bank",
						prompt: "<p>Do you like travelling?</p>",
						wordBank: ["off the beaten track", "broaden my horizons"],
						note: "<p>Tránh nói quá nhanh.</p><p>Answer key: Sample line.</p>",
					},
				})) as never,
			);

			const fetched = parseStructured<{
				prompt: { wordBank: string[]; status: string };
			}>(
				(await client.callTool({
					name: "get_assignment_prompt",
					arguments: { prompt_id: created.id },
				})) as never,
			);
			expect(fetched.prompt.wordBank).toEqual([
				"off the beaten track",
				"broaden my horizons",
			]);

			// Update wordBank + transition to ready (exercises readyCheck with wordBank)
			const updated = parseStructured<{ status: string }>(
				(await client.callTool({
					name: "update_assignment_prompt",
					arguments: {
						prompt_id: created.id,
						wordBank: ["soak up the atmosphere", "bucket list"],
						status: "ready",
					},
				})) as never,
			);
			expect(updated.status).toBe("ready");

			const afterUpdate = parseStructured<{ prompt: { wordBank: string[] } }>(
				(await client.callTool({
					name: "get_assignment_prompt",
					arguments: { prompt_id: created.id },
				})) as never,
			);
			expect(afterUpdate.prompt.wordBank).toEqual([
				"soak up the atmosphere",
				"bucket list",
			]);

			// Create an attempt against the prompt -> PROMPT_CONTENT_LOCKED mentions wordBank
			await db.insert(schema.classTable).values({
				id: "cls-mcp-wb",
				orgId: "org-1",
				name: "MCP WB Class",
				level: "IELTS 6.0",
				mode: "Online",
				schedule: "T2 19:00",
				sessionsDone: 0,
				sessionsTotal: 10,
				status: "active",
			});
			await db.insert(schema.student).values({
				id: "st-mcp-wb",
				orgId: "org-1",
				name: "Hoc Vien MCP",
				email: "mcp-wb@test.local",
			});
			await db.insert(schema.classAssignment).values({
				id: "ca-mcp-wb",
				orgId: "org-1",
				classId: "cls-mcp-wb",
				promptId: created.id,
				title: "CA MCP WB",
				due: "2026-12-30",
			});
			await db.insert(schema.quizAttempt).values({
				id: "att-mcp-wb",
				orgId: "org-1",
				assignmentId: "ca-mcp-wb",
				studentId: "st-mcp-wb",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
				startedAt: new Date(nowMs),
			});

			const lockedRes = await client.callTool({
				name: "update_assignment_prompt",
				arguments: {
					prompt_id: created.id,
					wordBank: ["changed chunk"],
				},
			});
			expect(lockedRes.isError).toBe(true);
			const lockedText =
				(lockedRes.content[0] as { text?: string })?.text ?? "";
			expect(lockedText).toContain("PROMPT_CONTENT_LOCKED");
			expect(lockedText).toContain("wordBank");
		} finally {
			await close();
		}
	});

	test("supports /mcp/ trailing slash with instructions, client-agnostic prompts, parity, security guards, and lazy mailer (T-BE-01..T-BE-10)", async () => {
		// T-BE-01 & T-BE-09: initialize instructions match on both /mcp and /mcp/
		expect(TEACHER_MCP_INSTRUCTIONS.length).toBeGreaterThan(0);
		expect(TEACHER_MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(1500);
		expect(TEACHER_MCP_INSTRUCTIONS).not.toMatch(/claude/i);
		expect(TEACHER_MCP_INSTRUCTIONS).toContain(
			"teacheros://catalog/assignments",
		);
		expect(TEACHER_MCP_INSTRUCTIONS).toContain("teacheros://catalog/vocab");
		expect(TEACHER_MCP_INSTRUCTIONS).toContain("Assignments & Full Tests");
		expect(TEACHER_MCP_INSTRUCTIONS).toContain("Vocab Bank");
		expect(TEACHER_MCP_INSTRUCTIONS).toContain("Class Session Assignments");

		const canonical = await connectMcpAt("/mcp", teacher1Token);
		const trailing = await connectMcpAt("/mcp/", teacher1Token);
		try {
			// T-BE-09: parity on /mcp
			expect(canonical.client.getInstructions()).toBe(TEACHER_MCP_INSTRUCTIONS);
			// T-BE-01: /mcp/ initialize returns TEACHER_MCP_INSTRUCTIONS
			expect(trailing.client.getInstructions()).toBe(TEACHER_MCP_INSTRUCTIONS);

			// T-BE-02: /mcp/ lists exact same 23 tools & 2 resources and supports read + write
			const canonicalTools = (await canonical.client.listTools()).tools
				.map((t) => t.name)
				.sort();
			const trailingTools = (await trailing.client.listTools()).tools
				.map((t) => t.name)
				.sort();
			expect(trailingTools).toEqual(canonicalTools);
			expect(trailingTools).toHaveLength(23);
			expect(
				trailingTools.some((n) => n.includes("delete") || n.includes("remove")),
			).toBe(false);

			const trailingResources = (await trailing.client.listResources())
				.resources;
			expect(trailingResources.map((r) => r.uri).sort()).toEqual([
				"teacheros://catalog/assignments",
				"teacheros://catalog/vocab",
			]);

			const readCat = parseStructured<{ skills: Array<{ skill: string }> }>(
				(await trailing.client.callTool({
					name: "get_assignment_catalog",
					arguments: { skill: "listening" },
				})) as never,
			);
			expect(readCat.skills).toHaveLength(1);
			expect(readCat.skills[0]?.skill).toBe("listening");

			const writeGroup = parseStructured<{
				id: string;
				name: string;
				created: boolean;
			}>(
				(await trailing.client.callTool({
					name: "create_vocab_group",
					arguments: { name: "AGY MCP Test Group" },
				})) as never,
			);
			expect(writeGroup.name).toBe("AGY MCP Test Group");
			expect(writeGroup.created).toBe(true);

			// T-BE-03: 4 client-agnostic prompts on both /mcp and /mcp/
			const canonicalPrompts = await canonical.client.listPrompts();
			const trailingPrompts = await trailing.client.listPrompts();
			const expectedPromptNames = [
				"assign_homework_to_session",
				"create_ielts_full_test",
				"create_ielts_prompt",
				"import_vocab_decks",
			];
			for (const list of [canonicalPrompts.prompts, trailingPrompts.prompts]) {
				expect(list.map((p) => p.name).sort()).toEqual(expectedPromptNames);
				for (const prompt of list) {
					expect(prompt.description ?? "").toMatch(/^Hướng dẫn trợ lý AI\b/);
					expect(prompt.description ?? "").not.toMatch(/claude/i);
				}
			}

			for (const [name, args] of [
				[
					"create_ielts_prompt",
					{ skill: "reading", topic: "Urban parks", band: "6.5" },
				],
				[
					"create_ielts_full_test",
					{ skill: "reading", title: "AGY Full Test", topic: "Solar power" },
				],
				[
					"import_vocab_decks",
					{ topic: "Education", groupName: "AGY MCP Test Group" },
				],
				[
					"assign_homework_to_session",
					{ class_name: "IELTS 6.5", topic_or_prompt: "Solar" },
				],
			] as const) {
				const resolved = await trailing.client.getPrompt({
					name,
					arguments: { ...args },
				});
				expect(resolved.messages.length).toBeGreaterThan(0);
			}
		} finally {
			await canonical.close();
			await trailing.close();
		}

		// T-BE-04: Auth 401/403 matrix on /mcp/
		const { hashMcpToken } = await import("../lib/mcp/token-service");
		const expiredRaw = "tos_mcp_agy_expired_0001";
		const revokedRaw = "tos_mcp_agy_revoked_0001";
		const stuRaw = "tos_mcp_agy_student_0001";
		const admRaw = "tos_mcp_agy_admin_0001";
		const taRaw = "tos_mcp_agy_ta_0001";
		const outsiderRaw = "tos_mcp_agy_outsider_0001";
		const unverifiedRaw = "tos_mcp_agy_unverified_0001";

		await db.insert(schema.user).values([
			{
				id: "u-agy-ta",
				name: "AGY TA",
				email: "agy-ta@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-agy-outsider",
				name: "AGY Outsider",
				email: "agy-outsider@test.local",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: "u-agy-unv",
				name: "AGY Unverified",
				email: "agy-unv@test.local",
				emailVerified: false,
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-agy-ta", orgId: "org-1", userId: "u-agy-ta", role: "ta" },
			{
				id: "m-agy-outsider",
				orgId: "org-1",
				userId: "u-agy-outsider",
				role: "teacher",
			},
			{
				id: "m-agy-unv",
				orgId: "org-1",
				userId: "u-agy-unv",
				role: "teacher",
			},
		]);
		await db.insert(schema.mcpToken).values([
			{
				id: "tok-agy-expired",
				orgId: "org-1",
				userId: "u-t1",
				name: "AGY Expired",
				tokenPrefix: expiredRaw.slice(0, 14),
				tokenHash: await hashMcpToken(expiredRaw),
				expiresAt: new Date(nowMs - 1000),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-revoked",
				orgId: "org-1",
				userId: "u-t1",
				name: "AGY Revoked",
				tokenPrefix: revokedRaw.slice(0, 14),
				tokenHash: await hashMcpToken(revokedRaw),
				revokedAt: new Date(nowMs - 1000),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-stu",
				orgId: "org-1",
				userId: "u-stu",
				name: "AGY Student",
				tokenPrefix: stuRaw.slice(0, 14),
				tokenHash: await hashMcpToken(stuRaw),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-adm",
				orgId: "org-1",
				userId: "u-adm",
				name: "AGY Admin",
				tokenPrefix: admRaw.slice(0, 14),
				tokenHash: await hashMcpToken(admRaw),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-ta",
				orgId: "org-1",
				userId: "u-agy-ta",
				name: "AGY TA",
				tokenPrefix: taRaw.slice(0, 14),
				tokenHash: await hashMcpToken(taRaw),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-outsider",
				orgId: "org-1",
				userId: "u-agy-outsider",
				name: "AGY Outsider",
				tokenPrefix: outsiderRaw.slice(0, 14),
				tokenHash: await hashMcpToken(outsiderRaw),
				createdAt: new Date(nowMs),
			},
			{
				id: "tok-agy-unv",
				orgId: "org-1",
				userId: "u-agy-unv",
				name: "AGY Unverified",
				tokenPrefix: unverifiedRaw.slice(0, 14),
				tokenHash: await hashMcpToken(unverifiedRaw),
				createdAt: new Date(nowMs),
			},
		]);

		const strictAuthApp = buildApp({
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails: [
				"my@test.local",
				"agy-ta@test.local",
				"agy-unv@test.local",
			],
			appOrigin: APP_ORIGIN,
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
		});

		const initBody = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: "agy-vitest", version: "1.0.0" },
			},
		});
		const jsonAcceptHeaders = {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		};

		const noAuth = await strictAuthApp.request("/mcp/", {
			method: "POST",
			headers: jsonAcceptHeaders,
			body: initBody,
		});
		expect(noAuth.status).toBe(401);
		expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");
		expect(noAuth.headers.get("cache-control")).toBe("no-store");

		const badToken = await strictAuthApp.request("/mcp/", {
			method: "POST",
			headers: {
				...jsonAcceptHeaders,
				authorization: "Bearer tos_mcp_bad_token_value",
			},
			body: initBody,
		});
		expect(badToken.status).toBe(401);
		expect(badToken.headers.get("www-authenticate")).toContain("Bearer");
		expect(badToken.headers.get("cache-control")).toBe("no-store");

		for (const raw of [expiredRaw, revokedRaw]) {
			const res = await strictAuthApp.request("/mcp/", {
				method: "POST",
				headers: { ...jsonAcceptHeaders, authorization: `Bearer ${raw}` },
				body: initBody,
			});
			expect(res.status).toBe(401);
			expect(res.headers.get("www-authenticate")).toContain("Bearer");
			expect(res.headers.get("cache-control")).toBe("no-store");
		}

		for (const [raw, expectedError] of [
			[stuRaw, "forbidden_role"],
			[admRaw, "forbidden_role"],
			[taRaw, "forbidden_membership"],
			[outsiderRaw, "forbidden_teacher"],
			[unverifiedRaw, "forbidden_teacher"],
		] as const) {
			const res = await strictAuthApp.request("/mcp/", {
				method: "POST",
				headers: { ...jsonAcceptHeaders, authorization: `Bearer ${raw}` },
				body: initBody,
			});
			expect(res.status).toBe(403);
			expect(await res.json()).toEqual({ error: expectedError });
			expect(res.headers.get("cache-control")).toBe("no-store");
		}

		// T-BE-05: Origin check & bypass global cookie CORS on /mcp/
		const postEvilOrigin = await app.request("/mcp/", {
			method: "POST",
			headers: {
				...jsonAcceptHeaders,
				origin: "https://evil.example",
				authorization: `Bearer ${teacher1Token}`,
			},
			body: initBody,
		});
		expect(postEvilOrigin.status).toBe(403);
		expect(postEvilOrigin.headers.get("cache-control")).toBe("no-store");
		expect(
			postEvilOrigin.headers.get("access-control-allow-credentials"),
		).toBeNull();

		const optEvilOrigin = await app.request("/mcp/", {
			method: "OPTIONS",
			headers: { origin: "https://evil.example" },
		});
		expect(optEvilOrigin.status).toBe(403);
		expect(optEvilOrigin.headers.get("cache-control")).toBe("no-store");
		expect(
			optEvilOrigin.headers.get("access-control-allow-credentials"),
		).toBeNull();

		const optNoBearer = await app.request("/mcp/", {
			method: "OPTIONS",
			headers: { origin: ORIGIN },
		});
		expect(optNoBearer.status).toBe(401);
		expect(optNoBearer.headers.get("cache-control")).toBe("no-store");
		expect(
			optNoBearer.headers.get("access-control-allow-credentials"),
		).toBeNull();

		const optValidBearer = await app.request("/mcp/", {
			method: "OPTIONS",
			headers: {
				origin: ORIGIN,
				authorization: `Bearer ${teacher1Token}`,
			},
		});
		expect(optValidBearer.status).toBe(405);
		expect(optValidBearer.headers.get("cache-control") ?? "").toContain(
			"no-store",
		);
		expect(
			optValidBearer.headers.get("access-control-allow-credentials"),
		).toBeNull();

		const postAllowedOrigin = await app.request("/mcp/", {
			method: "POST",
			headers: {
				...jsonAcceptHeaders,
				origin: ORIGIN,
				authorization: `Bearer ${teacher1Token}`,
			},
			body: initBody,
		});
		expect(postAllowedOrigin.status).toBe(200);
		expect(postAllowedOrigin.headers.get("cache-control") ?? "").toContain(
			"no-store",
		);
		expect(
			postAllowedOrigin.headers.get("access-control-allow-credentials"),
		).toBeNull();

		// T-BE-06: 413 body limit on /mcp/
		const tooLarge = await app.request("/mcp/", {
			method: "POST",
			headers: {
				authorization: `Bearer ${teacher1Token}`,
				"content-type": "application/json",
				"content-length": String(600 * 1024),
			},
			body: "{}",
		});
		expect(tooLarge.status).toBe(413);
		expect(await tooLarge.json()).toEqual({ error: "request body too large" });
		expect(tooLarge.headers.get("cache-control")).toBe("no-store");

		// T-BE-07: 202 notification & 405 GET/DELETE on /mcp/
		const notifyRes = await app.request("/mcp/", {
			method: "POST",
			headers: {
				...jsonAcceptHeaders,
				authorization: `Bearer ${teacher1Token}`,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				method: "notifications/initialized",
			}),
		});
		expect(notifyRes.status).toBe(202);
		expect(notifyRes.headers.get("cache-control") ?? "").toContain("no-store");

		for (const method of ["GET", "DELETE"] as const) {
			const res = await app.request("/mcp/", {
				method,
				headers: {
					authorization: `Bearer ${teacher1Token}`,
					...(method === "GET" ? { accept: "text/event-stream" } : {}),
				},
			});
			expect(res.status).toBe(405);
			expect(res.headers.get("allow") ?? "").toContain("POST");
			expect(res.headers.get("cache-control") ?? "").toContain("no-store");
		}

		// T-BE-08: Negative paths do not match MCP router
		for (const badPath of ["/mcpfoo", "/mcp/foo", "/mcp//", "/mcp-tokens"]) {
			const res = await app.request(badPath, {
				method: "POST",
				headers: {
					...jsonAcceptHeaders,
					authorization: `Bearer ${teacher1Token}`,
				},
				body: initBody,
			});
			expect(res.status).toBe(404);
		}

		// T-BE-10: Lazy mailer getter is never evaluated for read calls on /mcp/
		let mailerReads = 0;
		const lazyMailerApp = buildApp({
			getDb: () => db,
			corsOrigin: ORIGIN,
			teacherEmails,
			appOrigin: APP_ORIGIN,
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
			now: () => new Date(nowMs),
			get mailer(): never {
				mailerReads += 1;
				throw new Error("lazy mailer triggered");
			},
		});
		const lazyConn = await connectMcpAt("/mcp/", teacher1Token, lazyMailerApp);
		try {
			await lazyConn.client.listTools();
			await lazyConn.client.callTool({
				name: "list_classes",
				arguments: {},
			});
			expect(mailerReads).toBe(0);
		} finally {
			await lazyConn.close();
		}
	});
});
