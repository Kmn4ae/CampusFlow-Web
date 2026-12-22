import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, Route, Routes } from "react-router";
import { useAuth } from "./hooks/useAuth";
import { useOrgContext } from "./hooks/useOrgContext";
import { useSecretAddress } from "./hooks/useSecretAddress";
import LoginView from "./components/LoginView";
import NoOrgView from "./components/NoOrgView";
import Layout from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import SettingsPage from "./pages/SettingsPage";
import LedgerListPage from "./pages/LedgerListPage";
import TransactionFormPage from "./pages/TransactionFormPage";
import TransactionDetailPage from "./pages/TransactionDetailPage";
import InboxPage from "./pages/InboxPage";
import StudentsPage from "./pages/StudentsPage";
import BankPage from "./pages/BankPage";
import FeesPage from "./pages/FeesPage";
import BudgetPage from "./pages/BudgetPage";
import EventsPage from "./pages/EventsPage";
import SettlementPage from "./pages/SettlementPage";
import ClosingWizardPage from "./pages/ClosingWizardPage";
import PublicSettlementPage from "./pages/PublicSettlementPage";
import InviteAcceptPage from "./pages/InviteAcceptPage";

function Spinner() {
  return (
    <div className="flex min-h-screen items-center justify-center text-slate-500">
      <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
    </div>
  );
}

function SignedIn({ userId, email, onSignOut }: { userId: string; email: string; onSignOut(): void }) {
  const ctx = useOrgContext(userId);
  if (ctx.loading) return <Spinner />;
  if (ctx.error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm text-slate-700">
        <p role="alert">{ctx.error}</p>
        <div className="flex gap-2">
          <button onClick={ctx.reload} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">
            다시 시도
          </button>
          <button onClick={onSignOut} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">
            로그아웃
          </button>
        </div>
      </div>
    );
  }
  if (ctx.organizations.length === 0) return <NoOrgView email={email} onRetry={ctx.reload} onSignOut={onSignOut} />;
  return (
    <Routes>
      <Route element={<Layout ctx={ctx} email={email} onSignOut={onSignOut} />}>
        <Route index element={<DashboardPage ctx={ctx} />} />
        <Route path="ledger" element={<LedgerListPage ctx={ctx} />} />
        {/* Keyed by organization: a statement read for one department must never be saved into another */}
        <Route path="ledger/bank" element={<BankPage key={ctx.organization?.id} ctx={ctx} />} />
        <Route path="ledger/fees" element={<FeesPage ctx={ctx} />} />
        <Route path="ledger/budget" element={<BudgetPage ctx={ctx} />} />
        <Route path="ledger/events" element={<EventsPage ctx={ctx} />} />
        <Route path="ledger/settlement" element={<SettlementPage ctx={ctx} />} />
        <Route path="ledger/closing" element={<ClosingWizardPage ctx={ctx} />} />
        <Route path="ledger/new" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="ledger/:id" element={<TransactionDetailPage ctx={ctx} />} />
        <Route path="ledger/:id/edit" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="inbox" element={<InboxPage ctx={ctx} />} />
        <Route path="students" element={<StudentsPage ctx={ctx} />} />
        {/* Old addresses (bookmarks, links) */}
        <Route path="bank" element={<Navigate to="/ledger/bank" replace />} />
        <Route path="officers" element={<Navigate to="/settings#officers" replace />} />
        <Route path="settings" element={<SettingsPage ctx={ctx} />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

const INVITE_LOGIN = "초대를 수락하려면 초대받은 이메일의 계정으로 로그인해 주세요. 계정이 없으면 운영자에게 먼저 요청해 주세요.";

/** Signed in or not, the address holds the invite's secret. */
function InviteRoute({ children }: { children: ReactNode }) {
  useSecretAddress();
  return children;
}

function AuthedApp() {
  const { session, loading, notice, signIn, signInWithGoogle, signOut } = useAuth();
  if (loading) return <Spinner />;
  const login = (hint?: string) => <LoginView onSignIn={signIn} onGoogleSignIn={signInWithGoogle} notice={notice ?? hint} />;
  return (
    <Routes>
      <Route path="/login" element={session ? <Navigate to="/" replace /> : login()} />
      {/* Before SignedIn: someone invited to their first organization has none yet and must not end in NoOrgView. The login shows
          in place, so the address itself is the way back (also for Google, see useAuth) and no return parameter can be abused. */}
      <Route
        path="/invite/:token"
        element={
          <InviteRoute>
            {session ? (
              <InviteAcceptPage key={session.user.id} email={session.user.email ?? ""} onSignOut={() => void signOut()} />
            ) : (
              login(INVITE_LOGIN)
            )}
          </InviteRoute>
        }
      />
      <Route
        path="*"
        element={
          session ? (
            // Keyed by user: another account signing in must not inherit the org/year selection
            <SignedIn
              key={session.user.id}
              userId={session.user.id}
              email={session.user.email ?? ""}
              onSignOut={() => void signOut()}
            />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
    </Routes>
  );
}

/** The public settlement page is matched before anything that asks who is signed in: students open it without an account,
 * and useAuth (session read, refresh, OAuth-error cleanup of the address) must not run for them. */
export default function App() {
  return (
    <Routes>
      <Route path="/public/settlement/:slug" element={<PublicSettlementPage />} />
      <Route path="*" element={<AuthedApp />} />
    </Routes>
  );
}
