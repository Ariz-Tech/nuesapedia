"use client";

import {
  useEffect,
  useState,
  useRef,
  type TouchEvent,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Search,
  Moon,
  Sun,
  Loader2,
  Download,
  FileText,
  Presentation,
  Table,
  X,
  AlertCircle,
} from "lucide-react";
import { getFileFormatDisplay } from "@/lib/file-utils";
import {
  parseDocumentBytes,
  type ParsedDocument,
  type ParsedBlock,
} from "@/lib/document-parser";
import type { PdfPageText } from "@/lib/ai-context";

interface DocumentFallbackPreviewProps {
  title: string;
  fileName?: string;
  fileUrl: string;
  onDownload: () => void;
  initialPage?: number;
  targetPage?: { page: number; nonce: number } | null;
  onPageChange?: (page: number, totalPages: number) => void;
  onTextExtractorReady?: (extractor: (() => Promise<PdfPageText[]>) | null) => void;
  compact?: boolean;
}

export default function DocumentFallbackPreview({
  title,
  fileName,
  fileUrl,
  onDownload,
  initialPage = 1,
  targetPage = null,
  onPageChange,
  onTextExtractorReady,
  compact = false,
}: DocumentFallbackPreviewProps) {
  const formatInfo = getFileFormatDisplay(fileName);
  const onPageChangeRef = useRef(onPageChange);
  const onTextExtractorReadyRef = useRef(onTextExtractorReady);
  const initialPageRef = useRef(initialPage);
  const touchStartXRef = useRef<number | null>(null);

  const [parsedDoc, setParsedDoc] = useState<ParsedDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pageNumber, setPageNumber] = useState(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)));
  const [lastTargetNonce, setLastTargetNonce] = useState<number | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [nightMode, setNightMode] = useState(false);

  // In-document search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchPages, setMatchPages] = useState<number[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);

  const numPages = parsedDoc?.pages.length || 0;

  // Sync page when parent requests a jump (e.g. clicking [Page N] in AI Study Companion)
  useEffect(() => {
    if (targetPage && numPages > 0 && targetPage.nonce !== lastTargetNonce) {
      const clamped = Math.min(Math.max(1, targetPage.page), numPages);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastTargetNonce(targetPage.nonce);
      setPageNumber(clamped);
      setPageInput(String(clamped));
      onPageChangeRef.current?.(clamped, numPages);
    }
  }, [targetPage, numPages, lastTargetNonce]);

  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  useEffect(() => {
    onTextExtractorReadyRef.current = onTextExtractorReady;
  }, [onTextExtractorReady]);

  useEffect(() => {
    initialPageRef.current = initialPage;
  }, [initialPage]);

  // Fetch and parse the non-PDF document bytes directly in the browser
  useEffect(() => {
    let cancelled = false;

    async function loadAndParse() {
      setLoading(true);
      setLoadError(null);
      setParsedDoc(null);
      setMatchPages([]);
      setMatchIndex(0);

      try {
        // Resolve same-origin `/api/resources/:id/view` into its direct signed URL first
        let resolvedUrl = fileUrl;
        if (fileUrl.startsWith("/api/resources/") && fileUrl.includes("/view")) {
          const sep = fileUrl.includes("?") ? "&" : "?";
          const metaRes = await fetch(`${fileUrl}${sep}format=json`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (metaRes.ok) {
            const metaJson = (await metaRes.json().catch(() => null)) as {
              success?: boolean;
              viewUrl?: string;
            } | null;
            if (metaJson?.success && typeof metaJson.viewUrl === "string" && metaJson.viewUrl) {
              resolvedUrl = metaJson.viewUrl;
            }
          }
        }

        const isSameOrigin =
          resolvedUrl.startsWith("/") || resolvedUrl.startsWith("blob:");
        const res = await fetch(resolvedUrl, {
          credentials: isSameOrigin ? "same-origin" : "omit",
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const buf = await res.arrayBuffer();
        if (cancelled) return;

        const bytes = new Uint8Array(buf);
        const doc = await parseDocumentBytes(bytes, fileName);
        if (cancelled) return;

        setParsedDoc(doc);
        const total = doc.pages.length;
        const clampedInitial = Math.min(Math.max(1, initialPageRef.current), Math.max(1, total));
        setPageNumber(clampedInitial);
        setPageInput(String(clampedInitial));
        onPageChangeRef.current?.(clampedInitial, total);

        // Expose page-text extractor for AI Study Companion so summaries/quizzes/chat work on Word/Slides/Excel/TXT
        const extractedPages: PdfPageText[] = doc.pages.map((p) => ({
          page: p.page,
          text: p.plainText,
        }));
        onTextExtractorReadyRef.current?.(async () => extractedPages);
      } catch (err) {
        if (!cancelled) {
          console.warn("[DocumentFallbackPreview] Failed to render document inline:", err);
          onTextExtractorReadyRef.current?.(null);
          setLoadError("Could not parse document preview in browser.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadAndParse();

    return () => {
      cancelled = true;
      onTextExtractorReadyRef.current?.(null);
    };
  }, [fileUrl, fileName]);

  const goToPage = (next: number) => {
    if (numPages <= 0) return;
    const clamped = Math.min(Math.max(1, next), numPages);
    setPageNumber(clamped);
    setPageInput(String(clamped));
    onPageChangeRef.current?.(clamped, numPages);
  };

  const handleRunSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q || !parsedDoc || numPages === 0) {
      setMatchPages([]);
      return;
    }

    const hits = parsedDoc.pages
      .filter(
        (p) =>
          p.plainText.toLowerCase().includes(q) ||
          (p.title && p.title.toLowerCase().includes(q))
      )
      .map((p) => p.page);

    setMatchPages(hits);
    setMatchIndex(0);
    if (hits.length > 0) {
      goToPage(hits[0]);
    }
  };

  const handleStepMatch = (delta: number) => {
    if (matchPages.length === 0) return;
    const nextIdx = (matchIndex + delta + matchPages.length) % matchPages.length;
    setMatchIndex(nextIdx);
    goToPage(matchPages[nextIdx]);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartXRef.current === null || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (zoomScale <= 1.05 && Math.abs(dx) > 65) {
      if (dx < 0) goToPage(pageNumber + 1);
      else goToPage(pageNumber - 1);
    }
  };

  const iconTone = formatInfo.isPresentation
    ? "bg-amber-100 text-amber-700"
    : formatInfo.isWord
      ? "bg-blue-100 text-blue-700"
      : formatInfo.isSpreadsheet
        ? "bg-emerald-100 text-brand-emerald"
        : "bg-slate-100 text-slate-700";

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-8 text-slate-500 bg-slate-100">
        <Loader2 className="w-7 h-7 text-[#00875A] animate-spin mb-2" />
        <p className="text-xs font-medium">
          Opening {formatInfo.label.toLowerCase()}...
        </p>
      </div>
    );
  }

  // Fallback card only if network/parsing genuinely fails
  if (loadError || !parsedDoc || parsedDoc.pages.length === 0) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 sm:p-12 text-center bg-surface-subtle">
        <div
          className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-4 shadow-xs ${iconTone}`}
        >
          {formatInfo.isPresentation ? (
            <Presentation className="w-8 h-8" />
          ) : formatInfo.isSpreadsheet ? (
            <Table className="w-8 h-8" />
          ) : (
            <FileText className="w-8 h-8" />
          )}
        </div>

        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
          {formatInfo.label} &bull; {formatInfo.extension}
        </span>

        <h4
          className={`${
            compact ? "text-lg" : "text-lg sm:text-xl"
          } font-bold text-brand-forest max-w-md mb-2 leading-snug`}
        >
          {title}
        </h4>

        <p className="text-xs sm:text-sm text-slate-600 max-w-md mb-6 leading-relaxed flex items-center justify-center gap-1.5">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            {fileName || "This file"} is published in native {formatInfo.label} format. Download it to view on your device.
          </span>
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-emerald hover:bg-brand-emerald-hover text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Download {formatInfo.isPresentation ? "Slides" : "Document"}</span>
          </button>
        </div>
      </div>
    );
  }

  const activePage = parsedDoc.pages[Math.min(Math.max(0, pageNumber - 1), parsedDoc.pages.length - 1)];
  const isPresentation = parsedDoc.kind === "presentation";
  const isSpreadsheet = parsedDoc.kind === "spreadsheet";
  const unitLabel = isPresentation ? "Slide" : isSpreadsheet ? "Sheet" : "Page";

  return (
    <div
      className={`w-full h-full flex flex-col ${
        nightMode ? "bg-slate-950 text-slate-100" : "bg-slate-100 text-slate-900"
      }`}
      tabIndex={0}
      onKeyDown={(e) => {
        if (
          document.activeElement?.tagName === "INPUT" ||
          document.activeElement?.tagName === "TEXTAREA"
        ) {
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          goToPage(pageNumber + 1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          goToPage(pageNumber - 1);
        }
      }}
    >
      {/* Reader Toolbar */}
      <div
        className={`px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 flex-wrap shrink-0 ${
          nightMode
            ? "bg-slate-900 border-slate-800"
            : "bg-white border-slate-200"
        }`}
      >
        {/* Page / Slide / Sheet Navigation */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => goToPage(pageNumber - 1)}
            aria-label={`Previous ${unitLabel.toLowerCase()}`}
            className={`p-1.5 rounded-lg border text-xs transition-colors disabled:opacity-40 cursor-pointer ${
              nightMode
                ? "border-slate-700 hover:bg-slate-800"
                : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) goToPage(parsed);
            }}
            className="flex items-center gap-1 text-xs font-semibold"
          >
            <input
              type="text"
              inputMode="numeric"
              aria-label={`Current ${unitLabel.toLowerCase()} number`}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) goToPage(parsed);
                else setPageInput(String(pageNumber));
              }}
              className={`w-10 text-center py-1 rounded-lg border text-xs font-bold ${
                nightMode
                  ? "bg-slate-800 border-slate-700 text-white"
                  : "bg-slate-50 border-slate-200 text-slate-900"
              }`}
            />
            <span className={nightMode ? "text-slate-400" : "text-slate-500"}>
              / {numPages || "—"}
            </span>
          </form>

          <button
            type="button"
            disabled={pageNumber >= numPages}
            onClick={() => goToPage(pageNumber + 1)}
            aria-label={`Next ${unitLabel.toLowerCase()}`}
            className={`p-1.5 rounded-lg border text-xs transition-colors disabled:opacity-40 cursor-pointer ${
              nightMode
                ? "border-slate-700 hover:bg-slate-800"
                : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <span
            className={`hidden sm:inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
              nightMode
                ? "bg-slate-800 text-emerald-400 border border-slate-700"
                : "bg-emerald-50 text-[#0C3B2E] border border-emerald-200/70"
            }`}
          >
            {formatInfo.extension} Reader
          </span>
        </div>

        {/* Sheet Tabs for Multi-Sheet Excel Spreadsheets */}
        {isSpreadsheet && numPages > 1 && (
          <div className="hidden md:flex items-center gap-1 overflow-x-auto max-w-xs no-scrollbar">
            {parsedDoc.pages.map((p) => (
              <button
                key={p.page}
                type="button"
                onClick={() => goToPage(p.page)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold truncate cursor-pointer transition-colors ${
                  p.page === pageNumber
                    ? "bg-[#00875A] text-white"
                    : nightMode
                      ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {p.title || `Sheet ${p.page}`}
              </button>
            ))}
          </div>
        )}

        {/* Zoom + Search + Night Mode + Download */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
            aria-label="Decrease text size"
            className={`p-1.5 rounded-lg border cursor-pointer ${
              nightMode
                ? "border-slate-700 hover:bg-slate-800"
                : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setZoomScale(1)}
            title="Reset zoom"
            className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
              nightMode
                ? "border-slate-700 hover:bg-slate-800"
                : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            {Math.round(zoomScale * 100)}%
          </button>

          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
            aria-label="Increase text size"
            className={`p-1.5 rounded-lg border cursor-pointer ${
              nightMode
                ? "border-slate-700 hover:bg-slate-800"
                : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {zoomScale !== 1 && (
            <button
              type="button"
              onClick={() => setZoomScale(1)}
              aria-label="Reset zoom"
              className={`hidden sm:inline-flex p-1.5 rounded-lg border cursor-pointer ${
                nightMode
                  ? "border-slate-700 hover:bg-slate-800"
                  : "border-slate-200 hover:bg-slate-100"
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSearchOpen((prev) => !prev)}
            aria-label="Search text inside document"
            title="Search inside document"
            className={`p-1.5 rounded-lg border cursor-pointer ${
              searchOpen
                ? "border-emerald-500 bg-emerald-50 text-[#00875A]"
                : nightMode
                  ? "border-slate-700 hover:bg-slate-800"
                  : "border-slate-200 hover:bg-slate-100"
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setNightMode((prev) => !prev)}
            aria-label={nightMode ? "Switch to light mode" : "Switch to dark study mode"}
            title={nightMode ? "Light mode" : "Dark study mode"}
            className={`p-1.5 rounded-lg border cursor-pointer ${
              nightMode
                ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
                : "border-slate-200 hover:bg-slate-100 text-slate-700"
            }`}
          >
            {nightMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible In-Document Search Bar */}
      {searchOpen && (
        <form
          onSubmit={handleRunSearch}
          className={`px-3 sm:px-4 py-2 border-b flex items-center gap-2 flex-wrap shrink-0 ${
            nightMode
              ? "bg-slate-900/90 border-slate-800"
              : "bg-slate-50 border-slate-200"
          }`}
        >
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Find keyword or formula in document..."
            className={`flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border text-xs ${
              nightMode
                ? "bg-slate-800 border-slate-700 text-white placeholder:text-slate-400"
                : "bg-white border-slate-200 text-slate-900 placeholder:text-slate-400"
            }`}
          />
          <button
            type="submit"
            disabled={!searchQuery.trim()}
            className="px-3 py-1.5 rounded-lg bg-[#00875A] hover:bg-[#00734c] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            Find
          </button>

          {matchPages.length > 0 ? (
            <div className="flex items-center gap-1 text-[11px] font-semibold">
              <span>
                {matchIndex + 1}/{matchPages.length} ({unitLabel.toLowerCase()} {matchPages[matchIndex]})
              </span>
              <button
                type="button"
                onClick={() => handleStepMatch(-1)}
                aria-label="Previous search match"
                className="p-1 rounded border border-slate-300/60 cursor-pointer"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handleStepMatch(1)}
                aria-label="Next search match"
                className="p-1 rounded border border-slate-300/60 cursor-pointer"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          ) : searchQuery.trim() ? (
            <span className="text-[11px] text-slate-500">No matches</span>
          ) : null}

          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery("");
              setMatchPages([]);
            }}
            aria-label="Close search"
            className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Scrollable Document / Slide / Sheet Viewport */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 overflow-auto p-3 sm:p-6 flex flex-col items-center"
      >
        <div
          style={{ fontSize: `${Math.round(zoomScale * 100)}%` }}
          className={`w-full max-w-4xl rounded-2xl shadow-md border transition-colors ${
            isPresentation
              ? "aspect-[16/10] flex flex-col justify-between p-6 sm:p-10"
              : "p-5 sm:p-10 min-h-full"
          } ${
            nightMode
              ? "bg-slate-900 border-slate-800 text-slate-100"
              : "bg-white border-slate-200/90 text-slate-800"
          }`}
        >
          {/* Slide / Sheet Header Ribbon */}
          {(isPresentation || isSpreadsheet) && (
            <div
              className={`pb-3 mb-4 border-b flex items-center justify-between gap-2 ${
                nightMode ? "border-slate-800" : "border-slate-100"
              }`}
            >
              <span
                className={`text-xs font-extrabold uppercase tracking-wider ${
                  nightMode ? "text-emerald-400" : "text-[#00875A]"
                }`}
              >
                {unitLabel} {activePage.page} of {numPages}
              </span>
              {activePage.title && (
                <span
                  className={`text-xs font-semibold truncate ${
                    nightMode ? "text-slate-400" : "text-slate-500"
                  }`}
                >
                  {activePage.title}
                </span>
              )}
            </div>
          )}

          {/* Content Blocks */}
          <div className="space-y-3.5 flex-1 leading-relaxed">
            {activePage.blocks.map((block: ParsedBlock, idx: number) => {
              if (block.type === "heading") {
                const sizeClass =
                  block.level === 1
                    ? "text-xl sm:text-2xl font-extrabold tracking-tight"
                    : block.level === 2
                      ? "text-lg sm:text-xl font-bold"
                      : "text-base sm:text-lg font-bold";
                return (
                  <h3
                    key={idx}
                    className={`${sizeClass} ${
                      nightMode ? "text-white" : "text-[#0C3B2E]"
                    } pt-2`}
                  >
                    {block.text}
                  </h3>
                );
              }

              if (block.type === "list-item") {
                return (
                  <div key={idx} className="flex items-start gap-2.5 pl-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#00875A] mt-2 shrink-0" />
                    <p className="text-[0.95em] leading-relaxed whitespace-pre-wrap">
                      {block.text}
                    </p>
                  </div>
                );
              }

              if (block.type === "table") {
                return (
                  <div
                    key={idx}
                    className={`overflow-x-auto rounded-xl border my-3 ${
                      nightMode ? "border-slate-800" : "border-slate-200"
                    }`}
                  >
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <tbody>
                        {block.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? nightMode
                                  ? "bg-slate-800/90 font-bold text-white"
                                  : "bg-slate-100 font-bold text-[#0C3B2E]"
                                : rIdx % 2 === 1
                                  ? nightMode
                                    ? "bg-slate-900/40"
                                    : "bg-slate-50/60"
                                  : ""
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className={`px-3 py-2 border-b ${
                                  nightMode ? "border-slate-800" : "border-slate-200/70"
                                }`}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }

              return (
                <p
                  key={idx}
                  className="text-[0.95em] leading-relaxed whitespace-pre-wrap"
                >
                  {block.text}
                </p>
              );
            })}
          </div>

          {isPresentation && (
            <div
              className={`pt-4 mt-6 border-t flex items-center justify-between text-[11px] ${
                nightMode
                  ? "border-slate-800 text-slate-500"
                  : "border-slate-100 text-slate-400"
              }`}
            >
              <span className="truncate max-w-md">{title}</span>
              <span>
                Slide {activePage.page} / {numPages}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Quick-Nav Bar */}
      {numPages > 1 && (
        <div
          className={`px-3 py-1.5 border-t flex items-center justify-between text-[11px] shrink-0 ${
            nightMode
              ? "bg-slate-900 border-slate-800 text-slate-400"
              : "bg-white border-slate-200 text-slate-500"
          }`}
        >
          <span>
            {unitLabel} <strong>{pageNumber}</strong> of <strong>{numPages}</strong> (
            {Math.round((pageNumber / numPages) * 100)}%)
          </span>
          <span className="hidden sm:inline">Use ← / → arrow keys to turn {unitLabel.toLowerCase()}s</span>
          <span className="sm:hidden">Swipe left or right to turn {unitLabel.toLowerCase()}s</span>
        </div>
      )}
    </div>
  );
}
