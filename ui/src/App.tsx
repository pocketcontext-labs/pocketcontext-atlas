import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  FileText,
  Folder,
  Home,
  Layers,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Plug,
  Search,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import WorkspaceBackupMenu from "./WorkspaceBackupMenu";
import Login, {
  hasDropCallbackHash,
  readEmailLoginLink,
  takeDropReturn,
} from "./Login";
import Brand from "./Brand";
import {
  browserNavigation,
  isSigninHash,
  oauthTargetFromHash,
  takeLoginReturn,
} from "./oauthReturn";
import SpacesNavigation from "./SpacesNavigation";
import SpaceManager from "./SpaceManager";
import SourceSearch from "./SourceSearch";
import SourceDirectory, { sourceFilter, sourceOrder } from "./SourceDirectory";
import { EvidenceExcerpt } from "./EvidenceExcerpt";
import { AGENT_TEXT_LABEL, isAgentText } from "./sourceRanges";
import PagesDirectory, { pagesHref } from "./PagesDirectory";
import { availableCatalogTypes } from "./catalogNavigation";
import { useSourceCount } from "./useSourceCount";
import { navigationGroups } from "./navigation";
import {
  PageActions,
  versionDate,
  useMediaQuery,
  trapFocus,
} from "./readerControls";
import { ReconciledRead } from "./reconciledRead";
import { spaceLink } from "./spaceLinks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Catalog, {
  catalogHref,
  catalogLabels,
  type CatalogState,
  type CatalogType,
} from "./Catalog";
import PropertiesPanel from "./Properties";
import EvidenceBrowser, {
  evidenceHref,
  sourcePassageHref,
} from "./EvidenceBrowser";
import { api, pb, selectSpace, sessionGeneration, type Space } from "./api";
import SearchResults, { searchHref } from "./SearchResults";
import { highlightSearchText } from "./searchText";
import { homePageSlug } from "./home";
import WelcomePage from "./WelcomePage";
import ConnectView from "./ConnectView";
import { groupWelcomePages } from "./welcome";
import type { Publication, PageSummary, PageDetail, Citation } from "./types";
import { Markdown, pageHref } from "./Markdown";
import { useColorScheme } from "./theme";
import { Button } from "./components/ui/primitives";
import { AppToastRegion } from "./components/ui/toast";

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const params = new URLSearchParams(query);
  return {
    slug:
      path.startsWith("catalog/") ||
      path === "welcome" ||
      path === "pages" ||
      path === "connect" ||
      /^(sources|passages)\//.test(path)
        ? ""
        : safeDecode(path.replace(/^page\//, "")),
    connect: path === "connect",
    welcome: path === "welcome",
    directory:
      path === "pages" ||
      (path === "welcome" && (params.has("view") || params.has("topic"))),
    filter: params.get("filter") || "",
    sort: params.get("sort") || "title",
    passage: params.get("passage") || "",
    catalog: path.startsWith("catalog/"),
    catalogState: {
      type: (path.split("/")[1] === "custom"
        ? "resource"
        : (path.split("/").length === 2 ? path.split("/")[1] : "") ||
          "unavailable") as CatalogType,
      custom:
        path.split("/")[1] === "custom"
          ? safeDecode(path.split("/").slice(2).join("/"))
          : undefined,
      query: params.get("q") || "",
      targetAgent: params.get("targetAgent") || "",
      requiredSkill: params.get("requiredSkill") || "",
      repository: params.get("repository") || "",
      documentType: params.get("documentType") || "",
      syncStatus: params.get("syncStatus") || "",
      group: params.get("group") || "",
      member: params.get("member") || "",
      provider: params.get("provider") || "",
      deployment: params.get("deployment") || "",
      lifecycle: params.get("lifecycle") || "",
      missingOwner: params.get("missingOwner") === "true",
      sort:
        params.get("sort") ||
        (path.startsWith("catalog/custom/") ? "" : "title"),
      offset: Math.min(
        100000,
        Math.max(0, parseInt(params.get("offset") || "0", 10) || 0),
      ),
    } as CatalogState,
    topic: params.get("topic") || "",
    view: params.get("view") || "",
    collection: path.startsWith("sources/")
      ? ("sources" as const)
      : path.startsWith("passages/")
        ? ("passages" as const)
        : ("pages" as const),
    record: /^(sources|passages)\//.test(path)
      ? safeDecode(path.split("/")[1] || "")
      : "",
    publication: params.get("publication") || "",
    space: params.has("space") ? params.get("space")! : undefined,
    offset: Math.min(
      100000,
      Math.max(0, parseInt(params.get("offset") || "0", 10) || 0),
    ),
    sourceOrder: sourceOrder(params.get("order") || ""),
    heading: params.get("heading") || "",
    query: params.get("q") || "",
  };
}

function historySpace(space: string) {
  const [path, query = ""] = location.hash.split("?");
  const params = new URLSearchParams(query);
  params.set("space", space);
  history.replaceState(null, "", `${path}?${params}`);
}

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unable to load PocketContext Atlas. Please try again.";
}

const currentSigninHash = () =>
  isSigninHash(location.hash) ? location.hash : "";

