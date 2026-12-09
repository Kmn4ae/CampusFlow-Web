import { useState } from "react";
import { FileSearch, Archive, LogOut, Loader2 } from "lucide-react";
import { useAuth } from "./hooks/useAuth";
import LoginView from "./components/LoginView";
import UploadWorkbench from "./components/UploadWorkbench";
import ReceiptsListView from "./components/ReceiptsListView";

type Tab = "upload" | "receipts";

const TABS: { id: Tab; label: string; icon: typeof FileSearch }[] = [
  { id: "upload", label: "영수증 인식", icon: FileSearch },
  { id: "receipts", label: "저장된 영수증", icon: Archive },
];

export default function App() {
  const { session, loading, notice, signIn, signOut } = useAuth();
  const [tab, setTab] = useState<Tab>("upload");

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
      </div>
    );
  }
  if (!session) return <LoginView onSignIn={signIn} notice={notice} />;

  return (
    // Keyed by user: another account signing in (e.g. in another tab) must not inherit this queue or editors
    <div className="min-h-screen" key={session.user.id}>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-4 py-3">
          <h1 className="text-lg font-semibold text-slate-900">CampusFlow 영수증</h1>
          <nav className="flex gap-1" role="tablist">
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
          <div className="ml-auto flex items-center gap-3 text-sm text-slate-600">
            <span className="hidden sm:inline">{session.user.email}</span>
            <button
              onClick={() => void signOut()}
              className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" aria-hidden /> 로그아웃
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        {/* The workbench stays mounted so its queue survives a tab switch; the list refetches on each visit */}
        <div hidden={tab !== "upload"}>
          <UploadWorkbench />
        </div>
        {tab === "receipts" && <ReceiptsListView />}
      </main>
    </div>
  );
}
