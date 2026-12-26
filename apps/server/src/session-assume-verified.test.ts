import { describe, expect, test, vi } from "vitest";
import { type Auth, getSessionUser } from "./session";

const authWith = (emailVerified: boolean) =>
	({
		api: {
			getSession: async () => ({
				user: {
					id: "u1",
					name: "Student",
					email: "s@example.com",
					emailVerified,
					role: "student",
				},
			}),
		},
	}) as unknown as Auth;

describe("getSessionUser assumeEmailVerified", () => {
	test("unverified user stays unverified by default", async () => {
		const user = await getSessionUser(authWith(false), new Headers());
		expect(user?.emailVerified).toBe(false);
	});

	test("flag reports an existing unverified user as verified", async () => {
		const user = await getSessionUser(authWith(false), new Headers(), true);
		expect(user?.emailVerified).toBe(true);
	});

	test("passes query.disableRefresh=true so API calls never silently mutate DB expiry without forwarding Set-Cookie", async () => {
		const getSession = vi.fn().mockResolvedValue({
			user: {
				id: "u1",
				name: "Teacher",
				email: "t@example.com",
				emailVerified: true,
				role: "teacher",
			},
		});
		const headers = new Headers({ cookie: "better-auth.session_token=tok" });

		await getSessionUser({ api: { getSession } } as unknown as Auth, headers);

		expect(getSession).toHaveBeenCalledWith({
			headers,
			query: { disableRefresh: true },
		});
	});
});
