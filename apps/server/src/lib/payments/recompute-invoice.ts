import { invoice } from "@teacher-os/db/schema/invoice";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../../app";

export const LEDGER_SUM = sql`(SELECT COALESCE(SUM(amount), 0) FROM payment_transaction
	WHERE invoice_id = invoice.id AND match_status = 'matched')`;

/**
 * Recompute invoice.paid_amount from the ledger and finish the paid
 * transition. Always recomputed (never +=) so replays, reconciliation and
 * manual assignment are idempotent. Status never leaves `paid` once there —
 * the compatibility lock with manual mark-paid is preserved, and an invoice
 * settled from the ledger takes `method = methodHint` (issue #450 manual
 * receipts pass the receipt's display label — "Tiền mặt"/"Khác"/…) while
 * every bank-hub/assign caller keeps the historical "Chuyển khoản" default.
 * The correlated subquery references `invoice.id` so the fragment is valid
 * inside the UPDATE.
 */
export function recomputedPayment(methodHint = "Chuyển khoản") {
	return {
		paidAmount: LEDGER_SUM,
		status: sql`CASE
			WHEN ${invoice.status} = 'paid' THEN 'paid'
			WHEN ${LEDGER_SUM} >= ${invoice.amount} THEN 'paid'
			ELSE ${invoice.status} END`,
		method: sql`CASE
			WHEN ${invoice.status} <> 'paid' AND ${LEDGER_SUM} >= ${invoice.amount} THEN ${methodHint}
			ELSE ${invoice.method} END`,
	};
}

/**
 * Nơi gọi đã kiểm hóa đơn thuộc trung tâm nào. Ở đây chỉ tìm theo mã: giữa lúc đọc
 * và lúc ghi, hóa đơn có thể đã chuyển trung tâm, và tiền đã vào thì hóa đơn của nó
 * phải được tính lại dù đang ở đâu.
 */
export function recomputeInvoiceStatement(
	db: Db,
	invoiceId: string,
	methodHint?: string,
) {
	return db
		.update(invoice)
		.set(recomputedPayment(methodHint))
		.where(eq(invoice.id, invoiceId));
}
