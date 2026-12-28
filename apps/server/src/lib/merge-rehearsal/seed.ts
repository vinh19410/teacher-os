import { testAccountEmail } from "@teacher-os/auth/staging-test-account-list";
import * as schema from "@teacher-os/db/schema/index";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { ensureWallet } from "../credits/wallet";
import { ensureDefaultMessageTemplates } from "../message-templates";
import { MAX_TAKE_BACK_LOAD } from "../org-merge/blockers";
import { dryRunOrgMerge } from "../org-merge/dry-run";
import type { MergeScope } from "../org-merge/rules";
import { type D1Connection, drizzleOver } from "./d1-connection";
import {
	addLaterWork,
	LATE_PREFIX,
	LATER_SIZES,
	type LaterSize,
	readRoster,
} from "./later-work";
import { insertMissingRows } from "./row-writer";
import { addClasses, type PairedProfile } from "./seed-classes";
import { SeedContext, type SeedOwner } from "./seed-context";
import {
	addHomework,
	addPractice,
	addPrompts,
	addStudyPack,
} from "./seed-homework";
import { addTuition, type MoneyKey, TEST_BANK_ACCOUNTS } from "./seed-money";
import { CENTER_SIZE, type SeedSize, SIZES, type SizeName } from "./seed-sizes";
import { addSurveys } from "./seed-surveys";
import { addDecks, addVocabulary, wordsFor } from "./seed-vocabulary";
import {
	addLeads,
	addMaterials,
	addMessages,
	addOffice,
	addSyllabuses,
} from "./seed-workspace";
import {
	readTestOrganizations,
	TEACHER_KEYS,
	type TeacherKey,
	type TestOrg,
	type TestOrganizations,
} from "./test-organizations";

export const SIZE_OF: Readonly<Record<TeacherKey, SizeName>> = {
	a: "real",
	b: "large",
	c: "one-student",
};

/** Học viên thử có hồ sơ ở cả hai nơi: đăng nhập được để xem bài sau khi ghép. */
const PAIRED_STUDENT = {
	a: "rehearsal-student-a",
	c: "rehearsal-student-b",
} as const;

export const teachersOfSize = (size: SizeName | "all"): TeacherKey[] =>
	TEACHER_KEYS.filter((key) => size === "all" || SIZE_OF[key] === size);

const prefixOf = (key: MoneyKey): string => `rehearsal-${key}`;

const ownerOf = (
	prefix: string,
	{ orgId, userId, email }: TestOrg,
): SeedOwner => ({ prefix, orgId, userId, email });

const mergeCounts = (
	into: Record<string, number>,
	from: Record<string, number>,
) => {
	for (const [table, rows] of Object.entries(from)) {
		into[table] = (into[table] ?? 0) + rows;
	}
};

/** Việc gộp của ai còn dở thì tài khoản người đó đang bị khóa ghi. */
async function assertNotMerging(
	connection: D1Connection,
	organizations: TestOrganizations,
	keys: readonly TeacherKey[],
): Promise<void> {
	const users = keys.map((key) => organizations.teachers[key].userId);
	const { rows } = await connection.query(
		"SELECT user_id FROM user_write_lock WHERE user_id IN (SELECT value FROM json_each(?1))",
		[JSON.stringify(users)],
	);
	if (rows.length > 0) {
		throw new Error(
			"A merge or take-back of a test teacher is still running. Finish it first. Nothing was written.",
		);
	}
}

/**
 * Mốc giờ của lần chạy đầu, giữ trong một dòng nhận xét. Lần sau đọc lại nên ra đúng
 * những ngày cũ dù chạy vào hôm khác.
 */
