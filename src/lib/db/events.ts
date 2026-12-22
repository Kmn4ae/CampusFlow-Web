import { supabase } from "../supabase";
import { fetchAll, write } from "./ledger";
import type { EventFee, EventLink, EventParticipant, EventPayment, ParticipantInput, Transaction } from "../../types/ledger";

// 5-1 행사 참가비. Fees are read by every officer of the organization; participants and payment links only by
// roster readers (RLS), so nothing of them is requested without that access.

const LOAD_FAILED = "행사 참가비 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

export function listEventFees(yearId: number): Promise<EventFee[]> {
  return fetchAll<EventFee>((from, to) =>
    supabase.from("event_fees").select("*", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
  );
}

export function listEventParticipants(yearId: number): Promise<EventParticipant[]> {
  return fetchAll<EventParticipant>((from, to) =>
    supabase.from("event_participants").select("*", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
  );
}

/** Every payment link of an organization the caller can read (links of other officers' drafts are hidden by RLS). */
export function listEventPayments(orgId: number): Promise<EventPayment[]> {
  return fetchAll<EventPayment>((from, to) =>
    supabase.from("event_payments").select("*", { count: "exact" }).eq("org_id", orgId).order("id").range(from, to),
  );
}

/** The links of one transaction. A failure is thrown: a form must never save over links it could not read. */
export async function listEventLinks(transactionId: number): Promise<EventPayment[]> {
  const r = await supabase.from("event_payments").select("*").eq("transaction_id", transactionId).order("id");
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as EventPayment[];
}

export async function participantsByIds(ids: number[]): Promise<EventParticipant[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const r = await supabase.from("event_participants").select("*").in("id", unique);
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as EventParticipant[];
}

export interface EventData {
  fees: EventFee[];
  participants: EventParticipant[]; // empty without roster access
  payments: EventPayment[]; // empty without roster access
  approvedIds: Set<number>; // approved record rows of the year: only their links count as paid
}

export async function loadEventData(orgId: number, yearId: number, roster: boolean): Promise<EventData> {
  const fees = await listEventFees(yearId);
  if (!roster) return { fees, participants: [], payments: [], approvedIds: new Set() };
  const [participants, payments, entries] = await Promise.all([
    listEventParticipants(yearId),
    listEventPayments(orgId),
    // only the ids are needed: which rows of the year are approved records
    fetchAll<Pick<Transaction, "id">>((from, to) =>
      supabase.from("ledger_entries").select("id", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
    ),
  ]);
  return { fees, participants, payments, approvedIds: new Set(entries.map((e) => e.id)) };
}

/** Register participants of an event (officers of its open year). Returns how many were added: already registered ones are skipped. */
export function addEventParticipants(eventId: number, rows: ParticipantInput[]): Promise<number> {
  return write<number>("add_event_participants", { p_event_id: eventId, p_rows: rows });
}

/** Take a participant out; the DB refuses while a live transaction is linked to them. */
export async function removeEventParticipant(id: number): Promise<void> {
  await write<null>("remove_event_participant", { p_id: id });
}

/** Replace the participant links of an own draft/rejected 행사 참가비 income row; [] removes them all, null is never sent. */
export async function setEventPayments(transactionId: number, links: EventLink[]): Promise<void> {
  await write<null>("set_event_payments", {
    p_transaction_id: transactionId,
    p_links: links.map((l) => ({ participant_id: l.participant_id, amount: l.amount })),
  });
}
