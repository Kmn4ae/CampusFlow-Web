import { lazy, Suspense, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, Outlet, Route, Routes } from "react-router";
import { useAuth } from "./hooks/useAuth";
import { useOrgContext } from "./hooks/useOrgContext";
import { useSecretAddress } from "./hooks/useSecretAddress";
import LoginView from "./components/LoginView";
import NoOrgView from "./components/NoOrgView";
import Layout from "./components/Layout";
import Button from "./components/ui/Button";

// Each screen is its own chunk: the login and the public settlement do not download the rest. A chunk that cannot be
// loaded (a deploy replaced it) ends in the ErrorBoundary, whose reload fetches the new one.
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const LedgerListPage = lazy(() => import("./pages/LedgerListPage"));
const TransactionFormPage = lazy(() => import("./pages/TransactionFormPage"));
const TransactionDetailPage = lazy(() => import("./pages/TransactionDetailPage"));
const InboxPage = lazy(() => import("./pages/InboxPage"));
const StudentsPage = lazy(() => import("./pages/StudentsPage"));
const BankPage = lazy(() => import("./pages/BankPage"));
const FeesPage = lazy(() => import("./pages/FeesPage"));
const BudgetPage = lazy(() => import("./pages/BudgetPage"));
const EventsPage = lazy(() => import("./pages/EventsPage"));
const SettlementPage = lazy(() => import("./pages/SettlementPage"));
const ClosingWizardPage = lazy(() => import("./pages/ClosingWizardPage"));
const PublicSettlementPage = lazy(() => import("./pages/PublicSettlementPage"));
const InviteAcceptPage = lazy(() => import("./pages/InviteAcceptPage"));
const OrganizationsPage = lazy(() => import("./pages/OrganizationsPage"));

function Spinner() {
  return (
    <div className="flex min-h-screen items-center justify-center text-ink-muted">
      <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
    </div>
  );
}

/** Inside the Layout, so the menu stays while the first screen's chunk loads. Moving on from a screen keeps that one up
 * until the next is there (the router navigates in a transition), so this text is not shown then. */
function Screen() {
  return (
    <Suspense
      fallback={
        <p className="flex items-center text-sm text-ink-muted">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> 불러오는 중…
        </p>
      }
    >
      <Outlet />
    </Suspense>
  );
}

function SignedIn({ userId, email, onSignOut }: { userId: string; email: string; onSignOut(): void }) {
  const ctx = useOrgContext(userId);
  if (ctx.loading) return <Spinner />;
  if (ctx.error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-surface text-sm text-ink-muted">
        <p role="alert">{ctx.error}</p>
        <div className="flex gap-2">
          <Button variant="primary" onClick={ctx.reload}>다시 시도</Button>
          <Button onClick={onSignOut}>로그아웃</Button>
        </div>
      </div>
    );
  }
  if (ctx.organizations.length === 0) return <NoOrgView email={email} isOperator={ctx.isOperator} onRetry={ctx.reload} onSignOut={onSignOut} />;
  return (
    <Routes>
      <Route element={<Layout ctx={ctx} email={email} onSignOut={onSignOut} />}>
        <Route element={<Screen />}>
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
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

const INVITE_LOGIN = "초대를 수락하려면 초대받은 이메일로 로그인해 주세요. 계정이 없다면 같은 이메일의 Google 계정으로 시작할 수 있습니다.";

/** Signed in or not, the address holds the invite's secret. */
function InviteRoute({ children }: { children: ReactNode }) {
  useSecretAddress();
  return children;
}

function AuthedApp() {
  const { session, loading, notice, signIn, signInWithGoogle, signOut } = useAuth();
  if (loading) return <Spinner />;
  const login = (invitation?: string) => <LoginView onSignIn={signIn} onGoogleSignIn={signInWithGoogle} notice={notice} invitation={invitation} />;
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
              <Suspense fallback={<Spinner />}>
                <InviteAcceptPage key={session.user.id} userId={session.user.id} email={session.user.email ?? ""} onSignOut={() => void signOut()} />
              </Suspense>
            ) : (
              login(INVITE_LOGIN)
            )}
          </InviteRoute>
        }
      />
      {/* Before SignedIn as well: an operator adds the first organization while belonging to none */}
      <Route
        path="/organizations"
        element={
          session ? (
            <Suspense fallback={<Spinner />}>
              <OrganizationsPage key={session.user.id} email={session.user.email ?? ""} />
            </Suspense>
          ) : (
            <Navigate to="/login" replace />
          )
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
      <Route
        path="/public/settlement/:slug"
        element={
          <Suspense fallback={<Spinner />}>
            <PublicSettlementPage />
          </Suspense>
        }
      />
      <Route path="*" element={<AuthedApp />} />
    </Routes>
  );
}
