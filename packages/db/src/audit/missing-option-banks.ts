/**
 * Audit & bổ sung ngân hàng lựa chọn (`option_bank`) bị thiếu ở các đề dạng
 * matching trên SQLite cục bộ hoặc Cloudflare D1.
 *
 * Nguyên tắc an toàn:
 * - Audit chỉ `SELECT`, quét `assignment_prompt`, `study_pack_exercise` và
 *   `library_test_part` theo đúng luật hiển thị của màn làm bài.
 * - Chỉ ghi vào đề do trung tâm tạo (`library_ref IS NULL`, không có `groups`)
 *   đang có bank rỗng. Đề có nguồn thư viện chỉ được báo cáo.
 * - Không đụng `quiz_attempt`: lượt làm có `option_bank_snapshot` NULL đọc bank
 *   live nên thấy danh sách ngay sau khi tải lại trang.
 * - Repo PUBLIC: báo cáo không chứa đáp án, bài đọc, org id hay row id; tiêu đề
 *   chỉ in khi được yêu cầu. `ref` là mã băm của row id, đủ để nhắm đúng một đề
 *   khi nạp mà không lộ id.
 */
import { createHash } from "node:crypto";
import {
	ASSIGNMENT_OPTION_BANK_MAX,
	extendedAnswerChoices,
	optionBankItemSchema,
} from "@teacher-os/api/contracts";
import { CLASSIFY_TYPE } from "@teacher-os/api/lib/classify";
import {
	isCompleteOptionBank,
	isPositionalSectionBank,
	parseStrictOptionBank,
} from "@teacher-os/api/lib/option-bank";
import { libraryOptionBankKindFor } from "@teacher-os/api/library-contracts";
import { z } from "zod";
import type {
	SqlStatement,
	VocabPromoteSqlRunner,
} from "../seed/promote-vocab";

export type OptionBankSqlRunner = VocabPromoteSqlRunner;

export type MissingBankReason =
	| "empty_bank"
	| "group_empty_bank"
	| "placeholder_bank"
	| "unlabelled_answers"
	| "unreadable_bank"
	| "invalid_bank";

/** Những lý do khiến học viên không thấy danh sách lựa chọn. */
const MISSING_REASONS: ReadonlySet<MissingBankReason> = new Set([
	"empty_bank",
	"group_empty_bank",
	"placeholder_bank",
	"unlabelled_answers",
	"unreadable_bank",
]);

/** Dạng mà nhãn vị trí là lựa chọn thật (đoạn văn, vị trí trên bản đồ). */
const POSITIONAL_LABEL_TYPES: ReadonlySet<string> = new Set([
	"info",
	"map",
	CLASSIFY_TYPE,
]);

export type OptionBankSource =
	| "assignment_prompt"
	| "study_pack_exercise"
	| "library_test_part";

export type OptionBankOrigin =
	| "org"
	| "library_clone"
	| "superseded"
	| "system";

export interface MissingBankFinding {
	source: OptionBankSource;
	id: string;
	orgId: string | null;
	origin: OptionBankOrigin;
	title: string;
	skill: string;
	type: string;
	status: string;
	reason: MissingBankReason;
	repairable: boolean;
	questionCount: number;
	ref: string;
	assignedCount: number;
	inProgressCount: number;
	submittedCount: number;
	practiceAttemptCount: number;
}

export interface MissingBankAudit {
	scanned: Record<OptionBankSource, number>;
	findings: MissingBankFinding[];
}

interface StoredQuestion {
	stem: string;
	answer: string;
	alts: string;
	type: string | null;
	hasOwnChoices: boolean;
}

interface StoredGroup {
	type: string;
	startIndex: number;
	count: number;
	optionBank: string[];
}

const PAGE_SIZE = 100;
/** D1 giới hạn 100 tham số mỗi câu lệnh. */
const ID_CHUNK_SIZE = 80;

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

function parseArray(raw: string): Record<string, unknown>[] {
	try {
		const parsed: unknown = JSON.parse(raw || "[]");
		return Array.isArray(parsed)
			? parsed.filter(
					(item): item is Record<string, unknown> =>
						typeof item === "object" && item !== null,
				)
			: [];
	} catch {
		return [];
	}
}

