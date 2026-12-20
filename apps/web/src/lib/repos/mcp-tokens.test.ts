import { afterEach, describe, expect, test, vi } from "vitest";
import {
	buildAntigravityCliCommand,
	buildAntigravityConfigJson,
	buildClaudeDesktopConfigJson,
	buildMcpEndpointUrl,
	createMcpTokenRequest,
	fetchMcpTokens,
	McpTokenRequestError,
	revokeMcpTokenRequest,
} from "./mcp-tokens";

function jsonRes(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const TOKEN_SUMMARY = {
	id: "tok_1",
	name: "MacBook Cô Mỹ",
	tokenPrefix: "tos_mcp_123456",
	createdAt: "2026-11-27T06:00:00.000Z",
	lastUsedAt: null,
	expiresAt: "2027-02-25T06:00:00.000Z",
	revokedAt: null,
};

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("mcp-tokens repo", () => {
	test("fetchMcpTokens parses token list response", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				jsonRes({
					tokens: [TOKEN_SUMMARY],
					maxActiveTokens: 10,
					mcpPath: "/mcp",
				}),
			),
		);
		const res = await fetchMcpTokens("https://api.staging.teacheros.io.vn");
		expect(res.tokens).toHaveLength(1);
		expect(res.mcpPath).toBe("/mcp");
	});

	test("createMcpTokenRequest posts payload and surfaces limit error code", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				jsonRes(
					{ token: TOKEN_SUMMARY, rawToken: "tos_mcp_secret_value" },
					201,
				),
			),
		);
		const created = await createMcpTokenRequest(
			{ name: "MacBook", expiresInDays: 90 },
			"https://api.test",
		);
		expect(created.rawToken).toBe("tos_mcp_secret_value");

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => jsonRes({ code: "MCP_TOKEN_LIMIT_REACHED" }, 409)),
		);
		const err = await createMcpTokenRequest(
			{ name: "Extra", expiresInDays: 90 },
			"https://api.test",
		).catch((e) => e);
		expect(err).toBeInstanceOf(McpTokenRequestError);
		expect((err as McpTokenRequestError).code).toBe("MCP_TOKEN_LIMIT_REACHED");
	});

	test("revokeMcpTokenRequest sends DELETE and parses response", async () => {
		const fetchMock = vi.fn(async () =>
			jsonRes({ id: "tok_1", revokedAt: "2026-11-27T06:30:00.000Z" }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const res = await revokeMcpTokenRequest("tok_1", "https://api.test");
		expect(res.id).toBe("tok_1");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe("https://api.test/api/mcp-tokens/tok_1");
		expect(init.method).toBe("DELETE");
	});

	test("buildClaudeDesktopConfigJson trims trailing slashes and formats mcp-remote config", () => {
		const json = buildClaudeDesktopConfigJson(
			"https://api.staging.teacheros.io.vn///",
			"tos_mcp_abc123",
		);
		const parsed = JSON.parse(json) as {
			mcpServers: {
				"teacher-os": { command: string; args: string[] };
			};
		};
		expect(parsed.mcpServers["teacher-os"]).toEqual({
			command: "npx",
			args: [
				"-y",
				"mcp-remote",
				"https://api.staging.teacheros.io.vn/mcp",
				"--header",
				"Authorization:Bearer tos_mcp_abc123",
			],
		});
	});

	test("buildMcpEndpointUrl trims whitespace/trailing slashes and normalizes mcpPath (T-FE-H01)", () => {
		expect(buildMcpEndpointUrl("https://api.example.com")).toBe(
			"https://api.example.com/mcp",
		);
		expect(buildMcpEndpointUrl("  https://api.example.com///  ")).toBe(
			"https://api.example.com/mcp",
		);
		expect(buildMcpEndpointUrl("http://localhost:8000/")).toBe(
			"http://localhost:8000/mcp",
		);
		expect(buildMcpEndpointUrl("https://api.example.com/", "mcp")).toBe(
			"https://api.example.com/mcp",
		);
		expect(buildMcpEndpointUrl("https://api.example.com/", "/custom/mcp")).toBe(
			"https://api.example.com/custom/mcp",
		);
		expect(buildMcpEndpointUrl("https://api.example.com/", "")).toBe(
			"https://api.example.com/mcp",
		);
	});

	test("buildAntigravityConfigJson emits native Streamable HTTP serverUrl config (T-FE-H03)", () => {
		const json = buildAntigravityConfigJson(
			"  https://api.example.com///  ",
			"tos_mcp_demo_123",
		);
		const parsed = JSON.parse(json) as {
			mcpServers: {
				"teacher-os": Record<string, unknown>;
			};
		};
		const server = parsed.mcpServers["teacher-os"];
		expect(server).toEqual({
			serverUrl: "https://api.example.com/mcp",
			headers: {
				Authorization: "Bearer tos_mcp_demo_123",
			},
		});
		expect(server).not.toHaveProperty("command");
		expect(server).not.toHaveProperty("args");
		expect(server).not.toHaveProperty("httpUrl");
		expect(server).not.toHaveProperty("sseUrl");
		expect(server).not.toHaveProperty("url");
	});

	test("buildAntigravityCliCommand strips CRLF and escapes shell metacharacters (T-FE-H04)", () => {
		expect(
			buildAntigravityCliCommand(
				"https://api.example.com/",
				"tos_mcp_demo_123",
			),
		).toBe(
			'agy mcp add --type http -H "Authorization: Bearer tos_mcp_demo_123" teacher-os https://api.example.com/mcp',
		);

		expect(
			buildAntigravityCliCommand(
				"https://api.example.com",
				"  tos_mcp_demo_123  ",
			),
		).toBe(
			'agy mcp add --type http -H "Authorization: Bearer tos_mcp_demo_123" teacher-os https://api.example.com/mcp',
		);

		expect(
			buildAntigravityCliCommand(
				"https://api.example.com",
				'tos_mcp_"a$b`c\\d\r\ne',
			),
		).toBe(
			'agy mcp add --type http -H "Authorization: Bearer tos_mcp_\\"a\\$b\\`c\\\\de" teacher-os https://api.example.com/mcp',
		);

		expect(
			buildAntigravityCliCommand(
				"https://api.example.com/with space?a=1",
				"tos_mcp_demo_123",
				"/mcp",
			),
		).toBe(
			'agy mcp add --type http -H "Authorization: Bearer tos_mcp_demo_123" teacher-os "https://api.example.com/with space?a=1/mcp"',
		);
	});
});
