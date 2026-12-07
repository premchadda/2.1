import { createPortal } from "react-dom";
import { useEffect, useRef } from "react";
import { X, Download, ExternalLink } from "lucide-react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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

function getEmbedUrl(url) {
  if (!isSafeUrl(url)) return null;
  const driveMatch = url.match(/drive\.google\.com\/file\/d\/([^/]+)/);
  if (driveMatch)
    return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
  // Convert absolute localhost URLs to relative paths so the Vite proxy serves them
  try {
    const parsed = new URL(
      url,
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost",
    );
    if (
      import.meta.env.DEV &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.pathname + parsed.search + parsed.hash;
    }
    return parsed.href;
  } catch {
    // Not an absolute URL — already relative, use as-is if safe
    return url.startsWith("/") || url.startsWith("./") ? url : null;
  }
}

export default function PDFViewer({ isOpen, onClose, pdfData }) {
  const dialogRef = useRef(null);

  // Escape-to-close + focus move on open, focus restore on close. No Tab trap
  // on purpose: the embedded PDF viewer has its own controls to reach.
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleEsc);

    const prevFocused = document.activeElement;
    const node = dialogRef.current;
    if (node) {
      const focusable = node.querySelector(FOCUSABLE);
      (focusable || node).focus();
    }

    return () => {
      document.removeEventListener("keydown", handleEsc);
      if (
        prevFocused &&
        typeof prevFocused.focus === "function" &&
        document.contains(prevFocused)
      ) {
        prevFocused.focus();
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const rawUrl = pdfData?.url || null;
  const src = rawUrl ? getEmbedUrl(rawUrl) : null;
  const safeHref = src || (isSafeUrl(rawUrl) ? rawUrl : null);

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
        {src && /^(https?:|blob:|\/|\.)/i.test(src) ? (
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