function parseStoredQuestions(raw: string): StoredQuestion[] {
	return parseArray(raw).map((question) => ({
		stem: text(question.stem),
		answer: text(question.answer),
		alts: text(question.alts),
		type: text(question.type) || null,
		hasOwnChoices: Array.isArray(question.opts) && question.opts.length >= 2,
	}));
}

/** Nhóm chỉ có hiệu lực khi phủ liền mạch toàn bộ câu, giống màn làm bài. */
function parseStoredGroups(raw: string, questionCount: number): StoredGroup[] {
	const groups = parseArray(raw).map((group) => ({
		type: text(group.type),
		startIndex: count(group.startIndex),
		count: count(group.count),
		optionBank: Array.isArray(group.optionBank)
			? group.optionBank.map(text)
			: [],
	}));
	let cursor = 0;
	for (const group of groups) {
		if (group.startIndex !== cursor || group.count < 1) return [];
		cursor += group.count;
	}
	return cursor === questionCount ? groups : [];
}

function classifyBank(
	skill: string,
	type: string,
	questions: readonly StoredQuestion[],
	bank: readonly string[],
): "empty" | "unlabelled_answers" | "placeholder_bank" | "invalid_bank" | null {
	const kind = libraryOptionBankKindFor(
		skill,
		type,
		questions.map((question) => question.type),
		bank,
	);
	if (kind !== "letter" && kind !== "roman") return null;
	const labels = extendedAnswerChoices(kind);
	const bankQuestions = questions.filter(
		(question) =>
			libraryOptionBankKindFor(skill, question.type ?? type, []) !== undefined,
	);
	const answerIndexes = bankQuestions.map((question) =>
		labels.indexOf(
			kind === "roman"
				? question.answer.trim().toLowerCase()
				: question.answer.trim().toUpperCase(),
		),
	);
	if (bank.length === 0) {
		return answerIndexes.length > 0 && answerIndexes.every((i) => i < 0)
			? "unlabelled_answers"
			: "empty";
	}
	const placeholder =
		kind === "letter"
			? isPositionalSectionBank(bank)
			: bank.every(
					(row, index) => row.trim().toLowerCase() === (labels[index] ?? ""),
				);
	const effectiveTypes = new Set(
		bankQuestions.map((question) => question.type ?? type),
	);
	if (
		placeholder &&
		[...effectiveTypes].some((item) => !POSITIONAL_LABEL_TYPES.has(item))
	) {
		return "placeholder_bank";
	}
	return answerIndexes.some((index) => index >= bank.length)
		? "invalid_bank"
		: null;
}

/** Trả về lý do đề không hiện được danh sách lựa chọn, `null` nếu đề ổn. */
export function classifyMissingBank(row: {
	skill: string;
	type: string;
	questions: string;
	optionBank: string;
	groups: string;
}): MissingBankReason | null {
	const questions = parseStoredQuestions(row.questions);
	if (questions.length === 0) return null;
	const groups = parseStoredGroups(row.groups, questions.length);
	if (groups.length > 0) {
		let worst: MissingBankReason | null = null;
		for (const group of groups) {
			const slice = questions.slice(
				group.startIndex,
				group.startIndex + group.count,
			);
			const result = classifyBank(
				row.skill,
				group.type,
				slice,
				group.optionBank,
			);
			if (result === null) continue;
			if (result === "invalid_bank") {
				worst ??= result;
				continue;
			}
			// Câu tự mang danh sách lựa chọn thì nhóm không cần bank riêng.
			if (slice.every((question) => question.hasOwnChoices)) continue;
			return result === "empty" ? "group_empty_bank" : result;
		}
		return worst;
	}
	const bank = parseStrictOptionBank(row.optionBank);
	if (bank === null) {
		const needsBank = libraryOptionBankKindFor(
			row.skill,
			row.type,
			questions.map((question) => question.type),
		);
		return needsBank ? "unreadable_bank" : null;
	}
	const result = classifyBank(row.skill, row.type, questions, bank);
	return result === "empty" ? "empty_bank" : result;
}

