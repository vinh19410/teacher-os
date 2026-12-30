import { normalizeBankAccountNumber } from "@teacher-os/api/lib/vietnam-banks";
import type { OrgMergeBlockerCode } from "@teacher-os/api/org-merge-contracts";
import { orgBankLink } from "@teacher-os/db/schema/org-bank-link";
import { orgMergeLedger } from "@teacher-os/db/schema/org-merge";
import { and, eq } from "drizzle-orm";
import type { Db } from "../../app";
import type { MergeScope } from "./rules";

const RECONCILE_MAX_AGE_MS = 24 * 3_600_000;

type BankLink = Pick<
	typeof orgBankLink.$inferSelect,
	| "orgId"
	| "status"
	| "accountNumber"
	| "vaCode"
	| "pastBankAccountXids"
	| "lastReconciledAt"
>;

const normalize = (raw: string): string =>
	normalizeBankAccountNumber(raw).toLowerCase();

function currentAccount(link: BankLink | undefined): string {
	return link?.status === "linked" ? normalize(link.accountNumber) : "";
}

function pastAccounts(link: BankLink | undefined): string[] {
	return link ? parseAccounts(link.pastBankAccountXids) : [];
}

function parseAccounts(raw: string): string[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((x) => typeof x === "string").map(normalize)
			: [];
	} catch {
		return [];
	}
}

/** Số tài khoản một nơi đang hoặc từng dùng, đã chuẩn hóa. */
function knownAccounts(link: BankLink | undefined): Set<string> {
	const written = link ? normalize(link.accountNumber) : "";
	return new Set([written, ...pastAccounts(link)].filter(Boolean));
}

async function readLinks(db: Db): Promise<BankLink[]> {
	return db
		.select({
			orgId: orgBankLink.orgId,
			status: orgBankLink.status,
			accountNumber: orgBankLink.accountNumber,
			vaCode: orgBankLink.vaCode,
			pastBankAccountXids: orgBankLink.pastBankAccountXids,
			lastReconciledAt: orgBankLink.lastReconciledAt,
		})
		.from(orgBankLink);
}

/** Đổi danh sách tài khoản khi gộp, tính sẵn để ghi trong lô. */
export interface BankHandover {
	/** Danh sách "tài khoản trước đây" mới của trung tâm đích. */
	targetPastAfter: string;
	/** Các số của giáo viên mà danh sách đó phải có. */
	added: readonly string[];
	/** Mọi số mà tiền vào sẽ tìm về trung tâm đích, theo dữ liệu hiện tại. */
	targetAccounts: readonly string[];
	/** Dòng liên kết đã đọc; lô ghi bị hủy nếu chúng đổi trước khi ghi. */
	read: readonly BankLink[];
}

/**
 * Số tài khoản cũ của giáo viên chuyển sang danh sách của trung tâm đích, để tiền
 * chuyển theo mã QR cũ vẫn về đúng hóa đơn. Số mà đích đang liên kết thì không cần
 * thêm: webhook tìm liên kết đang dùng trước.
 */
export async function readBankHandover(
	db: Db,
	scope: MergeScope,
): Promise<BankHandover> {
	const links = await readLinks(db);
	const source = links.find((link) => link.orgId === scope.sourceOrgId);
	const target = links.find((link) => link.orgId === scope.targetOrgId);
	const targetAccount = currentAccount(target);
	const added = [...knownAccounts(source)].filter(
		(account) => account !== targetAccount,
	);
	return {
		targetPastAfter: JSON.stringify([
			...new Set([...pastAccounts(target), ...added]),
		]),
		added,
		targetAccounts: [...knownAccounts(target)],
		read: [source, target].filter((link) => link !== undefined),
	};
}

export interface BankReturn {
	/** Danh sách sau khi trả lại; `null` khi lần gộp không thêm số nào. */
	targetPastAfter: string | null;
	/** Các số mà lần gộp đã thêm. */
	added: readonly string[];
	/** Dòng liên kết đã đọc; lô ghi bị hủy nếu nó đổi trước khi ghi. */
	read: readonly BankLink[];
}

/** Danh sách của trung tâm đích sau khi trả các số mà lần gộp đã thêm. */
export async function readBankReturn(
	db: Db,
	batchId: string,
	targetOrgId: string,
): Promise<BankReturn> {
	const [entry] = await db
		.select({ before: orgMergeLedger.oldValue, after: orgMergeLedger.newValue })
		.from(orgMergeLedger)
		.where(
			and(
				eq(orgMergeLedger.batchId, batchId),
				eq(orgMergeLedger.tableName, "org_bank_link"),
				eq(orgMergeLedger.rowId, targetOrgId),
				eq(orgMergeLedger.field, "past_bank_account_xids"),
			),
		);
	const link = (await readLinks(db)).find((row) => row.orgId === targetOrgId);
	if (!entry || !link) return { targetPastAfter: null, added: [], read: [] };
	const before = new Set(parseAccounts(entry.before ?? ""));
	const added = parseAccounts(entry.after ?? "").filter((x) => !before.has(x));
	const kept = pastAccounts(link).filter((x) => !added.includes(x));
	return { targetPastAfter: JSON.stringify(kept), added, read: [link] };
}

/**
 * Tiền vào tài khoản cũ của giáo viên phải tìm về đúng trung tâm đích sau khi
 * gộp. Webhook nhận diện nơi nhận bằng số tài khoản, nên một số chỉ được thuộc về
 * một nơi. Riêng nguồn và đích dùng chung một số (chủ trung tâm cũng là giáo viên)
 * vẫn đúng, trừ khi đích nhận tiền theo mã VA khác: khi đó mã QR cũ không khớp.
 */
export async function bankAccountFindings(
	db: Db,
	scope: MergeScope,
	now: Date,
): Promise<{
	blockers: Partial<Record<OrgMergeBlockerCode, number>>;
	sameAccountAsTarget: number;
}> {
	const links = await readLinks(db);
	const source = links.find((link) => link.orgId === scope.sourceOrgId);
	const target = links.find((link) => link.orgId === scope.targetOrgId);
	const others = links.filter((link) => link !== source && link !== target);

	const ownAccounts = knownAccounts(source);
	const elsewhere = new Set(others.flatMap((l) => [...knownAccounts(l)]));
	const shared = [...ownAccounts].filter((acc) => elsewhere.has(acc)).length;

	const targetAccount = currentAccount(target);
	const sameAsTarget = targetAccount !== "" && ownAccounts.has(targetAccount);
	const targetVaCode = target?.vaCode.trim().toLowerCase() ?? "";
	const unreachable =
		sameAsTarget &&
		targetVaCode !== "" &&
		targetVaCode !== (source?.vaCode.trim().toLowerCase() ?? "");

	const reconciledRecently =
		currentAccount(source) === "" ||
		(source?.lastReconciledAt ?? 0) * 1000 >=
			now.getTime() - RECONCILE_MAX_AGE_MS;
	return {
		blockers: {
			TARGET_BANK_NOT_LINKED: targetAccount === "" ? 1 : 0,
			BANK_ACCOUNT_SHARED: shared + (unreachable ? 1 : 0),
			BANK_NOT_RECONCILED: reconciledRecently ? 0 : 1,
		},
		sameAccountAsTarget: sameAsTarget ? 1 : 0,
	};
}
