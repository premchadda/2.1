import { useAccessibleDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import { createPortal } from "react-dom";
import { X, Download, ExternalLink, FileText } from "lucide-react";

function isSafeUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.startsWith("\\\\") ||
    trimmed.startsWith("\\/")
  ) {
    return false;
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("./")) return true;
  try {
    const parsed = new URL(
      trimmed,
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost",
    );
    return ["http:", "https:", "blob:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function isGuardedLocalPdfPath(pathname) {
  return /^\/(uploads|storage)\/.+\.pdf$/i.test(pathname);
}

function getEmbedUrl(url) {
  if (!isSafeUrl(url)) return null;
  const trimmed = url.trim();
  // First-party files use the Vercel (or Vite) proxy and our session cookie.
  // The old implementation fixed localhost only in development and left the
  // deployed learner pointing at their own machine.
  try {
    const parsed = new URL(
      trimmed,
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost",
    );
    const absolute = /^[a-z][a-z\d+.-]*:/i.test(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      absolute &&
      (host === "localhost" ||
        host === "localhost." ||
        host === "[::1]" ||
        /^127(?:\.\d{1,3}){3}$/.test(host))
    ) {
      const raw = trimmed.split(/[?#]/, 1)[0];
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        raw.includes("\\") ||
        [...raw].some((ch) => ch.charCodeAt(0) < 32) ||
        /%2f|%5c|%2e|\/\.{1,2}(?:\/|$)/i.test(raw) ||
        !isGuardedLocalPdfPath(parsed.pathname)
      ) {
        return null;
      }
      return parsed.pathname + parsed.search + parsed.hash;
    }
    if (host === "drive.google.com") {
      const match = parsed.pathname.match(/^\/file\/d\/([^/]+)/);
      if (match) return `https://drive.google.com/file/d/${match[1]}/preview`;
    }
    // Keep a first-party path relative even during client-side rendering.
    if (!absolute && isGuardedLocalPdfPath(parsed.pathname))
      return parsed.pathname + parsed.search + parsed.hash;
    return parsed.href;
  } catch {
    return null;
  }
}

function isProtectedLocalPdf(url) {
  if (!url || typeof window === "undefined") return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      parsed.origin === window.location.origin &&
      isGuardedLocalPdfPath(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export default function PDFViewer({ isOpen, onClose, pdfData }) {
  const dialogRef = useAccessibleDialog({ open: isOpen, onDismiss: onClose });

  if (!isOpen || typeof document === "undefined") return null;

  const rawUrl = pdfData?.url || null;
  const src = rawUrl ? getEmbedUrl(rawUrl) : null;
  const safeHref = src;
  const protectedLocalPdf = isProtectedLocalPdf(src);

  const handleDownload = () => {
    if (safeHref) {
      const link = document.createElement("a");
      link.href = safeHref;
      link.download = pdfData.fileName || "document.pdf";
      link.rel = "noopener noreferrer";
      link.click();
    }
  };

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`PDF viewer${pdfData?.title ? `: ${pdfData.title}` : ""}`}
      tabIndex={-1}
      className="fixed inset-0 bg-black/90 backdrop-blur-xs z-[99999] flex flex-col animate-fade-in"
    >
      {/* Header */}
      <div className="bg-gray-900/95 backdrop-blur border-b border-gray-700 px-4 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-gray-800 rounded-lg transition-colors shrink-0"
            aria-label="Close PDF viewer"
          >
            <X className="w-5 h-5 text-white" />
          </button>
          <div className="min-w-0">
            <h3
              className="text-white font-semibold text-sm truncate"
              title={pdfData?.title || "PDF Document"}
            >
              {pdfData?.title || "PDF Document"}
            </h3>
            {pdfData?.description && (
              <p
                className="text-gray-400 text-xs truncate"
                title={pdfData.description}
              >
                {pdfData.description}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {safeHref && (
            <>
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-lg transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open
              </a>
              <button
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-white text-xs font-medium rounded-lg transition-colors"
                aria-label="Download PDF"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </>
          )}
        </div>
      </div>

      {/* PDF Viewer — native browser (Edge/Chrome) PDF renderer */}
      <div className="flex-1 bg-gray-800">
        {protectedLocalPdf ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white/80">
            <FileText className="h-10 w-10" aria-hidden="true" />
            <p className="text-sm font-semibold">
              Open this PDF in your browser
            </p>
            <p className="max-w-sm text-xs">
              This file uses a protected download route and cannot be embedded.
              Sign in if needed, then open or download it.
            </p>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"
            >
              Open PDF in new tab
            </a>
          </div>
        ) : src && /^(https?:|blob:|\/|\.)/i.test(src) ? (
          <iframe
            src={src}
            className="w-full h-full border-0"
            title={pdfData?.title || "PDF"}
            allow="fullscreen"
            sandbox="allow-same-origin allow-popups"
          />
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-white/60 gap-3">
            <div className="text-3xl sm:text-4xl lg:text-5xl">📄</div>
            <p className="text-sm">No PDF file loaded</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