async function readBase(
	connection: D1Connection,
	{ prefix, orgId }: SeedOwner,
	now: Date,
): Promise<Date> {
	const id = `${prefix}-seeded-at`;
	const context = new SeedContext(
		{ prefix, orgId, userId: "", email: "" },
		now,
	);
	context.add(
		schema.commentBank,
		{ id, orgId, operationId: id, text: "Mốc của dữ liệu diễn tập" },
		now,
	);
	await insertMissingRows(connection, context.tables(), {
		orgIds: new Set([orgId]),
	});
	const { rows } = await connection.query(
		"SELECT created_at FROM comment_bank WHERE id = ?1 AND org_id = ?2",
		[id, orgId],
	);
	if (!rows[0]) {
		throw new Error(
			`${id} belongs to another organization. Nothing else was written.`,
		);
	}
	return new Date(Number(rows[0].created_at));
}

/** Hồ sơ mang email này ở nơi đó, nếu ứng dụng đã tạo trước. */
async function profileIn(
	connection: D1Connection,
	orgId: string,
	slug: string,
): Promise<PairedProfile> {
	const email = testAccountEmail(slug);
	const { rows } = await connection.query(
		"SELECT id FROM student WHERE org_id = ?1 AND lower(trim(email)) = ?2",
		[orgId, email],
	);
	return { email, existingId: rows[0] ? String(rows[0].id) : undefined };
}

/** Khóa mặc định mà cả hai nơi cùng có: bài kiểm tra đầu vào trỏ tới được. */
async function sharedDefaultCourse(
	connection: D1Connection,
	orgId: string,
	centerOrgId: string,
): Promise<string | null> {
	const { rows } = await connection.query(
		`SELECT own.id FROM course own
		WHERE own.org_id = ?1 AND own.id LIKE '%:course:%' AND EXISTS (
			SELECT 1 FROM course other WHERE other.org_id = ?2 AND lower(trim(other.name)) = lower(trim(own.name)))
		ORDER BY own.sort_order, own.id LIMIT 1`,
		[orgId, centerOrgId],
	);
	return rows[0] ? String(rows[0].id) : null;
}

/**
 * Nối một tài khoản ngân hàng giả khi nơi đó chưa nối gì. Gộp đòi lần đối soát gần
 * nhất không quá 24 giờ, nên chạy lại thì mốc đó được làm mới; tài khoản do người khác
 * nối thì để nguyên.
 */
async function linkTestBank(
	connection: D1Connection,
	key: MoneyKey,
	orgId: string,
	now: Date,
): Promise<void> {
	await connection.query(
		`INSERT INTO org_bank_link (org_id, status, brand_name, bank_bin, bank_code, account_number, account_holder_name, last_reconciled_at, linked_at, updated_at)
		VALUES (?1, 'linked', 'Ngân hàng thử', '000000', 'TEST', ?2, 'TAI KHOAN THU', ?3, ?4, ?4)
		ON CONFLICT (org_id) DO UPDATE SET
			status = excluded.status, brand_name = excluded.brand_name, bank_bin = excluded.bank_bin,
			bank_code = excluded.bank_code, account_number = excluded.account_number,
			account_holder_name = excluded.account_holder_name, last_reconciled_at = excluded.last_reconciled_at,
			linked_at = coalesce(org_bank_link.linked_at, excluded.linked_at)
		WHERE org_bank_link.account_number IN ('', excluded.account_number)`,
		[
			orgId,
			TEST_BANK_ACCOUNTS[key],
			Math.floor(now.getTime() / 1000),
			now.getTime(),
		],
	);
}

