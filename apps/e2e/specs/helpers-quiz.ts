/**
 * Direct-DB seeding for the student quiz take & review E2E (#283, RT#12).
 * Driving the teacher authoring UI (signup → rich-editor prompt → invite →
 * verify → onboarding) blows the 120s per-test budget; the `seedStudent`
 * precedent (Decision D6) seeds kernel rows straight into local.db instead.
 * Only the STUDENT auth is real (portal signup + mail-log verification).
 *
 * One fixture = one org containing a class + active enrollment + student
 * + N ready reading prompts, each wired as a class_assignment with exactly
 * one target row for the student — the minimum surface the student portal
 * overview and the quiz endpoints read.
 */
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { addDaysISO, vietnamTodayISO } from "./helpers";

/** Mirror of the authoring data shape (`AssignmentQuestion` in contracts). */
export interface QuizSeedQuestion {
	stem: string;
	opts: string[] | null;
	answer: string;
	alts: string;
	/** Dạng bài riêng của câu (đề trộn dạng) — fallback type prompt. */
	type?: string;
	/** Giải thích đáp án riêng của câu (rich text HTML). */
	explanation?: string;
	/** Nghĩa tiếng Việt từng câu cho dạng shadowing. */
	translation?: string;
	/** Đoạn của câu trong video, chỉ cho dạng shadowing. */
	startMs?: number;
	endMs?: number;
	/** Ghim nhãn trên ảnh đề, tính theo phần trăm khung ảnh. */
	pin?: { x: number; y: number } | null;
}

/** Mirror of `StudentQuizGroup` in contracts for multi-group prompts. */
export interface QuizSeedGroup {
	id: string;
	type: string;
	instruction: string;
	startIndex: number;
	count: number;
	optionBank: string[];
	answersInline?: boolean;
	splitContent?: boolean;
	dragDrop?: boolean;
}

export interface QuizSeedPrompt {
	/** Snapshot title on class_assignment (and prompt title). */
	title: string;
	skill: string;
	part: string;
	type: string;
	note: string;
	/** Rich-text HTML rendered above the questions (reading passage). */
	passage: string;
	/** Đề bài rich-text HTML (#304 — Writing prompt-only cần nội dung đề). */
	prompt?: string;
	intro?: string;
	/** Transcript bài nghe — chỉ lộ ở màn xem lại sau khi nộp. */
	transcript?: string;
	/** Cue card Speaking Part 2 (#305) — mặc định "". */
	cueTopic?: string;
	/** Bullet cue card, mỗi dòng một ý — mặc định "". */
	cuePoints?: string;
	/** Ngân hàng lựa chọn cấp đề — mặc định []. */
	optionBank?: string[];
	/** Nhóm câu hỏi có cấu trúc (hướng dẫn và ngân hàng lựa chọn riêng từng nhóm) — mặc định []. */
	groups?: QuizSeedGroup[];
	/** Nguồn bài tập (vd `"Track 1.1 · Whole class · 2 min"`). */
	source?: string;
	/** Tên file audio hiển thị cho bài Listening. */
	audioName?: string;
	/** Object key R2 sau khi upload MP3 qua `PUT /api/assignments/audio`. */
	audioKey?: string | null;
	/** Mã video YouTube của bài shadowing. */
	youtubeId?: string;
	/** Ảnh đề — mặc định không có. */
	imageUrl?: string;
	/** Ngày buổi học gắn bài tập (YYYY-MM-DD) — mặc định null. */
	sessionDate?: string;
	/** Phần 2 · Writing của đề gộp — mặc định không có. */
	writing?: { part: string; type: string; prompt: string };
	questions: QuizSeedQuestion[];
}

export interface QuizSeedStudyPackItem {
	dayIndex: number;
	prompt: QuizSeedPrompt;
}

export interface QuizSeedStudyPack {
	title: string;
	startDate?: string;
	releaseTime?: string;
	dueTime?: string;
	items: QuizSeedStudyPackItem[];
}

export interface QuizSeedLesson {
	/** yyyy-mm-dd; the weekday (`lesson.day`, Monday = 1) derives from it. */
	date: string;
	time: string;
	dur: number;
	status: "upcoming" | "completed" | "absent" | "cancelled";
	topic: string;
}

