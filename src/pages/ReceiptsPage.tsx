import { useState } from "react";
import { FileSearch, Archive } from "lucide-react";
import UploadWorkbench from "../components/UploadWorkbench";
import ReceiptsListView from "../components/ReceiptsListView";

type Tab = "upload" | "receipts";

const TABS: { id: Tab; label: string; icon: typeof FileSearch }[] = [
  { id: "upload", label: "영수증 인식", icon: FileSearch },
  { id: "receipts", label: "저장된 영수증", icon: Archive },
];

export default function ReceiptsPage({ visible, orgId }: { visible: boolean; orgId?: number }) {
  const [tab, setTab] = useState<Tab>("upload");
  return (
    <div>
      <nav className="mb-4 flex gap-1" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
              tab === id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </nav>
      {/* The workbench stays mounted so its queue survives navigation; the list (and its modal's key handler)
          mounts only while shown, so it refetches on each visit */}
      <div hidden={tab !== "upload"}>
        <UploadWorkbench orgId={orgId} />
      </div>
      {visible && tab === "receipts" && <ReceiptsListView />}
    </div>
  );
}
