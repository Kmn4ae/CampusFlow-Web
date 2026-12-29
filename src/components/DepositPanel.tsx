import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { notify } from "./Toast";
import Alert from "./ui/Alert";
import Badge from "./ui/Badge";
import Button from "./ui/Button";
import { confirmDialog } from "./ui/ConfirmDialog";
import Select from "./ui/Select";
import { Table, Td, Th } from "./ui/Table";
import type { DepositMatch } from "../lib/bankMatch";
import { kstText } from "../lib/bank";
import { createFromDeposit, PartialDepositError } from "../lib/db/deposits";
import { listCategories } from "../lib/db/ledger";
import { formatWon } from "../lib/ledgerFormat";
import { UNANSWERED, UnansweredError } from "../lib/unanswered";
import type { OrgContextValue } from "../types/org";

/**
 * 입금 정리: student deposits turned into 학생회비 transactions in one go. The table is the preview: 확실 rows are
 * ticked, 확인 필요 rows only when the officer ticks them (and picks the student when several fit). Nothing is created
 * before that, so nothing is left half-made. Approval stays with 총무·학회장, one transaction at a time.
 */
export default function DepositPanel({ ctx, matches, onChanged }: { ctx: OrgContextValue; matches: DepositMatch[] | null; onChanged(): void }) {
  const [ticked, setTicked] = useState<Map<number, boolean>>(new Map()); // row id → the officer's choice
  const [chosen, setChosen] = useState<Map<number, number>>(new Map()); // row id → student id, when several fit
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Transactions submitted for a deposit that had one already: they have to be cancelled, so they stay through the next runs
  const [duplicates, setDuplicates] = useState<{ id: number; text: string }[]>([]);
  // The list on screen when a run ended: its rows stay locked until the reload brings a new list, or a second click
  // would make the same deposit again
  const [spent, setSpent] = useState<DepositMatch[] | null>(null);
  const shown = useRef(matches); // read after an await: a link or an import that ends meanwhile brings a new list
  shown.current = matches;
  const mounted = useRef(true);
  const uid = useId();
  const navigate = useNavigate();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; // leaving the page stops a run between two deposits (never in the middle of one)
    };
  }, []);
  // After a partial failure the reload can empty the list: the message about what was and was not made stays
  if ((!matches || matches.length === 0) && !error && duplicates.length === 0) return null;
  const rows = matches ?? [];

  // Nobody for a combined deposit: that alone keeps it out of `todo`, whatever was ticked or chosen before the list was read again
  const studentOf = (m: DepositMatch) =>
    m.combined ? undefined : m.candidates.length === 1 ? m.candidates[0] : m.candidates.find((c) => c.student.id === chosen.get(m.row.id));
  // The transaction made by hand for a combined deposit hangs on each of its students
  const existingOf = (m: DepositMatch) => (m.combined ? [...new Map(m.candidates.flatMap((c) => c.existing).map((t) => [t.id, t])).values()] : (studentOf(m)?.existing ?? []));
  const isOn = (m: DepositMatch) => existingOf(m).length === 0 && studentOf(m) != null && (ticked.get(m.row.id) ?? m.kind === "sure");
  const locked = busy || spent === matches;
  const todo = rows.filter(isOn);
  const sure = rows.filter((m) => m.kind === "sure").length;

  const run = async () => {
    const orgId = ctx.organization?.id;
    const yearId = ctx.year?.id;
    if (orgId == null || yearId == null) return;
    const ok = await confirmDialog({
      title: `학생회비 거래 ${todo.length}건을 만들까요?`,
      message: "선택한 입금마다 거래를 만들어 제출하고 은행 입금과 연결합니다.",
      confirmLabel: `${todo.length}건 만들기`,
    });
    if (!ok) return;
    // One of these deposits may have its transaction by now. The database refuses the pairing, but only after a second one is submitted
    if (shown.current !== matches) return setError("묻는 동안 입금 목록이 새로 읽혀 만들지 않았습니다. 선택을 확인하고 다시 눌러 주세요.");
    setBusy(true);
    setError(null);
    let done = 0;
    let at: DepositMatch | null = null;
    try {
      const fee = (await listCategories(orgId)).find((c) => c.student_fee);
      if (!fee) throw new Error("학생회비 항목을 찾지 못했습니다.");
      for (const m of todo) {
        if (!mounted.current) break;
        at = m;
        await createFromDeposit({ yearId, feeCategoryId: fee.id, row: m.row, student: studentOf(m)!.student });
        done++;
      }
      notify(mounted.current ? `${done}건의 학생회비 거래를 만들어 제출했습니다.` : `화면을 벗어나 ${done}건에서 멈췄습니다.`);
    } catch (e) {
      const where = at ? `${kstText(at.row.occurred_at)} ${at.row.counterparty} 입금에서 멈췄습니다. ` : "";
      const unanswered = e instanceof UnansweredError;
      const text = `${done}건을 처리했습니다. ${where}${unanswered ? UNANSWERED : e instanceof Error ? e.message : "요청을 처리하지 못했습니다."}`;
      if (!mounted.current) {
        // The page is gone: without this nobody would know
        const [to, label] =
          e instanceof PartialDepositError ? [`/ledger/${e.txId}`, `거래 #${e.txId}`] : unanswered ? ["/ledger?mine=1", "내 거래"] : ["/ledger/bank", "은행 대조"];
        notify(`입금 정리: ${text}`, { action: { label: `${label} 열기`, onClick: () => navigate(to) } });
      } else if (e instanceof PartialDepositError && e.duplicate) setDuplicates((d) => [...d, { id: e.txId, text }]);
      else setError(text);
    } finally {
      setBusy(false);
      setSpent(shown.current);
      onChanged(); // reload either way: what was made leaves the list, a submitted transaction shows up as a pairing candidate
    }
  };

  return (
    <section aria-label="입금 정리" className="space-y-2">
      <h3 className="text-base font-semibold text-ink">
        입금 정리 · 확실 {sure}건 · 확인 필요 {rows.length - sure}건
      </h3>
      <p className="text-xs text-ink-muted">
        이름과 학번 뒤 3자리(또는 전체 학번)가 맞는 학생회비 입금입니다. 체크한 입금마다 학생회비 거래를 만들어 제출하고 은행 입금과 연결하며, 확인과 승인은 건마다 따로 받습니다.
      </p>
      {duplicates.map((d) => (
        <Alert
          key={d.id}
          tone="danger"
          role="alert"
          reveal
          // The ledger list shows no numbers to find it by. A new tab: leaving would take the other notices and the ticks along
          action={<Link to={`/ledger/${d.id}`} target="_blank" className="focus-ring shrink-0 rounded font-medium underline">거래 #{d.id} 새 탭에서 열기</Link>}
        >
          {d.text}
        </Alert>
      ))}
      {error && (
        <Alert
          tone="danger"
          role="alert"
          reveal
          action={error.includes(UNANSWERED) && <Link to="/ledger?mine=1" target="_blank" className="focus-ring shrink-0 rounded font-medium underline">내 거래 새 탭에서 열기</Link>}
        >
          {error}
        </Alert>
      )}
      {rows.length > 0 && (
        <div>
          <Table wrapperClassName="rounded-b-none">
            <thead>
              <tr>
                <Th aria-label="선택" />
                {/* The matched student and the reason come first: on a phone they must be in view next to the tick box, and so must
                    the money, which stands under the student there */}
                <Th>학생</Th>
                <Th>상태</Th>
                <Th numeric className="max-lg:hidden">일시</Th>
                <Th>보낸분/받는분</Th>
                <Th numeric className="max-lg:hidden">입금</Th>
                <Th numeric>기준 회비</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const picked = studentOf(m);
                const existing = existingOf(m);
                const blocked = existing.length > 0;
                return (
                  <tr key={m.row.id}>
                    <Td>
                      <input
                        type="checkbox"
                        id={`${uid}-${m.row.id}`}
                        name={`${uid}-${m.row.id}`}
                        className="h-4 w-4 accent-brand"
                        aria-label={`${m.row.counterparty} 입금 선택`}
                        checked={isOn(m)}
                        disabled={locked || blocked || picked == null}
                        onChange={(e) => setTicked(new Map(ticked).set(m.row.id, e.target.checked))}
                      />
                    </Td>
                    <Td className="min-w-36 sm:min-w-44">
                      {m.combined || m.candidates.length === 1 ? (
                        m.candidates.map((c) => <span key={c.student.id} className="block">{c.student.name}({c.student.student_no})</span>)
                      ) : (
                        <Select
                          aria-label={`${m.row.counterparty} 학생 선택`}
                          value={chosen.get(m.row.id) ?? ""}
                          disabled={locked}
                          onChange={(e) => setChosen(new Map(chosen).set(m.row.id, Number(e.target.value)))}
                        >
                          <option value="">학생 선택</option>
                          {m.candidates.map((c) => (
                            <option key={c.student.id} value={c.student.id}>{c.student.name}({c.student.student_no})</option>
                          ))}
                        </Select>
                      )}
                      <span className="mt-1 block text-income lg:hidden">+{formatWon(m.row.in_amount)}</span>
                      <span className="block text-xs text-ink-muted lg:hidden">{kstText(m.row.occurred_at)}</span>
                    </Td>
                    <Td className="min-w-40 sm:min-w-48">
                      {blocked ? (
                        <span className="text-xs text-warning">
                          {m.combined ? "이 학생들의" : "이 학생의"} 같은 금액 거래가 이미 제출되어 있습니다(
                          {existing.map((t, i) => (
                            <span key={t.id}>
                              {i > 0 && ", "}
                              <Link to={`/ledger/${t.id}`} className="underline">거래 #{t.id}</Link>
                            </span>
                          ))}
                          ). 아래 목록의 '거래 찾기'로 연결해 주세요.
                        </span>
                      ) : m.kind === "sure" ? (
                        <Badge tone="success">확실</Badge>
                      ) : (
                        <>
                          <Badge tone="warning">확인 필요</Badge>
                          <span className="mt-1 block text-xs text-ink-muted">
                            {m.reason}
                            {m.combined && <> <Link to="/ledger/new" className="focus-ring rounded text-brand-strong underline">거래 작성 열기</Link></>}
                          </span>
                        </>
                      )}
                    </Td>
                    <Td numeric className="max-lg:hidden">{kstText(m.row.occurred_at)}</Td>
                    <Td className="min-w-28">
                      {m.row.counterparty}
                      {m.row.remit_memo && <span className="block text-xs text-ink-muted">{m.row.remit_memo}</span>}
                    </Td>
                    <Td numeric className="text-income max-lg:hidden">{formatWon(m.row.in_amount)}</Td>
                    <Td numeric>{picked?.due != null ? formatWon(picked.due) : "—"}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          {/* The foot of the table: what the ticks above it come to */}
          <div className="rounded-b-lg border border-t-0 border-line bg-surface px-3 py-2">
            <Button variant="primary" disabled={locked || todo.length === 0} onClick={() => void run()}>
              {busy ? "만드는 중…" : `선택한 ${todo.length}건 만들기`}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
