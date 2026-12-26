// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const auth = vi.hoisted(() => ({
	signIn: { email: vi.fn(), social: vi.fn() },
	signUp: { email: vi.fn() },
	signOut: vi.fn(),
	getSession: vi.fn(),
	useSession: () => ({ data: null, isPending: false }),
}));
vi.mock("@/lib/auth-client", () => ({
	authClient: auth,
	getServerUrl: (url: string) => url.replace(/\/$/, ""),
}));

import {
	getAppQueryClient,
	resetAppQueryClientForTest,
} from "@/lib/query-client";
import { resetReauthForTests } from "@/lib/reauth";
import {
	kernelQueryKey,
	resetSpeculativeKernelFetchForTest,
} from "@/lib/repos/kernel";
import { isRoleBlocked, resetRoleBlockedForTest } from "@/lib/role-block";
import { Route as AuthRoute } from "@/routes/_auth/route";
import { Route as LoginRoute } from "@/routes/login";
import GoogleOAuthButton from "./google-oauth-button";
import SignInForm from "./sign-in-form";
import SignUpForm from "./sign-up-form";

const ORIGIN = "http://localhost:3000";
let assign: ReturnType<typeof vi.fn>;

function emptySnapshotPayload() {
	return {
		students: [],
		classes: [],
		syllabi: [],
		enrollments: [],
		packages: [],
		lessons: [],
		assignments: [],
		assignmentPrompts: [],
		classAssignments: [],
		assignmentTests: [],
		invoices: [],
		reports: [],
		notifs: [],
		commentBank: [],
		vocabDecks: [],
	};
}

beforeEach(() => {
	assign = vi.fn();
	resetSpeculativeKernelFetchForTest();
	resetAppQueryClientForTest();
	resetReauthForTests();
	resetRoleBlockedForTest();
	vi.stubGlobal("location", { ...window.location, origin: ORIGIN, assign });
	auth.signIn.email.mockResolvedValue({ error: null });
	auth.signUp.email.mockResolvedValue({ error: null });
	auth.signIn.social.mockResolvedValue({ error: null });
	auth.signOut.mockResolvedValue({ error: null });
	auth.getSession.mockResolvedValue({ data: { user: { id: "u-1" } } });
});

