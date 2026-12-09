import { StrictMode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, pb } from "./api";
import Login, { readEmailLoginLink } from "./Login";
import App from "./App";
import { browserNavigation, takeLoginReturn } from "./oauthReturn";

beforeEach(() => {
  history.replaceState(null, "", "/");
  vi.spyOn(api, "loginMode").mockResolvedValue("email");
  vi.spyOn(api, "loginEmail").mockResolvedValue(undefined);
  vi.spyOn(api, "requestEmailLogin").mockResolvedValue("test-otp-id");
  vi.spyOn(api, "loginPassword").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  pb.authStore.clear();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

it("requests a link without revealing whether the email is registered", async () => {
  render(<Login />);
  fireEvent.change(await screen.findByLabelText("Email"), {
    target: { value: "owner@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send login link" }));
  await screen.findByText(/If this email matches this knowledge base/);
  expect(api.requestEmailLogin).toHaveBeenCalledWith("owner@example.test");
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(api.loginEmail).not.toHaveBeenCalled();
});

it("never redeems a link on mount, including React strict effects", async () => {
  history.replaceState(null, "", "/#/login?otpId=syntheticid1234&otp=12345678");
  const link = readEmailLoginLink()!;
  const done = vi.fn();
  render(
    <StrictMode>
      <Login emailLink={link} onEmailComplete={done} />
    </StrictMode>,
  );
  const confirm = await screen.findByRole("button", { name: "Log in" });
  expect(api.loginEmail).not.toHaveBeenCalled();
  expect(api.requestEmailLogin).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(api.loginEmail).toHaveBeenCalledExactlyOnceWith(
    "syntheticid1234",
    "12345678",
  );
});

it("lets an expired link request another without exposing the token", async () => {
  vi.mocked(api.loginEmail).mockRejectedValue(new Error("server detail"));
  render(
    <Login emailLink={{ otpId: "syntheticid1234", password: "12345678" }} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
  await screen.findByText(
    "This login link is invalid or expired. Request a new one below.",
  );
  expect(document.body.textContent).not.toContain("12345678");
  fireEvent.click(screen.getByRole("button", { name: "Request a new link" }));
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
});

it("preserves the existing local password flow", async () => {
  vi.mocked(api.loginMode).mockResolvedValue("password");
  render(<Login />);
  fireEvent.change(await screen.findByLabelText("Password"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() =>
    expect(api.loginPassword).toHaveBeenCalledWith("synthetic-password"),
  );
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(screen.getByText("pocketcontext-atlas init")).toBeInTheDocument();
});

it("fails closed when authentication configuration is unavailable", async () => {
  vi.mocked(api.loginMode).mockRejectedValue(new Error("offline"));
  render(<Login />);
  await screen.findByRole("alert");
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();
  vi.mocked(api.loginMode).mockResolvedValue("email");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByLabelText("Email");
});

it.each([
  "#/login?otpId=id&otp=1234&otp=5678",
  "#/login?otpId=id",
  "#/login?otpId=id&otp=abc",
  "#/login",
])("rejects malformed login fragments: %s", (hash) => {
  history.replaceState(null, "", "/" + hash);
  expect(readEmailLoginLink()).toEqual({ otpId: "", password: "" });
});
it("does not interpret query-string credentials or knowledge navigation as login", () => {
  history.replaceState(null, "", "/?otpId=id&otp=1234#/page/login");
  expect(readEmailLoginLink()).toBeNull();
});

it("scrubs the email secret from browser history while retaining explicit confirmation", async () => {
  history.replaceState(null, "", "/#/login?otpId=syntheticid1234&otp=12345678");
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await screen.findByRole("button", { name: "Log in" });
  expect(location.hash).toBe("#/login");
  expect(location.href).not.toContain("12345678");
  expect(api.loginEmail).not.toHaveBeenCalled();
});

it("accepts a replacement email link in an already-open tab without redeeming it", async () => {
  history.replaceState(null, "", "/#/login?otpId=firstid12345678&otp=12345678");
  render(<App />);
  await screen.findByRole("button", { name: "Log in" });
  history.replaceState(null, "", "/#/login?otpId=secondid1234567&otp=87654321");
  fireEvent(window, new HashChangeEvent("hashchange"));
  await screen.findByRole("button", { name: "Log in" });
  expect(location.hash).toBe("#/login");
  expect(api.loginEmail).not.toHaveBeenCalled();
  // Leave the request pending so this test does not mount the private reader.
  vi.mocked(api.loginEmail).mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
  expect(api.loginEmail).toHaveBeenCalledExactlyOnceWith(
    "secondid1234567",
    "87654321",
  );
});

describe("OAuth sign-in route", () => {
  const returnKey = "pocketcontext.atlas.login_return";
  const target = "/oauth/authorize?client_id=abc&state=x";
  const route = "/#/signin?next=" + encodeURIComponent(target);
  const fakeToken = () =>
    `e30.${btoa(JSON.stringify({ exp: 4102444800, type: "auth" }))}.sig`;
  const signIn = () =>
    pb.authStore.save(fakeToken(), {
      id: "synthetic",
      collectionName: "users",
    } as never);
  const stored = (hash: string) =>
    localStorage.setItem(
      returnKey,
      JSON.stringify({ hash, expires: Date.now() + 60_000 }),
    );
  let replace: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    replace = vi
      .spyOn(browserNavigation, "replace")
      .mockImplementation(() => undefined);
  });

  it("is not mistaken for an email login link", () => {
    history.replaceState(null, "", route);
    expect(readEmailLoginLink()).toBeNull();
    history.replaceState(
      null,
      "",
      "/#/signin?next=" +
        encodeURIComponent("/oauth/authorize?x=1") +
        "&otpId=syntheticid1234&otp=12345678",
    );
    expect(readEmailLoginLink()).toBeNull();
  });

  it("shows the normal login and remembers the target for the emailed link", async () => {
    history.replaceState(null, "", route);
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "owner@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send login link" }));
    await screen.findByText(/If this email matches this knowledge base/);
    expect(replace).not.toHaveBeenCalled();
    expect(takeLoginReturn()).toBe(
      "#/signin?next=" + encodeURIComponent(target),
    );
  });

  it("forgets an earlier target when a link is requested elsewhere", async () => {
    stored("#/signin?next=" + encodeURIComponent(target));
    render(<Login />);
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "owner@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send login link" }));
    await screen.findByText(/If this email matches this knowledge base/);
    expect(localStorage.getItem(returnKey)).toBeNull();
  });

  it("goes to the target after password sign-in", async () => {
    vi.mocked(api.loginMode).mockResolvedValue("password");
    vi.spyOn(api, "refreshSession").mockResolvedValue(undefined);
    vi.mocked(api.loginPassword).mockImplementation(async () => signIn());
    history.replaceState(null, "", route);
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Password"), {
      target: { value: "synthetic-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledExactlyOnceWith(target),
    );
  });

  it("goes straight there when the server accepts the session", async () => {
    const refresh = vi
      .spyOn(api, "refreshSession")
      .mockResolvedValue(undefined);
    signIn();
    history.replaceState(null, "", route);
    render(<App />);
    await screen.findByText("Returning to the connection request…");
    await waitFor(() =>
      expect(replace).toHaveBeenCalledExactlyOnceWith(target),
    );
    expect(refresh).toHaveBeenCalledWith(true);
  });

  it("shows login when the server rejects the session, without navigating", async () => {
    vi.spyOn(api, "refreshSession").mockImplementation(async () => {
      pb.authStore.clear();
      throw Object.assign(new Error("rejected"), { status: 401 });
    });
    signIn();
    history.replaceState(null, "", route);
    render(<App />);
    expect(await screen.findByLabelText("Email")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("offers a retry when the check cannot complete", async () => {
    const refresh = vi
      .spyOn(api, "refreshSession")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    signIn();
    history.replaceState(null, "", route);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["other path", "/api/secret?x=1"],
    ["protocol relative", "//evil.example/oauth/authorize?x=1"],
    ["backslash", "/\\evil.example/oauth/authorize?x=1"],
    ["absolute", "https://evil.example/oauth/authorize?x=1"],
  ])("falls back to the reader for %s", async (_name, next) => {
    history.replaceState(
      null,
      "",
      "/#/signin?next=" + encodeURIComponent(next),
    );
    render(<App />);
    await waitFor(() => expect(location.hash).toBe("#/"));
    await screen.findByLabelText("Email");
    expect(replace).not.toHaveBeenCalled();
  });

  it("returns to the stored target after the emailed link", async () => {
    stored("#/signin?next=" + encodeURIComponent(target));
    vi.mocked(api.loginEmail).mockImplementation(async () => signIn());
    history.replaceState(
      null,
      "",
      "/#/login?otpId=syntheticid1234&otp=12345678",
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledExactlyOnceWith(target),
    );
    expect(localStorage.getItem(returnKey)).toBeNull();
  });

  it("refuses a tampered stored target after the emailed link", async () => {
    stored("#/signin?next=" + encodeURIComponent("//evil.example/x"));
    // Leave sign-in incomplete so the private reader does not mount.
    history.replaceState(
      null,
      "",
      "/#/login?otpId=syntheticid1234&otp=12345678",
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    await waitFor(() => expect(location.hash).toBe("#/"));
    expect(replace).not.toHaveBeenCalled();
    expect(localStorage.getItem(returnKey)).toBeNull();
  });
});

it("redeems the six-digit Drop code against its own pending request", async () => {
  vi.mocked(api.loginMode).mockResolvedValue("email-code");
  vi.spyOn(api, "loginEmailCode").mockResolvedValue(undefined);
  render(<Login />);
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "owner@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
  fireEvent.change(await screen.findByLabelText("Six-digit email code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(api.loginEmailCode).toHaveBeenCalledExactlyOnceWith("test-otp-id", "123456"));
});

it("hides the traditional login form while completing a Drop callback", async () => {
  vi.mocked(api.loginMode).mockImplementation(async (onDropSignIn) => {
    onDropSignIn?.(true);
    return "email-code";
  });
  let finishDrop!: () => void;
  const signIn = vi.spyOn(api, "loginWithDrop").mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishDrop = resolve;
      }),
  );
  history.replaceState(null, "", "/#code=synthetic-code&state=synthetic-state");
  render(
    <StrictMode>
      <Login />
    </StrictMode>,
  );

  expect(within(screen.getByRole("main")).getByRole("status")).toHaveTextContent(
    "Signing in with Drop…",
  );
  expect(screen.queryByRole("link", { name: "Sign in with Drop" })).toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();

  await waitFor(() =>
    expect(signIn).toHaveBeenCalledExactlyOnceWith(
      "synthetic-code",
      "synthetic-state",
    ),
  );
  expect(within(screen.getByRole("main")).getByRole("status")).toHaveTextContent(
    "Signing in with Drop…",
  );
  expect(screen.queryByRole("link", { name: "Sign in with Drop" })).toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();

  finishDrop();
  await Promise.resolve();
  expect(screen.queryByLabelText("Email")).toBeNull();
});

it("shows the normal login form when a callback hash is present but Drop sign-in is disabled", async () => {
  vi.mocked(api.loginMode).mockImplementation(async (onDropSignIn) => {
    onDropSignIn?.(false);
    return "email-code";
  });
  const signIn = vi.spyOn(api, "loginWithDrop").mockResolvedValue(undefined);
  history.replaceState(null, "", "/#code=synthetic-code&state=synthetic-state");
  render(<Login />);

  expect(await screen.findByLabelText("Email")).toBeInTheDocument();
  expect(signIn).not.toHaveBeenCalled();
});

it("offers email sign-in after the Drop callback fails", async () => {
  vi.mocked(api.loginMode).mockImplementation(async (onDropSignIn) => {
    onDropSignIn?.(true);
    return "email-code";
  });
  const signIn = vi.spyOn(api, "loginWithDrop").mockRejectedValue(new Error("unavailable"));
  history.replaceState(null, "", "/#code=synthetic-code&state=synthetic-state");
  render(<StrictMode><Login /></StrictMode>);
  expect(await screen.findByText(/Could not sign in with Drop/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in with Drop" })).toHaveAttribute("href", "/api/drop/sign-in");
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
  expect(signIn).toHaveBeenCalledExactlyOnceWith("synthetic-code", "synthetic-state");
  expect(location.hash).toBe("");
});

it("returns to the original workspace view after Drop sign-in", async () => {
  vi.mocked(api.loginMode).mockImplementation(async (onDropSignIn) => {
    onDropSignIn?.(true);
    return "email-code";
  });
  const signIn = vi.spyOn(api, "loginWithDrop").mockResolvedValue(undefined);
  const key = "pocketcontext.reader.dropReturn";
  sessionStorage.setItem(key, JSON.stringify({ hash: "#/saved-view", expires: Date.now() + 1000 }));
  history.replaceState(null, "", "/#code=synthetic-code&state=synthetic-state");
  render(<Login />);
  await waitFor(() => expect(signIn).toHaveBeenCalledExactlyOnceWith("synthetic-code", "synthetic-state"));
  expect(location.hash).toBe("#/saved-view");
  expect(sessionStorage.getItem(key)).toBeNull();
});

describe("already-authenticated Drop SSO callback cleanup", () => {
  const dropReturnKey = "pocketcontext.reader.dropReturn";
  const fakeToken = () =>
    `e30.${btoa(JSON.stringify({ exp: 4102444800, type: "auth" }))}.sig`;
  const signIn = () =>
    pb.authStore.save(fakeToken(), {
      id: "synthetic",
      collectionName: "users",
    } as never);

  beforeEach(() => {
    vi.spyOn(api, "listSpaces").mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, "watchPublications").mockResolvedValue(() => {});
  });

  it("strips #code=...&state=... on initial mount using stored dropReturn", async () => {
    signIn();
    const loginWithDrop = vi.spyOn(api, "loginWithDrop").mockResolvedValue(undefined);
    sessionStorage.setItem(
      dropReturnKey,
      JSON.stringify({ hash: "#/saved-view", expires: Date.now() + 60_000 }),
    );
    history.replaceState(null, "", "/#code=synthetic-code&state=synthetic-state");
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await waitFor(() => expect(location.hash).toBe("#/saved-view"));
    expect(sessionStorage.getItem(dropReturnKey)).toBeNull();
    expect(loginWithDrop).not.toHaveBeenCalled();
  });

  it("falls back to #/ on initial mount and on hashchange when dropReturn is absent", async () => {
    signIn();
    const loginWithDrop = vi.spyOn(api, "loginWithDrop").mockResolvedValue(undefined);
    history.replaceState(null, "", "/#code=first-code&state=first-state");
    render(<App />);
    await waitFor(() => expect(location.hash).toBe("#/"));
    expect(loginWithDrop).not.toHaveBeenCalled();

    sessionStorage.setItem(
      dropReturnKey,
      JSON.stringify({ hash: "#/after-hashchange", expires: Date.now() + 60_000 }),
    );
    history.replaceState(null, "", "/#code=second-code&state=second-state");
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(location.hash).toBe("#/after-hashchange"));
    expect(sessionStorage.getItem(dropReturnKey)).toBeNull();
    expect(loginWithDrop).not.toHaveBeenCalled();

    history.replaceState(null, "", "/#code=third-code&state=third-state");
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(location.hash).toBe("#/"));
    expect(loginWithDrop).not.toHaveBeenCalled();
  });
});