async function seedOrganization(
	connection: D1Connection,
	input: {
		key: MoneyKey;
		org: TestOrg;
		size: SeedSize;
		pairedSlugs: readonly string[];
		centerOrgId: string;
		now: Date;
	},
): Promise<Record<string, number>> {
	const { key, org, size, now } = input;
	const { orgId } = org;
	const db = drizzleOver(connection);
	await ensureWallet(db, orgId);
	await ensureDefaultCourseCatalog(db, orgId);
	await ensureDefaultMessageTemplates(db, orgId);
	await linkTestBank(connection, key, orgId, now);

	const owner = ownerOf(prefixOf(key), org);
	const context = new SeedContext(
		owner,
		await readBase(connection, owner, now),
	);
	const paired: PairedProfile[] = [];
	for (const slug of input.pairedSlugs) {
		const profile = await profileIn(connection, orgId, slug);
		// Hồ sơ do chính công cụ tạo thì vẫn nằm trong danh sách cần có.
		const isOwn = profile.existingId?.startsWith(`${owner.prefix}-`);
		paired.push(isOwn ? { email: profile.email } : profile);
	}

	const { studentIds, classes } = addClasses(context, size, paired);
	addTuition(context, key, classes);
	const prompts = addPrompts(context);
	addHomework(context, size, classes, prompts);
	addPractice(context, studentIds, prompts);
	addStudyPack(context, classes, prompts);
	addVocabulary(context, size, studentIds, classes);
	addSyllabuses(context, classes);
	addMaterials(context, classes);
	addSurveys(context, classes);
	addLeads(
		context,
		size,
		await sharedDefaultCourse(connection, orgId, input.centerOrgId),
	);
	addOffice(context, studentIds, classes);
	addMessages(context, classes, prompts);
	return insertMissingRows(connection, context.tables(), {
		orgIds: new Set([orgId]),
		known: {
			student: new Set(paired.flatMap(({ existingId }) => existingId ?? [])),
		},
	});
}

export interface SeedReport {
	/** Số dòng thêm mới ở từng bảng, cộng mọi nơi. */
	added: Record<string, number>;
	/** Tổng số dòng thêm mới ở từng nơi. */
	addedIn: Record<string, number>;
	/** Kết quả xem trước lần gộp của từng giáo viên, theo số liệu vừa ghi. */
	merges: Record<string, MergePreview>;
}

/** Điền dữ liệu cho trung tâm thử và cho không gian riêng của các giáo viên đã chọn. */
export async function seedOrganizations(
	connection: D1Connection,
	keys: readonly TeacherKey[],
	now: Date,
): Promise<SeedReport> {
	const organizations = await readTestOrganizations(connection);
	const { center, teachers } = organizations;
	const merged = keys.filter((key) => teachers[key].merged);
	if (merged.length > 0) {
		throw new Error(
			`Already merged into the test center: teacher ${merged.join(", ")}. Take the merge back first. Nothing was written.`,
		);
	}
	await assertNotMerging(connection, organizations, keys);

	const added: Record<string, number> = {};
	const addedIn: SeedReport["addedIn"] = {};
	const record = (place: string, counts: Record<string, number>) => {
		mergeCounts(added, counts);
		addedIn[place] = Object.values(counts).reduce((a, b) => a + b, 0);
	};
	const centerOrgId = center.orgId;
	record(
		"center",
		await seedOrganization(connection, {
			key: "center",
			org: center,
			size: CENTER_SIZE,
			pairedSlugs: Object.values(PAIRED_STUDENT),
			centerOrgId,
			now,
		}),
	);
	const merges: SeedReport["merges"] = {};
	for (const key of keys) {
		const place = `${key}:${SIZE_OF[key]}`;
		record(
			place,
			await seedOrganization(connection, {
				key,
				org: teachers[key],
				size: SIZES[SIZE_OF[key]],
				pairedSlugs:
					key in PAIRED_STUDENT ? [PAIRED_STUDENT[key as "a" | "c"]] : [],
				centerOrgId,
				now,
			}),
		);
		merges[place] = await previewMerge(
			connection,
			{ sourceOrgId: teachers[key].orgId, targetOrgId: centerOrgId },
			now,
		);
	}
	return { added, addedIn, merges };
}

export interface MergePreview {
	takeBackLoad: number;
	maxTakeBackLoad: number;
	studentPairs: number;
	/** Mã lý do bị chặn; rỗng là gộp được ngay. */
	blockers: string[];
}

/** Phụ thuộc cấu hình của máy chủ, thứ công cụ này không đọc được. */
const UNKNOWN_HERE: ReadonlySet<string> = new Set([
	"WEBSITE_INTAKE_POINTS_TO_SOURCE",
	"STUDENT_INTAKE_POINTS_TO_SOURCE",
	"TARGET_PLACEMENT_TEST_MISSING",
]);

/**
 * Xem trước bằng đúng mã của việc gộp, với mọi hồ sơ trùng email được ghép. Không nói
 * gì về nơi nhận đăng ký từ trang web: màn hình của super admin mới biết.
 */
