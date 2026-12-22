/** /invite/:token for a signed-in account (App.tsx shows the login in place before that). */
export default function InviteAcceptPage({ email, onSignOut }: { email: string; onSignOut(): void }) {
  return <button onClick={onSignOut}>{email}</button>; // replaced by the screen itself in the next commit
}
