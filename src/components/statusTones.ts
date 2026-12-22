import type { BadgeTone } from "./ui/Badge";
import type { TransactionStatus } from "../types/ledger";

/** The status pill's color, the same on the ledger list, the detail page and the inbox. */
export const STATUS_TONES: Record<TransactionStatus, BadgeTone> = {
  draft: "neutral",
  confirming: "warning",
  approving: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  replaced: "neutral",
  voided: "neutral",
};
