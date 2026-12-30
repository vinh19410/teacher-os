import {
	STAGING_TEST_ACCOUNTS,
	testAccountEmail,
} from "@teacher-os/auth/staging-test-account-list";
import type { D1Connection, SqlRow } from "./d1-connection";

/** Giáo viên thử nào mang bộ dữ liệu nào; không ai chọn được cặp khác. */
export const TEACHERS = {
	a: "rehearsal-teacher-a",
	b: "rehearsal-teacher-b",
	c: "rehearsal-teacher-c",
} as const;
export type TeacherKey = keyof typeof TEACHERS;
export const TEACHER_KEYS = Object.keys(TEACHERS) as TeacherKey[];
const CENTER_OWNER = "rehearsal-owner-a";

export interface TestOrg {
	orgId: string;
	userId: string;
	email: string;
}

export interface TeacherOrg extends TestOrg {
	/** Dữ liệu của giáo viên đang nằm ở trung tâm thử. */
	merged: boolean;
}

export interface TestOrganizations {
	center: TestOrg;
	teachers: Readonly<Record<TeacherKey, TeacherOrg>>;
}

const refuse = (slug: string, reason: string): never => {
	throw new Error(`${slug}: ${reason}. Nothing was written.`);
};

interface Membership {
	orgId: string;
	role: string;
	members: number;
	otherOwners: number;
	centerStatus: string | null;
}

function membershipsOf(rows: readonly SqlRow[], email: string): Membership[] {
	return rows
		.filter((row) => row.email === email && row.org_id !== null)
		.map((row) => ({
			orgId: String(row.org_id),
			role: String(row.role),
			members: Number(row.members),
			otherOwners: Number(row.other_owners),
			centerStatus:
				row.center_status === null ? null : String(row.center_status),
		}));
}

/**
 * Trung tâm thử và không gian riêng của ba giáo viên thử, đọc từ cơ sở dữ liệu. Chỗ
 * nào không đúng hệt như mong đợi thì dừng: ghi nhầm vào dữ liệu của người khác tệ hơn
 * nhiều so với không chạy được.
 */
export async function readTestOrganizations(
	connection: Pick<D1Connection, "query">,
): Promise<TestOrganizations> {
	const emails = STAGING_TEST_ACCOUNTS.map(({ slug }) =>
		testAccountEmail(slug),
	);
	const { rows } = await connection.query(
		`SELECT u.id AS user_id, u.email, m.org_id, m.role, c.status AS center_status,
			(SELECT count(*) FROM membership other WHERE other.org_id = m.org_id) AS members,
			(SELECT count(*) FROM membership other JOIN user o ON o.id = other.user_id
				WHERE other.org_id = m.org_id AND other.role = 'owner'
					AND o.email NOT IN (SELECT value FROM json_each(?1))) AS other_owners
		FROM user u
		LEFT JOIN membership m ON m.user_id = u.id
		LEFT JOIN center c ON c.org_id = m.org_id
		WHERE u.email IN (SELECT value FROM json_each(?1))`,
		[JSON.stringify(emails)],
	);
	const accountOf = (slug: string) => {
		const email = testAccountEmail(slug);
		const row = rows.find((candidate) => candidate.email === email);
		if (!row) return refuse(slug, "the test account does not exist");
		return {
			userId: String(row.user_id),
			email,
			memberships: membershipsOf(rows, email),
		};
	};

	const center = readCenter(accountOf(CENTER_OWNER));
	const merges = await connection.query(
		`SELECT teacher_user_id, source_org_id, target_org_id FROM org_merge_batch
		WHERE status IN ('applied', 'verified')
			AND teacher_user_id IN (SELECT id FROM user WHERE email IN (SELECT value FROM json_each(?1)))`,
		[JSON.stringify(emails)],
	);
	const teacher = (key: TeacherKey): TeacherOrg => {
		const slug = TEACHERS[key];
		const { userId, email, memberships } = accountOf(slug);
		const merge = merges.rows.find((row) => row.teacher_user_id === userId);
		if (merge) {
			if (merge.target_org_id !== center.orgId) {
				return refuse(slug, "was merged into a different center");
			}
			return {
				orgId: String(merge.source_org_id),
				userId,
				email,
				merged: true,
			};
		}
		const [own, ...others] = memberships;
		if (!own) return refuse(slug, "has no organization; sign in once first");
		if (others.length > 0)
			return refuse(slug, "belongs to several organizations");
		if (own.centerStatus !== null)
			return refuse(slug, "is a member of a center");
		if (own.role !== "teacher" || own.members !== 1) {
			return refuse(slug, "does not have an organization of its own");
		}
		return { orgId: own.orgId, userId, email, merged: false };
	};
	return {
		center,
		teachers: { a: teacher("a"), b: teacher("b"), c: teacher("c") },
	};
}

function readCenter(account: {
	userId: string;
	email: string;
	memberships: Membership[];
}): TestOrg {
	const owned = account.memberships.filter(({ role }) => role === "owner");
	const [center, ...others] = owned;
	if (!center || others.length > 0) {
		return refuse(CENTER_OWNER, "must own exactly one center");
	}
	if (center.centerStatus !== "active") {
		return refuse(CENTER_OWNER, "does not own an active center");
	}
	if (center.otherOwners > 0) {
		return refuse(
			CENTER_OWNER,
			"shares its center with an owner who is not a test account",
		);
	}
	return { orgId: center.orgId, userId: account.userId, email: account.email };
}