/** Mã tham chiếu ổn định của một đề, in được ra log public. */
export function promptRef(source: OptionBankSource, id: string): string {
	return createHash("sha256")
		.update(`${source}:${id}`)
		.digest("hex")
		.slice(0, 16);
}

/** Số mục tối đa một bank do giáo viên soạn có thể chứa. */
const LARGEST_BANK = Array.from(
	{ length: ASSIGNMENT_OPTION_BANK_MAX },
	(_, index) => `Option ${index + 1}`,
);

const SOURCE_COLUMNS: Record<OptionBankSource, string> = {
	assignment_prompt:
		"SELECT id, org_id, title, skill, type, status, questions, option_bank, groups, library_ref FROM assignment_prompt",
	study_pack_exercise:
		"SELECT id, NULL AS org_id, title, skill, type, status, questions, option_bank, groups, NULL AS library_ref FROM study_pack_exercise",
	library_test_part:
		"SELECT id, NULL AS org_id, title, (SELECT t.skill FROM library_test t WHERE t.id = library_test_part.test_id) AS skill, type, (SELECT t.status FROM library_test t WHERE t.id = library_test_part.test_id) AS status, questions, option_bank, groups, NULL AS library_ref FROM library_test_part",
};

const OPTION_BANK_SOURCES = Object.keys(SOURCE_COLUMNS) as OptionBankSource[];

function originOf(
	source: OptionBankSource,
	libraryRef: string,
): OptionBankOrigin {
	if (source !== "assignment_prompt") return "system";
	if (libraryRef.trim() === "") return "org";
	return libraryRef.includes("@superseded:") ? "superseded" : "library_clone";
}

async function queryInChunks(
	runner: OptionBankSqlRunner,
	ids: readonly string[],
	sql: (placeholders: string) => string,
): Promise<Array<Record<string, unknown>>> {
	const rows: Array<Record<string, unknown>> = [];
	for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
		const chunk = ids.slice(start, start + ID_CHUNK_SIZE);
		rows.push(
			...(await runner.queryRows(sql(chunk.map(() => "?").join(", ")), chunk)),
		);
	}
	return rows;
}

