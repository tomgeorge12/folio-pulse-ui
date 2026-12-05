import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, AuthenticationRequiredError, type UserProfile } from "./api";

function Brand() {
  return <div className="brand auth-brand"><span className="brand-mark">F</span><span>folio<span className="brand-light">pulse</span></span></div>;
}

function AuthCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <main className="auth-screen"><section className="auth-card"><Brand /><h1>{title}</h1><p>{description}</p>{children}</section></main>;
}

export function AuthPages({ onLogin, initialError = "" }: { onLogin: (user: UserProfile) => Promise<void>; initialError?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [error, setError] = useState(initialError);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const path = location.pathname;
  const token = searchParams.get("token") ?? "";

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const user = await api.login({
        username: String(values.get("username") ?? ""),
        password: String(values.get("password") ?? ""),
      });
      await onLogin(user);
      navigate("/", { replace: true });
    } catch (cause) {
      setError(cause instanceof AuthenticationRequiredError
        ? "Username or password is incorrect, or your email still needs verification."
        : cause instanceof Error ? cause.message : "Unable to sign in right now.");
    } finally {
      setBusy(false);
    }
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") ?? "");
    const confirmation = String(values.get("confirmPassword") ?? "");
    if (password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.register({
        username: String(values.get("username") ?? "").trim(),
        email: String(values.get("email") ?? "").trim(),
        password,
      });
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create your account.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyEmail() {
    setBusy(true);
    setError("");
    try {
      const result = await api.verifyEmail(token);
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This verification link could not be used.");
    } finally {
      setBusy(false);
    }
  }

  async function sendRecovery(event: FormEvent<HTMLFormElement>, kind: "forgot" | "resend") {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const email = String(values.get("email") ?? "").trim();
      const result = kind === "forgot" ? await api.forgotPassword(email) : await api.resendVerification(email);
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to send the email right now.");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") ?? "");
    if (password !== String(values.get("confirmPassword") ?? "")) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.resetPassword(token, password);
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reset your password.");
    } finally {
      setBusy(false);
    }
  }

  const feedback = <>{error && <div className="modal-error" role="alert">{error}</div>}{message && <div className="auth-success" role="status">{message}</div>}</>;

  if (path === "/register") {
    return <AuthCard title={message ? "Check your email" : "Create your account"} description={message ? "Use the verification link we sent to activate your account." : "Track your investments in a private portfolio."}>
      {feedback}
      {!message && <form className="form-body" onSubmit={(event) => void register(event)}>
        <label>Username<input name="username" minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_.-]*" autoComplete="username" required autoFocus /></label>
        <label>Email<input name="email" type="email" maxLength={320} autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" minLength={15} maxLength={256} autoComplete="new-password" required /><small className="field-help">Use at least 15 characters.</small></label>
        <label>Confirm password<input name="confirmPassword" type="password" minLength={15} maxLength={256} autoComplete="new-password" required /></label>
        <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
      </form>}
      <div className="auth-links"><span>Already registered?</span> <Link to="/login">Sign in</Link></div>
    </AuthCard>;
  }

  if (path === "/verify-email") {
    return <AuthCard title="Verify your email" description="Confirm the email address associated with your Folio Pulse account.">
      {feedback}
      {!message && <>
        {!token && <p className="auth-inline-note">The verification link is missing its token. Request a fresh link below.</p>}
        {token && <button className="primary-button auth-submit" type="button" disabled={busy} onClick={() => void verifyEmail()}>{busy ? "Verifying…" : "Verify email"}</button>}
        <form className="form-body auth-secondary-form" onSubmit={(event) => void sendRecovery(event, "resend")}>
          <label>Resend verification email<input name="email" type="email" autoComplete="email" required /></label>
          <button className="secondary-button auth-submit" type="submit" disabled={busy}>Send a new link</button>
        </form>
      </>}
      <div className="auth-links"><Link to="/login">Back to sign in</Link></div>
    </AuthCard>;
  }

  if (path === "/forgot-password") {
    return <AuthCard title="Reset your password" description="Enter the verified email address on your account.">
      {feedback}
      {!message && <form className="form-body" onSubmit={(event) => void sendRecovery(event, "forgot")}>
        <label>Email<input name="email" type="email" autoComplete="email" required autoFocus /></label>
        <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
      </form>}
      <div className="auth-links"><Link to="/login">Back to sign in</Link></div>
    </AuthCard>;
  }

  if (path === "/reset-password") {
    return <AuthCard title="Choose a new password" description="Your new password must be at least 15 characters long.">
      {feedback}
      {!message && <form className="form-body" onSubmit={(event) => void resetPassword(event)}>
        <label>New password<input name="password" type="password" minLength={15} maxLength={256} autoComplete="new-password" required autoFocus /></label>
        <label>Confirm new password<input name="confirmPassword" type="password" minLength={15} maxLength={256} autoComplete="new-password" required /></label>
        <button className="primary-button auth-submit" type="submit" disabled={busy || !token}>{busy ? "Updating…" : "Update password"}</button>
      </form>}
      <div className="auth-links"><Link to="/login">Back to sign in</Link></div>
    </AuthCard>;
  }

  return <AuthCard title="Sign in to your portfolio" description="Use your username and password to continue.">
    {feedback}
    <form className="form-body" onSubmit={(event) => void login(event)}>
      <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
    <div className="auth-links auth-link-stack"><Link to="/forgot-password">Forgot password?</Link><span>New to Folio Pulse? <Link to="/register">Create an account</Link></span></div>
  </AuthCard>;
}

