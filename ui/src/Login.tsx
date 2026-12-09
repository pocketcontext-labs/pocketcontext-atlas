import { useEffect, useRef, useState, type FormEvent } from "react";
import Brand from "./Brand";
import { api, localIdentity, type AuthMode } from "./api";
import { Button } from "./components/ui/primitives";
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
    sessionStorage.setItem(
      dropReturnKey,
      JSON.stringify({
        hash: location.hash,
        expires: Date.now() + 5 * 60 * 1000,
      }),
    );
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
    if (
      typeof target.hash === "string" &&
      target.hash.startsWith("#/") &&
      typeof target.expires === "number" &&
      target.expires > Date.now()
    )
      return target.hash;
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
  const [completingDrop, setCompletingDrop] = useState(() =>
    hasDropCallbackHash(),
  );
  const completedDropReturn = useRef(false);
  useEffect(() => {
    if (!dropSignIn || completedDropReturn.current) return;
    if (!hasDropCallbackHash()) {
      setCompletingDrop(false);
      return;
    }
    const query = new URLSearchParams(location.hash.slice(1));
    const code = query.get("code");
    const state = query.get("state");
    if (!code || !state) {
      setCompletingDrop(false);
      return;
    }
    completedDropReturn.current = true;
    setCompletingDrop(true);
    history.replaceState(
      null,
      "",
      location.pathname + location.search + takeDropReturn(),
    );
    void api.loginWithDrop(code, state).catch(() => {
      setCompletingDrop(false);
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
      .loginMode((enabled) => {
        if (!active) return;
        setDropSignIn(enabled);
        if (!enabled) setCompletingDrop(false);
      })
      .then((value) => {
        if (active) setMode(value);
      })
      .catch(() => {
        if (!active) return;
        setCompletingDrop(false);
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

  if (completingDrop) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
        <section
          className="pc-card w-full max-w-[410px] p-7 space-y-5"
          aria-labelledby="sign-in-title"
        >
          <Brand />
          <h1 id="sign-in-title" className="sr-only">
            Log in to Atlas
          </h1>
          <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
            Signing in with Drop…
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
      <section
        className="pc-card w-full max-w-[410px] p-7 space-y-5"
        aria-labelledby="sign-in-title"
      >
        <Brand />

        <div>
          <h1
            id="sign-in-title"
            className="text-2xl font-semibold tracking-tight m-0"
          >
            Log in to Atlas
          </h1>
          <p className="text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
            Access your PocketContext Atlas knowledge base.
          </p>
        </div>

        {mode === null && !error && (
          <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
            Loading sign-in options…
          </p>
        )}

        {mode === null && error && (
          <Button
            variant="primary"
            className="w-full"
            onClick={() => setRetry((value) => value + 1)}
          >
            Try again
          </Button>
        )}

        {mode === "password" && (
          <>
            <form className="space-y-4" onSubmit={password}>
              <input
                type="hidden"
                name="username"
                autoComplete="username"
                value={localIdentity}
              />
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Password</span>
                <input
                  required
                  autoFocus
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  className="pc-input"
                />
              </label>
              <Button
                variant="primary"
                type="submit"
                disabled={busy}
                className="w-full"
              >
                Sign in
              </Button>
            </form>
            <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0">
              Use the password you chose with <code>pocketcontext-atlas init</code>,
              or run <code>pocketcontext open</code> to sign in with a
              single-use link.
            </p>
          </>
        )}

        {(mode === "email" || mode === "email-code") && (
          <div className="space-y-4">
            {mode === "email-code" && otpId ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const code = String(
                    new FormData(event.currentTarget).get("code"),
                  );
                  void run(async () => {
                    await api.loginEmailCode(otpId, code);
                    onEmailComplete?.();
                  });
                }}
              >
                <label className="block space-y-1.5 text-sm font-medium">
                  <span>Six-digit email code</span>
                  <input
                    required
                    autoFocus
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    className="pc-input text-center tracking-[0.25em] font-mono text-base"
                  />
                </label>
                <Button
                  variant="primary"
                  type="submit"
                  disabled={busy}
                  className="w-full"
                >
                  Sign in
                </Button>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  className="w-full"
                  onClick={() => {
                    setOtpId("");
                    setSent(false);
                    setError("");
                  }}
                >
                  Request another code
                </Button>
              </form>
            ) : link && mode === "email" ? (
              <div className="space-y-3">
                <h2 className="text-base font-semibold m-0">
                  Log in with email
                </h2>
                {link.otpId ? (
                  <>
                    <p className="text-sm text-[var(--pc-text-muted)] m-0">
                      Confirm to open your knowledge base in this browser.
                    </p>
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={busy}
                      onClick={confirm}
                    >
                      Log in
                    </Button>
                  </>
                ) : (
                  <p
                    role="status"
                    className="text-sm text-[var(--pc-text-muted)] m-0"
                  >
                    This login link is incomplete. Request a new one.
                  </p>
                )}
                <Button
                  variant="secondary"
                  className="w-full"
                  disabled={busy}
                  onClick={() => {
                    setLink(undefined);
                    setError("");
                  }}
                >
                  Request a new link
                </Button>
              </div>
            ) : (
              <>
                {dropSignIn && (
                  <div className="space-y-2.5">
                    <a
                      className="pc-btn pc-btn--primary w-full"
                      href="/api/drop/sign-in"
                      onClick={rememberDropReturn}
                    >
                      Sign in with Drop
                    </a>
                    <p className="text-xs text-center text-[var(--pc-text-muted)] m-0">
                      Or sign in by email
                    </p>
                  </div>
                )}
                <form className="space-y-3" onSubmit={email}>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Email</span>
                    <input
                      required
                      autoFocus={!dropSignIn}
                      name="email"
                      type="email"
                      autoComplete="email"
                      maxLength={255}
                      placeholder="you@example.com"
                      className="pc-input"
                    />
                  </label>
                  <Button
                    variant={dropSignIn ? "secondary" : "primary"}
                    type="submit"
                    disabled={busy}
                    className="w-full"
                  >
                    {mode === "email-code"
                      ? "Send sign-in code"
                      : "Send login link"}
                  </Button>
                </form>
              </>
            )}

            {sent && mode === "email" && (
              <p
                role="status"
                className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] m-0"
              >
                If this email matches this knowledge base, a login link is on
                its way. Check your inbox and spam folder.
              </p>
            )}

            {!link && (
              <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0">
                Use the email address registered for this knowledge base. No
                password needed.
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
          >
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
