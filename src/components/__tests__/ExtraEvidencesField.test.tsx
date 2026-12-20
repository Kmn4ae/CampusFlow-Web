import { describe, expect, it } from "vitest";
import { planEvidenceSync, type ExtraDraft } from "../ExtraEvidencesField";
import type { TransactionEvidence } from "../../types/ledger";

const row = (id: number, path: string, hash = `h${id}`): TransactionEvidence => ({ id, org_id: 1, transaction_id: 7, label: `L${id}`, path, file_hash: hash, created_at: "" });
const f = new File(["x"], "a.jpg");
const g = new File(["y"], "b.jpg");

describe("planEvidenceSync", () => {
  it("저장된 것은 그대로 두고, 폼에서 뺀 것만 떼며, 새 파일만 붙인다", () => {
    const current = [row(1, "me/evidence/1.jpg"), row(2, "me/evidence/2.jpg")];
    const drafts: ExtraDraft[] = [
      { key: "a", kind: "saved", row: current[0] },
      { key: "b", kind: "new", file: f, label: "통장사본" },
    ];
    const plan = planEvidenceSync(current, drafts, () => undefined);
    expect(plan.remove.map((r) => r.id)).toEqual([2]);
    expect(plan.add.map((d) => d.key)).toEqual(["b"]);
  });

  it("재시도: 이미 올려 붙인 파일은 다시 붙이지 않는다(서버에 같은 경로가 있음)", () => {
    const current = [row(1, "me/evidence/up.jpg")];
    const drafts: ExtraDraft[] = [{ key: "b", kind: "new", file: f, label: "x" }, { key: "c", kind: "new", file: g, label: "y" }];
    const plan = planEvidenceSync(current, drafts, (file) => (file === f ? "me/evidence/up.jpg" : undefined));
    expect(plan.add.map((d) => d.key)).toEqual(["c"]);
    expect(plan.remove).toEqual([]); // the retried upload is kept, not taken off
  });

  it("수정본이 이어받는 원본 증빙은 새 행에 아직 없을 때만 붙이고, 이미 있으면 건너뛴다", () => {
    const orig = row(9, "other/evidence/o.jpg", "orig");
    const drafts: ExtraDraft[] = [{ key: "i", kind: "inherit", row: orig, label: "통장사본" }];
    expect(planEvidenceSync([], drafts, () => undefined).add.map((d) => d.key)).toEqual(["i"]);
    expect(planEvidenceSync([row(1, "other/evidence/o.jpg")], drafts, () => undefined).add).toEqual([]);
  });

  it("카테고리를 환불에서 바꾸면(drafts 빈 배열) 저장된 것을 모두 뗀다", () => {
    expect(planEvidenceSync([row(1, "a"), row(2, "b")], [], () => undefined).remove).toHaveLength(2);
  });
});