export async function auditMissingOptionBanks(
	runner: OptionBankSqlRunner,
): Promise<MissingBankAudit> {
	const scanned: MissingBankAudit["scanned"] = {
		assignment_prompt: 0,
		study_pack_exercise: 0,
		library_test_part: 0,
	};
	const findings: MissingBankFinding[] = [];
	for (const source of OPTION_BANK_SOURCES) {
		const pending: Array<{
			row: Record<string, unknown>;
			reason: MissingBankReason;
		}> = [];
		let cursor = "";
		while (true) {
			const page = await runner.queryRows(
				`${SOURCE_COLUMNS[source]} WHERE id > ? ORDER BY id LIMIT ${PAGE_SIZE}`,
				[cursor],
			);
			scanned[source] += page.length;
			for (const row of page) {
				const reason = classifyMissingBank({
					skill: text(row.skill),
					type: text(row.type),
					questions: text(row.questions),
					optionBank: text(row.option_bank),
					groups: text(row.groups),
				});
				if (reason) pending.push({ row, reason });
			}
			const last = page.at(-1);
			if (!last || page.length < PAGE_SIZE) break;
			cursor = text(last.id);
		}

		const ids = pending.map(({ row }) => text(row.id));
		const usage = new Map<string, Record<string, unknown>>();
		const practice = new Map<string, number>();
		if (source === "assignment_prompt") {
			for (const row of await queryInChunks(
				runner,
				ids,
				(marks) => `
SELECT ca.prompt_id,
	COUNT(DISTINCT ca.id) AS assigned,
	COUNT(DISTINCT CASE WHEN qa.status = 'in_progress' THEN qa.id END) AS in_progress,
	COUNT(DISTINCT CASE WHEN qa.status = 'submitted' THEN qa.id END) AS submitted
FROM class_assignment ca
LEFT JOIN quiz_attempt qa ON qa.assignment_id = ca.id
WHERE ca.prompt_id IN (${marks})
GROUP BY ca.prompt_id`,
			)) {
				usage.set(text(row.prompt_id), row);
			}
			for (const row of await queryInChunks(
				runner,
				ids,
				(marks) => `
SELECT tp.prompt_id, COUNT(DISTINCT qa.id) AS attempts
FROM assignment_test_part tp
INNER JOIN quiz_attempt qa ON qa.test_id = tp.test_id
WHERE tp.prompt_id IN (${marks})
GROUP BY tp.prompt_id`,
			)) {
				practice.set(text(row.prompt_id), count(row.attempts));
			}
		}

		for (const { row, reason } of pending) {
			const id = text(row.id);
			const origin = originOf(source, text(row.library_ref));
			const skill = text(row.skill);
			const type = text(row.type);
			const questions = text(row.questions);
			findings.push({
				source,
				id,
				orgId: text(row.org_id) || null,
				origin,
				title: text(row.title),
				skill,
				type,
				status: text(row.status),
				reason,
				repairable:
					origin === "org" &&
					reason === "empty_bank" &&
					hasNoGroups(text(row.groups)) &&
					isCompleteOptionBank({
						skill,
						type,
						questions: parseStoredQuestions(questions),
						optionBank: LARGEST_BANK,
					}),
				questionCount: parseStoredQuestions(questions).length,
				ref: promptRef(source, id),
				assignedCount: count(usage.get(id)?.assigned),
				inProgressCount: count(usage.get(id)?.in_progress),
				submittedCount: count(usage.get(id)?.submitted),
				practiceAttemptCount: practice.get(id) ?? 0,
			});
		}
	}
	return { scanned, findings };
}

function hasNoGroups(raw: string): boolean {
	return ["", "[]"].includes(raw.trim());
}

/** Số đề do trung tâm tạo, đang được giao, mà học viên không thấy danh sách. */
export function countAssignedOrgMissing(audit: MissingBankAudit): number {
	return audit.findings.filter(
		(finding) =>
			finding.origin === "org" &&
			finding.assignedCount > 0 &&
			MISSING_REASONS.has(finding.reason),
	).length;
}

export function formatMissingBankAudit(
	audit: MissingBankAudit,
	options: { showTitles: boolean },
): string {
	const orgLabels = new Map<string, string>();
	const orgLabel = (orgId: string | null) => {
		if (!orgId) return "-";
		const known = orgLabels.get(orgId);
		if (known) return known;
		const label = `org#${orgLabels.size + 1}`;
		orgLabels.set(orgId, label);
		return label;
	};
	const lines = [
		`Scanned: ${OPTION_BANK_SOURCES.map((source) => `${source}=${audit.scanned[source]}`).join(", ")}`,
		`Findings: ${audit.findings.length}; assigned org prompts missing a visible bank: ${countAssignedOrgMissing(audit)}`,
	];
	for (const finding of audit.findings) {
		lines.push(
			[
				`- ref=${finding.ref}`,
				`reason=${finding.reason}`,
				`repairable=${finding.repairable ? "yes" : "no"}`,
				`source=${finding.source}`,
				`origin=${finding.origin}`,
				orgLabel(finding.orgId),
				`${finding.skill}/${finding.type}`,
				`status=${finding.status}`,
				`questions=${finding.questionCount}`,
				`assigned=${finding.assignedCount}`,
				`in_progress=${finding.inProgressCount}`,
				`submitted=${finding.submittedCount}`,
				`practice_attempts=${finding.practiceAttemptCount}`,
				...(options.showTitles
					? [`title=${JSON.stringify(finding.title)}`]
					: []),
			].join(" "),
		);
	}
	return lines.join("\n");
}

const bankEntriesSchema = z
	.array(
		z
			.object({
				title: z.string().trim().min(1),
				ref: z.string().regex(/^[0-9a-f]{16}$/),
				optionBank: z.array(optionBankItemSchema).min(2),
			})
			.strict(),
	)
	.min(1)
	.max(50);

