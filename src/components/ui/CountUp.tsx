import { useCountUp } from "../../lib/motion";
import { formatWon } from "../../lib/ledgerFormat";

/** An amount that counts up to its value. For the few summary cards, not for tables. */
export default function CountUp({ value }: { value: number }) {
  return <>{formatWon(useCountUp(value))}</>;
}
