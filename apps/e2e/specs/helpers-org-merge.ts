/** Dữ liệu cho việc gộp một giáo viên vào trung tâm, dựng thẳng trong `local.db`. */
import { type APIRequestContext, expect } from "@playwright/test";
import { seedCenter, writeDb } from "./helpers-center";
import { API_ORIGIN } from "./origins";

/** Khóa ghi phải mở ít nhất năm phút rưỡi rồi mới được đối chiếu. */
const PAST_THE_WAIT_MS = 6 * 60_000;

async function setServerClock(
	request: APIRequestContext,
	nowIso: string | null,
): Promise<void> {
	const response = await request.post(`${API_ORIGIN}/__e2e/clock`, {
		data: { nowIso },
	});
	expect(response.status()).toBe(200);
}

/**
 * Chạy một đoạn với đồng hồ máy chủ đã qua thời gian chờ. Đồng hồ dùng chung cho
 * cả máy chủ nên phải trả lại ngay, kể cả khi đoạn đó hỏng.
 */
export async function afterTheWait<T>(
	request: APIRequestContext,
	run: () => Promise<T>,
): Promise<T> {
	await setServerClock(
		request,
		new Date(Date.now() + PAST_THE_WAIT_MS).toISOString(),
	);
	try {
		return await run();
	} finally {
		await setServerClock(request, null);
	}
}

const linkBank = (orgId: string, accountNumber: string) => ({
	sql: "INSERT INTO org_bank_link (org_id, status, account_number, last_reconciled_at) VALUES (?, 'linked', ?, ?)",
	args: [orgId, accountNumber, Math.floor(Date.now() / 1000)],
});

const accountNumber = () => String(Math.floor(Math.random() * 9e11) + 1e11);

/** Trung tâm đã liên kết ngân hàng: đủ điều kiện nhận một giáo viên. */
export async function seedMergeTarget(name: string): Promise<string> {
	const orgId = await seedCenter(name);
	await writeDb([linkBank(orgId, accountNumber())]);
	return orgId;
}

/**
 * Không gian riêng của một giáo viên, đã đối soát ngân hàng hôm nay. Học viên tự
 * đăng ký rơi vào nơi có quản lý sớm nhất, nên nơi này phải sinh sau trung tâm.
 */
export async function seedMergeSource(name: string): Promise<string> {
	const orgId = crypto.randomUUID();
	await writeDb([
		{
			sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?)",
			args: [orgId, name, Date.now() + 1_000],
		},
		linkBank(orgId, accountNumber()),
	]);
	return orgId;
}
