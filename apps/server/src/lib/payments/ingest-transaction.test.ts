import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { invoice } from "@teacher-os/db/schema/invoice";
import { paymentTransaction } from "@teacher-os/db/schema/payment-transaction";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../../app";
import { type IngestInput, ingestTransaction } from "./ingest-transaction";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

describe("ingestTransaction: webhook và Đối soát chạy đồng thời", () => {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	const db = libsql as unknown as Db;
	const orgId = "org-concurrent";

	async function seedInvoice(id: string, paymentCode: string) {
		await libsql.insert(invoice).values({
			id,
			orgId,
			studentId: "stu-concurrent",
			amount: 500000,
			status: "unpaid",
			paymentCode,
			payToken: `tok-${id}-abc123def456ghi`,
		});
	}

	/** Cùng một khoản chuyển nhìn từ hai kênh: id khác nhau, fingerprint giống nhau. */
	function bothChannels(
		code: string,
		referenceCode: string,
	): [IngestInput, IngestInput] {
		const base = {
			provider: "sepay" as const,
			orgId,
			transferType: "in",
			amount: 200000,
			accountNumber: "0123456789",
			content: `${code} hoc phi`,
			paymentCode: null,
			referenceCode,
			transactionDate: "2026-10-05 10:00:00",
			rawJson: "{}",
		};
		return [
			{ ...base, transactionId: `92704-${code}` },
			{ ...base, transactionId: `uuid-${code}` },
		];
	}

	async function ledgerOf(invoiceId: string) {
		const rows = await libsql
			.select()
			.from(paymentTransaction)
			.where(eq(paymentTransaction.invoiceId, invoiceId));
		const [inv] = await libsql
			.select()
			.from(invoice)
			.where(eq(invoice.id, invoiceId));
		return { rows, paidAmount: inv?.paidAmount };
	}

	beforeAll(async () => {
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
		await client.execute({
			sql: "INSERT INTO organization (id, name, created_at) VALUES (?, 'Academy', 1000)",
			args: [orgId],
		});
		await client.execute({
			sql: "INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-concurrent', ?, 'Học viên', '0901', 'stu@example.com', '', 1000)",
			args: [orgId],
		});
	});

	test.each([
		["có mã tham chiếu", "inv-ref", "MSMYAAAA1111", "FT261005001"],
		["không có mã tham chiếu", "inv-noref", "MSMYBBBB2222", ""],
	])(
		"chỉ cộng tiền một lần khi giao dịch %s",
		async (_label, invoiceId, code, referenceCode) => {
			await seedInvoice(invoiceId, code);

			const outcomes = await Promise.all(
				bothChannels(code, referenceCode).map((input) =>
					ingestTransaction(db, input, { saveNoCode: true }),
				),
			);

			expect(outcomes.sort()).toEqual(["matched", "skipped"]);
			const ledger = await ledgerOf(invoiceId);
			expect(ledger.rows).toHaveLength(1);
			expect(ledger.paidAmount).toBe(200000);
		},
	);

	test("hai khoản chuyển khác mã tham chiếu vẫn được ghi đủ", async () => {
		await seedInvoice("inv-two", "MSMYDDDD4444");
		const [first, second] = bothChannels("MSMYDDDD4444", "FT261005003");

		const outcomes = await Promise.all(
			[first, { ...second, referenceCode: "FT261005004" }].map((input) =>
				ingestTransaction(db, input, { saveNoCode: true }),
			),
		);

		expect(outcomes).toEqual(["matched", "matched"]);
		const ledger = await ledgerOf("inv-two");
		expect(ledger.rows).toHaveLength(2);
		expect(ledger.paidAmount).toBe(400000);
	});

	test("webhook gửi lại cùng id đồng thời chỉ được tính là một giao dịch", async () => {
		await seedInvoice("inv-retry", "MSMYCCCC3333");
		const [delivery] = bothChannels("MSMYCCCC3333", "FT261005002");

		const outcomes = await Promise.all([
			ingestTransaction(db, delivery, { saveNoCode: false }),
			ingestTransaction(db, delivery, { saveNoCode: false }),
		]);

		expect(outcomes.sort()).toEqual(["matched", "skipped"]);
		const ledger = await ledgerOf("inv-retry");
		expect(ledger.rows).toHaveLength(1);
		expect(ledger.paidAmount).toBe(200000);
	});
});