function SigninStatus({ onRetry }: { onRetry?: () => void }) {
  return (
    <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
      <section className="pc-card w-full max-w-[410px] p-7 space-y-4">
        <Brand />
        {onRetry ? (
          <>
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
            >
              Unable to check your sign-in. Please try again.
            </p>
            <Button variant="primary" className="w-full" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : (
          <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
            Returning to the connection request…
          </p>
        )}
      </section>
    </main>
  );
}

export default function App() {
  useColorScheme();
  const [emailLink, setEmailLink] = useState(readEmailLoginLink);
  const [signinHash, setSigninHash] = useState(currentSigninHash);
  const [dropCallback, setDropCallback] = useState(() => hasDropCallbackHash());
  const [authenticated, setAuthenticated] = useState(pb.authStore.isValid);
  const [returning, setReturning] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const oauthTarget = signinHash ? oauthTargetFromHash(signinHash) : null;

  useEffect(() => {
    const receiveLink = () => {
      const next = readEmailLoginLink();
      if (next) setEmailLink(next);
      setSigninHash(currentSigninHash());
      setDropCallback(hasDropCallbackHash());
    };
    window.addEventListener("hashchange", receiveLink);
    return () => window.removeEventListener("hashchange", receiveLink);
  }, []);

  useEffect(() => {
    // Secrets remain only in this component's memory, never browser history.
    if (emailLink)
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#/login",
      );
  }, [emailLink]);

  const [session, setSession] = useState(sessionGeneration);
  useEffect(
    () =>
      pb.authStore.onChange(() => {
        setSession(sessionGeneration);
        setAuthenticated(pb.authStore.isValid);
      }),
    [],
  );

  // An unusable return target is ignored, never followed. Nothing renders until
  // it is gone, so the reader never reads "signin" as a page slug.
  useEffect(() => {
    if (!signinHash || oauthTarget) return;
    history.replaceState(null, "", location.pathname + location.search + "#/");
    setSigninHash("");
  }, [signinHash, oauthTarget]);

  // Drop SSO returns to #code=...&state=... even when the browser already has
  // a valid session; strip the callback fragment before mounting the reader so
  // it is never read as a page slug.
  useEffect(() => {
    if (!authenticated || !dropCallback) return;
    if (hasDropCallbackHash()) {
      history.replaceState(
        null,
        "",
        location.pathname + location.search + (takeDropReturn() || "#/"),
      );
    }
    setDropCallback(false);
  }, [authenticated, dropCallback]);

  useEffect(() => {
    if (!oauthTarget || !authenticated || emailLink) return;
    let active = true;
    setCheckFailed(false);
    api.refreshSession(true).then(
      () => {
        if (active) browserNavigation.replace(oauthTarget);
      },
      () => {
        if (active) setCheckFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [oauthTarget, authenticated, emailLink, checkAttempt]);

  if (returning) return <SigninStatus />;
  if (emailLink)
    return (
      <>
        <Login
          key={emailLink.otpId}
          emailLink={emailLink}
          onEmailComplete={() => {
            const target = takeLoginReturn();
            const oauth = target && oauthTargetFromHash(target);
            if (oauth) {
              setReturning(true);
              browserNavigation.replace(oauth);
              return;
            }
            history.replaceState(
              null,
              "",
              location.pathname + location.search + "#/",
            );
            setEmailLink(null);
          }}
        />
        <AppToastRegion />
      </>
    );
  if (signinHash && !oauthTarget) return null;
  if (oauthTarget)
    return authenticated ? (
      <SigninStatus
        onRetry={
          checkFailed ? () => setCheckAttempt((value) => value + 1) : undefined
        }
      />
    ) : (
      <>
        <Login />
        <AppToastRegion />
      </>
    );
  if (authenticated && dropCallback) return null;
  // Remount every private view when the identity changes, including child caches.
  return (
    <>
      <Reader key={session} />
      <AppToastRegion />
    </>
  );
}

function Reader() {
  const [scheme, setScheme] = useColorScheme();
  const [spaceList, setSpaceList] = useState(false);
  const [authenticated, setAuthenticated] = useState(pb.authStore.isValid);
  const [current, setCurrent] = useState(route);
  const routeSelection = useRef(current);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [spacesLoaded, setSpacesLoaded] = useState(false);
  const [space, setSpace] = useState<Space | null>(null);
  const selectedSpace = useRef("");
  const sourceCount = useSourceCount(space?.id);
  const [emptySpace, setEmptySpace] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    publication: Publication;
    pages: PageSummary[];
    page: PageDetail | null;
    selection: ReturnType<typeof route>;
  } | null>(null);
  const [error, setError] = useState("");
  const spacesCache = useRef<Space[] | null>(null);
  const spacesCheckedAt = useRef(0);
  const spaceReads = useRef(new ReconciledRead<Space[]>());
  const histories = useRef(new Map<string, Publication[]>());
  const historyRequests = useRef(new Map<string, Promise<Publication[]>>());
  const authority = useRef(0);
  const [accessEpoch, setAccessEpoch] = useState(0);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(current.query);
  const lastPublication = useRef<string | undefined>(undefined);
  const [outline, setOutline] = useState<
    { level: number; title: string; id: string }[]
  >([]);
  const [evidence, setEvidence] = useState<Citation | null>(null);
  const [original, setOriginal] = useState("");
  const [evidenceNavigation, setEvidenceNavigation] =
    useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const compactNavigation = useMediaQuery("(max-width: 1100px)");
  const dockEvidence = useMediaQuery("(min-width: 1280px)");
  const sidebar = useRef<HTMLElement>(null);
  const navigationToggle = useRef<HTMLButtonElement>(null);
  const navigationOpen = compactNavigation ? menu : !navCollapsed;
  const drawerDestination = useRef(false);

  useEffect(() => {
    if (!compactNavigation) setMenu(false);
  }, [compactNavigation]);

  useEffect(() => {
    if (!menu || !compactNavigation) return;
    const previous = document.activeElement as HTMLElement | null;
    drawerDestination.current = false;
    sidebar.current
      ?.querySelector<HTMLButtonElement>(".navigation-close")
      ?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (drawerDestination.current) {
          if (!reader.current?.contains(document.activeElement))
            reader.current?.focus({ preventScroll: true });
        } else if (previous?.isConnected && !previous.closest("[inert]"))
          previous.focus();
        else navigationToggle.current?.focus();
      });
    };
  }, [menu, compactNavigation]);

  const [evidenceTitle, setEvidenceTitle] = useState("");
  const [connected, setConnected] = useState(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  const refreshInFlight = useRef(false);
  const refreshQueued = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  const historyOffset = useRef(0);
  const [moreHistory, setMoreHistory] = useState(false);
  const reader = useRef<HTMLElement>(null);
  const citationClose = useRef<HTMLButtonElement>(null);
  const lastCitationFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const handler = () => {
      const next = route();
      const previous = routeSelection.current;
      if (
        next.slug !== previous.slug ||
        next.welcome !== previous.welcome ||
        next.directory !== previous.directory ||
        next.catalog !== previous.catalog ||
        next.publication !== previous.publication ||
        next.space !== previous.space ||
        next.collection !== previous.collection ||
        next.record !== previous.record
      ) {
        generation.current++;
      }
      if ((next.space || "") !== (previous.space || "")) {
        setSnapshot(null);
        setPublications([]);
        setSpace(null);
        setEmptySpace(false);
        setOriginal("");
        lastPublication.current = undefined;
      }
      routeSelection.current = next;
      setCurrent(next);
      if (
        next.collection !== previous.collection ||
        next.record !== previous.record
      )
        setEvidenceTitle("");
      setSearch(next.query);
      setEvidence(null);
      drawerDestination.current = true;
      setMenu(false);
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);

  useEffect(
    () =>
      pb.authStore.onChange(() => {
        const valid = pb.authStore.isValid;
        setAuthenticated(valid);
        if (!valid) {
          generation.current++;
          setSnapshot(null);
          setPublications([]);
          setSpaces([]);
          setSpacesLoaded(false);
          setSpace(null);
          selectedSpace.current = "";
          setEvidence(null);
          setOriginal("");
          lastPublication.current = undefined;
          setSearch("");
        }
      }, true),
    [],
  );

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const editing =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable);
      if (
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") ||
        (event.key === "/" &&
          !editing &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey)
      ) {
        if (document.querySelector('[aria-modal="true"]')) return;
        event.preventDefault();
        const welcomeSearch = document.querySelector<HTMLInputElement>(
          '.welcome-page input[type="search"], .catalog-page input[type="search"], .source-directory-search input[type="search"]',
        );
        if (welcomeSearch) {
          setMenu(false);
          welcomeSearch.focus();
          return;
        }
        setSpaceList(false);
        setMenu(window.matchMedia("(max-width: 1100px)").matches);
        setNavCollapsed(false);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>('.sidebar input[type="search"]')
            ?.focus(),
        );
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const readSpaces = async (refresh: boolean): Promise<Space[]> => {
    const identity = sessionGeneration;
    if (!mounted.current) throw new Error("Reader closed");
    if (
      !refresh &&
      !spaceReads.current.active &&
      spacesCache.current &&
      Date.now() - spacesCheckedAt.current < 60000
    )
      return spacesCache.current;
    return spaceReads.current.read(async () => {
      if (!mounted.current || identity !== sessionGeneration)
        throw new Error("Session changed");
      await api.refreshSession();
      if (!mounted.current || identity !== sessionGeneration)
        throw new Error("Session changed");
      const listed = await api.listSpaces();
      if (!mounted.current || identity !== sessionGeneration)
        throw new Error("Session changed");
      const removed =
        spacesCache.current?.filter(
          (old) => !listed.some((item) => item.id === old.id),
        ) || [];
      if (removed.length) {
        authority.current++;
        api.clearReaderCache();
        histories.current.clear();
        historyRequests.current.clear();
        setAccessEpoch(authority.current);
        if (removed.some((item) => item.id === selectedSpace.current)) {
          setSnapshot(null);
          setPublications([]);
          setSpace(null);
          setEmptySpace(false);
          setEvidence(null);
          setOriginal("");
          lastPublication.current = undefined;
          setBusy(false);
          setError(
            "This space is unavailable. Choose another space to continue.",
          );
        }
      }
      spacesCache.current = listed;
      spacesCheckedAt.current = Date.now();
      setSpaces(listed);
      setSpacesLoaded(true);
      return listed;
    }, refresh);
  };

  const readHistory = (
    spaceId: string,
    refresh: boolean,
  ): Promise<Publication[]> => {
    const pending = historyRequests.current.get(spaceId);
    if (pending)
      return refresh ? pending.then(() => readHistory(spaceId, true)) : pending;
    const previous = histories.current.get(spaceId);
    if (previous && !refresh) return Promise.resolve(previous);
    const access = authority.current;
    const request = (async () => {
      const latest = previous
        ? await api.latestPublication(spaceId)
        : undefined;
      const rows =
        previous && latest?.id === previous[0]?.id
          ? previous
          : await api.listPublications(spaceId);
      if (access !== authority.current)
        throw new Error("Reader access changed");
      histories.current.delete(spaceId);
      histories.current.set(spaceId, rows);
      if (histories.current.size > 8)
        histories.current.delete(histories.current.keys().next().value!);
      return rows;
    })().finally(() => {
      if (historyRequests.current.get(spaceId) === request)
        historyRequests.current.delete(spaceId);
    });
    historyRequests.current.set(spaceId, request);
    return request;
  };

  const load = useCallback(async (refresh = false) => {
    if (!pb.authStore.isValid) {
      pb.authStore.clear();
      return;
    }
    const own = ++generation.current;
    const identity = sessionGeneration;
    const current = routeSelection.current;
    let access = authority.current;
    const active = () =>
      mounted.current &&
      identity === sessionGeneration &&
      own === generation.current &&
      access === authority.current;
    setBusy(true);
    setError("");
    try {
      const unknownSpace =
        current.space !== undefined &&
        !spacesCache.current?.some((item) => item.id === current.space);
      const known = await readSpaces(refresh || unknownSpace);
      access = authority.current;
      if (!active()) return;
      const [resolvedPublication, recordSpace] = await Promise.all([
        current.publication
          ? api.getPublication(current.publication)
          : Promise.resolve(null),
        current.record && current.collection !== "pages"
          ? api.evidenceSpace(current.collection, current.record)
          : Promise.resolve(null),
      ]);
      let pinned = resolvedPublication;
      const requestedSpace =
        recordSpace ||
        pinned?.space ||
        (current.space !== undefined
          ? current.space
          : (await api.defaultSpace()).id);
      const chosen = selectSpace(known, requestedSpace);
      if (!active()) return;
      if (!chosen || (current.publication && !pinned)) {
        setSnapshot(null);
        setEvidence(null);
        setOriginal("");
        setSpace(null);
        lastPublication.current = undefined;
        throw new Error(
          !chosen
            ? "This space is unavailable. Choose another space to continue."
            : "This publication is unavailable. Choose Live to return to the latest pages.",
        );
      }
      if (!current.connect && current.space !== chosen.id) {
        historySpace(chosen.id);
      }
      const changedSpace = chosen.id !== selectedSpace.current;
      if (active()) {
        setSpaces(known);
        setSpace(chosen);
        if (changedSpace) {
          setSnapshot(null);
          setEvidence(null);
          setOriginal("");
          lastPublication.current = undefined;
        }
        selectedSpace.current = chosen.id;
      }
      if (pinned && pinned.space !== chosen.id) pinned = null;
      const history = [
        ...(await readHistory(chosen.id, refresh || changedSpace)),
      ];
      if (active()) {
        historyOffset.current = history.length;
        setMoreHistory(history.length === 50);
      }
      let publication = current.publication
        ? history.find((p) => p.id === current.publication)
        : history[0];
      if (current.publication && !publication && pinned) {
        publication = pinned;
        history.push(publication);
      }
      if (!publication) {
        if (current.publication)
          throw new Error(
            "This publication is unavailable. Choose Live to return to the latest pages.",
          );
        if (active()) {
          setPublications(history);
          setSnapshot(null);
          setEmptySpace(true);
        }
        return;
      }
      if (!active()) return;
      const [pages, explicitPage] = await Promise.all([
        api.listPages(publication.id),
        current.slug
          ? api.getPage(publication.id, current.slug)
          : Promise.resolve(null),
      ]);
      if (!active()) return;
      const slug =
        current.connect ||
        current.welcome ||
        current.directory ||
        current.catalog ||
        current.collection !== "pages" ||
        current.query
          ? undefined
          : current.slug || homePageSlug(publication, pages);
      const page = current.slug
        ? explicitPage
        : slug
          ? await api.getPage(publication.id, slug)
          : null;
      if (active()) {
        setPublications(history);
        setEmptySpace(false);
        lastPublication.current = publication.id;
        setSnapshot({ publication, pages, page, selection: current });
        setEvidence((previous) =>
          previous && page?.citations.some((c) => c.id === previous.id)
            ? previous
            : null,
        );
      }
    } catch (e) {
      if (active()) setError(message(e));
    } finally {
      if (own === generation.current) setBusy(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) {
      refreshQueued.current = true;
      try {
        await readSpaces(true);
      } catch (error) {
        if (mounted.current) setError(message(error));
      }
      return;
    }
    refreshInFlight.current = true;
    try {
      do {
        refreshQueued.current = false;
        await load(true);
      } while (
        refreshQueued.current &&
        mounted.current &&
        pb.authStore.isValid
      );
    } finally {
      refreshInFlight.current = false;
    }
  }, [load]);

  useEffect(() => {
    if (authenticated) void load();
  }, [
    authenticated,
    load,
    current.slug,
    current.welcome,
    current.directory,
    current.catalog,
    current.publication,
    current.space,
    current.collection,
    current.record,
  ]);

  useEffect(() => {
    if (!authenticated) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    api
      .watchPublications(() => {
        if (disposed) return;
        setConnected(navigator.onLine);
        void refresh();
      })
      .then((fn) => {
        if (disposed) fn();
        else {
          unsubscribe = fn;
          setConnected(navigator.onLine);
        }
      })
      .catch(() => {
        if (!disposed) setConnected(false);
      });
    const focus = () => void refresh();
    const offline = () => setConnected(false);
    const online = () => {
      setConnected(false);
      void refresh();
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    window.addEventListener("focus", focus);
    const interval = window.setInterval(focus, 60000);
    return () => {
      disposed = true;
      unsubscribe?.();
      setConnected(false);
      window.removeEventListener("focus", focus);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      clearInterval(interval);
    };
  }, [authenticated, refresh]);

  useEffect(() => {
    if (!(current.welcome && (current.topic || current.view))) {
      reader.current?.scrollTo?.(0, 0);
      window.scrollTo?.(0, 0);
    }
  }, [
    current.slug,
    current.welcome,
    current.directory,
    current.publication,
    current.collection,
    current.record,
    current.topic,
    current.view,
    current.catalog,
    current.catalogState.type,
    current.catalogState.custom,
    current.offset,
  ]);

  useEffect(() => {
    if (current.heading && snapshot)
      document
        .getElementById(current.heading)
        ?.scrollIntoView?.({ behavior: "smooth" });
  }, [current.heading, snapshot]);

  useEffect(() => {
    if (
      !current.slug ||
      !current.query.trim() ||
      current.heading ||
      snapshot?.selection.slug !== current.slug ||
      snapshot.selection.publication !== current.publication
    )
      return;
    const matchCount = (element: HTMLElement) =>
      new Set(
        highlightSearchText(element.textContent || "", current.query)
          .filter((part) => part.match)
          .map((part) => part.text.toLocaleLowerCase()),
      ).size;
    const blocks = Array.from(
      reader.current?.querySelectorAll<HTMLElement>(
        "article .markdown p, article .markdown li, article .markdown td, article .markdown th, article .markdown pre",
      ) || [],
    ).filter(matchCount);
    const target =
      blocks
        .filter(
          (block) =>
            !blocks.some((other) => other !== block && block.contains(other)),
        )
        .sort((a, b) => matchCount(b) - matchCount(a))[0] ||
      Array.from(
        reader.current?.querySelectorAll<HTMLElement>(
          "article .page-title, article .page-summary, article .markdown :is(h1,h2,h3,h4,h5,h6)",
        ) || [],
      ).find(matchCount);
    if (!target) return;
    const previousTabIndex = target.getAttribute("tabindex");
    target.classList.add("page-search-match");
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
    return () => {
      target.classList.remove("page-search-match");
      if (previousTabIndex === null) target.removeAttribute("tabindex");
      else target.setAttribute("tabindex", previousTabIndex);
    };
  }, [
    current.slug,
    current.query,
    current.heading,
    current.publication,
    current.space,
    snapshot?.selection.slug,
    snapshot?.selection.publication,
    snapshot?.page?.id,
  ]);

  useEffect(() => {
    if (!evidence) return;
    setOriginal("");
    let disposed = false;
    const access = authority.current;
    citationClose.current?.focus();
    const marker = Number(evidence.marker);
    const clickedClaim =
      lastCitationFocus.current?.isConnected &&
      reader.current?.contains(lastCitationFocus.current) &&
      lastCitationFocus.current?.getAttribute("data-citation") ===
        String(marker)
        ? lastCitationFocus.current.closest("p, li, td, blockquote")
        : null;
    const claim =
      clickedClaim ||
      reader.current
        ?.querySelector(`[data-citation="${marker}"]`)
        ?.closest("p, li, td, blockquote");
    claim?.classList.add("citation-claim-active");
    if (dockEvidence) claim?.scrollIntoView?.({ block: "nearest" });
    api
      .originalURL(evidence.source)
      .then((url) => {
        if (!disposed && access === authority.current) setOriginal(url);
      })
      .catch((e) => {
        if (!disposed) setError(message(e));
      });
    return () => {
      disposed = true;
      claim?.classList.remove("citation-claim-active");
    };
  }, [evidence, dockEvidence]);

  const closeEvidence = () => {
    setEvidence(null);
    setOriginal("");
    const previous = lastCitationFocus.current;
    const label = previous?.getAttribute("aria-label");
    requestAnimationFrame(() => {
      if (previous?.isConnected) previous.focus();
      else if (label)
        Array.from(document.querySelectorAll<HTMLElement>("button[aria-label]"))
          .find((node) => node.getAttribute("aria-label") === label)
          ?.focus();
    });
  };

  const navigatePublication = (id: string) => {
    location.hash = (
      current.catalog
        ? catalogHref(current.catalogState, id === "live" ? undefined : id)
        : current.collection !== "pages"
          ? evidenceHref(
              current.collection,
              current.record,
              current.query,
              id === "live" ? "" : id,
              current.offset,
            )
          : current.directory
            ? pagesHref(current, id === "live" ? undefined : id)
            : current.welcome && !current.query
              ? spaceLink(
                  `#/welcome?${new URLSearchParams({ ...(id !== "live" ? { publication: id } : {}), ...(current.topic ? { topic: current.topic } : {}), ...(current.view ? { view: current.view } : {}) })}`,
                )
              : current.query
                ? searchHref(
                    current.query,
                    id === "live" ? undefined : id,
                    current.slug,
                  )
                : pageHref(current.slug || "", id === "live" ? undefined : id)
    ).slice(1);
  };

  useEffect(() => {
    setOutline(
      Array.from(
        reader.current?.querySelectorAll<HTMLElement>(
          ".markdown h1,.markdown h2,.markdown h3,.markdown h4,.markdown h5,.markdown h6",
        ) || [],
      ).map((node) => ({
        level: Number(node.tagName.slice(1)),
        title: node.textContent || "",
        id: node.id,
      })),
    );
  }, [snapshot?.page?.id]);

  const resolveSlug = useCallback(
    (target: string) =>
      snapshot?.pages.find(
        (p) =>
          p.slug === target || p.title.toLowerCase() === target.toLowerCase(),
      )?.slug || target,
    [snapshot?.pages],
  );

  const openCitation = useCallback(
    (marker: number, trigger?: HTMLElement) => {
      const citation = snapshot?.page?.citations.find(
        (c) => Number(c.marker) === marker,
      );
      if (citation) {
        lastCitationFocus.current =
          trigger || (document.activeElement as HTMLElement);
        setEvidence({ ...citation });
      }
    },
    [snapshot?.page],
  );

  const recentPages = useMemo(
    () =>
      (snapshot?.pages || [])
        .filter((item): item is PageSummary & { publishedAt: string } =>
          Boolean(item.publishedAt),
        )
        .sort(
          (a, b) =>
            b.publishedAt.localeCompare(a.publishedAt) ||
            a.title.localeCompare(b.title),
        ),
    [snapshot?.pages],
  );

  const pinned = current.publication || undefined;
  if (!authenticated) return <Login />;

  const page = snapshot?.page;
  const matchingPublication = Boolean(snapshot);
  const pages = snapshot?.pages || [];
  const selection = snapshot?.selection;
  const sameView =
    !selection ||
    (selection.slug === current.slug &&
      selection.connect === current.connect &&
      selection.welcome === current.welcome &&
      selection.directory === current.directory &&
      selection.catalog === current.catalog &&
      selection.collection === current.collection &&
      selection.record === current.record &&
      selection.publication === current.publication);

  const view =
    selection &&
    !sameView &&
    !current.connect &&
    !selection.connect &&
    selection.collection === "pages" &&
    current.collection === "pages"
      ? selection
      : current;

  const displayedPinned = view.publication
    ? snapshot?.publication.id || view.publication
    : undefined;

  const searching =
    !view.connect &&
    !view.catalog &&
    !view.directory &&
    view.collection === "pages" &&
    Boolean(view.query.trim() && !view.slug);

  const topicGroups = groupWelcomePages(pages).filter(
    (group) => group.pages.length || group.definition,
  );
  const customCatalogs = navigationGroups(pages, "catalog");
  const builtInCatalogs = availableCatalogTypes(pages);

  const welcoming =
    !emptySpace &&
    !view.connect &&
    !view.catalog &&
    !view.directory &&
    view.collection === "pages" &&
    !searching &&
    !view.slug &&
    (view.welcome || (matchingPublication && !snapshot?.publication.home));

  const showEmptySpace =
    emptySpace &&
    !current.connect &&
    !current.publication &&
    current.collection === "pages" &&
    !current.directory;

  const currentSectionLabel = current.connect
    ? "Workspace"
    : current.collection === "pages"
      ? "Pages"
      : current.collection === "sources"
        ? "Sources"
        : "Passages";

  const currentTitleLabel = current.connect
    ? "Connect & MCP"
    : current.collection !== "pages"
      ? evidenceTitle ||
        (current.record ? "Record details" : "Browse evidence")
      : current.catalog
        ? "Catalog"
        : searching
          ? "Search"
          : view.directory
            ? "All pages"
            : welcoming
              ? "Overview"
              : page?.title || "Your knowledge";

  const showContextPanel =
    !view.connect &&
    !view.catalog &&
    !view.directory &&
    !welcoming &&
    !searching &&
    view.collection === "pages" &&
    !showEmptySpace &&
    Boolean(page);

  const versionSelect = current.collection === "pages" && !current.connect && (
    <label className="inline-flex items-center min-w-0 max-w-[210px]">
      <span className="sr-only">Version</span>
      <select
        aria-label="Version"
        className="pc-select min-h-[32px]! py-1! pl-2.5! pr-6! text-xs!"
        value={pinned || "live"}
        onChange={(e) => {
          if (e.target.value === "more") {
            const own = generation.current,
              access = authority.current;
            void api
              .listPublications(space?.id || "", historyOffset.current, 50)
              .then((rows) => {
                if (
                  own !== generation.current ||
                  access !== authority.current
                )
                  return;
                historyOffset.current += rows.length;
                setMoreHistory(rows.length === 50);
                setPublications((previous) =>
                  [
                    ...new Map(
                      [...previous, ...rows].map((p) => [p.id, p]),
                    ).values(),
                  ].sort((a, b) => b.sequence - a.sequence),
                );
              })
              .catch((e) => {
                if (
                  own === generation.current &&
                  access === authority.current
                )
                  setError(message(e));
              });
          } else navigatePublication(e.target.value);
        }}
      >
        <option value="live">Current version</option>
        {publications.map((p) => (
          <option key={p.id} value={p.id}>
            {versionDate(p.created)} · #{p.sequence}
          </option>
        ))}
        {moreHistory && (
          <option value="more">Load older publications…</option>
        )}
      </select>
    </label>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-2 border-b border-[var(--pc-border)]">
        <Brand href={pageHref("", displayedPinned)} />
        {compactNavigation && (
          <button
            type="button"
            className="navigation-close pc-btn pc-btn--ghost pc-btn--icon"
            aria-label="Close navigation"
            onClick={() => setMenu(false)}
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Active space switcher */}
      <div className="px-3 pt-3 pb-2">
        <button
          type="button"
          aria-expanded={spaceList}
          onClick={() => setSpaceList((v) => !v)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/70 hover:bg-[var(--pc-surface-subtle)] text-left text-sm font-medium text-[var(--pc-text)] cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Folder size={15} className="shrink-0 text-[var(--pc-accent)]" aria-hidden="true" />
            <h2 className="text-sm font-medium truncate m-0">
              {space?.name || "Space"}
            </h2>
          </span>
          <ChevronDown
            size={14}
            className={`shrink-0 text-[var(--pc-text-muted)] transition-transform ${spaceList ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Scrollable sidebar body */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-4">
        <SpacesNavigation
          spaceManagement={
            spacesLoaded && (
              <SpaceManager
                selected={space?.id}
                onChanged={async (destination) => {
                  await readSpaces(true);
                  if (destination)
                    location.hash = `#/?space=${encodeURIComponent(destination)}`;
                  else await refresh();
                }}
              />
            )
          }
          spaceList={spaceList}
          setSpaceList={setSpaceList}
          space={space?.id}
          spaces={spaces}
          onCreateSpace={async (name) => {
            const result = await api.createSpace(name);
            await readSpaces(true);
            return result.id;
          }}
          onSpaceChange={(id) => {
            setSpace(spaces.find((item) => item.id === id) || null);
            setMenu(false);
            location.hash = `#/?space=${encodeURIComponent(id)}`;
          }}
        />

        <div hidden={spaceList} className="space-y-4">
          {/* Global search input */}
          <label className="relative flex items-center">
            <Search
              size={14}
              className="absolute left-3 text-[var(--pc-text-muted)] pointer-events-none"
              aria-hidden="true"
            />
            <input
              aria-label={
                current.collection === "pages"
                  ? "Search pages"
                  : `Search ${current.collection}`
              }
              type="search"
              placeholder={
                current.collection === "pages"
                  ? "Search pages…"
                  : `Search ${current.collection}…`
              }
              value={search}
              maxLength={500}
              className="pc-input pl-8! pr-7! text-xs!"
              onChange={(e) => {
                const value = e.target.value;
                setSearch(value);
                const href =
                  current.collection !== "pages"
                    ? evidenceHref(
                        current.collection,
                        "",
                        value,
                        current.publication,
                      )
                    : value.trim()
                      ? searchHref(value, current.publication || undefined)
                      : pageHref("", current.publication || undefined);
                history.replaceState(null, "", href);
                const next = route();
                routeSelection.current = next;
                setCurrent(next);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  drawerDestination.current = true;
                  setMenu(false);
                  if (!compactNavigation) reader.current?.focus();
                }
              }}
            />
            <kbd className="hidden md:inline-flex items-center justify-center absolute right-2 px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] pointer-events-none">
              /
            </kbd>
          </label>

          {/* Primary workspace navigation */}
          <nav className="primary-navigation space-y-0.5" aria-label="Workspace">
            <a
              href={pageHref("", displayedPinned)}
              aria-current={
                view.collection === "pages" &&
                !view.connect &&
                !view.slug &&
                !view.catalog &&
                !view.directory &&
                !searching
                  ? "page"
                  : undefined
              }
              onClick={() => setMenu(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                view.collection === "pages" &&
                !view.connect &&
                !view.slug &&
                !view.catalog &&
                !view.directory &&
                !searching
                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
              }`}
            >
              <Home size={16} className="shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">
                <span>Overview</span>
              </span>
            </a>

            <a
              href={pagesHref({}, displayedPinned)}
              aria-current={view.directory ? "page" : undefined}
              onClick={() => setMenu(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                view.directory
                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
              }`}
            >
              <FileText size={16} className="shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">All pages</span>
              <small className="text-[11px] font-medium tabular-nums text-[var(--pc-text-muted)]">
                {pages.length}
              </small>
            </a>

            <a
              href={evidenceHref("sources", "", "", current.publication)}
              aria-current={current.collection === "sources" ? "page" : undefined}
              onClick={() => setMenu(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                current.collection === "sources"
                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
              }`}
            >
              <Database size={16} className="shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">Sources</span>
              {sourceCount !== null && (
                <small className="text-[11px] font-medium tabular-nums text-[var(--pc-text-muted)]">
                  {sourceCount}
                </small>
              )}
            </a>

            <a
              href="#/connect"
              aria-current={view.connect ? "page" : undefined}
              onClick={() => setMenu(false)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                view.connect
                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
              }`}
            >
              <Plug size={16} className="shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">Connect &amp; MCP</span>
            </a>
          </nav>

          {current.collection === "passages" && (
            <label className="block space-y-1.5 text-xs font-medium text-[var(--pc-text-muted)]">
              <span>Evidence</span>
              <select
                aria-label="Collection"
                className="pc-select text-xs!"
                value={current.collection}
                onChange={(e) => {
                  location.hash = evidenceHref(
                    e.target.value as "sources" | "passages",
                    "",
                    "",
                    current.publication,
                  );
                }}
              >
                <option value="sources">Sources</option>
                <option value="passages">Passages</option>
              </select>
            </label>
          )}

          {/* Evidence passage portal navigation */}
          <div
            ref={setEvidenceNavigation}
            className="evidence-navigation space-y-2"
            hidden={current.collection !== "passages"}
          />

          {/* Topics and Catalogs */}
          <div
            className="space-y-2 pt-2 border-t border-[var(--pc-border)]"
            hidden={current.collection !== "pages"}
          >
            {(builtInCatalogs.length ||
              customCatalogs.length ||
              topicGroups.length) > 0 && (
              <details
                className="group"
                key={current.catalog ? "catalog" : "pages"}
                open={current.catalog || Boolean(view.topic)}
              >
                <summary className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] cursor-pointer list-none select-none">
                  <span>Browse by topic or catalog</span>
                  <ChevronRight
                    size={13}
                    className="shrink-0 transition-transform group-open:rotate-90"
                    aria-hidden="true"
                  />
                </summary>

                <div className="mt-2 space-y-3">
                  {(builtInCatalogs.length > 0 ||
                    customCatalogs.length > 0) && (
                    <div className="space-y-1">
                      <h3 className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                        Catalogs
                      </h3>
                      <nav
                        className="catalog-navigation space-y-0.5"
                        aria-label="Catalog navigation"
                      >
                        {builtInCatalogs.map((type) => {
                          const active =
                            current.catalog &&
                            current.catalogState.custom === undefined &&
                            current.catalogState.type === type;
                          return (
                            <a
                              key={type}
                              href={catalogHref({ type }, displayedPinned)}
                              aria-current={active ? "page" : undefined}
                              onClick={() => setMenu(false)}
                              className={`block px-2.5 py-1.5 rounded-lg text-xs font-medium no-underline transition-colors truncate ${
                                active
                                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
                              }`}
                            >
                              {catalogLabels[type]}
                            </a>
                          );
                        })}
                        {customCatalogs.map((group) => {
                          const active =
                            current.catalog &&
                            current.catalogState.custom === group.id;
                          return (
                            <a
                              key={`custom-${group.id}`}
                              href={catalogHref(
                                { custom: group.id },
                                displayedPinned,
                              )}
                              aria-current={active ? "page" : undefined}
                              onClick={() => setMenu(false)}
                              className={`block px-2.5 py-1.5 rounded-lg text-xs font-medium no-underline transition-colors truncate ${
                                active
                                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
                              }`}
                            >
                              {group.title}
                            </a>
                          );
                        })}
                      </nav>
                    </div>
                  )}

                  {topicGroups.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                        Topics
                      </h3>
                      <nav className="topic-navigation space-y-0.5" aria-label="Topics">
                        {topicGroups.map((group) => {
                          const active =
                            view.directory && view.topic === group.id;
                          return (
                            <a
                              key={group.id}
                              href={pagesHref(
                                { topic: group.id },
                                displayedPinned,
                              )}
                              aria-current={active ? "page" : undefined}
                              onClick={() => setMenu(false)}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium no-underline transition-colors ${
                                active
                                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                                  : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
                              }`}
                            >
                              <span className="truncate">{group.title}</span>
                              <span className="text-[11px] tabular-nums opacity-75 shrink-0">
                                {group.pages.length}
                              </span>
                            </a>
                          );
                        })}
                      </nav>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        </div>
      </div>

      {/* Sidebar footer: status + Drop backups/domain + theme + logout */}
      <div className="p-3 border-t border-[var(--pc-border)] space-y-2.5">
        <div className="flex items-center gap-2 px-1 text-[11px] text-[var(--pc-text-muted)]">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              displayedPinned && current.collection === "pages"
                ? "bg-[var(--pc-warn)]"
                : connected
                  ? "bg-[var(--pc-accent)]"
                  : "bg-[var(--pc-border-strong)]"
            }`}
          />
          <span className="truncate">
            {displayedPinned && current.collection === "pages"
              ? "Historical publication"
              : connected
                ? "Live · updates automatically"
                : "Checking for updates"}
          </span>
        </div>

        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            {import.meta.env.VITE_DROP_WORKSPACE === "1" && (
              <WorkspaceBackupMenu />
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle color theme"
              title="Toggle color theme"
              onClick={() => setScheme(scheme === "light" ? "dark" : "light")}
            >
              {scheme === "light" ? <Moon size={15} /> : <Sun size={15} />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => api.logout()}
            >
              <LogOut size={15} />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-[var(--pc-bg)] text-[var(--pc-text)]">
      <a
        className="skip-link"
        inert={
          (compactNavigation && menu) || Boolean(evidence && !dockEvidence)
        }
        href="#reader"
        onClick={(e) => {
          e.preventDefault();
          reader.current?.focus();
        }}
      >
        Skip to page
      </a>

      {/* Desktop sticky sidebar */}
      {!compactNavigation && (
        <aside
          ref={sidebar}
          id="reader-navigation"
          aria-label="Page navigation"
          hidden={navCollapsed}
          inert={Boolean(evidence && !dockEvidence) || navCollapsed}
          className="sidebar shrink-0 w-[260px] border-r border-[var(--pc-border)] bg-[var(--pc-surface)] sticky top-0 h-dvh"
        >
          {sidebarContent}
        </aside>
      )}

      {/* Mobile & split slide-over drawer with real background scroll lock */}
      {compactNavigation && menu && (
        <div
          className="fixed inset-0 z-50 flex"
          data-pc-scroll-lock="true"
        >
          <div
            className="navigation-backdrop fixed inset-0 bg-black/45 backdrop-blur-[1px]"
            onClick={() => setMenu(false)}
            aria-hidden="true"
          />
          <aside
            ref={sidebar}
            id="reader-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Page navigation"
            className="sidebar relative z-10 w-[min(290px,86vw)] max-w-full bg-[var(--pc-surface)] h-full shadow-2xl"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setMenu(false);
              }
              trapFocus(event);
            }}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div
        className="flex-1 min-w-0 flex flex-col"
        inert={
          (compactNavigation && menu) || Boolean(evidence && !dockEvidence)
        }
      >
        {/* Sticky top bar */}
        {compactNavigation ? (
          <header className="topbar sticky top-0 z-30 flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[var(--pc-border)] bg-[var(--pc-surface)]">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                ref={navigationToggle}
                type="button"
                className="pc-btn pc-btn--ghost pc-btn--icon"
                aria-label={navigationOpen ? "Close navigation" : "Open navigation"}
                aria-controls="reader-navigation"
                aria-expanded={navigationOpen}
                onClick={() => {
                  setSpaceList(false);
                  setMenu(!menu);
                }}
              >
                <Menu size={18} />
              </button>
              <button
                type="button"
                className="pc-btn pc-btn--ghost pc-btn--icon"
                aria-label="Back to spaces"
                title="Back to spaces"
                onClick={() => {
                  setSpaceList(true);
                  setMenu(true);
                }}
              >
                <Layers size={15} aria-hidden="true" />
              </button>
              <span className="breadcrumb text-sm font-semibold tracking-tight truncate">
                {currentTitleLabel}
              </span>
            </div>
            {current.collection === "pages" &&
              !current.connect &&
              publications.length > 0 && (
                <div className="shrink-0 max-w-[168px]">{versionSelect}</div>
              )}
          </header>
        ) : (
          <header className="topbar sticky top-0 z-20 flex items-center justify-between gap-3 px-6 py-3 border-b border-[var(--pc-border)] bg-[var(--pc-surface)]/95 backdrop-blur-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                ref={navigationToggle}
                type="button"
                className="pc-btn pc-btn--ghost pc-btn--icon"
                aria-label={navigationOpen ? "Close navigation" : "Open navigation"}
                aria-controls="reader-navigation"
                aria-expanded={navigationOpen}
                title={navCollapsed ? "Show sidebar" : "Hide sidebar"}
                onClick={() => setNavCollapsed((v) => !v)}
              >
                <PanelLeft size={16} />
              </button>
              <nav
                aria-label="Breadcrumb"
                className="breadcrumb flex items-center gap-1.5 text-sm text-[var(--pc-text-muted)] min-w-0"
              >
                <button
                  type="button"
                  aria-label="Back to spaces"
                  title="Back to spaces"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] bg-transparent border-0 p-0 cursor-pointer shrink-0"
                  onClick={() => {
                    setNavCollapsed(false);
                    setSpaceList(true);
                  }}
                >
                  <Layers size={13} aria-hidden="true" />
                  <span>{space?.name || "Space"}</span>
                </button>
                <span className="opacity-45" aria-hidden="true">/</span>
                <span className="shrink-0">{currentSectionLabel}</span>
                <span className="opacity-45" aria-hidden="true">/</span>
                <strong className="font-semibold text-[var(--pc-text)] truncate">
                  {currentTitleLabel}
                </strong>
              </nav>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {versionSelect}
            </div>
          </header>
        )}

        {/* Status banners */}
        {error && (
          <div
            className="px-4 sm:px-6 py-2.5 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] border-b border-[var(--pc-border)] flex items-center justify-between gap-3 text-sm"
            role="alert"
          >
            <span className="min-w-0">{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              Retry
            </Button>
          </div>
        )}
        {busy && snapshot && (
          <div
            className="refresh-status px-4 sm:px-6 py-1.5 bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] border-b border-[var(--pc-border)] text-xs"
            role="status"
          >
            {!sameView ? "Opening page…" : "Checking for updates…"}
          </div>
        )}
        {displayedPinned && view.collection === "pages" && !view.connect && (
          <div className="px-4 sm:px-6 py-2.5 bg-[var(--pc-warn-soft)] text-[var(--pc-warn)] border-b border-[var(--pc-border)] flex items-center justify-between gap-3 flex-wrap text-xs sm:text-sm">
            <span>
              Viewing a fixed version from{" "}
              <strong>{versionDate(snapshot?.publication.created)}</strong>.
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigatePublication("live")}
            >
              Return to current version
            </Button>
          </div>
        )}

        {/* Main reading + context + docked evidence layout */}
        <div className="flex-1 flex min-w-0">
          <div className="flex-1 min-w-0 flex justify-center">
            <div
              className={`w-full flex gap-8 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 min-w-0 ${
                view.catalog || view.directory || current.collection === "sources"
                  ? "max-w-6xl"
                  : welcoming
                    ? "max-w-5xl"
                    : "max-w-5xl"
              }`}
            >
              <main
                id="reader"
                ref={reader}
                className="flex-1 min-w-0 outline-none"
                tabIndex={-1}
                aria-busy={busy}
              >
                {view.connect && <ConnectView />}

                {showEmptySpace && (
                  <section className="pc-card p-8 sm:p-10 text-center max-w-xl mx-auto my-8 space-y-3">
                    <div className="w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center mx-auto">
                      <BookOpen size={20} />
                    </div>
                    <h1 className="text-xl font-semibold tracking-tight m-0">
                      This space has no published pages
                    </h1>
                    <p className="text-sm text-[var(--pc-text-muted)] m-0">
                      Pages appear here when your agent publishes knowledge in
                      this space.
                    </p>
                  </section>
                )}

                {view.collection !== "pages" &&
                  space &&
                  !(view.collection === "sources" && !view.record) && (
                    <EvidenceBrowser
                      key={`evidence-${accessEpoch}-${space.id}`}
                      space={space.id}
                      collection={view.collection}
                      id={view.record}
                      passage={view.passage}
                      sourceOrder={view.sourceOrder}
                      sourceFilter={sourceFilter(view.filter)}
                      term={view.query}
                      publication={view.publication}
                      offset={view.offset}
                      navigation={evidenceNavigation}
                      onTitleChange={setEvidenceTitle}
                    />
                  )}

                {space &&
                  view.collection === "sources" &&
                  !view.record &&
                  !view.query.trim() && (
                    <SourceDirectory
                      key={`sources-${accessEpoch}-${space.id}`}
                      space={space.id}
                      count={sourceCount}
                      offset={view.offset}
                      order={view.sourceOrder}
                      filter={sourceFilter(view.filter)}
                      publication={view.publication}
                    />
                  )}

                {space && (
                  <SourceSearch
                    key={`source-search-${accessEpoch}-${space.id}`}
                    space={space.id}
                    query={view.query}
                    visible={
                      view.collection === "sources" &&
                      !view.record &&
                      Boolean(view.query.trim())
                    }
                    epoch={accessEpoch}
                  />
                )}

                <SearchResults
                  key={`search-${accessEpoch}-${space?.id || "none"}`}
                  publication={
                    snapshot?.publication.id || lastPublication.current
                  }
                  query={
                    view.collection === "pages" && !view.catalog
                      ? view.query
                      : ""
                  }
                  visible={searching && matchingPublication}
                  epoch={accessEpoch}
                />

                {view.catalog &&
                  !showEmptySpace &&
                  matchingPublication &&
                  (!busy || snapshot) && (
                    <Catalog
                      key={`${accessEpoch}:${space?.id}:${snapshot?.publication.id}`}
                      space={space?.id}
                      snapshotId={snapshot?.publication.id}
                      pages={pages}
                      state={view.catalogState}
                      publication={displayedPinned}
                      onNavigate={(href) => {
                        history.replaceState(null, "", href);
                        const next = route();
                        routeSelection.current = next;
                        setCurrent(next);
                        setSearch(next.query);
                      }}
                    />
                  )}

                {view.directory && space && (
                  <PagesDirectory
                    pages={pages}
                    publication={displayedPinned}
                    state={view}
                    onNavigate={(href) => {
                      history.replaceState(null, "", href);
                      const next = route();
                      routeSelection.current = next;
                      setCurrent(next);
                    }}
                  />
                )}

                {welcoming && matchingPublication && (!busy || snapshot) && (
                  <WelcomePage
                    key={displayedPinned || "live"}
                    pages={pages}
                    recentPages={recentPages}
                    publication={snapshot?.publication || null}
                    pinned={displayedPinned}
                    onTopicChange={(topic) => {
                      location.hash = pagesHref({ topic }, displayedPinned);
                    }}
                    onBrowsePages={() => {
                      location.hash = pagesHref({}, displayedPinned);
                    }}
                    onSearch={(query) => {
                      location.hash = searchHref(query, displayedPinned);
                    }}
                  />
                )}

                {view.collection === "pages" &&
                  !view.connect &&
                  !view.catalog &&
                  !view.directory &&
                  !searching &&
                  !welcoming &&
                  !showEmptySpace &&
                  (page ? (
                    <article className="max-w-[74ch] space-y-5">
                      {view.query && view.slug && (
                        <a
                          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--pc-accent)] hover:underline no-underline"
                          href={searchHref(view.query, displayedPinned)}
                        >
                          ← Back to search results
                        </a>
                      )}

                      <header className="space-y-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="pc-chip pc-chip--accent uppercase tracking-wider">
                            {page.kind || "PAGE"}
                          </span>
                          <span className="pc-chip pc-chip--neutral">
                            {displayedPinned
                              ? "Fixed version"
                              : "Current version"}
                          </span>
                        </div>

                        <h1 className="page-title text-2xl sm:text-3xl font-semibold tracking-tight leading-tight m-0">
                          {page.title}
                        </h1>

                        <PageActions
                          key={`${space?.id}:${page.id}:${snapshot?.publication.id}`}
                          slug={page.slug}
                          publication={snapshot!.publication}
                        />

                        {page.summary && (
                          <p className="page-summary text-base text-[var(--pc-text-muted)] leading-relaxed m-0">
                            {page.summary}
                          </p>
                        )}
                      </header>

                      <PropertiesPanel
                        key={page.id}
                        page={page}
                        pages={pages}
                        publication={displayedPinned}
                        onCitation={openCitation}
                      />

                      <hr className="border-0 border-t border-[var(--pc-border)] my-5" />

                      <div className="markdown">
                        <Markdown
                          body={page.body}
                          publication={displayedPinned}
                          resolveSlug={resolveSlug}
                          onCitation={openCitation}
                        />
                      </div>

                      {page.citations.length > 0 && (
                        <section className="pt-6 mt-8 border-t border-[var(--pc-border)] space-y-3">
                          <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                            Sources ({page.citations.length})
                          </h2>
                          <div className="space-y-2">
                            {page.citations.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={(event) => {
                                  lastCitationFocus.current =
                                    event.currentTarget;
                                  setEvidence({ ...c });
                                }}
                                aria-label={`Citation ${c.marker}: ${c.source.title}`}
                                className="w-full pc-card px-3.5 py-2.5 flex items-center gap-3 text-left cursor-pointer hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/50 transition-colors"
                              >
                                <span className="w-6 h-6 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-xs font-semibold grid place-items-center shrink-0 tabular-nums">
                                  {c.marker}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                                    {c.source.title}
                                  </strong>
                                  <small className="block text-xs text-[var(--pc-text-muted)] truncate">
                                    {c.passage.locator ||
                                      `Passage ${c.passage.ordinal}`}
                                    {isAgentText(c.passage) &&
                                      ` · ${AGENT_TEXT_LABEL}`}
                                  </small>
                                </span>
                                <ArrowUpRight
                                  size={15}
                                  className="shrink-0 text-[var(--pc-text-muted)]"
                                  aria-hidden="true"
                                />
                              </button>
                            ))}
                          </div>
                        </section>
                      )}

                      <footer className="pt-6 border-t border-[var(--pc-border)] text-xs text-[var(--pc-text-muted)]">
                        Published knowledge, connected to its evidence.
                      </footer>
                    </article>
                  ) : (
                    <section className="pc-card p-8 sm:p-10 text-center max-w-xl mx-auto my-8 space-y-3">
                      <div className="w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center mx-auto">
                        <FileText size={20} />
                      </div>
                      <h1 className="text-xl font-semibold tracking-tight m-0">
                        {busy
                          ? "Opening PocketContext Atlas…"
                          : view.slug
                            ? "Page unavailable"
                            : "A home for your knowledge"}
                      </h1>
                      <p className="text-sm text-[var(--pc-text-muted)] m-0">
                        {view.slug
                          ? "This page is not available in the selected publication. Choose a page from the sidebar."
                          : "Published pages will appear here as your workspace grows."}
                      </p>
                    </section>
                  ))}
              </main>

              {/* Right Context Panel (Outline, Backlinks, Related pages) */}
              {showContextPanel && (
                <aside
                  className="hidden xl:block w-[228px] shrink-0"
                  aria-label="Page context"
                >
                  <div className="sticky top-20 space-y-6 text-xs">
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)]">
                        On this page
                      </div>
                      {outline.length ? (
                        <div className="space-y-1 border-l border-[var(--pc-border)] pl-3">
                          {outline.map((item, i) => (
                            <button
                              type="button"
                              key={i}
                              onClick={() =>
                                document
                                  .getElementById(item.id)
                                  ?.scrollIntoView({ behavior: "smooth" })
                              }
                              className={`block w-full text-left bg-transparent border-0 py-1 cursor-pointer text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] transition-colors truncate ${
                                item.level >= 3 ? "pl-3" : ""
                              }`}
                            >
                              {item.title.replace(/[*_`]/g, "")}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[var(--pc-text-muted)] m-0">
                          No section headings
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)]">
                        <span>Backlinks</span>
                        <span className="tabular-nums">
                          {page?.backlinks.length || 0}
                        </span>
                      </div>
                      {page?.backlinks.length ? (
                        <div className="space-y-1">
                          {page.backlinks.map((p) => (
                            <a
                              key={p.id}
                              href={pageHref(p.slug, displayedPinned)}
                              className="flex items-center gap-1.5 py-1 text-[var(--pc-text-muted)] hover:text-[var(--pc-accent)] no-underline transition-colors"
                            >
                              <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
                              <span className="truncate">{p.title}</span>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[var(--pc-text-muted)] m-0">
                          Connections to this page will appear here.
                        </p>
                      )}
                    </div>

                    {Boolean(page?.links.length) && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)]">
                          Related pages
                        </div>
                        <div className="space-y-1">
                          {page?.links.map((p) => (
                            <a
                              key={p.id}
                              href={pageHref(p.slug, displayedPinned)}
                              className="flex items-center gap-1.5 py-1 text-[var(--pc-text-muted)] hover:text-[var(--pc-accent)] no-underline transition-colors"
                            >
                              <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
                              <span className="truncate">{p.title}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] p-3 text-[11px] text-[var(--pc-text-muted)] space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[var(--pc-accent)] font-medium">
                        <Sparkles size={12} aria-hidden="true" />
                        <span>Evidence-linked</span>
                      </div>
                      <p className="m-0 leading-relaxed">
                        Every page is part of a bigger picture. Follow the
                        links. Explore the evidence.
                      </p>
                    </div>
                  </div>
                </aside>
              )}
            </div>
          </div>

          {/* Docked Citation Evidence Panel on wide desktop */}
          {evidence && dockEvidence && (
            <aside
              role="region"
              aria-labelledby="evidence-title"
              className="evidence-panel w-[380px] shrink-0 border-l border-[var(--pc-border)] bg-[var(--pc-surface)] sticky top-0 h-dvh flex flex-col"
              onKeyDown={(e) => {
                if (e.key === "Escape") closeEvidence();
              }}
            >
              <EvidenceInspectorContent
                evidence={evidence}
                original={original}
                citationClose={citationClose}
                closeEvidence={closeEvidence}
                mounted={mounted}
                authority={authority}
                setError={setError}
              />
            </aside>
          )}
        </div>
      </div>

      {/* Modal Citation Evidence Drawer on narrower viewports (with scroll lock) */}
      {evidence && !dockEvidence && (
        <div
          data-pc-scroll-lock="true"
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
          onClick={closeEvidence}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="evidence-title"
            className="evidence-panel relative z-10 w-[min(440px,100vw)] h-full bg-[var(--pc-surface)] shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeEvidence();
              if (e.key === "Tab") trapFocus(e);
            }}
          >
            <EvidenceInspectorContent
              evidence={evidence}
              original={original}
              citationClose={citationClose}
              closeEvidence={closeEvidence}
              mounted={mounted}
              authority={authority}
              setError={setError}
            />
          </section>
        </div>
      )}
    </div>
  );
}

function EvidenceInspectorContent({
  evidence,
  original,
  citationClose,
  closeEvidence,
  mounted,
  authority,
  setError,
}: {
  evidence: Citation;
  original: string;
  citationClose: React.RefObject<HTMLButtonElement | null>;
  closeEvidence: () => void;
  mounted: React.MutableRefObject<boolean>;
  authority: React.MutableRefObject<number>;
  setError: (msg: string) => void;
}) {
  return (
    <>
      <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--pc-border)] shrink-0">
        <span className="pc-chip pc-chip--accent uppercase tracking-wider truncate">
          Source evidence · {evidence.marker}
        </span>
        <button
          ref={citationClose}
          type="button"
          className="pc-btn pc-btn--ghost pc-btn--icon"
          aria-label="Close evidence"
          onClick={closeEvidence}
        >
          <X size={16} />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="space-y-1">
          <h2 id="evidence-title" className="text-base font-semibold m-0">
            {evidence.source.title}
          </h2>
          <p className="text-xs text-[var(--pc-text-muted)] m-0">
            {evidence.passage.locator || `Passage ${evidence.passage.ordinal}`}
          </p>
        </div>

        <EvidenceExcerpt
          body={evidence.passage.body}
          source={evidence.source}
          kind={evidence.passage.kind}
        />

        <div className="flex items-center gap-2 flex-wrap text-xs font-medium">
          <a
            href={evidenceHref("passages", evidence.passage.id)}
            className="text-[var(--pc-accent)] hover:underline"
          >
            Open passage
          </a>
          <span className="text-[var(--pc-text-muted)]">·</span>
          <a
            href={sourcePassageHref(evidence.source.id, evidence.passage.id)}
            className="text-[var(--pc-accent)] hover:underline"
          >
            View in source
          </a>
        </div>

        {evidence.note && (
          <p className="text-sm text-[var(--pc-text-muted)] rounded-lg bg-[var(--pc-surface-subtle)] p-3 m-0">
            {evidence.note}
          </p>
        )}

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs border-t border-[var(--pc-border)] pt-3 m-0">
          <dt className="text-[var(--pc-text-muted)]">Original</dt>
          <dd className="m-0 font-medium break-all">
            {evidence.source.original_name}
          </dd>
          {evidence.source.source_date && (
            <>
              <dt className="text-[var(--pc-text-muted)]">Source date</dt>
              <dd className="m-0">{evidence.source.source_date}</dd>
            </>
          )}
        </dl>

        {original && (
          <a
            className="pc-btn pc-btn--primary w-full"
            href={original}
            onClick={(event) => {
              event.preventDefault();
              const initiatingToken = pb.authStore.token;
              const initiatingRoute = location.hash;
              const initiatingAccess = authority.current;
              const popup = window.open("about:blank", "_blank");
              if (popup) popup.opener = null;
              void api
                .originalURL(evidence.source)
                .then((url) => {
                  if (
                    !mounted.current ||
                    initiatingAccess !== authority.current ||
                    !pb.authStore.isValid ||
                    pb.authStore.token !== initiatingToken ||
                    location.hash !== initiatingRoute
                  ) {
                    popup?.close();
                    return;
                  }
                  if (popup) popup.location.replace(url);
                  else window.location.assign(url);
                })
                .catch((error) => {
                  popup?.close();
                  setError(message(error));
                });
            }}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open original
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}

        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          This passage is preserved from an immutable source.
        </p>
      </div>
    </>
  );
}