afterEach(() => {
	cleanup();
	resetSpeculativeKernelFetchForTest();
	resetAppQueryClientForTest();
	resetReauthForTests();
	resetRoleBlockedForTest();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function type(label: string, value: string) {
	fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function signInWith(returnUrl: string | undefined) {
	routerState.search = { returnUrl };
	render(<SignInForm hidden={false} />);
	type("Email", "co.lan@example.com");
	type("Password", "password123");
	fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
	await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
	return assign.mock.calls[0][0] as string;
}

async function signUpWith(returnUrl: string | undefined) {
	routerState.search = { returnUrl };
	render(<SignUpForm hidden={false} />);
	type("Name", "Cô Lan");
	type("Email", "co.lan@example.com");
	type("Password", "password123");
	fireEvent.click(screen.getByRole("button", { name: "Create account" }));
	await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
	return assign.mock.calls[0][0] as string;
}

async function googleWith(returnUrl: string | undefined) {
	routerState.search = { returnUrl };
	render(<GoogleOAuthButton />);
	fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
	await waitFor(() => expect(auth.signIn.social).toHaveBeenCalledTimes(1));
	return auth.signIn.social.mock.calls[0][0].callbackURL as string;
}

const SAFE = "/classes/cl-1?tab=sessions";
const EXPECTED_SAFE = "/teacher/classes/cl-1?tab=sessions";
const HOSTILE = [
	"https://evil.example/phish",
	"//evil.example",
	"/%2F%2Fevil.example",
];

describe("sign-in returns to where the teacher was", () => {
	it.each([SAFE, EXPECTED_SAFE])(
		"lands on a same-site /teacher-prefixed return URL for %s",
		async (url) => {
			expect(await signInWith(url)).toBe(EXPECTED_SAFE);
		},
	);

	it.each(HOSTILE)("refuses the off-site return URL %s", async (url) => {
		expect(await signInWith(url)).toBe("/teacher/dashboard");
	});
});

describe("sign-up returns to where the teacher was", () => {
	it.each([SAFE, EXPECTED_SAFE])(
		"lands on a same-site /teacher-prefixed return URL for %s",
		async (url) => {
			expect(await signUpWith(url)).toBe(EXPECTED_SAFE);
		},
	);

	it.each(HOSTILE)("refuses the off-site return URL %s", async (url) => {
		expect(await signUpWith(url)).toBe("/teacher/dashboard");
	});
});

describe("Google sign-in returns to where the teacher was", () => {
	it.each([SAFE, EXPECTED_SAFE])(
		"sends Google back to this app at the /teacher-prefixed return URL for %s",
		async (url) => {
			expect(await googleWith(url)).toBe(`${ORIGIN}${EXPECTED_SAFE}`);
		},
	);

	it.each(HOSTILE)("never sends Google back off-site for %s", async (url) => {
		expect(await googleWith(url)).toBe(`${ORIGIN}/teacher/dashboard`);
	});
});

describe("web /login Remember me checkbox", () => {
	const LoginPage = (
		LoginRoute as unknown as { component: () => React.ReactNode }
	).component;

	it("defaults Remember me to checked and propagates false to email and Google OAuth", async () => {
		routerState.search = {};
		render(<LoginPage />);
		const checkbox = document.querySelector(
			"#si-remember-me",
		) as HTMLInputElement;
		expect(checkbox).not.toBeNull();
		expect(checkbox.checked).toBe(true);

		fireEvent.click(checkbox);
		expect(checkbox.checked).toBe(false);

		fireEvent.click(
			screen.getByRole("button", { name: "Continue with Google" }),
		);
		await waitFor(() =>
			expect(auth.signIn.social).toHaveBeenCalledWith(
				expect.objectContaining({
					provider: "google",
					additionalData: { rememberMe: false },
				}),
			),
		);

		type("Email", "co.lan@example.com");
		type("Password", "password123");
		fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
		await waitFor(() =>
			expect(auth.signIn.email).toHaveBeenCalledWith({
				email: "co.lan@example.com",
				password: "password123",
				rememberMe: false,
			}),
		);
	});
});

describe("login URL", () => {
	const validateSearch = (
		LoginRoute as unknown as {
			validateSearch: (s: Record<string, unknown>) => { returnUrl?: string };
		}
	).validateSearch;

	it("passes the raw returnUrl through for the forms to validate", () => {
		expect(
			validateSearch({ returnUrl: "/schedule?week=2026-10-12" }).returnUrl,
		).toBe("/schedule?week=2026-10-12");
		expect(validateSearch({ returnUrl: 42 }).returnUrl).toBeUndefined();
	});
});

describe("signed-out visit to a workspace page", () => {
	const beforeLoad = (
		AuthRoute as unknown as {
			beforeLoad: (ctx: {
				location: unknown;
				preload?: boolean;
			}) => Promise<unknown>;
		}
	).beforeLoad;

	it("goes to root /login carrying the /teacher-prefixed full current path as returnUrl without triggering reauth", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ error: "Unauthorized" }), {
				status: 401,
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		auth.getSession.mockResolvedValue({ data: null });

		await expect(
			beforeLoad({
				location: {
					href: "/schedule?week=2026-10-12#today",
					pathname: "/schedule",
					search: { week: "2026-10-12" },
				},
			}),
		).rejects.toEqual({
			href: "/login?returnUrl=%2Fteacher%2Fschedule%3Fweek%3D2026-10-12%23today",
			reloadDocument: true,
		});
		// Let any queued microtasks flush so QueryCache/reauth side-effects would surface if leaked.
		await Promise.resolve();
		expect(auth.signOut).not.toHaveBeenCalled();
		expect(assign).not.toHaveBeenCalled();
	});

	it("redirects a student session to /student without calling signOut or blocking the document", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ error: "ACCOUNT_STUDENT_ROLE" }), {
				status: 403,
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		auth.getSession.mockResolvedValue({
			data: { user: { id: "u-stu", role: "student" } },
		});

		await expect(
			beforeLoad({ location: { href: "/dashboard" } }),
		).rejects.toEqual({
			href: "/student",
			reloadDocument: true,
		});
		await Promise.resolve();
		expect(isRoleBlocked()).toBe(false);
		expect(auth.signOut).not.toHaveBeenCalled();
		expect(assign).not.toHaveBeenCalled();
	});

	it("skips speculative kernel prefetch on hover preload", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const session = { data: { user: { id: "u-1", role: "teacher" } } };
		auth.getSession.mockResolvedValue(session);

		await expect(
			beforeLoad({ location: { href: "/dashboard" }, preload: true }),
		).resolves.toEqual({ session });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("hands off the speculative kernel fetch to QueryClient once and caches ['kernel'] for a teacher", async () => {
		const snapshot = emptySnapshotPayload();
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify(snapshot), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		const session = { data: { user: { id: "u-1", role: "teacher" } } };
		auth.getSession.mockResolvedValue(session);

		await expect(
			beforeLoad({ location: { href: "/dashboard" } }),
		).resolves.toEqual({ session });

		await waitFor(() =>
			expect(getAppQueryClient().getQueryData(kernelQueryKey)).toEqual(
				snapshot,
			),
		);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		await beforeLoad({ location: { href: "/students" } });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("marks role blocked when a stale teacher session fails /api/kernel with ACCOUNT_STUDENT_ROLE", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ error: "ACCOUNT_STUDENT_ROLE" }), {
				status: 403,
				headers: { "content-type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		const session = { data: { user: { id: "u-1", role: "teacher" } } };
		auth.getSession.mockResolvedValue(session);

		await expect(
			beforeLoad({ location: { href: "/dashboard" } }),
		).resolves.toEqual({ session });

		await waitFor(() => expect(isRoleBlocked()).toBe(true));
	});
});
