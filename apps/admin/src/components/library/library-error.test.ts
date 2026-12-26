import {
	EXERCISE_IMAGE_ERROR_CODES,
	EXERCISE_STATUS_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/query-client";
import { libraryErrorMessage } from "./library-error";

describe("libraryErrorMessage", () => {
	it("appends sanitized server detail for upstream image generation errors", () => {
		const err = new HttpError(502, "GLM rate or CDN failure", {
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
			serverMessage:
				"Failed to download generated image (host=sfile.chatglm.cn): ECONNRESET",
		});
		expect(libraryErrorMessage(err)).toContain(
			"Không thể tạo ảnh minh họa AI lúc này",
		);
		expect(libraryErrorMessage(err)).toContain(
			"(Failed to download generated image (host=sfile.chatglm.cn): ECONNRESET)",
		);

		const rateLimitErr = new HttpError(429, "GLM 429", {
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_RATE_LIMITED,
			serverMessage: "GLM rate limit (429): Insufficient balance",
		});
		expect(libraryErrorMessage(rateLimitErr)).toContain(
			"(GLM rate limit (429): Insufficient balance)",
		);
	});

	it("does not append redundant generic message or non-upstream details", () => {
		const generic = new HttpError(502, "Image generation failed", {
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
			serverMessage: "Image generation failed",
		});
		expect(libraryErrorMessage(generic)).toBe(
			"Không thể tạo ảnh minh họa AI lúc này — vui lòng thử lại.",
		);

		const sameAsCode = new HttpError(
			502,
			EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
			{
				code: EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
				serverMessage: EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
			},
		);
		expect(libraryErrorMessage(sameAsCode)).toBe(
			"Không thể tạo ảnh minh họa AI lúc này — vui lòng thử lại.",
		);

		const blocked = new HttpError(422, "Blocked", {
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_CONTENT_BLOCKED,
			serverMessage: "raw filter reason",
		});
		expect(libraryErrorMessage(blocked)).not.toContain("raw filter reason");
	});

	it("maps exercise status patch errors to Vietnamese messages", () => {
		const notReady = new HttpError(400, "API 400", {
			code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_READY,
		});
		expect(libraryErrorMessage(notReady)).toBe(
			"Bài tập chưa đủ điều kiện chuyển sang Sẵn sàng — hãy mở Chỉnh sửa để hoàn thiện.",
		);

		const referenced = new HttpError(409, "API 409", {
			code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK,
		});
		expect(libraryErrorMessage(referenced)).toBe(
			"Không thể hạ về bản nháp vì bài tập đang nằm trong Self Study Plan.",
		);
	});
});
