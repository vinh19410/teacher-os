import { afterEach, describe, expect, it, vi } from "vitest";
import { isHttpError } from "@/lib/kernel-load-state";
import {
	classStudyPackSubmissionsQueryKey,
	classStudyPackSubmissionsQueryOptions,
	classStudyPacksAllQueryKey,
	classStudyPacksQueryKey,
	classStudyPacksQueryOptions,
	fetchStudyPacks,
	STUDY_PACK_STALE_TIME_MS,
	STUDY_PACK_SUBMISSIONS_STALE_TIME_MS,
	StudyPackApiError,
	studyPackDetailQueryKey,
	studyPackDetailQueryOptions,
	studyPackItemDetailAllQueryKey,
	studyPackItemDetailQueryKey,
	studyPackItemDetailQueryOptions,
	studyPacksQueryKey,
	studyPacksQueryOptions,
} from "./study-pack";

describe("study-pack repo & queryOptions", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("throws StudyPackApiError extending HttpError with status, studyPackErrorCode, code, and reason", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: false,
				status: 403,
				json: async () => ({
					error: "ACCOUNT_STUDENT_ROLE",
					code: "ACCOUNT_STUDENT_ROLE",
					reason: "student-role",
				}),
			}),
		);

		let caught: unknown;
		try {
			await fetchStudyPacks("http://api.test");
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(StudyPackApiError);
		expect(isHttpError(caught)).toBe(true);
		const apiError = caught as StudyPackApiError;
		expect(apiError.status).toBe(403);
		expect(apiError.studyPackErrorCode).toBe("ACCOUNT_STUDENT_ROLE");
		expect(apiError.code).toBe("ACCOUNT_STUDENT_ROLE");
		expect(apiError.reason).toBe("student-role");
	});

	it("falls back reason to code/error when body omits reason", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: false,
				status: 401,
				json: async () => ({ error: "unauthorized" }),
			}),
		);

		let caught: unknown;
		try {
			await fetchStudyPacks("http://api.test");
		} catch (err) {
			caught = err;
		}

		expect(isHttpError(caught)).toBe(true);
		const apiError = caught as StudyPackApiError;
		expect(apiError.status).toBe(401);
		expect(apiError.studyPackErrorCode).toBe("unauthorized");
		expect(apiError.code).toBe("unauthorized");
		expect(apiError.reason).toBe("unauthorized");
	});

	it("defines explicit staleTime and canonical queryKeys on all study-pack queryOptions", () => {
		expect(studyPacksQueryKey).toEqual(["study-packs"]);
		expect(studyPackDetailQueryKey("p1")).toEqual(["study-pack-detail", "p1"]);
		expect(studyPackItemDetailAllQueryKey("p1")).toEqual([
			"study-pack-item-detail",
			"p1",
		]);
		expect(studyPackItemDetailQueryKey("p1", "i1")).toEqual([
			"study-pack-item-detail",
			"p1",
			"i1",
		]);
		expect(classStudyPacksAllQueryKey).toEqual(["class-study-packs"]);
		expect(classStudyPacksQueryKey("c1")).toEqual(["class-study-packs", "c1"]);
		expect(classStudyPackSubmissionsQueryKey("c1", "a1")).toEqual([
			"class-study-pack-submissions",
			"c1",
			"a1",
		]);

		expect(studyPacksQueryOptions().staleTime).toBe(STUDY_PACK_STALE_TIME_MS);
		expect(studyPackDetailQueryOptions("p1").staleTime).toBe(
			STUDY_PACK_STALE_TIME_MS,
		);
		expect(studyPackItemDetailQueryOptions("p1", "i1").staleTime).toBe(
			STUDY_PACK_STALE_TIME_MS,
		);
		expect(classStudyPacksQueryOptions("c1").staleTime).toBe(
			STUDY_PACK_STALE_TIME_MS,
		);
		expect(classStudyPackSubmissionsQueryOptions("c1", "a1").staleTime).toBe(
			STUDY_PACK_SUBMISSIONS_STALE_TIME_MS,
		);
	});
});
