import { createHmac, scryptSync } from "node:crypto";
import {
	requireTestAccountPassword,
	STAGING_TEST_ACCOUNTS,
	testAccountEmail,
} from "@teacher-os/auth/staging-test-account-list";
import { inventoryOf, SCHEMA_INVENTORY } from "../org-merge/inventory";
import { FOLLOWING_TABLES, followedParent } from "../org-merge/row-selection";
import { TABLE_RULES } from "../org-merge/rules";
import type { D1Connection, SqlRow, SqlValue } from "./d1-connection";
import type { ReadOnlyConnection } from "./read-only-connection";
import {
	CELL_LENGTH,
	type Snapshot,
	type SnapshotTable,
} from "./snapshot-format";
import { readTestOrganizations } from "./test-organizations";

/** Chụp chỉ cần đọc, nên không nhận gì ngoài hàm đọc. */
type D1Reader = Pick<D1Connection, "query">;

interface Scope {
	orgIds: ReadonlySet<string>;
	userIds: ReadonlySet<string>;
	/** Mã các dòng của nơi thử đã đọc, để dòng con hỏi dòng cha. */
	own: Map<string, Set<string>>;
}

const inOrg = (row: SqlRow, { orgIds }: Scope, column = "org_id"): boolean =>
	orgIds.has(String(row[column]));
const ofUser = (row: SqlRow, { userIds }: Scope): boolean =>
	userIds.has(String(row.user_id));

/** Bảng không có `org_id` cũng không đi theo dòng cha: dòng nào là của nơi thử. */
const OWNED_OTHERWISE: Readonly<
	Record<string, (row: SqlRow, scope: Scope) => boolean>
> = {
	account: ofUser,
	organization: (row, scope) => inOrg(row, scope, "id"),
	org_merge_batch: (row, scope) =>
		inOrg(row, scope, "source_org_id") || inOrg(row, scope, "target_org_id"),
	org_merge_ledger: (row, { own }) =>
		own.get("org_merge_batch")?.has(String(row.batch_id)) ?? false,
	session: ofUser,
	teacher_ui_mode: ofUser,
	user: (row, { userIds }) => userIds.has(String(row.id)),
	user_write_lock: ofUser,
};

/** Bảng dùng chung cho cả hệ thống: chỉ chụp số dòng và một mã băm. */
const SHARED_TABLES: ReadonlySet<string> = new Set([
	"dictionary_cache",
	"dictionary_vi_entry",
	"library_test",
	"library_test_part",
	"maintenance_setting",
	"quiz_explanation_cache",
	"study_pack_exercise",
	"verification",
	"vocab_library_course",
	"vocab_library_deck",
	"vocab_library_word",
	"zoom_account",
]);

/** Bảng dùng chung nhưng nhỏ: khi chụp cả cơ sở dữ liệu thì so được từng ô. */
const SMALL_SHARED_TABLES: ReadonlySet<string> = new Set([
	"maintenance_setting",
	"zoom_account",
]);

/** Bảng của SQLite, của D1 và của công cụ migration. */
const isEngineTable = (name: string): boolean =>
	/^(sqlite_|_cf_|d1_migrations|__drizzle_migrations)/.test(name);

/** Mã dòng ở các bảng này nằm trong phiên hoặc cách đăng nhập, nên không ghi ra. */
const HIDDEN_IDS: ReadonlySet<string> = new Set(["account", "session"]);
const PLAIN_ID = /^[\w:.|-]{1,300}$/;

const FIRST_PAGE = 50;
const LARGEST_PAGE = 5_000;
const PAGE_BYTES = 1_500_000;
/** Hạn mức REST dùng chung với hệ thống đang chạy, nên chỉ đọc vài bảng một lúc. */
const TABLES_AT_ONCE = 4;

const quoted = (name: string) => `"${name}"`;

function isOwnRow(table: string, row: SqlRow, scope: Scope): boolean {
	if (inventoryOf(table).hasOrgId) return inOrg(row, scope);
	if (FOLLOWING_TABLES.includes(table)) {
		const { parent, column } = followedParent(table);
		return scope.own.get(parent)?.has(String(row[column])) ?? false;
	}
	return OWNED_OTHERWISE[table]?.(row, scope) ?? false;
}

