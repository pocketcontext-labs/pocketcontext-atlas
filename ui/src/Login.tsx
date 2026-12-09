import { useEffect, useRef, useState, type FormEvent } from "react";
import Brand from "./Brand";
import { api, localIdentity, type AuthMode } from "./api";
import {
  clearLoginReturn,
  loginReturnHash,
  rememberLoginReturn,
} from "./oauthReturn";

export type EmailLoginLink = { otpId: string; password: string };
/** Only the fragment carries credentials; reading it never redeems a link. */
export function readEmailLoginLink(): EmailLoginLink | null {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  if (path !== "login") return null;
  const params = new URLSearchParams(query);
  const otpId = params.get("otpId") || "";
  const password = params.get("otp") || "";
  if (
    params.getAll("otpId").length !== 1 ||
    params.getAll("otp").length !== 1 ||
    !/^[a-zA-Z0-9]{1,255}$/.test(otpId) ||
    !/^[0-9]{4,71}$/.test(password)
  ) {
    return { otpId: "", password: "" };
  }
  return { otpId, password };
}

const dropReturnKey = "pocketcontext.reader.dropReturn";

function rememberDropReturn() {
  try {
    sessionStorage.setItem(dropReturnKey, JSON.stringify({
      hash: location.hash,
      expires: Date.now() + 5 * 60 * 1000,
    }));
  } catch {
    // Sign-in can still return to the workspace root without session storage.
  }
}

export function hasDropCallbackHash(hash = location.hash): boolean {
  if (!hash || hash.startsWith("#/")) return false;
  const query = new URLSearchParams(hash.slice(1));
  return Boolean(query.get("code") && query.get("state"));
}

export function takeDropReturn(): string {
  try {
    const saved = sessionStorage.getItem(dropReturnKey);
    sessionStorage.removeItem(dropReturnKey);
    if (!saved) return "";
    const target = JSON.parse(saved);
    if (typeof target.hash === "string" && target.hash.startsWith("#/") &&
        typeof target.expires === "number" && target.expires > Date.now()) return target.hash;
  } catch {
    // A missing or malformed return target falls back to the workspace root.
  }
  return "";
}

export default function Login({
  emailLink,
  onEmailComplete,
}: {
  emailLink?: EmailLoginLink;
  onEmailComplete?: () => void;
}) {
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [dropSignIn, setDropSignIn] = useState(false);
  const completedDropReturn = useRef(false);
  useEffect(() => {
    if (!dropSignIn || completedDropReturn.current) return;
    const query = new URLSearchParams(location.hash.slice(1));
    const code = query.get("code");
    const state = query.get("state");
    if (!code || !state) return;
    completedDropReturn.current = true;
    history.replaceState(null, "", location.pathname + location.search + takeDropReturn());
    void api.loginWithDrop(code, state).catch(() => {
      setError("Could not sign in with Drop. Try again or use the email code.");
    });
  }, [dropSignIn]);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [otpId, setOtpId] = useState("");
  const [sent, setSent] = useState(false);
  const [link, setLink] = useState(emailLink);
  useEffect(() => {
    let active = true;
    setError("");
    api
      .loginMode((enabled) => { if (active) setDropSignIn(enabled); })
      .then((value) => {
        if (active) setMode(value);
      })
      .catch(() => {
        if (active)
          setError("Unable to load sign-in options. Please try again.");
      });
    return () => {
      active = false;
    };
  }, [retry]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to sign in. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const password = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await api.loginPassword(String(form.get("password")));
      onEmailComplete?.();
    });
  };
  const email = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const hash = location.hash;
    void run(async () => {
      setOtpId(await api.requestEmailLogin(String(form.get("email"))));
      // The emailed link usually opens in a new tab: keep the consent request.
      const target = loginReturnHash(hash);
      if (target) rememberLoginReturn(target);
      // Asking again from a spent link's #/login view keeps the original target.
      else if (!hash.startsWith("#/login")) clearLoginReturn();
      setSent(true);
    });
  };
  const confirm = () =>
    void run(async () => {
      if (!link?.otpId || !link.password)
        throw new Error(
          "This login link is incomplete. Request a new one below.",
        );
      try {
        await api.loginEmail(link.otpId, link.password);
      } catch {
        throw new Error(
          "This login link is invalid or expired. Request a new one below.",
        );
      }
      setLink(undefined);
      onEmailComplete?.();
    });
  return (
    <main className="login-shell">
      <section className="login-card">
        <Brand />
        <h1>Log in to Atlas</h1>
        {mode === null && !error && (
          <p role="status">Loading sign-in options…</p>
        )}
        {mode === null && error && (
          <button
            className="primary-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            Try again
          </button>
        )}
        {mode === "password" && (
          <>
            <form className="login-form" onSubmit={password}>
              <input
                type="hidden"
                name="username"
                autoComplete="username"
                value={localIdentity}
              />
              <label>
                Password
                <input
                  required
                  autoFocus
                  name="password"
                  type="password"
                  autoComplete="current-password"
                />
              </label>
              <button className="primary-button" disabled={busy}>
                Sign in
              </button>
            </form>
            <p className="login-hint">
              Use the password you chose with <code>pocketcontext-atlas init</code>,
              or run <code>pocketcontext open</code> to sign in with a
              single-use link.
            </p>
          </>
        )}
        {(mode === "email" || mode === "email-code") && (
          <>
            {mode === "email-code" && otpId ? (
              <form className="login-form" onSubmit={(event) => {
                event.preventDefault();
                const code = String(new FormData(event.currentTarget).get("code"));
                void run(async () => { await api.loginEmailCode(otpId, code); onEmailComplete?.(); });
              }}>
                <label>Six-digit email code
                  <input required autoFocus name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} />
                </label>
                <button className="primary-button" disabled={busy}>Sign in</button>
                <button type="button" disabled={busy} onClick={() => { setOtpId(""); setSent(false); setError(""); }}>Request another code</button>
              </form>
            ) : link && mode === "email" ? (
              <div className="login-form">
                <h2>Log in with email</h2>
                {link.otpId ? (
                  <>
                    <p>Confirm to open your knowledge base in this browser.</p>
                    <button
                      className="primary-button"
                      disabled={busy}
                      onClick={confirm}
                    >
                      Log in
                    </button>
                  </>
                ) : (
                  <p role="status">
                    This login link is incomplete. Request a new one.
                  </p>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    setLink(undefined);
                    setError("");
                  }}
                >
                  Request a new link
                </button>
              </div>
            ) : (
              <>
                {dropSignIn && (
                  <div className="login-methods">
                    <a className="primary-button" href="/api/drop/sign-in" onClick={rememberDropReturn}>Sign in with Drop</a>
                    <p className="login-method-divider">Or sign in by email</p>
                  </div>
                )}
                <form className="login-form" onSubmit={email}>
                  <label>
                    Email
                    <input
                      required
                      autoFocus={!dropSignIn}
                      name="email"
                      type="email"
                      autoComplete="email"
                      maxLength={255}
                    />
                  </label>
                  <button className={dropSignIn ? "primary-button secondary-button" : "primary-button"} disabled={busy}>
                    {mode === "email-code" ? "Send sign-in code" : "Send login link"}
                  </button>
                </form>
              </>
            )}
            {sent && mode === "email" && (
              <p role="status">
                If this email matches this knowledge base, a login link is on
                its way. Check your inbox and spam folder.
              </p>
            )}
            {!link && (
              <p className="login-hint">
                Use the email address registered for this knowledge base. No
                password needed.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="login-error">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