export async function previewMerge(
	connection: D1Connection,
	scope: Omit<MergeScope, "studentPairs">,
	now: Date,
): Promise<MergePreview> {
	const { rows } = await connection.query(
		`SELECT own.id AS source_id, kept.id AS target_id FROM student own
		JOIN student kept ON lower(trim(kept.email)) = lower(trim(own.email)) AND kept.org_id = ?2
		WHERE own.org_id = ?1 AND trim(own.email) <> ''`,
		[scope.sourceOrgId, scope.targetOrgId],
	);
	const report = await dryRunOrgMerge(
		drizzleOver(connection),
		{
			...scope,
			studentPairs: rows.map((row) => ({
				sourceStudentId: String(row.source_id),
				targetStudentId: String(row.target_id),
			})),
		},
		{ now, leadOrgId: scope.targetOrgId, teacherEmails: [] },
	);
	return {
		takeBackLoad: report.cost.takeBackLoad,
		maxTakeBackLoad: MAX_TAKE_BACK_LOAD,
		studentPairs: rows.length,
		blockers: report.blockers
			.map(({ code }) => code)
			.filter((code) => !UNKNOWN_HERE.has(code)),
	};
}

async function addLaterWorkAt(
	connection: D1Connection,
	input: {
		key: MoneyKey;
		center: TestOrg;
		size: LaterSize;
		seededSize: SeedSize;
		now: Date;
	},
): Promise<Record<string, number>> {
	const { key, center, size, seededSize, now } = input;
	const seeded = prefixOf(key);
	const classes = await readRoster(
		connection,
		center.orgId,
		`${seeded}-class-`,
	);
	if (classes.length === 0) {
		throw new Error(
			`No ${seeded} classes in the test center; seed them first.`,
		);
	}
	// Dựng lại đề và từ của lần điền trước để trỏ tới, không ghi lại chúng.
	const earlier = new SeedContext(ownerOf(seeded, center), now);
	const prompts = addPrompts(earlier);
	const words = addDecks(earlier, seededSize, []);

	const owner = ownerOf(`${LATE_PREFIX}-${key}`, center);
	const context = new SeedContext(
		owner,
		await readBase(connection, owner, now),
	);
	addLaterWork(context, size, {
		classes,
		prompts,
		newWords: (learner) =>
			wordsFor(words, learner, {
				from: seededSize.cardsPerLearner,
				count: size.extraCards,
				wordsPerDeck: seededSize.wordsPerDeck,
			}),
		till: { codeOf: key, paidTo: "center" },
	});
	return insertMissingRows(connection, context.tables(), {
		orgIds: new Set([center.orgId]),
		known: {
			student: new Set(
				classes.flatMap((cls) =>
					cls.enrollments.map(({ studentId }) => studentId),
				),
			),
		},
	});
}

/** Việc của những ngày sau khi gộp, ở lớp của giáo viên và ở lớp của trung tâm. */
export async function seedLaterWork(
	connection: D1Connection,
	keys: readonly TeacherKey[],
	now: Date,
): Promise<Record<string, number>> {
	const organizations = await readTestOrganizations(connection);
	const { center, teachers } = organizations;
	const waiting = keys.filter((key) => !teachers[key].merged);
	if (waiting.length > 0) {
		throw new Error(
			`Not merged into the test center yet: teacher ${waiting.join(", ")}. Nothing was written.`,
		);
	}
	await assertNotMerging(connection, organizations, keys);

	const added: Record<string, number> = {};
	for (const key of keys) {
		mergeCounts(
			added,
			await addLaterWorkAt(connection, {
				key,
				center,
				size: LATER_SIZES[SIZE_OF[key]],
				seededSize: SIZES[SIZE_OF[key]],
				now,
			}),
		);
	}
	mergeCounts(
		added,
		await addLaterWorkAt(connection, {
			key: "center",
			center,
			size: LATER_SIZES.center,
			seededSize: CENTER_SIZE,
			now,
		}),
	);
	return added;
}