/** Dòng cha đọc trước, vì dòng con không tự biết mình thuộc về đâu. */
function readingOrder(): string[] {
	const later = new Set([...FOLLOWING_TABLES, "org_merge_ledger"]);
	const names = Object.keys(TABLE_RULES);
	return [
		...names.filter((name) => !later.has(name)),
		...names.filter((name) => later.has(name)),
	];
}

/**
 * Danh sách bảng của cơ sở dữ liệu phải khớp với danh sách mà việc gộp biết. Một bảng
 * lạ có thể chứa đúng phần dữ liệu bị mất, nên không được bỏ qua trong im lặng.
 */
async function assertKnownTables(connection: D1Reader): Promise<void> {
	const { rows } = await connection.query(
		"SELECT name FROM sqlite_master WHERE type = 'table'",
	);
	const present = new Set(
		rows.map(({ name }) => String(name)).filter((name) => !isEngineTable(name)),
	);
	const unplaced = Object.keys(TABLE_RULES).filter(
		(name) =>
			!inventoryOf(name).hasOrgId &&
			!FOLLOWING_TABLES.includes(name) &&
			!Object.hasOwn(OWNED_OTHERWISE, name) &&
			!SHARED_TABLES.has(name),
	);
	const unknown = [...present].filter(
		(name) => !Object.hasOwn(TABLE_RULES, name),
	);
	const missing = [...SCHEMA_INVENTORY.keys()].filter(
		(name) => !present.has(name),
	);
	if (unknown.length + missing.length + unplaced.length === 0) return;
	throw new Error(
		`The table lists do not match. Not in the merge rules: ${unknown.join(", ") || "none"}. Not in the database: ${missing.join(", ") || "none"}. Without an owner rule: ${unplaced.join(", ") || "none"}.`,
	);
}

/** Đọc hết một bảng theo khóa chính; trang to nhỏ tùy dòng nặng hay nhẹ. */
async function* readTable(
	connection: D1Reader,
	table: string,
): AsyncGenerator<readonly SqlRow[]> {
	const key = inventoryOf(table).primaryKey;
	const columns = key.map(quoted).join(", ");
	const marks = key.map(() => "?").join(", ");
	let after: SqlValue[] = [];
	let size = FIRST_PAGE;
	while (true) {
		const where = after.length > 0 ? `WHERE (${columns}) > (${marks})` : "";
		const { rows } = await connection.query(
			`SELECT * FROM ${quoted(table)} ${where} ORDER BY ${columns} LIMIT ${size}`,
			after,
		);
		if (rows.length > 0) yield rows;
		const last = rows.at(-1);
		if (rows.length < size || !last) return;
		after = key.map((column) => last[column] ?? null);
		const perRow = JSON.stringify(rows).length / rows.length;
		size = Math.max(1, Math.min(LARGEST_PAGE, Math.floor(PAGE_BYTES / perRow)));
	}
}

/**
 * Khóa băm tính chậm có chủ ý: ai cũng tải được file chụp, và nhiều ô có giá trị dễ
 * đoán, nên việc dò mật khẩu từ chúng phải tốn kém.
 */
const passwordKey = (password: string): Buffer =>
	scryptSync(password, "merge-rehearsal-snapshot", 32);

function hasher(key: Buffer) {
	const digest = (...parts: readonly unknown[]): string =>
		createHmac("sha256", key).update(JSON.stringify(parts)).digest("base64url");
	return {
		digest,
		cell: (table: string, id: string, column: string, value: unknown) =>
			digest("cell", table, id, column, value).slice(0, CELL_LENGTH),
		stream: (table: string) => createHmac("sha256", key).update(table),
	};
}

const rowIdOf = (table: string, row: SqlRow): string =>
	inventoryOf(table)
		.primaryKey.map((column) => String(row[column]))
		.join("|");