export function ProfilePage({ user, onUserUpdate }: { user: UserProfile; onUserUpdate: (user: UserProfile) => void }) {
  const [pendingProfile, setPendingProfile] = useState<{ username?: string; email?: string } | null>(null);
  const [confirmationPassword, setConfirmationPassword] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [profileMessage, setProfileMessage] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");

  function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const username = String(values.get("username") ?? "").trim();
    const email = String(values.get("email") ?? "").trim();
    const body: { username?: string; email?: string } = {};
    if (username && username !== user.username) body.username = username;
    if (email && email.toLowerCase() !== (user.email ?? "").toLowerCase()) body.email = email;
    if (!body.username && !body.email) {
      setProfileError("There are no profile changes to save.");
      return;
    }
    setProfileError("");
    setProfileMessage("");
    setConfirmationPassword("");
    setConfirmationError("");
    setPendingProfile(body);
  }

  async function confirmProfileUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingProfile) return;
    setProfileBusy(true);
    setConfirmationError("");
    try {
      const result = await api.updateProfile({ ...pendingProfile, current_password: confirmationPassword });
      onUserUpdate(result.user);
      setProfileMessage(result.message);
      setPendingProfile(null);
      setConfirmationPassword("");
    } catch (cause) {
      setConfirmationError(cause instanceof Error ? cause.message : "Unable to update your profile.");
    } finally {
      setProfileBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const newPassword = String(values.get("new_password") ?? "");
    if (newPassword !== String(values.get("confirm_password") ?? "")) {
      setPasswordError("The new passwords do not match.");
      return;
    }
    setPasswordBusy(true);
    setPasswordError("");
    setPasswordMessage("");
    try {
      const updated = await api.changePassword({
        current_password: String(values.get("current_password") ?? ""),
        new_password: newPassword,
      });
      onUserUpdate(updated);
      setPasswordMessage("Password changed. Other active sessions were signed out.");
      form.reset();
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : "Unable to change your password.");
    } finally {
      setPasswordBusy(false);
    }
  }

  return <>
    <div className="page-heading"><div><div className="eyebrow">ACCOUNT SETTINGS</div><h1>Profile</h1><p>Manage your sign-in details and email verification.</p></div></div>
    <section className="panel profile-panel">
      <div className="panel-heading"><div><h2>Personal details</h2><p>Changing your email requires verification before it takes effect.</p></div></div>
      <div className="profile-summary"><div className="avatar">{user.username.slice(0, 2).toUpperCase()}</div><div><strong>{user.username}</strong><small>{user.email ?? "Add an email address to your profile"}</small></div><span className={`verification-badge${user.email_verified ? " verified" : ""}`}>{user.email ? user.email_verified ? "Email verified" : "Email unverified" : "Email needed"}</span></div>
      {user.pending_email && <div className="auth-inline-note">Verification is pending for <strong>{user.pending_email}</strong>. Your current email remains active until the new one is verified.</div>}
      {profileError && <div className="modal-error" role="alert">{profileError}</div>}{profileMessage && <div className="auth-success" role="status">{profileMessage}</div>}
      <form key={`${user.username}:${user.email ?? ""}:${user.pending_email ?? ""}`} className="form-body profile-form" onSubmit={(event) => void updateProfile(event)}>
        <label>Username<input name="username" minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_.-]*" defaultValue={user.username} autoComplete="username" required /></label>
        <label>Email<input name="email" type="email" maxLength={320} defaultValue={user.email ?? user.pending_email ?? ""} autoComplete="email" /></label>
        <div className="profile-actions"><button className="primary-button" type="submit" disabled={profileBusy}>{profileBusy ? "Saving…" : "Save profile"}</button></div>
      </form>
    </section>
    <section className="panel profile-panel">
      <div className="panel-heading"><div><h2>Change password</h2><p>Choose a strong password of at least 15 characters.</p></div></div>
      {passwordError && <div className="modal-error" role="alert">{passwordError}</div>}{passwordMessage && <div className="auth-success" role="status">{passwordMessage}</div>}
      <form className="form-body profile-form" onSubmit={(event) => void updatePassword(event)}>
        <label>Current password<input name="current_password" type="password" autoComplete="current-password" required /></label>
        <label>New password<input name="new_password" type="password" minLength={15} maxLength={256} autoComplete="new-password" required /></label>
        <label>Confirm new password<input name="confirm_password" type="password" minLength={15} maxLength={256} autoComplete="new-password" required /></label>
        <div className="profile-actions"><button className="primary-button" type="submit" disabled={passwordBusy}>{passwordBusy ? "Updating…" : "Change password"}</button></div>
      </form>
    </section>
    {pendingProfile && <div className="modal-backdrop" role="presentation"><section className="modal-card profile-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-confirm-title"><header className="modal-heading"><div><h2 id="profile-confirm-title">Confirm profile changes</h2><p>Enter your current password to save these changes.</p></div><button className="modal-close" type="button" aria-label="Cancel profile changes" onClick={() => { setPendingProfile(null); setConfirmationPassword(""); setConfirmationError(""); }}>×</button></header>
      {confirmationError && <div className="modal-error" role="alert">{confirmationError}</div>}
      <form className="form-body" onSubmit={(event) => void confirmProfileUpdate(event)}><label>Current password<input type="password" value={confirmationPassword} onChange={(event) => setConfirmationPassword(event.target.value)} autoComplete="current-password" autoFocus required /></label><div className="form-actions"><button className="cancel-button" type="button" onClick={() => { setPendingProfile(null); setConfirmationPassword(""); setConfirmationError(""); }}>Cancel</button><button className="primary-button" type="submit" disabled={profileBusy}>{profileBusy ? "Saving…" : "Confirm and save"}</button></div></form>
    </section></div>}
  </>;
}
