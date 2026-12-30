import {
	STAGING_TEST_ACCOUNTS,
	testAccountEmail,
} from "@teacher-os/auth/staging-test-account-list";
import { createCenterHarness } from "../center-test-fixtures";
import {
	type MergeHarness,
	merge,
	SOURCE,
	seedEveryTable,
	TARGET,
} from "../org-merge/merge-test-fixtures";
import type { MergeScope } from "../org-merge/rules";
import type { D1Connection, SqlRow, SqlValue } from "./d1-connection";
import { takeSnapshot } from "./snapshot";
import type { Snapshot } from "./snapshot-format";
import type { TeacherKey } from "./test-organizations";

export const NOW = new Date(Date.UTC(2026, 5, 3, 3));
export const PASSWORD = "a-test-password-that-is-long-enough";
export const FOREIGN = "org-foreign";
export const CENTER = TARGET;
export const ORG_OF: Readonly<Record<TeacherKey, string>> = {
	a: SOURCE,
	b: "org-source-b",
	c: "org-source-c",
};

/** Cùng cách gọi với REST: từng câu một, trả về dòng và số dòng đã đổi. */
export function connectTo(h: {
	client: Pick<MergeHarness["client"], "execute">;
}): D1Connection & {
	/** Số lượt gọi mà cùng việc này tốn trên REST. */
	calls: number;
} {
	const run = async (sql: string, params: readonly SqlValue[] = []) => {
		const result = await h.client.execute({ sql, args: [...params] });
		return {
			rows: result.rows.map((row) => ({ ...row }) as SqlRow),
			changes: result.rowsAffected,
		};
	};
	return {
		calls: 0,
		query(sql, params) {
			this.calls += 1;
			return run(sql, params);
		},
		async queryAll(statements) {
			this.calls += Math.ceil(statements.length / 25);
			const results = [];
			for (const { sql, params } of statements) {
				results.push(await run(sql, params));
			}
			return results;
		},
	};
}

/**
 * Các tài khoản thử, ba giáo viên có không gian riêng, trung tâm của chủ thử, và một
 * nơi không liên quan có đủ mọi bảng.
 */
export async function createRehearsal() {
	const h = await createCenterHarness({ teacherEmails: [] });
	h.clock.now = NOW.getTime();
	for (const { slug, role } of STAGING_TEST_ACCOUNTS) {
		const id = slug === "rehearsal-owner-a" ? "center-owner" : slug;
		await h.addUser(id, { role, email: testAccountEmail(slug) });
	}
	for (const key of ["a", "b", "c"] as const) {
		await h.addOrg(ORG_OF[key]);
		await h.addMember(`rehearsal-teacher-${key}`, ORG_OF[key], "teacher");
	}
	await h.addCenter(CENTER, { isDefaultIntake: true });
	await h.addMember("center-owner", CENTER, "owner");

	await h.addOrg(FOREIGN);
	// Dữ liệu mẫu của các test gộp gắn mọi dòng với giáo viên mang mã này.
	await h.addUser("teacher-one", { email: "someone-else@example.com" });
	await h.addMember("teacher-one", FOREIGN, "teacher");
	await seedEveryTable(h.db, FOREIGN, "foreign");
	return { h, connection: connectTo(h) };
}

export type Rehearsal = Awaited<ReturnType<typeof createRehearsal>>;

export const snapshotOf = ({ h, connection }: Rehearsal): Promise<Snapshot> =>
	takeSnapshot(connection, {
		password: PASSWORD,
		now: new Date(h.clock.now),
	});

/** Phạm vi gộp của một giáo viên, với mọi hồ sơ trùng email được ghép. */
export async function scopeFor(
	{ connection }: Rehearsal,
	key: TeacherKey,
): Promise<MergeScope> {
	const { rows } = await connection.query(
		`SELECT own.id AS source_id, kept.id AS target_id FROM student own
		JOIN student kept ON kept.email = own.email AND kept.org_id = ?2
		WHERE own.org_id = ?1 AND own.email <> ''`,
		[ORG_OF[key], CENTER],
	);
	return {
		sourceOrgId: ORG_OF[key],
		targetOrgId: CENTER,
		studentPairs: rows.map((row) => ({
			sourceStudentId: String(row.source_id),
			targetStudentId: String(row.target_id),
		})),
	};
}

export const mergeTeacher = async (
	rehearsal: Rehearsal,
	key: TeacherKey,
): Promise<string> => merge(rehearsal.h, await scopeFor(rehearsal, key));

export async function rowCount(
	{ connection }: Rehearsal,
	table: string,
	where = "1",
): Promise<number> {
	const { rows } = await connection.query(
		`SELECT count(*) AS n FROM "${table}" WHERE ${where}`,
	);
	return Number(rows[0]?.n);
}
