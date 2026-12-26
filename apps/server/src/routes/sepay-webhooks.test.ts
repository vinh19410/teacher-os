import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { invoice } from "@teacher-os/db/schema/invoice";
import { orgBankLink } from "@teacher-os/db/schema/org-bank-link";
import { paymentTransaction } from "@teacher-os/db/schema/payment-transaction";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { signSepayWebhook } from "../lib/sepay/sepay-signature";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const WEBHOOK_PATH = "/webhooks/sepay";
const WEBHOOK_SECRET = "sepay-webhook-secret-test";

describe("SePay standard webhook (/webhooks/sepay)", () => {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	let db: Db;
	let app: ServerApp;
	let orgA: string;
	let orgB: string;
	let orgC: string;
	const nowMs = 1_760_000_000_000;
	const nowSec = Math.floor(nowMs / 1000);

	async function postSigned(
		body: unknown,
		opts: { secret?: string; timestamp?: number; rawOverride?: string } = {},
	): Promise<Response> {
		const rawBody = opts.rawOverride ?? JSON.stringify(body);
		const ts = opts.timestamp ?? nowSec;
		const sig = signSepayWebhook(opts.secret ?? WEBHOOK_SECRET, ts, rawBody);
		return app.request(WEBHOOK_PATH, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-SePay-Signature": sig,
				"X-SePay-Timestamp": String(ts),
			},
			body: rawBody,
		});
	}

	function payload(overrides: Record<string, unknown> = {}) {
		return {
			id: 92704,
			gateway: "MBBank",
			transactionDate: "2026-10-05 10:00:00",
			accountNumber: "0123456789",
			subAccount: "",
			code: null,
			content: "TOS7K2M9QXA hoc phi",
			transferType: "in",
			description: "PHU HUYNH CHUYEN TIEN",
			transferAmount: 200000,
			accumulated: 1200000,
			referenceCode: "FT261005001",
			...overrides,
		};
	}

	async function invoiceRow(id: string) {
		const [row] = await libsql.select().from(invoice).where(eq(invoice.id, id));
		return row;
	}

	beforeAll(async () => {
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		orgA = crypto.randomUUID();
		orgB = crypto.randomUUID();
		orgC = crypto.randomUUID();
		for (const [orgId, acc, vaCode, studentId] of [
			[orgA, "0123456789", "", "stu-A"],
			[orgB, "9876543210", "", "stu-B"],
			[orgC, "5555666677", "MMY", "stu-C"],
		] as const) {
			await client.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, 1000)",
				args: [orgId, `Academy ${studentId}`],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES (?, ?, 'Học viên', '0901', ?, '', 1000)",
				args: [studentId, orgId, `${studentId}@example.com`],
			});
			await libsql.insert(orgBankLink).values({
				orgId,
				status: "linked",
				brandName: "MBBank",
				bankBin: "970422",
				bankCode: "MB",
				accountNumber: acc,
				vaCode,
				accountHolderName: "TEACHER",
				pastBankAccountXids:
					orgId === orgA ? JSON.stringify(["0111222333"]) : "[]",
			});
		}

		await libsql.insert(invoice).values([
			{
				id: "inv-A1",
				orgId: orgA,
				studentId: "stu-A",
				amount: 500000,
				status: "unpaid",
				paymentCode: "TOS7K2M9QXA",
				payToken: "tok-A1-abc123def456ghi",
			},
			{
				id: "inv-A2",
				orgId: orgA,
				studentId: "stu-A",
				amount: 500000,
				status: "paid",
				paidAmount: 0,
				paymentCode: "TOSAAAA1111",
				payToken: "tok-A2-abc123def456ghi",
			},
			{
				id: "inv-A3",
				orgId: orgA,
				studentId: "stu-A",
				amount: 500000,
				status: "paid",
				paidAmount: 500000,
				paymentCode: "TOSBBBB2222",
				payToken: "tok-A3-abc123def456ghi",
			},
			{
				id: "inv-B1",
				orgId: orgB,
				studentId: "stu-B",
				amount: 300000,
				status: "unpaid",
				paymentCode: "TOSCCCC3333",
				payToken: "tok-B1-abc123def456ghi",
			},
			{
				id: "inv-C1",
				orgId: orgC,
				studentId: "stu-C",
				amount: 600000,
				status: "unpaid",
				paymentCode: "MSMY7K2M9QXA",
				payToken: "tok-C1-abc123def456ghi",
			},
		]);

		await libsql.insert(paymentTransaction).values({
			id: "seed-A3",
			orgId: orgA,
			provider: "sepay",
			providerTxnId: "seed-t-A3",
			bankAccountXid: "0123456789",
			amount: 500000,
			content: "TOSBBBB2222 hoc phi",
			paymentCode: "TOSBBBB2222",
			invoiceId: "inv-A3",
			matchStatus: "matched",
		});

		app = buildApp({
			getDb: () => db,
			corsOrigin: "http://localhost:8001",
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
			getSepay: () => ({ webhookSecret: WEBHOOK_SECRET }),
			now: () => new Date(nowMs),
		});
	});

	test("Test send payload (id=0) returns 200 without writing ledger", async () => {
		const before = (await libsql.select().from(paymentTransaction)).length;
		const res = await postSigned(payload({ id: 0 }));
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true });
		expect((await libsql.select().from(paymentTransaction)).length).toBe(
			before,
		);
	});

	test("partial then full payment accumulates and flips invoice to paid", async () => {
		let res = await postSigned(
			payload({ id: 1001, transferAmount: 200000, referenceCode: "FT-1001" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: true });
		let row = await invoiceRow("inv-A1");
		expect(row?.paidAmount).toBe(200000);
		expect(row?.status).toBe("unpaid");

		res = await postSigned(
			payload({
				id: 1002,
				transferAmount: 300000,
				content: "SEVQR tos7k2m9qxa hoc phi",
				referenceCode: "FT-1002",
			}),
		);
		expect(res.status).toBe(200);
		row = await invoiceRow("inv-A1");
		expect(row?.paidAmount).toBe(500000);
		expect(row?.status).toBe("paid");
		expect(row?.method).toBe("Chuyển khoản");
	});

	test("replaying the same webhook id never double-counts", async () => {
		for (let i = 0; i < 3; i += 1) {
			const res = await postSigned(
				payload({ id: 1001, transferAmount: 200000, referenceCode: "FT-1001" }),
			);
			expect(res.status).toBe(200);
		}
		const row = await invoiceRow("inv-A1");
		expect(row?.paidAmount).toBe(500000);
	});

	test("matches via subAccount (VA) when VA matches configured accountNumber", async () => {
		const res = await postSigned(
			payload({
				id: 1003,
				accountNumber: "9999999999",
				subAccount: "0123456789",
				transferAmount: 100000,
				content: "TOSAAAA1111 hoc phi",
				referenceCode: "FT-1003",
			}),
		);
		expect(res.status).toBe(200);
		const row = await invoiceRow("inv-A2");
		expect(row?.paidAmount).toBe(100000);
	});

	test("TKP VA-scoped org accepts MMY / TKPMMY / content-prefix MSMY transfers and skips non-VA transfers", async () => {
		// 1. subAccount="MMY" + code="MSMY7K2M9QXA" -> matched 200k
		let res = await postSigned(
			payload({
				id: 2001,
				accountNumber: "5555666677",
				subAccount: "MMY",
				code: "MSMY7K2M9QXA",
				content: "TKPMMY MSMY7K2M9QXA",
				transferAmount: 200000,
				referenceCode: "FT-C1",
			}),
		);
		expect(res.status).toBe(200);
		expect((await invoiceRow("inv-C1"))?.paidAmount).toBe(200000);

		// 2. subAccount="TKPMMY" -> matched 200k (total 400k)
		res = await postSigned(
			payload({
				id: 2002,
				accountNumber: "5555666677",
				subAccount: "TKPMMY",
				code: null,
				content: "TKPMMY msmy7k2m9qxa",
				transferAmount: 200000,
				referenceCode: "FT-C2",
			}),
		);
		expect(res.status).toBe(200);
		expect((await invoiceRow("inv-C1"))?.paidAmount).toBe(400000);

		// 3. subAccount="" fallback via TKPMMY prefix in content -> matched 200k (paid 600k)
		res = await postSigned(
			payload({
				id: 2003,
				accountNumber: "5555666677",
				subAccount: "",
				code: null,
				content: "TKPMMYMSMY7K2M9QXA",
				transferAmount: 200000,
				referenceCode: "FT-C3",
			}),
		);
		expect(res.status).toBe(200);
		let rowC = await invoiceRow("inv-C1");
		expect(rowC?.paidAmount).toBe(600000);
		expect(rowC?.status).toBe("paid");

		// 4. Missing-TKP transfer with own invoice code (MSMY or TOS) or glued SEVQR/TKP matches orgC;
		// already-paid own invoice logs invoice_paid; other-VA / no-code / unknown / foreign stay skipped.
		await libsql.insert(invoice).values([
			{
				id: "inv-C2",
				orgId: orgC,
				studentId: "stu-C",
				amount: 500000,
				status: "unpaid",
				paymentCode: "MSMY9A9B9C9D",
				payToken: "tok-C2-abc123def456ghi",
			},
			{
				id: "inv-C3",
				orgId: orgC,
				studentId: "stu-C",
				amount: 250000,
				status: "unpaid",
				paymentCode: "TOS9D9C9B9A",
				payToken: "tok-C3-abc123def456ghi",
			},
			{
				id: "inv-C4",
				orgId: orgC,
				studentId: "stu-C",
				amount: 150000,
				status: "unpaid",
				paymentCode: "TOS8E8F8G8H",
				payToken: "tok-C4-abc123def456ghi",
			},
		]);

		await postSigned(
			payload({
				id: 2006,
				accountNumber: "5555666677",
				subAccount: "",
				content: "MSMY9A9B9C9D hoc phi",
				transferAmount: 300000,
				referenceCode: "FT-C6",
			}),
		);
		await postSigned(
			payload({
				id: 2007,
				accountNumber: "5555666677",
				subAccount: "",
				content: "SEVQRTKPMMYMSMY9A9B9C9D",
				transferAmount: 200000,
				referenceCode: "FT-C7",
			}),
		);
		const rowC2 = await invoiceRow("inv-C2");
		expect(rowC2?.paidAmount).toBe(500000);
		expect(rowC2?.status).toBe("paid");

		await postSigned(
			payload({
				id: 2008,
				accountNumber: "5555666677",
				subAccount: "",
				content: "TKPMMYTOS9D9C9B9A",
				transferAmount: 250000,
				referenceCode: "FT-C8",
			}),
		);
		const rowC3 = await invoiceRow("inv-C3");
		expect(rowC3?.paidAmount).toBe(250000);
		expect(rowC3?.status).toBe("paid");

		await postSigned(
			payload({
				id: 2009,
				accountNumber: "5555666677",
				subAccount: "",
				content: "TOS8E8F8G8H",
				transferAmount: 150000,
				referenceCode: "FT-C9",
			}),
		);
		const rowC4 = await invoiceRow("inv-C4");
		expect(rowC4?.paidAmount).toBe(150000);
		expect(rowC4?.status).toBe("paid");

		// Already-paid own invoice without TKP logs unmatched invoice_paid without over-crediting
		await postSigned(
			payload({
				id: 2004,
				accountNumber: "5555666677",
				subAccount: "",
				content: "MSMY7K2M9QXA missing TKP prefix",
				transferAmount: 100000,
				referenceCode: "FT-C4",
			}),
		);
		const [paidRetryTx] = await libsql
			.select()
			.from(paymentTransaction)
			.where(eq(paymentTransaction.providerTxnId, "2004"));
		expect(paidRetryTx?.orgId).toBe(orgC);
		expect(paidRetryTx?.matchStatus).toBe("unmatched");
		expect(paidRetryTx?.unmatchedReason).toBe("invoice_paid");
		rowC = await invoiceRow("inv-C1");
		expect(rowC?.paidAmount).toBe(600000);

		const beforeSkipped = (await libsql.select().from(paymentTransaction))
			.length;
		await postSigned(
			payload({
				id: 2005,
				accountNumber: "5555666677",
				subAccount: "OTHER",
				content: "TKPMMY MSMY7K2M9QXA",
				transferAmount: 100000,
				referenceCode: "FT-C5",
			}),
		);
		await postSigned(
			payload({
				id: 2010,
				accountNumber: "5555666677",
				subAccount: "OTHER",
				content: "MSMY9A9B9C9D",
				transferAmount: 100000,
				referenceCode: "FT-C10",
			}),
		);
		await postSigned(
			payload({
				id: 2011,
				accountNumber: "5555666677",
				subAccount: "",
				content: "chuyen khoan ca nhan",
				transferAmount: 100000,
				referenceCode: "FT-C11",
			}),
		);
		await postSigned(
			payload({
				id: 2012,
				accountNumber: "5555666677",
				subAccount: "",
				content: "MSMYZZZZ9999",
				transferAmount: 100000,
				referenceCode: "FT-C12",
			}),
		);
		await postSigned(
			payload({
				id: 2013,
				accountNumber: "5555666677",
				subAccount: "",
				content: "TOS7K2M9QXA",
				transferAmount: 100000,
				referenceCode: "FT-C13",
			}),
		);
		expect((await libsql.select().from(paymentTransaction)).length).toBe(
			beforeSkipped,
		);
	});

	test("two VA orgs sharing source account route no-TKP transfers strictly to the invoice owner org", async () => {
		const orgD = crypto.randomUUID();
		await client.execute({
			sql: "INSERT INTO organization (id, name, created_at) VALUES (?, 'Academy D', 1000)",
			args: [orgD],
		});
		await client.execute({
			sql: "INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-D', ?, 'HV D', '0902', 'd@example.com', '', 1000)",
			args: [orgD],
		});
		await libsql.insert(orgBankLink).values({
			orgId: orgD,
			status: "linked",
			brandName: "MBBank",
			bankBin: "970422",
			bankCode: "MB",
			accountNumber: "5555666677",
			vaCode: "OTHER",
			accountHolderName: "TEACHER D",
			pastBankAccountXids: "[]",
		});
		await libsql.insert(invoice).values({
			id: "inv-D1",
			orgId: orgD,
			studentId: "stu-D",
			amount: 350000,
			status: "unpaid",
			paymentCode: "MSMYDDDD7777",
			payToken: "tok-D1-abc123def456ghi",
		});

		const res = await postSigned(
			payload({
				id: 2014,
				accountNumber: "5555666677",
				subAccount: "",
				content: "MSMYDDDD7777 hoc phi",
				transferAmount: 350000,
				referenceCode: "FT-D1",
			}),
		);
		expect(res.status).toBe(200);

		const rowD = await invoiceRow("inv-D1");
		expect(rowD?.paidAmount).toBe(350000);
		expect(rowD?.status).toBe("paid");
		const [txD] = await libsql
			.select()
			.from(paymentTransaction)
			.where(eq(paymentTransaction.providerTxnId, "2014"));
		expect(txD?.orgId).toBe(orgD);
	});

	test("past_bank_account_xids ignores accounts actively linked by another org or the same org", async () => {
		const orgOld = crypto.randomUUID();
		const orgNew = crypto.randomUUID();
		for (const [orgId, stuId, acc, vaCode, past] of [
			[orgOld, "stu-Old", "0666555444", "", ["0777888999"]],
			[orgNew, "stu-New", "0777888999", "NEWVA", []],
		] as const) {
			await client.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, 1000)",
				args: [orgId, `Academy ${stuId}`],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES (?, ?, 'HV', '0903', ?, '', 1000)",
				args: [stuId, orgId, `${stuId}@example.com`],
			});
			await libsql.insert(orgBankLink).values({
				orgId,
				status: "linked",
				brandName: "MBBank",
				bankBin: "970422",
				bankCode: "MB",
				accountNumber: acc,
				vaCode,
				accountHolderName: "TEACHER",
				pastBankAccountXids: JSON.stringify(past),
			});
		}
		await libsql.insert(invoice).values({
			id: "inv-Old1",
			orgId: orgOld,
			studentId: "stu-Old",
			amount: 200000,
			status: "unpaid",
			paymentCode: "MSMYOLD11111",
			payToken: "tok-Old1-abc123def456ghi",
		});

		const before = (await libsql.select().from(paymentTransaction)).length;
		await postSigned(
			payload({
				id: 2015,
				accountNumber: "0777888999",
				subAccount: "",
				content: "MSMYOLD11111",
				transferAmount: 200000,
				referenceCode: "FT-OLD-1",
			}),
		);
		expect((await libsql.select().from(paymentTransaction)).length).toBe(
			before,
		);
		expect((await invoiceRow("inv-Old1"))?.paidAmount).toBe(0);

		// Same-org re-linked account with vaCode must not bypass VA filter via past_bank_account_xids
		await libsql
			.update(orgBankLink)
			.set({ pastBankAccountXids: JSON.stringify(["5555666677"]) })
			.where(eq(orgBankLink.orgId, orgC));
		await postSigned(
			payload({
				id: 2016,
				accountNumber: "5555666677",
				subAccount: "",
				content: "MSMYZZZZ8888",
				transferAmount: 100000,
				referenceCode: "FT-C16",
			}),
		);
		expect((await libsql.select().from(paymentTransaction)).length).toBe(
			before,
		);
	});

	test("resolves old account from pastBankAccountXids after relink", async () => {
		const res = await postSigned(
			payload({
				id: 1004,
				accountNumber: "0111222333",
				transferAmount: 50000,
				content: "TOSBBBB2222 nop them",
				referenceCode: "FT-1004",
			}),
		);
		expect(res.status).toBe(200);
		const [tx] = await libsql
			.select()
			.from(paymentTransaction)
			.where(eq(paymentTransaction.providerTxnId, "1004"));
		expect(tx?.orgId).toBe(orgA);
		expect(tx?.unmatchedReason).toBe("invoice_paid");
	});

	test("org A code landing in org B account is classified as foreign_code", async () => {
		const res = await postSigned(
			payload({
				id: 1005,
				accountNumber: "9876543210",
				transferAmount: 150000,
				content: "TOS7K2M9QXA nham tai khoan",
				referenceCode: "FT-1005",
			}),
		);
		expect(res.status).toBe(200);
		const [tx] = await libsql
			.select()
			.from(paymentTransaction)
			.where(eq(paymentTransaction.providerTxnId, "1005"));
		expect(tx?.orgId).toBe(orgB);
		expect(tx?.matchStatus).toBe("unmatched");
		expect(tx?.unmatchedReason).toBe("foreign_code");
	});

	test("transferType=out and no-code transfers are acked without writing", async () => {
		const before = (await libsql.select().from(paymentTransaction)).length;
		await postSigned(
			payload({ id: 1006, transferType: "out", referenceCode: "FT-1006" }),
		);
		await postSigned(
			payload({
				id: 1007,
				content: "tra tien an trua",
				referenceCode: "FT-1007",
			}),
		);
		expect((await libsql.select().from(paymentTransaction)).length).toBe(
			before,
		);
	});

	test("rejects wrong signature, expired timestamp, and tampered raw bytes with 401", async () => {
		const wrongSecret = await postSigned(payload(), { secret: "wrong" });
		expect(wrongSecret.status).toBe(401);

		const expired = await postSigned(payload(), { timestamp: nowSec - 301 });
		expect(expired.status).toBe(401);

		const raw = JSON.stringify(payload());
		const sig = signSepayWebhook(WEBHOOK_SECRET, nowSec, raw);
		const tampered = await app.request(WEBHOOK_PATH, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-SePay-Signature": sig,
				"X-SePay-Timestamp": String(nowSec),
			},
			body: raw.replace("200000", "999999"),
		});
		expect(tampered.status).toBe(401);
	});

	test("schema drift returns 400 with validation log", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await postSigned({ transferAmount: "bad" });
			expect(res.status).toBe(400);
			expect(errSpy.mock.calls.map((c) => c.join(" ")).join("\n")).toContain(
				"required-field",
			);
		} finally {
			errSpy.mockRestore();
		}
	});

	test("rejects payloads over 64 KB with 413", async () => {
		const res = await postSigned(payload({ content: "x".repeat(70 * 1024) }));
		expect(res.status).toBe(413);
	});

	test("returns 503 SEPAY_DISABLED when getSepay is unconfigured", async () => {
		const bare = buildApp({
			getDb: () => db,
			corsOrigin: "http://localhost:8001",
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
		});
		const res = await bare.request(WEBHOOK_PATH, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload()),
		});
		expect(res.status).toBe(503);
	});
});
