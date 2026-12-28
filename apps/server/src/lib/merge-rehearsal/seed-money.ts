import { INVOICE_PAYMENT_METHOD_LABEL } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import type { SeededClass, SeededEnrollment } from "./seed-classes";
import type { SeedContext } from "./seed-context";

/** Số tài khoản toàn số 0 ở đầu: nhìn là biết không có thật. */
export const TEST_BANK_ACCOUNTS = {
	a: "0000000000901",
	b: "0000000000902",
	c: "0000000000903",
	center: "0000000000904",
} as const;
export type MoneyKey = keyof typeof TEST_BANK_ACCOUNTS;

/** Chữ thứ hai của mã chuyển khoản; bảng chữ của mã không có I, L, O, U. */
const CODE_LETTER: Readonly<Record<MoneyKey, string>> = {
	a: "A",
	b: "B",
	c: "C",
	center: "D",
};

type Method = keyof typeof INVOICE_PAYMENT_METHOD_LABEL;

export interface Receipt {
	/** Phần của số tiền còn phải trả, tính theo tổng hóa đơn. */
	share: number;
	via: "bank" | Method;
	paidAt: Date;
}

export interface InvoicePlan {
	id: string;
	enrollment: SeededEnrollment;
	/** Số thứ tự duy nhất trong nơi đó, để ra mã chuyển khoản. */
	number: number;
	amount: number;
	due: string;
	createdAt: Date;
	receipts: Receipt[];
}

/** Hóa đơn của nhà nào, và tiền chuyển khoản vào tài khoản của ai. */
export interface Till {
	codeOf: MoneyKey;
	paidTo: MoneyKey;
}

/** Hóa đơn cùng các khoản thu; số đã thu luôn bằng tổng các khoản. */
export function addInvoice(
	context: SeedContext,
	{ codeOf, paidTo }: Till,
	plan: InvoicePlan,
): void {
	const code = `MSMYR${CODE_LETTER[codeOf]}${String(plan.number).padStart(6, "0")}`;
	const amounts = plan.receipts.map(({ share }) =>
		Math.round(plan.amount * share),
	);
	const paid = amounts.reduce((sum, amount) => sum + amount, 0);
	const last = plan.receipts.at(-1);
	const settled = paid >= plan.amount && last !== undefined;
	const method =
		last && last.via !== "bank"
			? INVOICE_PAYMENT_METHOD_LABEL[last.via]
			: INVOICE_PAYMENT_METHOD_LABEL.transfer;
	context.add(
		schema.invoice,
		{
			id: plan.id,
			orgId: context.orgId,
			studentId: plan.enrollment.studentId,
			enrollmentId: plan.enrollment.id,
			amount: plan.amount,
			paidAmount: paid,
			status: settled ? "paid" : "unpaid",
			method: settled ? method : "—",
			due: plan.due,
			note: "Học phí thử",
			paymentCode: code,
			payToken: `${plan.id}-pay`,
		},
		plan.createdAt,
	);
	for (const [i, { via, paidAt }] of plan.receipts.entries()) {
		const id = `${plan.id}-receipt-${i + 1}`;
		const fromBank = via === "bank";
		context.add(
			schema.paymentTransaction,
			{
				id,
				orgId: context.orgId,
				provider: fromBank ? "sepay_bankhub" : "manual",
				providerTxnId: id,
				bankAccountXid: fromBank ? TEST_BANK_ACCOUNTS[paidTo] : "",
				amount: amounts[i] ?? 0,
				content: fromBank ? `${code} hoc phi thu` : "Thu tại lớp (thử)",
				transactionDate: paidAt.toISOString().slice(0, 19).replace("T", " "),
				paymentCode: fromBank ? code : null,
				invoiceId: plan.id,
				matchStatus: "matched",
				raw: fromBank ? "{}" : "",
				method: fromBank ? "" : via,
				recordedBy: fromBank ? null : context.owner.userId,
			},
			paidAt,
		);
	}
}

function firstReceipts(context: SeedContext, label: string): Receipt[] {
	const roll = context.chance(label);
	if (roll < 0.55) return [{ share: 1, via: "bank", paidAt: context.ago(78) }];
	if (roll < 0.75) return [{ share: 1, via: "cash", paidAt: context.ago(76) }];
	if (roll < 0.92) {
		return [
			{ share: 0.5, via: "transfer", paidAt: context.ago(80) },
			{ share: 0.5, via: "bank", paidAt: context.ago(62) },
		];
	}
	return [{ share: 0.5, via: "bank", paidAt: context.ago(74) }];
}

/** Đợt đầu gần như đã thu xong, đợt sau phần lớn còn nợ. */
export function addTuition(
	context: SeedContext,
	key: MoneyKey,
	classes: readonly SeededClass[],
): void {
	const till = { codeOf: key, paidTo: key };
	let number = 0;
	for (const cls of classes) {
		const amount = cls.tuitionFee / 2;
		for (const enrollment of cls.enrollments) {
			number += 1;
			const id = `${enrollment.id}-invoice`;
			addInvoice(context, till, {
				id: `${id}-1`,
				enrollment,
				number,
				amount,
				due: context.dayBefore(75),
				createdAt: context.ago(90),
				receipts: firstReceipts(context, `${id}-1`),
			});
			const roll = context.chance(`${id}-2`);
			if (roll > 0.7) continue;
			number += 1;
			addInvoice(context, till, {
				id: `${id}-2`,
				enrollment,
				number,
				amount,
				due: context.dayBefore(5),
				createdAt: context.ago(20),
				receipts:
					roll < 0.25
						? [{ share: 0.4, via: "bank", paidAt: context.ago(8) }]
						: [],
			});
		}
	}
}
