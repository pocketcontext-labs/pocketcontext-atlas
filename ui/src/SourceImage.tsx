import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download, ExternalLink, Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { imageSource, pb, sessionGeneration, sourceImage } from "./api";
import { spaceLink } from "./spaceLinks";

const subscribeAuth = (notify: () => void) => pb.authStore.onChange(notify);
const authSnapshot = () => `${sessionGeneration}:${pb.authStore.token}`;

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** Protected originals are fetched into short-lived, checksum-verified blob URLs. */
export function SourceImage({
  id,
  alt,
  title,
}: {
  id: string;
  alt?: string;
  title?: string;
}) {
  const space =
    new URLSearchParams(location.hash.split("?")[1] || "").get("space") || "";
  const auth = useSyncExternalStore(subscribeAuth, authSnapshot);
  const [url, setURL] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("image");
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    let objectURL = "";
    setURL("");
    setError("");
    setZoom("fit");
    setNatural(null);
    const clear = () => {
      abort.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = "";
      setURL("");
      dialog.current?.close();
    };
    const token = pb.authStore.token;
    const unsubscribe = pb.authStore.onChange(() => {
      if (pb.authStore.token !== token) clear();
    });
    if (!pb.authStore.token || !pb.authStore.isValid) {
      setError("Sign in to view this image.");
      return () => {
        unsubscribe();
        clear();
      };
    }
    void (async () => {
      try {
        const source = await imageSource(id, space);
        abort.signal.throwIfAborted();
        const blob = await sourceImage(source, abort.signal);
        abort.signal.throwIfAborted();
        objectURL = URL.createObjectURL(blob);
        setName(source.original_name);
        setURL(objectURL);
      } catch (e) {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : "Image unavailable.");
      }
    })();
    return () => {
      unsubscribe();
      clear();
    };
  }, [id, space, auth]);

  const size = /^size=(\d+)(?:x(\d+))?$/.exec(title || "");
  const label = alt || name;
  const zoomed = zoom !== "fit";
  const currentScale = zoom === "fit" ? 1 : zoom;

  const zoomIn = () => {
    const next =
      ZOOM_STEPS.find((s) => s > currentScale + 0.01) ??
      ZOOM_STEPS[ZOOM_STEPS.length - 1];
    setZoom(next);
  };
  const zoomOut = () => {
    const prev = [...ZOOM_STEPS]
      .reverse()
      .find((s) => s < currentScale - 0.01);
    if (!prev || prev <= 0.5) setZoom("fit");
    else setZoom(prev);
  };

  return (
    <span className="source-image">
      {url ? (
        <>
          <button
            type="button"
            className="source-image-open"
            onClick={() => {
              setZoom("fit");
              dialog.current?.showModal();
            }}
            aria-label={`Enlarge ${label}`}
          >
            <img
              src={url}
              alt={label}
              title={size ? undefined : title}
              width={size ? Math.min(Number(size[1]), 4096) : undefined}
              height={size?.[2] ? Math.min(Number(size[2]), 4096) : undefined}
              onLoad={(e) => {
                setNatural({
                  w: e.currentTarget.naturalWidth,
                  h: e.currentTarget.naturalHeight,
                });
              }}
            />
          </button>
          <dialog
            ref={dialog}
            className="source-image-dialog"
            aria-label={`Image viewer: ${label}`}
            onClick={(e) => {
              if (
                e.target === e.currentTarget ||
                (!zoomed && (e.target as HTMLElement).dataset.stage === "1")
              ) {
                dialog.current?.close();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "+" || e.key === "=") {
                e.preventDefault();
                zoomIn();
              } else if (e.key === "-" || e.key === "_") {
                e.preventDefault();
                zoomOut();
              } else if (e.key === "0") {
                e.preventDefault();
                setZoom("fit");
              }
            }}
          >
            <header className="source-image-lightbox-bar">
              <span className="source-image-lightbox-title">{label}</span>
              <div className="source-image-lightbox-controls">
                <button
                  type="button"
                  className="source-image-lightbox-btn"
                  aria-label="Zoom out"
                  title="Zoom out"
                  disabled={zoom === "fit"}
                  onClick={zoomOut}
                >
                  <ZoomOut size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="source-image-lightbox-btn"
                  aria-label="Fit to screen"
                  title="Fit to screen"
                  onClick={() => setZoom("fit")}
                >
                  <Maximize2 size={13} aria-hidden="true" />
                  <span className="tabular-nums">
                    {zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`}
                  </span>
                </button>
                <button
                  type="button"
                  className="source-image-lightbox-btn"
                  aria-label="Zoom in"
                  title="Zoom in"
                  disabled={zoom !== "fit" && zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                  onClick={zoomIn}
                >
                  <ZoomIn size={14} aria-hidden="true" />
                </button>
                <a
                  className="source-image-lightbox-btn"
                  href={spaceLink(`#/sources/${id}`, space)}
                  title="View source"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span className="source-image-lightbox-label">
                    View source
                  </span>
                </a>
                <a
                  className="source-image-lightbox-btn"
                  href={url}
                  download={name}
                  title="Download original"
                >
                  <Download size={14} aria-hidden="true" />
                  <span className="source-image-lightbox-label">
                    Download original
                  </span>
                </a>
                <button
                  type="button"
                  className="source-image-lightbox-btn"
                  aria-label="Close image"
                  title="Close image"
                  onClick={() => dialog.current?.close()}
                >
                  <X size={15} aria-hidden="true" />
                  <span className="source-image-lightbox-label">
                    Close image
                  </span>
                </button>
              </div>
            </header>
            <div
              className={`source-image-lightbox-stage${zoomed ? " is-zoomed" : ""}`}
              data-stage="1"
            >
              <img
                src={url}
                alt={label}
                width={
                  zoomed && natural
                    ? Math.round(natural.w * zoom)
                    : undefined
                }
                height={
                  zoomed && natural
                    ? Math.round(natural.h * zoom)
                    : undefined
                }
                onDoubleClick={() => setZoom(zoomed ? "fit" : 1.5)}
              />
            </div>
          </dialog>
        </>
      ) : (
        <span role="status" className="text-xs text-[var(--pc-text-muted)]">
          {error || "Loading image…"}
        </span>
      )}
      {title && !size && <span className="source-image-caption">{title}</span>}
      {!url && (
        <>
          {" "}
          <a
            href={spaceLink(`#/sources/${id}`, space)}
            className="text-xs text-[var(--pc-accent)] hover:underline"
          >
            View source
          </a>
        </>
      )}
    </span>
  );
}