export interface QuizFixture {
	orgId: string;
	classId: string;
	studentId: string;
	/** Parallel to `prompts`: class_assignment ids, one per prompt. */
	assignmentIds: string[];
	/** Parallel to `studyPack.items`: class_assignment ids when studyPack is seeded. */
	studyPackAssignmentIds?: string[];
	/** Parallel to `prompts`: assignment_prompt ids. */
	promptIds: string[];
	/** Set when `studyPack` is seeded. */
	studyPackId?: string;
	/** Set when `invitedClassName` was passed. */
	invitedClassId: string | null;
}

function openDb(): Client {
	const c = createClient({
		url: `file:${fileURLToPath(new URL("../local.db", import.meta.url))}`,
	});
	return c;
}

export async function seedQuizFixture(opts: {
	orgName: string;
	className: string;
	studentName: string;
	studentEmail: string;
	prompts: QuizSeedPrompt[];
	/** Seed vào org có sẵn (org của giáo viên đăng ký qua UI) — bỏ qua insert organization. */
	orgId?: string;
	/** Org-owning teacher (user + membership role 'teacher'). */
	teacher?: { name: string; email: string };
	/** Lesson rows of the student's enrollment in the seeded class. */
	lessons?: QuizSeedLesson[];
	/** Second class in the same org with an 'invited' enrollment. */
	invitedClassName?: string;
	/** Optional study pack assigned to the seeded class. */
	studyPack?: QuizSeedStudyPack;
	/** Optional class metadata overrides; omitted fields keep SQLite schema defaults. */
	classMeta?: {
		type?: "ielts" | "communication";
		level?: string;
		mode?: string;
		schedule?: string;
		startDate?: string;
	};
}): Promise<QuizFixture> {
	const db = openDb();
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		const orgId = opts.orgId ?? crypto.randomUUID();
		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const now = Date.now();
		const due = addDaysISO(vietnamTodayISO(), 30);

		if (!opts.orgId) {
			await db.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?,?,?)",
				args: [orgId, opts.orgName, now],
			});
		}
		const classCols = ["id", "org_id", "name", "created_at"];
		const classArgs: (string | number)[] = [
			classId,
			orgId,
			opts.className,
			now,
		];
		const optionalMeta: readonly [string, string | undefined][] = [
			["type", opts.classMeta?.type],
			["level", opts.classMeta?.level],
			["mode", opts.classMeta?.mode],
			["schedule", opts.classMeta?.schedule],
			["start_date", opts.classMeta?.startDate],
		];
		for (const [col, val] of optionalMeta) {
			if (val !== undefined) {
				classCols.push(col);
				classArgs.push(val);
			}
		}
		await db.execute({
			sql: `INSERT INTO class (${classCols.join(", ")}) VALUES (${classCols.map(() => "?").join(",")})`,
			args: classArgs,
		});
		// onboarding_completed_at is set so the verified student lands straight
		// on the overview instead of the wizard (wizard is not under test).
		// placement_prompt_dismissed_at is set too: once any spec publishes the
		// placement test on the fallback lead org, the prompt modal would cover
		// the overview for every seeded student (prompt is not under test here).
		await db.execute({
			sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, placement_prompt_dismissed_at, created_at)
				VALUES (?,?,?,?,?,?,?)`,
			args: [
				studentId,
				orgId,
				opts.studentName,
				opts.studentEmail,
				now,
				now,
				now,
			],
		});
		const enrollmentId = crypto.randomUUID();
		await db.execute({
			sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
				VALUES (?,?,?,?, 'active', ?)`,
			args: [enrollmentId, orgId, classId, studentId, now],
		});

		if (opts.teacher) {
			const userId = crypto.randomUUID();
			await db.execute({
				sql: `INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
					VALUES (?,?,?, 1, 'teacher', ?, ?)`,
				args: [userId, opts.teacher.name, opts.teacher.email, now, now],
			});
			await db.execute({
				sql: `INSERT INTO membership (id, org_id, user_id, role, created_at)
					VALUES (?,?,?, 'teacher', ?)`,
				args: [crypto.randomUUID(), orgId, userId, now],
			});
		}

		for (const l of opts.lessons ?? []) {
			const weekday = new Date(`${l.date}T00:00:00Z`).getUTCDay();
			await db.execute({
				sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, topic, created_at)
					VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
				args: [
					crypto.randomUUID(),
					orgId,
					classId,
					enrollmentId,
					weekday === 0 ? 7 : weekday,
					l.time,
					l.dur,
					l.date,
					l.status,
					l.topic,
					now,
				],
			});
		}

		let invitedClassId: string | null = null;
		if (opts.invitedClassName) {
			invitedClassId = crypto.randomUUID();
			await db.execute({
				sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
				args: [invitedClassId, orgId, opts.invitedClassName, now + 1],
			});
			await db.execute({
				sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
					VALUES (?,?,?,?, 'invited', ?)`,
				args: [crypto.randomUUID(), orgId, invitedClassId, studentId, now],
			});
		}

		const assignmentIds: string[] = [];
		const promptIds: string[] = [];
		for (const prompt of opts.prompts) {
			const promptId = crypto.randomUUID();
			const assignmentId = crypto.randomUUID();
			await db.execute({
				sql: `INSERT INTO assignment_prompt (
						id, org_id, task, genre, skill, part, type, title, band, source,
						prompt, intro, passage, transcript, cue_topic, cue_points,
						audio_name, audio_key, image_url, questions, option_bank, groups, note, youtube_video, status, created_at
					) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
				args: [
					promptId,
					orgId,
					// Legacy columns — the server writes "task2"/"" for non-writing.
					"task2",
					"",
					prompt.skill,
					prompt.part,
					prompt.type,
					prompt.title,
					"7.0",
					prompt.source ?? "",
					// Đề bài (writing prompt-only #304) — mặc định "" như cũ.
					prompt.prompt ?? "",
					prompt.intro ?? "",
					prompt.passage,
					prompt.transcript ?? "",
					prompt.cueTopic ?? "",
					prompt.cuePoints ?? "",
					prompt.audioName ?? "",
					prompt.audioKey ?? null,
					prompt.imageUrl ?? "",
					JSON.stringify(prompt.questions),
					JSON.stringify(prompt.optionBank ?? []),
					JSON.stringify(prompt.groups ?? []),
					prompt.note,
					prompt.youtubeId ?? null,
					now,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, session_date, created_at)
					VALUES (?,?,?,?,?,?, '', ?, ?)`,
				args: [
					assignmentId,
					orgId,
					classId,
					promptId,
					prompt.title,
					due,
					prompt.sessionDate ?? null,
					now,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
					VALUES (?,?,?,?, NULL)`,
				args: [crypto.randomUUID(), orgId, assignmentId, studentId],
			});
			if (prompt.writing) {
				await db.execute({
					sql: "UPDATE assignment_prompt SET writing_part = ?, writing_type = ?, writing_prompt = ? WHERE id = ?",
					args: [
						prompt.writing.part,
						prompt.writing.type,
						prompt.writing.prompt,
						promptId,
					],
				});
			}
			assignmentIds.push(assignmentId);
			promptIds.push(promptId);
		}

		let studyPackAssignmentIds: string[] | undefined;
		let studyPackId: string | undefined;
		if (opts.studyPack) {
			const sp = opts.studyPack;
			const startDate = sp.startDate ?? vietnamTodayISO();
			const releaseTime = sp.releaseTime ?? "06:00";
			const dueTime = sp.dueTime ?? "17:00";
			const packId = crypto.randomUUID();
			const classPackId = crypto.randomUUID();
			studyPackId = packId;

			await db.execute({
				sql: `INSERT INTO study_pack (id, org_id, title, description, level, status, created_at)
					VALUES (?,?,?, '', '', 'ready', ?)`,
				args: [packId, orgId, sp.title, now],
			});
			await db.execute({
				sql: `INSERT INTO class_study_pack (id, org_id, class_id, pack_id, title, start_date, release_time, due_time, status, created_at)
					VALUES (?,?,?,?,?,?,?,?,'active',?)`,
				args: [
					classPackId,
					orgId,
					classId,
					packId,
					sp.title,
					startDate,
					releaseTime,
					dueTime,
					now,
				],
			});

			studyPackAssignmentIds = [];
			const positionByDay = new Map<number, number>();
			for (const entry of sp.items) {
				const itemPos = positionByDay.get(entry.dayIndex) ?? 0;
				positionByDay.set(entry.dayIndex, itemPos + 1);
				const itemId = crypto.randomUUID();
				const promptId = crypto.randomUUID();
				const assignmentId = `ca_pk_${classPackId}_${itemId}`;
				const itemDue = addDaysISO(startDate, entry.dayIndex - 1);
				const availableAtMs = Date.parse(`${itemDue}T${releaseTime}:00+07:00`);
				const dueAtMs = Date.parse(`${itemDue}T${dueTime}:00+07:00`);

				await db.execute({
					sql: `INSERT INTO study_pack_item (id, pack_id, day_index, position, source_kind, source_id, note)
						VALUES (?,?,?,?,'org_prompt',?,'')`,
					args: [itemId, packId, entry.dayIndex, itemPos, promptId],
				});
				await db.execute({
					sql: `INSERT INTO assignment_prompt (
							id, org_id, task, genre, skill, part, type, title, band, source,
							prompt, intro, passage, transcript, cue_topic, cue_points,
							audio_name, audio_key, image_url, questions, option_bank, groups, note, status, created_at
						) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
					args: [
						promptId,
						orgId,
						"task2",
						"",
						entry.prompt.skill,
						entry.prompt.part,
						entry.prompt.type,
						entry.prompt.title,
						"7.0",
						entry.prompt.source ?? "",
						entry.prompt.prompt ?? "",
						entry.prompt.intro ?? "",
						entry.prompt.passage,
						entry.prompt.transcript ?? "",
						entry.prompt.cueTopic ?? "",
						entry.prompt.cuePoints ?? "",
						entry.prompt.audioName ?? "",
						entry.prompt.audioKey ?? null,
						"",
						JSON.stringify(entry.prompt.questions),
						JSON.stringify(entry.prompt.optionBank ?? []),
						JSON.stringify(entry.prompt.groups ?? []),
						entry.prompt.note,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO class_assignment (
							id, org_id, class_id, prompt_id, title, due, due_at, available_at, class_study_pack_id, note, created_at
						) VALUES (?,?,?,?,?,?,?,?,?,'',?)`,
					args: [
						assignmentId,
						orgId,
						classId,
						promptId,
						entry.prompt.title,
						itemDue,
						Number.isFinite(dueAtMs) ? dueAtMs : null,
						Number.isFinite(availableAtMs) ? availableAtMs : null,
						classPackId,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
						VALUES (?,?,?,?, NULL)`,
					args: [crypto.randomUUID(), orgId, assignmentId, studentId],
				});
				studyPackAssignmentIds.push(assignmentId);
			}
		}

		return {
			orgId,
			classId,
			studentId,
			assignmentIds,
			promptIds,
			...(studyPackId ? { studyPackId } : {}),
			...(studyPackAssignmentIds ? { studyPackAssignmentIds } : {}),
			invitedClassId,
		};
	} finally {
		db.close();
	}
}

/**
 * Seed một attempt Writing đã nộp (#319): `quiz_attempt` status submitted kèm
 * essay + stamp `class_assignment_target.submittedAt` (cột TEXT ISO — khác
 * `quiz_attempt.*_at` là integer ms) để tab Bài tập hiện "Đã nộp" và nút
 * "Chấm bài". Trả về attemptId cho URL `/grading/<id>`.
 */
export async function seedSubmittedEssay(opts: {
	orgId: string;
	assignmentId: string;
	studentId: string;
	essay: string;
	/** Mốc nộp (epoch ms) — mặc định bây giờ. Thẻ "quá hạn chấm" (TOS-6)
	 * seed 25h trước để attempt rơi vào bộ đếm > 24h. */
	submittedAtMs?: number;
}): Promise<string> {
	const db = openDb();
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		const attemptId = crypto.randomUUID();
		await db.execute({
			sql: `INSERT INTO quiz_attempt
					(id, org_id, assignment_id, student_id, status, questions_snapshot, answers, essay, started_at, submitted_at)
				VALUES (?,?,?,?,'submitted','[]','{}',?,?,?)`,
			args: [
				attemptId,
				opts.orgId,
				opts.assignmentId,
				opts.studentId,
				opts.essay,
				Date.now() - 600_000,
				opts.submittedAtMs ?? Date.now(),
			],
		});
		await db.execute({
			sql: `UPDATE class_assignment_target SET submitted_at = ?
				WHERE assignment_id = ? AND student_id = ?`,
			args: [new Date().toISOString(), opts.assignmentId, opts.studentId],
		});
		return attemptId;
	} finally {
		db.close();
	}
}