export type OptionBankEntry = z.infer<typeof bankEntriesSchema>[number];

export function parseOptionBankEntries(raw: string): OptionBankEntry[] {
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		throw new Error("Option bank JSON is malformed.");
	}
	const parsed = bankEntriesSchema.safeParse(json);
	if (!parsed.success) {
		throw new Error(
			`Invalid option bank JSON: ${parsed.error.issues
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; ")}`,
		);
	}
	if (
		new Set(parsed.data.map((entry) => entry.ref)).size !== parsed.data.length
	) {
		throw new Error("Each ref may appear only once.");
	}
	return parsed.data;
}

export type RepairMode = "fill" | "rollback";

export interface OptionBankPlanItem {
	entryNumber: number;
	action: "write" | "unchanged";
	id: string;
	nextBank: string;
	statement: SqlStatement;
}

function bankProblem(
	row: { skill: string; type: string; questions: string },
	optionBank: readonly string[],
): string | null {
	const questions = parseStoredQuestions(row.questions);
	if (
		questions.length > 0 &&
		isCompleteOptionBank({
			skill: row.skill,
			type: row.type,
			questions,
			optionBank,
		})
	) {
		return null;
	}
	if (optionBank.length > ASSIGNMENT_OPTION_BANK_MAX) {
		return `option bank has ${optionBank.length} rows, over the ${ASSIGNMENT_OPTION_BANK_MAX}-row limit`;
	}
	if (optionBank.length < questions.length) {
		return `option bank has ${optionBank.length} rows for ${questions.length} questions; this prompt type needs at least one row per question`;
	}
	return "option bank does not cover every stored answer";
}

/**
 * Dựng kế hoạch ghi. Ném lỗi khi bất kỳ mục nào không khớp hoặc không hợp lệ,
 * để không bao giờ ghi một phần danh sách. Mỗi mục nhắm đúng một đề qua `ref`.
 * `fill` chỉ điền bank rỗng; `rollback` chỉ xoá bank vẫn đúng bằng bank đã nạp.
 */
export async function buildOptionBankPlan(
	runner: OptionBankSqlRunner,
	entries: readonly OptionBankEntry[],
	mode: RepairMode,
): Promise<OptionBankPlanItem[]> {
	const items: OptionBankPlanItem[] = [];
	const problems: string[] = [];
	const answersByBank = new Map<string, string>();
	for (const [index, entry] of entries.entries()) {
		const report = (problem: string) =>
			problems.push(`entry ${index + 1}: ${problem}`);
		const row = (
			await runner.queryRows(
				"SELECT id, skill, type, questions, option_bank, groups, library_ref FROM assignment_prompt WHERE TRIM(title) = ?",
				[entry.title],
			)
		).find(
			(item) => promptRef("assignment_prompt", text(item.id)) === entry.ref,
		);
		if (!row) {
			report("no prompt matches title+ref");
			continue;
		}
		if (text(row.library_ref).trim() !== "" || !hasNoGroups(text(row.groups))) {
			report(
				"prompt comes from the library or uses groups; fix it at the source",
			);
			continue;
		}
		const storedRaw = text(row.option_bank);
		const stored = parseStrictOptionBank(storedRaw);
		const filledBank = JSON.stringify(entry.optionBank);
		const isFilled = JSON.stringify(stored) === filledBank;
		const isEmpty = stored?.length === 0;
		if (!isFilled && !isEmpty) {
			report("prompt already has a different option bank");
			continue;
		}
		const questionsRaw = text(row.questions);
		const problem = bankProblem(
			{ skill: text(row.skill), type: text(row.type), questions: questionsRaw },
			entry.optionBank,
		);
		if (problem) {
			report(problem);
			continue;
		}
		// Khi nạp: nhãn là vị trí trong bank, nên cùng một danh sách mà đáp án lưu khác nhau
		// nghĩa là ít nhất một đề được soạn theo thứ tự heading khác.
		const answers = JSON.stringify(
			parseStoredQuestions(questionsRaw).map((question) => question.answer),
		);
		const sameBankAnswers = answersByBank.get(filledBank);
		if (
			mode === "fill" &&
			sameBankAnswers !== undefined &&
			sameBankAnswers !== answers
		) {
			report(
				"shares its option bank with another entry but the stored answers differ; check the row order",
			);
			continue;
		}
		answersByBank.set(filledBank, answers);

		const nextBank = mode === "fill" ? filledBank : "[]";
		const isDone = mode === "fill" ? isFilled : isEmpty;
		const id = text(row.id);
		items.push({
			entryNumber: index + 1,
			action: isDone ? "unchanged" : "write",
			id,
			nextBank,
			statement: {
				sql: "UPDATE assignment_prompt SET option_bank = ? WHERE id = ? AND option_bank = ? AND questions = ? AND library_ref IS NULL",
				args: [nextBank, id, storedRaw, questionsRaw],
			},
		});
	}
	if (problems.length > 0) {
		throw new Error(`Nothing was written. ${problems.join("; ")}`);
	}
	return items;
}

