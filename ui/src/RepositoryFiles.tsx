import { ExternalLink, X } from "lucide-react";
import {
  catalogHref,
  catalogLabels,
  catalogTypes,
  type CatalogState,
} from "./Catalog";
import { pageHref } from "./Markdown";
import { ids } from "./ownership";
import { PropertyDisplay, propertyText } from "./Properties";
import type { PageSummary } from "./types";
import { Button } from "./components/ui/primitives";

const value = (page: PageSummary, key: string) =>
  typeof page.properties?.[key] === "string"
    ? (page.properties[key] as string)
    : "";

export function githubFileHref(destination: PageSummary): string | undefined {
  const repo = value(destination, "github_repository"),
    branch = value(destination, "github_branch"),
    path = value(destination, "github_path");
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
    !branch ||
    !path ||
    [repo, branch, path].some(
      (part) =>
        /[\\\x00-\x1f\x7f]/.test(part) ||
        part
          .split("/")
          .some((segment) => !segment || segment === "." || segment === ".."),
    )
  )
    return undefined;
  return `https://github.com/${repo}/blob/${encodeURIComponent(branch)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function documentDestinations(
  document: PageSummary,
  pages: PageSummary[],
) {
  return pages
    .filter(
      (page) =>
        page.properties?.catalog_type === "repository_destination" &&
        ids(page, "documents").includes(document.page),
    )
    .map((destination) => {
      const observation = pages
        .filter(
          (page) =>
            page.properties?.catalog_type === "repository_sync" &&
            ids(page, "destinations").includes(destination.page),
        )
        .sort(
          (a, b) =>
            Date.parse(value(b, "checked_at")) -
              Date.parse(value(a, "checked_at")) || b.id.localeCompare(a.id),
        )[0];
      const sourceChanged = Boolean(
        observation &&
        value(observation, "synced_document_revision") !== document.id,
      );
      const destinationChanged = Boolean(
        observation &&
        value(observation, "synced_destination_revision") !== destination.id,
      );
      const recorded = observation
        ? value(observation, "sync_status")
        : "unknown";
      return {
        destination,
        observation,
        sourceChanged,
        destinationChanged,
        status: destinationChanged
          ? "unknown"
          : sourceChanged && recorded === "current"
            ? "behind"
            : recorded || "unknown",
      };
    })
    .sort(
      (a, b) =>
        value(a.destination, "github_repository").localeCompare(
          value(b.destination, "github_repository"),
        ) ||
        value(a.destination, "github_path").localeCompare(
          value(b.destination, "github_path"),
        ),
    );
}

function syncChipClass(status: string): string {
  if (status === "current") return "pc-chip pc-chip--published";
  if (status === "behind" || status === "pending") return "pc-chip pc-chip--warn";
  if (status === "diverged") return "pc-chip pc-chip--danger";
  return "pc-chip pc-chip--neutral";
}

export default function RepositoryFiles({
  pages,
  state,
  publication,
  onNavigate,
}: {
  pages: PageSummary[];
  state: CatalogState;
  publication?: string;
  onNavigate?: (href: string) => void;
}) {
  const update = (patch: Partial<CatalogState>) => {
    const href = catalogHref({ ...state, offset: 0, ...patch }, publication);
    if (onNavigate) onNavigate(href);
    else location.hash = href;
  };
  const terms = state.query
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const matchesDestination = (
    item: ReturnType<typeof documentDestinations>[number],
  ) =>
    (!state.repository ||
      value(item.destination, "github_repository") === state.repository) &&
    (!state.syncStatus || item.status === state.syncStatus);
  const matches = pages
    .filter((page) => page.properties?.catalog_type === "repository_document")
    .map((document) => ({
      document,
      destinations: documentDestinations(document, pages),
    }))
    .filter(({ document, destinations }) => {
      const searchable = [
        document.title,
        document.summary,
        ...Object.values(document.properties || {}).map(propertyText),
        ...destinations.flatMap(({ destination }) => [
          destination.title,
          ...Object.values(destination.properties || {}).map(propertyText),
        ]),
      ]
        .join(" ")
        .toLocaleLowerCase();
      return (
        terms.every((term) => searchable.includes(term)) &&
        (!state.documentType ||
          value(document, "document_type") === state.documentType) &&
        (!state.lifecycle ||
          value(document, "lifecycle_status") === state.lifecycle) &&
        (!state.missingOwner || !ids(document, "accountable_owners").length) &&
        ((!state.repository && !state.syncStatus) ||
          destinations.some(matchesDestination) ||
          (!destinations.length &&
            !state.repository &&
            state.syncStatus === "unknown"))
      );
    })
    .sort(
      (a, b) =>
        (a.document.title.localeCompare(b.document.title) ||
          a.document.slug.localeCompare(b.document.slug)) *
        (state.sort === "-title" ? -1 : 1),
    );
  const rows = matches.slice(state.offset, state.offset + 50);
  const choices = (key: string, type: string, selected?: string) =>
    [
      ...new Set(
        [
          selected || "",
          ...pages
            .filter((page) => page.properties?.catalog_type === type)
            .map((page) => value(page, key)),
        ].filter(Boolean),
      ),
    ].sort();

  return (
    <section
      className="catalog-page space-y-5"
      aria-label="Repository files catalog"
    >
      <header className="space-y-1.5">
        <span className="pc-chip pc-chip--accent uppercase tracking-wider">
          Published catalog
        </span>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight m-0">
          Repository files
        </h1>
        <p className="text-sm sm:text-base text-[var(--pc-text-muted)] m-0">
          Authoritative documents and their GitHub copies. Status reflects the
          last recorded check in this publication; GitHub is not checked live.
        </p>
      </header>

      <nav className="pc-tabs-list" aria-label="Catalogs">
        {catalogTypes.map((type) => (
          <a
            key={type}
            href={catalogHref({ type }, publication)}
            aria-current={type === state.type ? "page" : undefined}
            className="pc-tabs-tab"
          >
            {catalogLabels[type]}
          </a>
        ))}
      </nav>

      <div className="pc-card p-4 flex flex-wrap items-end gap-3">
        <label className="flex-1 min-w-[180px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Search catalog</span>
          <input
            type="search"
            className="pc-input"
            value={state.query}
            onChange={(event) => update({ query: event.target.value })}
          />
        </label>
        <label className="min-w-[150px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Repository</span>
          <select
            className="pc-select"
            aria-label="Repository"
            value={state.repository || ""}
            onChange={(event) => update({ repository: event.target.value })}
          >
            <option value="">All repositories</option>
            {choices(
              "github_repository",
              "repository_destination",
              state.repository,
            ).map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="min-w-[140px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Document type</span>
          <select
            className="pc-select"
            aria-label="Document type"
            value={state.documentType || ""}
            onChange={(event) => update({ documentType: event.target.value })}
          >
            <option value="">All document types</option>
            {choices(
              "document_type",
              "repository_document",
              state.documentType,
            ).map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="min-w-[130px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Sync status</span>
          <select
            className="pc-select"
            aria-label="Sync status"
            value={state.syncStatus || ""}
            onChange={(event) => update({ syncStatus: event.target.value })}
          >
            <option value="">All statuses</option>
            {["current", "behind", "diverged", "pending", "unknown"].map(
              (item) => (
                <option key={item}>{item}</option>
              ),
            )}
          </select>
        </label>
        <label className="min-w-[130px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Lifecycle</span>
          <select
            className="pc-select"
            aria-label="Lifecycle"
            value={state.lifecycle}
            onChange={(event) => update({ lifecycle: event.target.value })}
          >
            <option value="">All lifecycles</option>
            {choices(
              "lifecycle_status",
              "repository_document",
              state.lifecycle,
            ).map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="min-w-[120px] space-y-1 text-xs font-medium text-[var(--pc-text-muted)]">
          <span>Sort</span>
          <select
            className="pc-select"
            aria-label="Sort"
            value={state.sort}
            onChange={(event) => update({ sort: event.target.value })}
          >
            <option value="title">Name ↑</option>
            <option value="-title">Name ↓</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--pc-text)] py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={state.missingOwner}
            onChange={(event) => update({ missingOwner: event.target.checked })}
          />
          <span>Missing owner</span>
        </label>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            update({
              query: "",
              repository: "",
              documentType: "",
              syncStatus: "",
              lifecycle: "",
              missingOwner: false,
            })
          }
        >
          <X size={13} aria-hidden="true" />
          Clear filters
        </Button>
      </div>

      <p
        role="status"
        className="text-xs font-medium text-[var(--pc-text-muted)] m-0 tabular-nums"
      >
        {matches.length} {matches.length === 1 ? "document" : "documents"}
        {rows.length
          ? ` · ${state.offset + 1}–${Math.min(state.offset + 50, matches.length)}`
          : ""}
      </p>

      {!matches.length && (
        <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
          No matching repository files. Publish a repository document and its
          destinations to add them here.
        </p>
      )}

      {matches.length > 0 && !rows.length && (
        <p className="pc-card p-6 text-center text-sm text-[var(--pc-text-muted)] m-0">
          No documents at this offset.{" "}
          <a
            href={catalogHref({ ...state, offset: 0 }, publication)}
            className="text-[var(--pc-accent)] font-medium hover:underline"
          >
            Return to first page
          </a>
        </p>
      )}

      <div className="space-y-4">
        {rows.map(({ document, destinations }) => (
          <article className="pc-card p-4 sm:p-5 space-y-3" key={document.page}>
            <div className="space-y-1">
              <h2 className="text-base font-semibold m-0">
                <a
                  href={pageHref(document.slug, publication)}
                  className="text-[var(--pc-text)] hover:text-[var(--pc-accent)] hover:underline no-underline"
                >
                  {document.title}
                </a>
              </h2>
              <p className="text-xs text-[var(--pc-text-muted)] m-0">
                {propertyText(document.properties?.document_type)} ·{" "}
                {propertyText(document.properties?.output_mode)} ·{" "}
                {propertyText(document.properties?.lifecycle_status)}
              </p>
              <div className="text-xs text-[var(--pc-text-muted)]">
                Owner:{" "}
                <PropertyDisplay
                  name="accountable_owners"
                  value={document.properties?.accountable_owners}
                  pages={pages}
                  publication={publication}
                />
              </div>
            </div>

            {!destinations.length && (
              <p className="text-xs text-[var(--pc-text-muted)] m-0">
                No GitHub destinations recorded.
              </p>
            )}

            {destinations.length > 0 && (
              <ul className="space-y-2 list-none p-0 m-0 pt-2 border-t border-[var(--pc-border)]">
                {destinations
                  .filter(matchesDestination)
                  .map(
                    ({
                      destination,
                      observation,
                      status,
                      sourceChanged,
                      destinationChanged,
                    }) => (
                      <li
                        key={destination.page}
                        className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <a
                            href={pageHref(destination.slug, publication)}
                            className="font-medium text-sm text-[var(--pc-text)] hover:text-[var(--pc-accent)] hover:underline no-underline"
                          >
                            {destination.title}
                          </a>
                          <p className="text-[var(--pc-text-muted)] m-0 break-all">
                            {value(destination, "github_repository")} /{" "}
                            <code>{value(destination, "github_path")}</code> ·
                            branch{" "}
                            <code>{value(destination, "github_branch")}</code> ·{" "}
                            {propertyText(
                              destination.properties?.lifecycle_status,
                            )}
                            {githubFileHref(destination) && (
                              <>
                                {" "}
                                ·{" "}
                                <a
                                  href={githubFileHref(destination)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[var(--pc-accent)] hover:underline"
                                >
                                  Open GitHub file
                                  <ExternalLink size={11} aria-hidden="true" />
                                </a>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="sm:text-right space-y-1 shrink-0">
                          <strong className={syncChipClass(status)}>
                            {status}
                          </strong>
                          {observation ? (
                            <>
                              <p className="text-[var(--pc-text-muted)] m-0">
                                Checked{" "}
                                <time dateTime={value(observation, "checked_at")}>
                                  {value(observation, "checked_at")}
                                </time>
                              </p>
                              <a
                                href={pageHref(observation.slug, publication)}
                                className="text-[var(--pc-accent)] hover:underline font-medium"
                              >
                                Sync evidence
                              </a>
                              {destinationChanged && (
                                <p className="text-[var(--pc-warn)] m-0">
                                  Destination changed since the last check;
                                  needs recheck.
                                </p>
                              )}
                              {sourceChanged && (
                                <p className="text-[var(--pc-warn)] m-0">
                                  Source revision differs from the last
                                  synchronized revision.
                                </p>
                              )}
                            </>
                          ) : (
                            <p className="text-[var(--pc-text-muted)] m-0">
                              No check recorded.
                            </p>
                          )}
                        </div>
                      </li>
                    ),
                  )}
              </ul>
            )}
          </article>
        ))}
      </div>

      <nav className="flex items-center gap-2" aria-label="Catalog pagination">
        {state.offset > 0 && (
          <a
            className="pc-btn pc-btn--secondary pc-btn--sm"
            href={catalogHref(
              { ...state, offset: Math.max(0, state.offset - 50) },
              publication,
            )}
          >
            Previous
          </a>
        )}
        {state.offset + 50 < matches.length && (
          <a
            className="pc-btn pc-btn--secondary pc-btn--sm"
            href={catalogHref(
              { ...state, offset: state.offset + 50 },
              publication,
            )}
          >
            Next
          </a>
        )}
      </nav>
    </section>
  );
}
