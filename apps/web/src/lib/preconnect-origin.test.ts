import { describe, expect, it } from "vitest";
import { resolvePreconnectOrigin } from "./preconnect-origin";

describe("resolvePreconnectOrigin", () => {
	it("extracts origin from valid HTTP(S) URLs and prioritizes define > env > processEnv", () => {
		expect(
			resolvePreconnectOrigin(
				{
					define: {
						"import.meta.env.VITE_SERVER_URL": JSON.stringify(
							"https://api.staging.teacheros.io.vn/extra",
						),
					},
					env: { VITE_SERVER_URL: "https://env.example.com" },
				},
				{ VITE_SERVER_URL: "https://proc.example.com" },
			),
		).toBe("https://api.staging.teacheros.io.vn");

		expect(
			resolvePreconnectOrigin(
				{ env: { VITE_SERVER_URL: "https://api.msmy.io.vn/" } },
				{ VITE_SERVER_URL: "https://proc.example.com" },
			),
		).toBe("https://api.msmy.io.vn");

		expect(
			resolvePreconnectOrigin(undefined, {
				VITE_SERVER_URL: "http://localhost:8000/api",
			}),
		).toBe("http://localhost:8000");
	});

	it("returns null for empty, relative, non-http, or malformed values", () => {
		expect(resolvePreconnectOrigin(undefined, {})).toBeNull();
		expect(
			resolvePreconnectOrigin(undefined, { VITE_SERVER_URL: "/api" }),
		).toBeNull();
		expect(
			resolvePreconnectOrigin(undefined, {
				VITE_SERVER_URL: "ftp://files.example.com",
			}),
		).toBeNull();
		expect(
			resolvePreconnectOrigin(undefined, {
				VITE_SERVER_URL: "not-a-valid-url",
			}),
		).toBeNull();
	});
});