/**
 * Mục `unchanged` khi nạp nghĩa là đề đã có sẵn đúng bank đó: do một lượt apply
 * trước ghi, hoặc do giáo viên tự nhập. Chỉ log của lượt apply trước phân biệt
 * được, nên báo cáo nhắc đối chiếu trước khi rollback.
 */
export function formatOptionBankPlan(
	entries: readonly OptionBankEntry[],
	items: readonly OptionBankPlanItem[],
): string {
	return items
		.map((item) => {
			const entry = entries[item.entryNumber - 1];
			const note =
				item.action === "write"
					? ""
					: item.nextBank === "[]"
						? " (already empty)"
						: " (already has this bank; roll it back only if an earlier apply log shows action=write)";
			return `- entry ${item.entryNumber} ref=${entry?.ref} rows=${entry?.optionBank.length} action=${item.action}${note}`;
		})
		.join("\n");
}

/** Ghi kế hoạch rồi đọc lại; ném lỗi nếu có đề không mang đúng bank mong đợi. */
export async function applyOptionBankPlan(
	runner: OptionBankSqlRunner,
	items: readonly OptionBankPlanItem[],
): Promise<number> {
	const writes = items.filter((item) => item.action === "write");
	let runError: unknown;
	try {
		await runner.run(writes.map((item) => item.statement));
	} catch (err) {
		// D1 REST gửi từng câu lệnh, nên lỗi giữa chừng có thể đã ghi một phần.
		runError = err;
	}
	const describe = (err: unknown) =>
		err instanceof Error ? err.message : String(err);
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await queryInChunks(
			runner,
			items.map((item) => item.id),
			(marks) =>
				`SELECT id, option_bank FROM assignment_prompt WHERE id IN (${marks})`,
		);
	} catch (err) {
		throw new Error(
			`Could not read the prompts back, so some of the ${writes.length} write(s) may be in place. Run dry-run before retrying. ${runError === undefined ? "" : `Write error: ${describe(runError)}. `}Read error: ${describe(err)}`,
		);
	}
	const stored = new Map(
		rows.map((row) => [text(row.id), text(row.option_bank)]),
	);
	if (runError !== undefined) {
		const done = writes
			.filter(
				(item) =>
					JSON.stringify(parseStrictOptionBank(stored.get(item.id) ?? "")) ===
					item.nextBank,
			)
			.map((item) => item.entryNumber);
		throw new Error(
			`Run stopped early; entries now in the target state: ${done.join(", ") || "none"} of ${writes.length} write(s). ${describe(runError)}`,
		);
	}
	const mismatches = items.filter(
		(item) =>
			JSON.stringify(parseStrictOptionBank(stored.get(item.id) ?? "")) !==
			item.nextBank,
	);
	if (mismatches.length > 0) {
		throw new Error(
			`Verification failed for ${mismatches.length} of ${items.length} prompt(s); a teacher may have edited them at the same time. Re-run the audit.`,
		);
	}
	return writes.length;
}
