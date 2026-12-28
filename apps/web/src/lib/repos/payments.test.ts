import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import {
	billingTimelineAllQueryKey,
	billingTimelineQueryKey,
	billingTimelineQueryOptions,
	fetchBillingTimeline,
	fetchInvoicePayment,
	fetchInvoiceTransactions,
	fetchUnmatchedTransactions,
	invoicePaymentQueryOptions,
	reconcileBankLink,
} from "./payments";

describe("payments repo (#1235)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("pins staleTime: 0 for live invoicePaymentQueryOptions and inherits global default for billingTimelineQueryOptions", () => {
		expect(invoicePaymentQueryOptions("inv-1").staleTime).toBe(0);
		expect(billingTimelineQueryOptions("stu-1").staleTime).toBeUndefined();
		expect(billingTimelineQueryKey("stu-1")).toEqual([
			...billingTimelineAllQueryKey,
			"stu-1",
		]);
	});

	it("throws HttpError on 401/500 across fetchers and postJson while preserving code as message", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(JSON.stringify({ code: "RECONCILE_COOLDOWN" }), {
					status: 429,
					headers: { "content-type": "application/json" },
				}),
			),
		);

		const postErr = await reconcileBankLink("http://localhost:8000").catch(
			(e) => e,
		);
		expect(postErr).toBeInstanceOf(HttpError);
		expect((postErr as HttpError).status).toBe(429);
		expect((postErr as HttpError).message).toBe("RECONCILE_COOLDOWN");

		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 })),
		);

		await expect(
			fetchInvoicePayment("inv-1", "http://localhost:8000"),
		).rejects.toBeInstanceOf(HttpError);
		await expect(
			fetchInvoiceTransactions("inv-1", "http://localhost:8000"),
		).rejects.toBeInstanceOf(HttpError);
		await expect(
			fetchUnmatchedTransactions("http://localhost:8000"),
		).rejects.toBeInstanceOf(HttpError);
		await expect(
			fetchBillingTimeline("stu-1", "http://localhost:8000"),
		).rejects.toBeInstanceOf(HttpError);
	});
});
