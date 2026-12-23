import { Plus } from "lucide-react";
import { Link } from "react-router";
import type { OrgContextValue } from "../types/org";
import Button, { buttonClass } from "./ui/Button";

/** 거래 작성: absent in a read-only year, and off while a close request freezes the year (Layout's banner says why and
 * TransactionFormPage stops the other ways in). */
export default function NewEntryButton({ ctx, frozen }: { ctx: OrgContextValue; frozen: boolean }) {
  if (ctx.readOnlyReason) return null;
  const label = <><Plus className="h-4 w-4" aria-hidden /> 거래 작성</>;
  if (frozen) return <Button variant="primary" disabled>{label}</Button>;
  return <Link to="/ledger/new" className={buttonClass("primary")}>{label}</Link>;
}
