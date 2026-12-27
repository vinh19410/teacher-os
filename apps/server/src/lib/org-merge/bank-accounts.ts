import { normalizeBankAccountNumber } from "@teacher-os/api/lib/vietnam-banks";
import type { OrgMergeBlockerCode } from "@teacher-os/api/org-merge-contracts";
import { orgBankLink } from "@teacher-os/db/schema/org-bank-link";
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
	if (!link) return [];
	try {
		const parsed: unknown = JSON.parse(link.pastBankAccountXids);
		return Array.isArray(parsed)
			? parsed.filter((x) => typeof x === "string").map(normalize)
			: [];
	} catch {
		return [];
	}
}

/** Số tài khoản một nơi đang hoặc từng dùng. */
function knownAccounts(link: BankLink | undefined): Set<string> {
	const written = link ? normalize(link.accountNumber) : "";
	return new Set([written, ...pastAccounts(link)].filter(Boolean));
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
	const links: BankLink[] = await db
		.select({
			orgId: orgBankLink.orgId,
			status: orgBankLink.status,
			accountNumber: orgBankLink.accountNumber,
			vaCode: orgBankLink.vaCode,
			pastBankAccountXids: orgBankLink.pastBankAccountXids,
			lastReconciledAt: orgBankLink.lastReconciledAt,
		})
		.from(orgBankLink);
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
