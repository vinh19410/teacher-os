import { queryOptions } from "@tanstack/react-query";
import type {
	BankLinkStatus,
	BankLinkUpsertInput,
} from "@teacher-os/api/contracts";
import { bankLinkStatusSchema } from "@teacher-os/api/contracts";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";

export const bankLinkQueryKey = ["bank-link"] as const;

/** Server answer for 503 SEPAY_DISABLED: feature exists but unconfigured. */
export const BANK_LINK_DISABLED: BankLinkStatus = {
	enabled: false,
	reconcileEnabled: false,
	status: "none",
	brandName: "",
	bankBin: "",
	bankCode: "",
	accountNumber: "",
	accountNumberMasked: "",
	vaCode: "",
	holderName: "",
	linkedAt: null,
};

export async function fetchBankLink(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<BankLinkStatus> {
	const res = await fetch(`${baseUrl}/api/bank-link`, {
		credentials: "include",
		signal,
	});
	// Unconfigured SePay is a normal state ("Chưa bật"), not an error.
	// Maintenance also answers 503, and must not be remembered as "Chưa bật".
	if (res.status === 503) {
		const body: unknown = await res.json().catch(() => null);
		if (
			body &&
			typeof body === "object" &&
			"code" in body &&
			body.code === MAINTENANCE_CODE
		) {
			throw new HttpError(503, "LMS is under maintenance", {
				code: MAINTENANCE_CODE,
			});
		}
		return BANK_LINK_DISABLED;
	}
	if (!res.ok) {
		throw new HttpError(res.status, `Failed to fetch bank link: ${res.status}`);
	}
	return bankLinkStatusSchema.parse(await res.json());
}

export function bankLinkQueryOptions(baseUrl: string = getApiBaseUrl()) {
	return queryOptions({
		queryKey: bankLinkQueryKey,
		queryFn: ({ signal }) => fetchBankLink(baseUrl, signal),
	});
}

export class BankLinkRequestError extends HttpError {
	override readonly code: string;
	constructor(code: string, status = 500) {
		super(status, code, { code, reason: code });
		this.name = "BankLinkRequestError";
		this.code = code;
	}
}

async function parseError(res: Response): Promise<never> {
	let code = `HTTP_${res.status}`;
	try {
		const body = (await res.json()) as { code?: unknown };
		if (typeof body.code === "string" && body.code) code = body.code;
	} catch {
		// keep the status-based code
	}
	throw new BankLinkRequestError(code, res.status);
}

export async function saveBankLink(
	input: BankLinkUpsertInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<BankLinkStatus> {
	const res = await fetch(`${baseUrl}/api/bank-link`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		credentials: "include",
		body: JSON.stringify(input),
	});
	if (!res.ok) await parseError(res);
	return bankLinkStatusSchema.parse(await res.json());
}

export async function removeBankLink(
	baseUrl: string = getApiBaseUrl(),
): Promise<BankLinkStatus> {
	const res = await fetch(`${baseUrl}/api/bank-link`, {
		method: "DELETE",
		credentials: "include",
	});
	if (!res.ok) await parseError(res);
	return bankLinkStatusSchema.parse(await res.json());
}