/** `isCompared` chọn dòng được chụp từng ô; dòng còn lại chỉ góp vào mã băm chung. */
async function snapshotTable(
	connection: D1Reader,
	table: string,
	isCompared: (row: SqlRow) => boolean,
	hash: ReturnType<typeof hasher>,
): Promise<SnapshotTable> {
	let columns = [...inventoryOf(table).columns].sort();
	const rows = new Map<string, string>();
	const others = hash.stream(table);
	let otherRows = 0;
	let isFirst = true;
	for await (const page of readTable(connection, table)) {
		if (isFirst && page[0]) columns = Object.keys(page[0]).sort();
		isFirst = false;
		for (const row of page) {
			if (!isCompared(row)) {
				otherRows += 1;
				others.update(JSON.stringify(columns.map((column) => row[column])));
				continue;
			}
			const id = rowIdOf(table, row);
			const isPlain = !HIDDEN_IDS.has(table) && PLAIN_ID.test(id);
			rows.set(
				isPlain ? id : `~${hash.digest("id", table, id).slice(0, 22)}`,
				columns
					.map((column) => hash.cell(table, id, column, row[column]))
					.join(""),
			);
		}
	}
	return {
		name: table,
		columns,
		rows,
		others: { rows: otherRows, digest: others.digest("base64url") },
	};
}

/** Chụp mọi bảng, so được từng ô của các nơi thử; chỉ đọc. */
export async function takeSnapshot(
	connection: D1Reader,
	options: { password: string | undefined; now: Date },
): Promise<Snapshot> {
	const hash = hasher(
		passwordKey(requireTestAccountPassword(options.password)),
	);
	await assertKnownTables(connection);
	const { center, teachers } = await readTestOrganizations(connection);
	const orgIds = [center, ...Object.values(teachers)].map((org) => org.orgId);
	const accounts = await connection.query(
		"SELECT id FROM user WHERE email IN (SELECT value FROM json_each(?1))",
		[
			JSON.stringify(
				STAGING_TEST_ACCOUNTS.map(({ slug }) => testAccountEmail(slug)),
			),
		],
	);
	const scope: Scope = {
		orgIds: new Set(orgIds),
		userIds: new Set(accounts.rows.map(({ id }) => String(id))),
		own: new Map(),
	};
	const tables = new Map<string, SnapshotTable>();
	for (const table of readingOrder()) {
		const own = new Set<string>();
		const isOwn = (row: SqlRow): boolean => {
			if (!isOwnRow(table, row, scope)) return false;
			own.add(rowIdOf(table, row));
			return true;
		};
		tables.set(table, await snapshotTable(connection, table, isOwn, hash));
		scope.own.set(table, own);
	}
	return {
		takenAt: options.now.toISOString(),
		keyCheck: hash.digest("key"),
		scopeCheck: hash.digest("scope", orgIds, [...scope.userIds].sort()),
		tables,
	};
}

/**
 * Chụp mọi dòng của mọi trung tâm, so được từng ô. Riêng các bảng lớn dùng chung cho
 * cả hệ thống chỉ có số dòng và một mã băm. Không dòng nào phải hỏi dòng cha, nên các
 * bảng được đọc song song. Kết quả có mã dòng thật: phải mã hóa trước khi ghi ra file.
 */
export async function takeWholeSnapshot(
	connection: ReadOnlyConnection,
	options: { hashKey: Buffer; databaseId: string; now: Date },
): Promise<Snapshot> {
	const hash = hasher(options.hashKey);
	await assertKnownTables(connection);
	const isDigestOnly = (table: string) =>
		SHARED_TABLES.has(table) && !SMALL_SHARED_TABLES.has(table);
	const names = Object.keys(TABLE_RULES);
	// Bảng dùng chung nặng nhất, nên bắt đầu trước để không kéo dài phần cuối.
	const waiting = [
		...names.filter(isDigestOnly),
		...names.filter((name) => !isDigestOnly(name)),
	];
	const read = new Map<string, SnapshotTable>();
	let hasFailed = false;
	const readRest = async (): Promise<void> => {
		while (!hasFailed) {
			const table = waiting.shift();
			if (table === undefined) return;
			const isCompared = !isDigestOnly(table);
			try {
				read.set(
					table,
					await snapshotTable(connection, table, () => isCompared, hash),
				);
			} catch (error) {
				hasFailed = true;
				throw error;
			}
		}
	};
	await Promise.all(Array.from({ length: TABLES_AT_ONCE }, readRest));
	return {
		takenAt: options.now.toISOString(),
		keyCheck: hash.digest("key"),
		scopeCheck: hash.digest("scope", "whole", options.databaseId),
		tables: new Map([...read].sort(([a], [b]) => (a < b ? -1 : 1))),
	};
}
