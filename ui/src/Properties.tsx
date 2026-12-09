import { useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { groupsFor, ownedBy } from "./ownership";
import { pageHref } from "./Markdown";
import type { PageDetail, PageSummary, PropertyValue } from "./types";

export const relationshipKeys = new Set([
  "documents",
  "destinations",
  "members",
  "accountable_owners",
  "backup_owners",
  "deployment_profiles",
  "applications",
  "resources",
  "credentials",
  "consumers",
  "replaces",
  "replaced_by",
]);

export function propertyLabel(key: string): string {
  return key
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

export function propertyText(value: PropertyValue | undefined): string {
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return "Needs verification";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

export function PropertyDisplay({
  name,
  value,
  pages,
  publication,
}: {
  name: string;
  value: PropertyValue | undefined;
  pages: PageSummary[];
  publication?: string;
}) {
  if (relationshipKeys.has(name) && Array.isArray(value) && value.length) {
    return (
      <span className="inline-flex flex-wrap gap-1.5">
        {value.map((id) => {
          const target = pages.find((page) => page.page === id);
          return target ? (
            <a
              key={id}
              href={pageHref(target.slug, publication)}
              className="text-[var(--pc-accent)] hover:underline font-medium"
            >
              {target.title}
            </a>
          ) : (
            <span key={id} className="text-[var(--pc-text-muted)]">
              Unavailable in this publication
            </span>
          );
        })}
      </span>
    );
  }
  if (
    name === "crm_url" &&
    typeof value === "string" &&
    /^https?:\/\//i.test(value)
  )
    return (
      <a
        href={value}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[var(--pc-accent)] hover:underline font-medium"
      >
        CRM record
      </a>
    );
  const text = propertyText(value);
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value) ? (
    <time dateTime={value} className="tabular-nums">
      {text}
    </time>
  ) : (
    <span>{text}</span>
  );
}

const prominent = [
  "catalog_type",
  "document_type",
  "output_mode",
  "documents",
  "destinations",
  "github_repository",
  "github_branch",
  "github_path",
  "sync_status",
  "checked_at",
  "resource_type",
  "organization_type",
  "product_type",
  "provider",
  "family",
  "website",
  "lifecycle_status",
  "accountable_owner",
  "accountable_owners",
  "backup_owners",
  "members",
  "role",
  "organization",
  "purpose",
  "crm_url",
  "provider_observed_at",
];

export default function PropertiesPanel({
  page,
  pages,
  publication,
  onCitation,
}: {
  page: PageDetail;
  pages: PageSummary[];
  publication?: string;
  onCitation: (marker: number) => void;
}) {
  const properties = page.properties || {};
  const [copied, setCopied] = useState("");
  const keys = Object.keys(properties);
  if (!keys.length) return null;
  const main = prominent.filter((key) => Object.hasOwn(properties, key));
  const rest = keys.filter((key) => !main.includes(key)).sort();

  const fields = (names: string[]) => (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 m-0 text-sm">
      {names.map((name) => (
        <div key={name} className="space-y-0.5 min-w-0">
          <dt className="text-xs font-medium text-[var(--pc-text-muted)]">
            {propertyLabel(name)}
          </dt>
          <dd className="m-0 flex items-center gap-1.5 flex-wrap text-sm text-[var(--pc-text)] break-words">
            <PropertyDisplay
              name={name}
              value={properties[name]}
              pages={pages}
              publication={publication}
            />
            {name === "provider_id" && typeof properties[name] === "string" && (
              <button
                type="button"
                className="pc-btn pc-btn--secondary pc-btn--sm py-1! px-2! text-xs!"
                aria-label="Copy provider ID"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(String(properties[name]))
                    .then(
                      () => setCopied("Provider ID copied"),
                      () => setCopied("Unable to copy provider ID"),
                    );
                }}
              >
                {copied === "Provider ID copied" ? (
                  <Check size={12} aria-hidden="true" />
                ) : (
                  <Copy size={12} aria-hidden="true" />
                )}
                <span className="atlas-copy-label">
                  <span data-hidden={copied === "Provider ID copied"}>Copy</span>
                  <span data-hidden={copied !== "Provider ID copied"}>Copied</span>
                </span>
              </button>
            )}
            {!page.property_evidence?.[name]?.length &&
              properties[name] != null &&
              properties[name] !== "" && (
                <small className="pc-chip pc-chip--neutral text-[11px]">
                  No cited evidence
                </small>
              )}
            {(page.property_evidence?.[name] || []).map((marker) => (
              <button
                type="button"
                key={marker}
                aria-label={`Evidence for ${propertyLabel(name)}: citation ${marker}`}
                onClick={() => onCitation(Number(marker))}
                className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] border-0 cursor-pointer hover:bg-[var(--pc-accent)] hover:text-[var(--pc-accent-text)] transition-colors"
              >
                [{marker}]
              </button>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <section
      className="pc-card p-4 sm:p-5 space-y-4 bg-[var(--pc-surface)]"
      aria-label="Page properties"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
        Properties
      </h2>
      {main.length > 0 && fields(main)}
      {rest.length > 0 && (
        <details className="group border-t border-[var(--pc-border)] pt-3">
          <summary className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] cursor-pointer list-none select-none">
            <ChevronRight
              size={13}
              className="transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            All properties <span>({keys.length})</span>
          </summary>
          <div className="pt-3">{fields(rest)}</div>
        </details>
      )}
      {(properties.catalog_type === "person" ||
        properties.catalog_type === "group") && (
        <div className="border-t border-[var(--pc-border)] pt-4 space-y-3 text-sm">
          {properties.catalog_type === "person" && (
            <div className="space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
                Groups
              </h3>
              <PropertyDisplay
                name="members"
                value={groupsFor(page, pages).map((group) => group.page)}
                pages={pages}
                publication={publication}
              />
            </div>
          )}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0">
              {properties.catalog_type === "person"
                ? "Responsibilities through groups"
                : "Responsibilities"}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {["accountable_owners", "backup_owners"].map((role) => {
                const items = ownedBy(
                  properties.catalog_type === "group"
                    ? [page.page]
                    : groupsFor(page, pages).map((group) => group.page),
                  pages,
                  role,
                );
                return (
                  <div key={role} className="space-y-1">
                    <h4 className="text-xs font-medium text-[var(--pc-text-muted)] m-0">
                      {role === "accountable_owners"
                        ? "Accountable for"
                        : "Backups for"}
                    </h4>
                    {items.length ? (
                      <PropertyDisplay
                        name="resources"
                        value={items.map((item) => item.page)}
                        pages={pages}
                        publication={publication}
                      />
                    ) : (
                      <p className="text-xs text-[var(--pc-text-muted)] m-0">
                        None recorded in this publication.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {copied && (
        <p role="status" className="text-xs text-[var(--pc-accent)] m-0">
          {copied}
        </p>
      )}
    </section>
  );
}
