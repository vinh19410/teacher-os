import type { TestDelivery } from "@teacher-os/api/contracts";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { type SQL, sql } from "drizzle-orm";

/** Bộ đề mà bài giao thuộc về; rỗng khi là bài giao lẻ. */
export function testDeliveryOf(row: {
	testDeliveryKey: string | null;
	testTitle: string | null;
	testPosition: number | null;
}): { testDelivery?: TestDelivery } {
	if (row.testDeliveryKey === null) return {};
	return {
		testDelivery: {
			key: row.testDeliveryKey,
			title: row.testTitle ?? "",
			position: row.testPosition ?? 0,
		},
	};
}

/**
 * Id của các bài đã cho và mọi phần cùng bộ đề với chúng, trong một lớp. Bộ đề
 * được sửa, thu hồi và mở như một khối nên các thao tác trên một bài đều đi qua
 * tập này; với bài giao lẻ thì tập chỉ có chính nó.
 */
export function wholeDeliveryIdsSql(
	orgId: string,
	classId: string,
	assignmentIds: readonly string[],
): SQL {
	const picked = sql`SELECT value FROM json_each(${JSON.stringify(assignmentIds)})`;
	return sql`(
		SELECT ca_w.id FROM ${classAssignment} ca_w
		WHERE ca_w.org_id = ${orgId}
			AND ca_w.class_id = ${classId}
			AND ca_w.class_study_pack_id IS NULL
			AND (
				ca_w.id IN (${picked})
				OR ca_w.test_delivery_key IN (
					SELECT ca_k.test_delivery_key FROM ${classAssignment} ca_k
					WHERE ca_k.org_id = ${orgId}
						AND ca_k.class_id = ${classId}
						AND ca_k.test_delivery_key IS NOT NULL
						AND ca_k.id IN (${picked})
				)
			)
	)`;
}
