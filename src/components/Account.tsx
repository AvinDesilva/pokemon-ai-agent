// Signing in (with Google, or by an emailed link), and the bar on the battle logs that shows who is signed in.
import { useEffect, useState } from 'react';
import { RotomSays, Announce } from './Rotom';
import { SiteBar } from './SiteNav';

/** Who is signed in, or an offer to sign in. Shown on the battle logs (every top bar has the account button too). */
export function AccountBar({ email, loading, unsaved, onRetry, onSignIn, onSignOut }: {
  email?: string; loading?: boolean;
  /** Changes on the page that didn't reach the account, and the action that sends them again. */
  unsaved?: boolean; onRetry?: () => void;
  onSignIn: () => void; onSignOut: () => void;
}) {
  return (
    <div className="account-bar">
      {email ? (
        <>
          <span className="small">
            Signed in as <b>{email}</b>{loading && <span className="muted"> · loading your games…</span>}
            {unsaved && <span className="unsaved"> · some changes aren't saved</span>}
          </span>
          {unsaved && onRetry && <button className="btn small" onClick={onRetry}>Retry</button>}
          <button className="btn small ghost" onClick={onSignOut}>Sign out</button>
        </>
      ) : (
        <>
          <span className="small muted">Sign in to keep your games in your account, on any device.</span>
          <button className="btn small" onClick={onSignIn}>Sign in</button>
        </>
      )}
    </div>
  );
}

/** The multicolour Google "G", as Google's sign-in branding guidelines ask for on the button. */
function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * Sign in with Google (when the project has it switched on), or by an emailed link. Opening the link in this browser
 * signs you in; there's no password.
 */
export function SignIn({ onSend, onGoogle, methods, onBack, footer }: {
  onSend: (email: string) => Promise<string | null>; onGoogle: () => Promise<string | null>;
  /** Which sign-in methods the project offers; loaded once, so the page shows only those. */
  methods: () => Promise<{ google: boolean; email: boolean }>; onBack: () => void;
  /** The site footer, shown at the end of the page. */
  footer?: React.ReactNode;
}) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ step: 'form' | 'sending' | 'sent'; error?: string }>({ step: 'form' });
  const [offer, setOffer] = useState<{ google: boolean; email: boolean }>();
  const [googleError, setGoogleError] = useState<string>();
  useEffect(() => { let live = true; methods().then(m => { if (live) setOffer(m); }); return () => { live = false; }; }, [methods]);
  const google = async () => {
    setGoogleError(undefined);
    const error = await onGoogle(); // on success the browser is already on its way to Google
    if (error) setGoogleError(error);
  };
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const send = async () => {
    setState({ step: 'sending' });
    const error = await onSend(email.trim());
    setState(error ? { step: 'form', error } : { step: 'sent' });
  };
  return (
    <main className="review-screen">
      <SiteBar title={<b>Sign in</b>} back={{ label: 'Back', onClick: onBack }} account={false} />
      <section className="page">
        <Announce text={state.step === 'sent' ? `Sign-in link sent to ${email.trim()}. Check your email.` : undefined} />
        {state.step === 'sent' ? (
          <>
            <RotomSays mood="joyous" title={<h1 className="page-title">Sign in</h1>}>
              <p>Zip, zap! I sent a sign-in link to <b>{email.trim()}</b>. Check your email.</p>
              <p>Open it in this browser and you'll come back here signed in. The link works once and expires after an hour. No email? Check spam, or try again in a minute.</p>
            </RotomSays>
            <div className="row gap">
              <button className="btn" onClick={() => setState({ step: 'form' })}>Use another email</button>
              <button className="btn ghost" onClick={onBack}>Back</button>
            </div>
          </>
        ) : (
          <>
            <RotomSays title={<h1 className="page-title">Sign in</h1>}>
              <p>{offer?.google ? 'Continue with Google, or I can email you a sign-in link.' : "I'll email you a link to sign in. There's no password to remember."}</p>
            </RotomSays>
            {offer?.google && (
              <>
                <button className="google-btn" onClick={google}><GoogleG /> <span>Continue with Google</span></button>
                {googleError && <p className="error" role="alert">{googleError}</p>}
                <div className="or"><span>or</span></div>
              </>
            )}
            <form className="sign-in" onSubmit={e => { e.preventDefault(); if (valid) send(); }}>
              <label className="field">
                <span>Email</span>
                <input className="text-input wide" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
              </label>
              {state.error && <p className="error" role="alert">{state.error}</p>}
              <button className="btn primary block" type="submit" disabled={!valid || state.step === 'sending'}>
                {state.step === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
              </button>
            </form>
            <p className="muted small">Signing in saves the games you review, and your labels, to your account. Only you can see them. <a href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy policy</a></p>
          </>
        )}
      </section>
      {footer}
    </main>
  );
}
