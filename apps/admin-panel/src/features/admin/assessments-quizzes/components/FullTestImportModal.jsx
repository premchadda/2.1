import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useRef, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  Upload,
  X,
  FileJson,
  AlertTriangle,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Info,
  Search,
  ArrowLeft,
  Check,
  Loader2,
  Folder,
  FolderOpen,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { adminAPI } from "../../../../shared/lib/dataService";
import _sanitizeHtml from "../../../../shared/lib/sanitizeHtml";
import MathRenderer from "../../../../shared/components/MathRenderer";
import {
  formatImportDiagnostic,
  runFullTestPreflight,
} from "./fullTestPreflight";

// Custom Checkbox Component supporting Checked, Partial, and Unchecked states
const CustomCheckbox = ({ state, onChange, label, disabled }) => {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={state === "partial" ? "mixed" : state === "checked"}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={`w-4 h-4 rounded border flex items-center justify-center transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 shrink-0 ${
        state === "checked"
          ? "bg-indigo-600 border-indigo-600 text-white"
          : state === "partial"
            ? "bg-indigo-100 border-indigo-500 text-indigo-600 dark:bg-indigo-950/40 dark:border-indigo-400 dark:text-indigo-400"
            : "border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 hover:border-indigo-400"
      }`}
    >
      {state === "checked" && <Check className="w-3 h-3 stroke-[3]" />}
      {state === "partial" && (
        <div className="w-1.5 h-0.5 bg-indigo-600 dark:bg-indigo-400 rounded-full" />
      )}
    </button>
  );
};

// Group tests into a nested hierarchy tree recursively supporting N-level subcategories
const buildHierarchy = (testList) => {
  const root = {
    type: "folder",
    name: "Root",
    key: "root",
    children: {},
    tests: [],
  };

  testList.forEach((t) => {
    const pathParts = [];

    if (t.examCategoryId)
      pathParts.push({
        type: "examGroup",
        name: String(t.examCategoryTitle || t.examCategoryId),
      });
    if (t.examId)
      pathParts.push({
        type: "exam",
        name: String(t.examTitle || t.examSlug || t.examId),
      });
    if (t.testSeriesId)
      pathParts.push({
        type: "series",
        name: String(t.seriesTitle || t.seriesSlug || t.testSeriesId),
      });
    if (t.stageId)
      pathParts.push({
        type: "stage",
        name: String(t.stageName || t.stageSlug || t.stageId),
      });

    // Add subcategories dynamically
    if (t.categoryId || t.category)
      pathParts.push({
        type: "subcategory",
        name: String(
          t.category || t.categoryTitle || t.categoryName || t.categoryId,
        ),
        level: 0,
      });
    if (t.subcategory)
      pathParts.push({
        type: "subcategory",
        name: String(t.subcategory),
        level: 1,
      });
    if (t.pyqYear)
      pathParts.push({
        type: "subcategory",
        name: String(t.pyqYear),
        level: 2,
      });

    let current = root;
    let currentKey = "root";

    pathParts.forEach((part) => {
      const key = `${part.type}:${part.name}`;
      currentKey = `${currentKey}/${key}`;

      if (!current.children[key]) {
        current.children[key] = {
          type: "folder",
          nodeType: part.type,
          name: part.name,
          key: currentKey,
          level: part.level,
          children: {},
          tests: [],
        };
      }
      current.children[key].tests.push(t);
      current = current.children[key];
    });

    const leafKey = `test:${t.index}`;
    current.children[leafKey] = {
      type: "test",
      test: t,
      key: `${currentKey}/${leafKey}`,
    };
  });

  return root;
};

const FOLDER_PAGE_SIZE = 50;
const AUTO_EXPAND_LIMIT = 100;
const collectFolderKeys = (root) => {
  const keys = new Set();
  const visit = (node) => {
    if (node.type !== "folder") return;
    keys.add(node.key);
    Object.values(node.children).forEach(visit);
  };
  visit(root);
  return keys;
};
const filterTests = (tests, query) => {
  const q = String(query || "").toLowerCase();
  if (!q) return tests;
  return tests.filter((t) =>
    [t.title, t.categoryId, t.subcategory, t.pyqYear].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(q),
    ),
  );
};

const FullTestImportModal = ({ isOpen, onClose, onImported }) => {
  const [step, setStep] = useState(1); // 1: Upload & Validate, 2: Select Tests, 3: Preview Test, 4: Import Progress/Results
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [strict, setStrict] = useState(false);
  const [storageMode, setStorageMode] = useState("database"); // 'database' | 'json-file'

  // Data from backend after upload
  const [tests, setTests] = useState([]);
  const [schemaValidation, setSchemaValidation] = useState(null);
  const [preflight, setPreflight] = useState(null);
  const [preflighting, setPreflighting] = useState(false);

  // Selection & Tree state
  const [selectedIndices, setSelectedIndices] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedNodes, setExpandedNodes] = useState(new Set());
  const [visibleLimits, setVisibleLimits] = useState({});

  // Preview state
  const [previewTest, setPreviewTest] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [activePreviewSectionIndex, setActivePreviewSectionIndex] = useState(0);
  const [activePreviewTab, setActivePreviewTab] = useState("details"); // 'details' or 'questions'

  // Import results state
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [uploadSessionId, setUploadSessionId] = useState(null);
  const abortControllerRef = useRef(null);
  const previewControllerRef = useRef(null);
  const [stopping, setStopping] = useState(false);
  const [importProgress, setImportProgress] = useState({
    current: 0,
    total: 0,
    currentTitle: "",
  });

  const handleAbort = () => {
    if (
      !abortControllerRef.current ||
      abortControllerRef.current.signal.aborted
    )
      return;
    setStopping(true);
    abortControllerRef.current.abort();
    toast(
      "Stopping import. Check the summary for confirmed and uncertain results.",
      { icon: "ℹ️" },
    );
  };

  useEffect(() => {
    if (isOpen) {
      setStep(1);
      setFile(null);
      setUploading(false);
      setImporting(false);
      setTests([]);
      setSchemaValidation(null);
      setPreflight(null);
      setPreflighting(false);
      setSelectedIndices([]);
      setSearchQuery("");
      setExpandedNodes(new Set());
      setVisibleLimits({});
      setPreviewTest(null);
      setImportResult(null);
      setActivePreviewTab("details");
      setImportProgress({ current: 0, total: 0, currentTitle: "" });
      setStorageMode("database");
      setUploadSessionId(null);
      setLoadingPreview(false);
      setStopping(false);
    }
    return () => {
      abortControllerRef.current?.abort();
      previewControllerRef.current?.abort();
      abortControllerRef.current = null;
      previewControllerRef.current = null;
    };
  }, [isOpen]);

  const selectedSet = useMemo(
    () => new Set(selectedIndices),
    [selectedIndices],
  );
  const filteredTests = useMemo(
    () => filterTests(tests, searchQuery),
    [tests, searchQuery],
  );
  const hierarchyTree = useMemo(
    () => buildHierarchy(filteredTests),
    [filteredTests],
  );

  const notAttemptedCount =
    importResult?.failed?.filter((item) => item.outcome === "not-attempted")
      .length || 0;
  const unconfirmedCount =
    importResult?.failed?.filter((item) => item.outcome === "unconfirmed")
      .length || 0;
  const failedCount =
    (importResult?.failed?.length || 0) - notAttemptedCount - unconfirmedCount;
  const reviewCount = notAttemptedCount + unconfirmedCount;

  if (!isOpen) return null;

  // The server also limits the expanded contents of a TRST archive.
  const validateFile = (f) => {
    if (!f) return false;
    const name = String(f.name || "").toLowerCase();
    if (!name.endsWith(".json") && !name.endsWith(".trst")) {
      toast.error("Invalid file type. Use a .json or .trst file");
      return false;
    }
    if (f.size > 50 * 1024 * 1024) {
      toast.error("File exceeds the maximum size of 50MB");
      return false;
    }
    if (f.size === 0) {
      toast.error("File is empty");
      return false;
    }
    return true;
  };

  const handleFileChange = (e) => {
    if (abortControllerRef.current) return;
    setUploadSessionId(null);
    setPreflight(null);
    const selected = e.target.files?.[0] || null;
    if (selected && !validateFile(selected)) {
      e.target.value = "";
      setFile(null);
      setTests([]);
      setSchemaValidation(null);
      return;
    }
    setFile(selected);
    setTests([]);
    setSchemaValidation(null);
  };

  // Step 1: Upload and get test list + schema validation
  const handleUploadAndValidate = async () => {
    if (abortControllerRef.current) return;
    if (!file) {
      toast.error("Please select a JSON or TRST file first");
      return;
    }
    if (!validateFile(file)) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await adminAPI.uploadFullTestJson(fd, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const {
        tests: loadedTests,
        schemaValidation: val,
        uploadSessionId: sessId,
      } = res.data.data;
      setTests(loadedTests);
      setSchemaValidation(val);
      setUploadSessionId(sessId ?? null);

      // Auto-select all by default
      setSelectedIndices(loadedTests.map((t) => t.index));

      // Small files are immediately browsable; large folders stay collapsed
      // until the admin opens them, with bounded child rendering.
      setExpandedNodes(
        loadedTests.length <= AUTO_EXPAND_LIMIT
          ? collectFolderKeys(buildHierarchy(loadedTests))
          : new Set(),
      );
      setVisibleLimits({});

      toast.success(
        res.data.message || "File uploaded and validated successfully!",
      );
      setStep(2); // Move to selection step
    } catch (error) {
      if (!controller.signal.aborted)
        toast.error(
          error.response?.data?.message || error.message || "Upload failed",
        );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setUploading(false);
      }
    }
  };

  const handlePreflight = async () => {
    if (!file || selectedIndices.length === 0 || abortControllerRef.current)
      return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setPreflight(null);
    setPreflighting(true);
    try {
      const results = await runFullTestPreflight({
        file,
        selectedTests: tests.filter(({ index }) => selectedSet.has(index)),
        strict,
        preview: adminAPI.previewFullTest,
        loadTest: file.name.toLowerCase().endsWith(".trst")
          ? async (index) => {
              const response = await adminAPI.previewSingleTest(
                index,
                { uploadSessionId },
                { signal: controller.signal },
              );
              return response.data.data;
            }
          : undefined,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setPreflight({ strict, results });
    } catch (error) {
      if (!controller.signal.aborted) {
        toast.error(error.message || "Could not read the uploaded test file");
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setPreflighting(false);
      }
    }
  };

  // Step 2: Fetch single test preview
  const handlePreviewTest = async (index) => {
    if (abortControllerRef.current) return;
    previewControllerRef.current?.abort();
    const controller = new AbortController();
    previewControllerRef.current = controller;
    setPreviewTest(null);
    setLoadingPreview(true);
    setStep(3);
    setActivePreviewTab("details");
    try {
      const res = await adminAPI.previewSingleTest(
        index,
        uploadSessionId ? { uploadSessionId } : {},
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setPreviewTest(res.data.data);
      setActivePreviewSectionIndex(0);
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Failed to load test preview",
      );
      setStep(2);
    } finally {
      if (previewControllerRef.current === controller) {
        previewControllerRef.current = null;
        setLoadingPreview(false);
      }
    }
  };

  const backToList = () => {
    previewControllerRef.current?.abort();
    previewControllerRef.current = null;
    setPreviewTest(null);
    setLoadingPreview(false);
    setStep(2);
  };

  // Serialize batches so CSRF recovery completes before the next write.
  const handleImportSelected = async () => {
    if (abortControllerRef.current) return;
    if (selectedIndices.length === 0) {
      toast.error("Please select at least one test to import");
      return;
    }
    setImporting(true);
    setStopping(false);
    setStep(4);

    const total = selectedIndices.length;
    setImportProgress({
      current: 0,
      total,
      currentTitle: "Starting import…",
    });

    const accumulatedResults = {
      imported: [],
      failed: [],
    };

    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const batchSize = 5;
      const titles = new Map(tests.map((test) => [test.index, test.title]));
      for (let start = 0; start < total; start += batchSize) {
        if (controller.signal.aborted) {
          accumulatedResults.failed.push(
            ...selectedIndices.slice(start).map((index) => ({
              index,
              testTitle: titles.get(index),
              outcome: "not-attempted",
              error: "Not attempted because import was stopped.",
            })),
          );
          break;
        }
        const indices = selectedIndices.slice(start, start + batchSize);
        setImportProgress({
          current: start,
          total,
          currentTitle: titles.get(indices[0]),
        });
        try {
          const response = await adminAPI.importSelectedTests(
            { indices, strict, storageMode, uploadSessionId },
            { signal: controller.signal },
          );
          const { imported, failed } = response.data.data;
          if (imported.length + failed.length !== indices.length) {
            throw new Error("Incomplete batch response");
          }
          accumulatedResults.imported.push(...imported);
          accumulatedResults.failed.push(...failed);
          setImportProgress({
            current: start + indices.length,
            total,
            currentTitle: "",
          });
        } catch (error) {
          // The shared client already retries CSRF once. A lost response
          // may follow a commit, so never blindly replay an entire batch.
          const reason = controller.signal.aborted
            ? "Import stopped before this batch could be confirmed"
            : error.response?.data?.message || error.message;
          for (const index of selectedIndices.slice(start)) {
            accumulatedResults.failed.push({
              index,
              testTitle: titles.get(index),
              outcome: indices.includes(index)
                ? "unconfirmed"
                : "not-attempted",
              error: indices.includes(index)
                ? `${reason}. Check saved drafts before retrying.`
                : "Not attempted because the previous batch stopped.",
            });
          }
          break;
        }
      }
      if (
        !controller.signal.aborted &&
        !accumulatedResults.failed.length &&
        uploadSessionId
      ) {
        await adminAPI.finishFullTestUpload(uploadSessionId).catch(() => {
          logger.warn(
            "Import finished. Temporary upload will expire automatically.",
          );
        });
      }
      if (abortControllerRef.current !== controller) {
        // Parent route was left while importing. Refresh confirmed writes
        // but never overwrite a reopened import session with old results.
        if (accumulatedResults.imported.length) onImported?.();
        return;
      }
      setImportResult(accumulatedResults);

      const successCount = accumulatedResults.imported.length;
      const failCount = accumulatedResults.failed.length;

      if (successCount > 0) {
        toast.success(`Successfully imported ${successCount} test(s)`);
        onImported?.();
      }
      if (failCount > 0) {
        toast.error(
          accumulatedResults.failed.some((item) => item.outcome)
            ? `${failCount} test(s) not confirmed imported. Review the summary.`
            : `Failed to import ${failCount} test(s)`,
        );
      }
    } catch (err) {
      logger.error("[FullTestImportModal] Import batch failure:", err);
      toast.error("Import failed due to an unexpected error");
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setImporting(false);
        setStopping(false);
      }
    }
  };

  // Selection is independent from the rendered branch page.
  const handleToggleSelect = (index) => {
    if (preflighting || abortControllerRef.current) return;
    setPreflight(null);
    setSelectedIndices((previous) =>
      previous.includes(index)
        ? previous.filter((id) => id !== index)
        : [...previous, index],
    );
  };

  const getNodeSelectionState = (testsInNode) => {
    const selectedCount = testsInNode.reduce(
      (count, test) => count + Number(selectedSet.has(test.index)),
      0,
    );
    if (selectedCount === 0) return "unchecked";
    return selectedCount === testsInNode.length ? "checked" : "partial";
  };

  const handleToggleSubtree = (testsInNode, currentState) => {
    if (preflighting || abortControllerRef.current) return;
    setPreflight(null);
    const indices = testsInNode.map((test) => test.index);
    const scoped = new Set(indices);
    setSelectedIndices((previous) =>
      currentState === "checked"
        ? previous.filter((index) => !scoped.has(index))
        : Array.from(new Set([...previous, ...indices])),
    );
  };

  const toggleNode = (nodeKey) => {
    const next = new Set(expandedNodes);
    if (next.has(nodeKey)) {
      next.delete(nodeKey);
    } else {
      next.add(nodeKey);
    }
    setExpandedNodes(next);
  };

  const handleClose = () => {
    abortControllerRef.current?.abort();
    previewControllerRef.current?.abort();
    previewControllerRef.current = null;
    setLoadingPreview(false);
    setFile(null);
    setTests([]);
    setSchemaValidation(null);
    setPreflight(null);
    setPreflighting(false);
    setSelectedIndices([]);
    setImportResult(null);
    setPreviewTest(null);
    setUploadSessionId(null);
    onClose();
  };

  const renderChildren = (node, depth) => {
    const keys = Object.keys(node.children).sort();
    const limit = visibleLimits[node.key] || FOLDER_PAGE_SIZE;
    return (
      <>
        {keys
          .slice(0, limit)
          .map((key) => renderNode(node.children[key], depth))}
        {keys.length > limit && (
          <button
            type="button"
            onClick={() =>
              setVisibleLimits((previous) => ({
                ...previous,
                [node.key]: limit + FOLDER_PAGE_SIZE,
              }))
            }
            className="ml-3 px-3 py-2 text-xs font-semibold text-indigo-600 underline"
          >
            Show {Math.min(FOLDER_PAGE_SIZE, keys.length - limit)} more in{" "}
            {node.name} ({limit} of {keys.length})
          </button>
        )}
      </>
    );
  };

  // Render tree nodes recursively with dynamic indentation and custom badges
  const renderNode = (node, depth = 0) => {
    if (node.type === "test") {
      const test = node.test;
      const isTestSelected = selectedSet.has(test.index);
      const testState = isTestSelected ? "checked" : "unchecked";

      return (
        <div
          key={node.key}
          style={{ paddingLeft: `${depth * 16 + 12}px` }}
          className="flex items-center justify-between gap-4 py-1.5 px-3 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/10 rounded-lg text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CustomCheckbox
              state={testState}
              label={`Select ${test.title}`}
              disabled={preflighting}
              onChange={() => handleToggleSelect(test.index)}
            />

            <span
              className="font-medium text-gray-700 dark:text-gray-300 truncate"
              title={test.title}
            >
              {test.title}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-gray-400 text-[11px]">
              {test.questionsCount} Qs
            </span>
            <button
              type="button"
              onClick={() => handlePreviewTest(test.index)}
              disabled={preflighting}
              className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 dark:text-indigo-400 font-bold rounded transition-colors"
            >
              Preview
            </button>
          </div>
        </div>
      );
    }

    // Folder node
    const isExpanded = expandedNodes.has(node.key);
    const nodeState = getNodeSelectionState(node.tests);

    // Icon and badge styling based on nodeType
    const icon = isExpanded ? (
      <FolderOpen className="w-4 h-4 text-indigo-500 shrink-0" />
    ) : (
      <Folder className="w-4 h-4 text-indigo-500 shrink-0" />
    );

    let badgeColor =
      "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300";
    let typeLabel = "Folder";

    switch (node.nodeType) {
      case "examGroup":
        badgeColor =
          "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400";
        typeLabel = "Group";
        break;
      case "exam":
        badgeColor =
          "bg-amber-50 text-amber-700 dark:bg-amber-950/20 dark:text-amber-400";
        typeLabel = "Exam";
        break;
      case "series":
        badgeColor =
          "bg-teal-50 text-teal-700 dark:bg-teal-950/20 dark:text-teal-400";
        typeLabel = "Series";
        break;
      case "stage":
        badgeColor =
          "bg-sky-50 text-sky-700 dark:bg-sky-950/20 dark:text-sky-400";
        typeLabel = "Stage";
        break;
      case "subcategory":
        badgeColor =
          "bg-purple-50 text-purple-700 dark:bg-purple-950/20 dark:text-purple-400";
        typeLabel = `Subcat L${node.level}`;
        break;
    }

    return (
      <div key={node.key} className="space-y-1">
        <div
          style={{ paddingLeft: `${depth * 16}px` }}
          className="flex items-center gap-2 py-1.5 px-3 hover:bg-gray-100/70 dark:hover:bg-gray-800/20 rounded-lg cursor-pointer select-none font-semibold text-gray-800 dark:text-gray-200 text-xs"
        >
          <CustomCheckbox
            state={nodeState}
            label={`Select all tests in ${node.name}`}
            disabled={preflighting}
            onChange={() => handleToggleSubtree(node.tests, nodeState)}
          />

          <button
            type="button"
            onClick={() => toggleNode(node.key)}
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? "Collapse" : "Expand"} ${node.name}`}
            className="flex items-center gap-2 text-left min-w-0"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            )}
            {icon}
            <span
              className={`uppercase text-[11px] tracking-wider px-1.5 py-0.5 rounded font-bold mr-1 ${badgeColor}`}
            >
              {typeLabel}
            </span>
            <span className="capitalize">
              {String(node.name ?? "").replace(/[-_]/g, " ")}
            </span>
            <span className="text-[11px] text-gray-400 font-normal">
              ({node.tests.length} tests)
            </span>
          </button>
        </div>

        {isExpanded && (
          <div className="space-y-1">{renderChildren(node, depth + 1)}</div>
        )}
      </div>
    );
  };

  // Renders the Test Options (Test Edit UI equivalent)
  const renderTestDetails = (test) => {
    return (
      <div className="p-6 space-y-5 max-h-none md:max-h-[50vh] overflow-visible md:overflow-y-auto bg-gray-50 dark:bg-gray-950">
        {/* Basic Info */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Basic Metadata
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <span className="text-gray-400 block mb-1">Title</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.title || "--"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Short Title</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.shortTitle || "--"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Slug</span>
              <span className="font-semibold text-gray-900 dark:text-white font-mono">
                {test.slug || "--"}
              </span>
            </div>
            <div className="md:col-span-3 border-t border-gray-100 dark:border-gray-800 pt-3">
              <span className="text-gray-400 block mb-1">Description</span>
              <span className="text-gray-700 dark:text-gray-300 leading-relaxed">
                {test.description || "No description provided."}
              </span>
            </div>
          </div>
        </div>

        {/* Scoring & Configurations */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Scoring & Timing Options
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
            <div>
              <span className="text-gray-400 block mb-1">Duration</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.duration || 60} mins
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Total Questions</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.totalQuestions || 0} Qs
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Total Marks</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.totalMarks || 0} Marks
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Negative Marking</span>
              <span className="font-semibold text-red-600 dark:text-red-400">
                -{test.negativeMarking || 0}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Passing Marks</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.passingMarks || 0} Marks
              </span>
            </div>
          </div>
        </div>

        {/* UI Features */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Test Player UI Flags
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            <div>
              <span className="text-gray-400 block mb-1">Show Calculator</span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.showCalculator ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.showCalculator ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Show Timer</span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.showTimer !== false ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.showTimer !== false ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Allow Bookmarks</span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.allowBookmark !== false ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.allowBookmark !== false ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">
                Shuffle Questions
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.shuffleQuestions ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.shuffleQuestions ? "YES" : "NO"}
              </span>
            </div>
          </div>
        </div>

        {/* Proctoring & Security */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Proctoring & Security
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            <div>
              <span className="text-gray-400 block mb-1">
                Proctoring Enabled
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.proctoringEnabled ? "bg-red-50 text-red-700 dark:bg-red-950/20 dark:text-red-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.proctoringEnabled ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">
                Camera Monitoring
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.cameraMonitoring ? "bg-red-50 text-red-700 dark:bg-red-950/20 dark:text-red-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.cameraMonitoring ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">Tab Switch Limit</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.tabSwitchLimit || "No Limit"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">
                Copy/Paste Disabled
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.copyPasteDisabled ? "bg-red-50 text-red-700 dark:bg-red-950/20 dark:text-red-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.copyPasteDisabled ? "YES" : "NO"}
              </span>
            </div>
          </div>
        </div>

        {/* Adaptive & Additional Features */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Adaptive & Additional Features
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-xs">
            <div>
              <span className="text-gray-400 block mb-1">Adaptive Mode</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {test.adaptiveTest
                  ? test.adaptiveAlgorithm || "Enabled"
                  : "Disabled"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">
                Leaderboard Enabled
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.leaderboardEnabled !== false ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.leaderboardEnabled !== false ? "YES" : "NO"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block mb-1">
                Certificate Enabled
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold inline-block ${test.certificateEnabled ? "bg-green-50 text-green-700 dark:bg-green-950/20 dark:text-green-400" : "bg-gray-100 text-gray-500 dark:bg-gray-800"}`}
              >
                {test.certificateEnabled ? "YES" : "NO"}
              </span>
            </div>
          </div>
        </div>

        {/* Section Configurations */}
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            Section Configurations
          </h4>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800 text-xs text-left">
              <thead className="bg-gray-50 dark:bg-gray-800/50 text-gray-500 font-bold uppercase">
                <tr>
                  <th className="px-4 py-2">Section Name</th>
                  <th className="px-4 py-2">Subject ID</th>
                  <th className="px-4 py-2 text-center">Questions</th>
                  <th className="px-4 py-2 text-center">Marks per Q</th>
                  <th className="px-4 py-2 text-center">Negative Mark</th>
                  <th className="px-4 py-2 text-center">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800 text-gray-700 dark:text-gray-300">
                {test.sections?.map((sec, idx) => (
                  <tr
                    key={idx}
                    className="hover:bg-gray-50/50 dark:hover:bg-gray-800/30"
                  >
                    <td className="px-4 py-2.5 font-semibold text-gray-900 dark:text-white">
                      {sec.name}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {sec.subjectId || "--"}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {sec.questions?.length || 0}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      +{sec.positiveMarks || 2}
                    </td>
                    <td className="px-4 py-2.5 text-center text-red-600">
                      -{sec.negativeMarks || 0.5}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {sec.duration
                        ? `${Math.round(sec.duration / 60)} mins (${sec.duration} sec)`
                        : "No Limit"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  const modalContent = (
    <DialogSurface
      label="Full Test Import"
      onDismiss={handleClose}
      dismissDisabled={importing || uploading || preflighting}
      aria-busy={importing || uploading || preflighting}
      closeOnBackdrop

      className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto animate-fade-in"
    >
      <div className="bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl w-full max-w-5xl overflow-hidden max-h-[94vh] sm:max-h-[90vh] flex flex-col shadow-2xl transition-all duration-300 border border-gray-200 dark:border-gray-800">
        {/* Header */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0 bg-gray-50/75 dark:bg-gray-800/75">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 bg-indigo-100 dark:bg-indigo-900/30 rounded-lg flex items-center justify-center shrink-0">
              <FileJson className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white truncate">
                {step === 1 && "Upload Full Test"}
                {step === 2 && "Select Tests to Import"}
                {step === 3 && `Preview: ${previewTest?.title || "Loading..."}`}
                {step === 4 && "Import Progress & Summary"}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {step === 1 &&
                  "Upload a single test or a bulk file containing multiple tests"}
                {step === 2 &&
                  `Found ${tests.length} tests in file. Select which ones to import.`}
                {step === 3 &&
                  "Review sections and questions before committing"}
                {step === 4 && "Importing selected papers into database"}
              </p>
            </div>
          </div>
          <button
            disabled={stopping || (!importing && (uploading || preflighting))}
            type="button"
            onClick={importing ? handleAbort : handleClose}
            className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors min-w-[40px] min-h-[40px] flex items-center justify-center shrink-0"
            title={importing ? "Abort import" : "Close"}
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        {/* Tab switcher for Step 3 Preview */}
        {step === 3 && previewTest && (
          <div className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-4 sm:px-6 py-2 flex gap-4 shrink-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActivePreviewTab("details")}
              className={`pb-2 pt-1 text-xs font-bold border-b-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 rounded-t whitespace-nowrap ${
                activePreviewTab === "details"
                  ? "border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400"
                  : "border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              }`}
            >
              📝 Test Details & Settings
            </button>
            <button
              type="button"
              onClick={() => setActivePreviewTab("questions")}
              className={`pb-2 pt-1 text-xs font-bold border-b-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 rounded-t whitespace-nowrap ${
                activePreviewTab === "questions"
                  ? "border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400"
                  : "border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              }`}
            >
              ❓ Sections & Questions (
              {(previewTest.sections || []).reduce(
                (sum, s) => sum + (s.questions || []).length,
                0,
              )}{" "}
              Qs)
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-3.5 sm:p-6 overflow-y-auto flex-1 bg-white dark:bg-gray-900 min-h-0">
          {/* STEP 1: UPLOAD & VALIDATE */}
          {step === 1 && (
            <div className="space-y-6">
              {/* File input */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Select JSON or TRST File
                </label>
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDragEnter={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (abortControllerRef.current) return;
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped && validateFile(dropped)) {
                      setUploadSessionId(null);
                      setPreflight(null);
                      setFile(dropped);
                      setTests([]);
                      setSchemaValidation(null);
                    }
                  }}
                  className="border-2 border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-8 text-center hover:border-indigo-500 dark:hover:border-indigo-400 transition-all cursor-pointer bg-gray-50/50 dark:bg-gray-800/20"
                >
                  <input
                    type="file"
                    accept=".json,.trst"
                    onChange={handleFileChange}
                    disabled={uploading}
                    className="hidden"
                    id="full-test-file-input"
                  />

                  <label
                    htmlFor="full-test-file-input"
                    className="cursor-pointer block"
                  >
                    <FileJson className="w-12 h-12 text-indigo-500 dark:text-indigo-400 mx-auto mb-3" />
                    {file ? (
                      <div>
                        <p className="text-base text-gray-800 dark:text-gray-200 font-semibold truncate max-w-md mx-auto">
                          {file.name}
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          {(file.size / (1024 * 1024)).toFixed(2)} MB
                        </p>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Click or drag to select a JSON or TRST file
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          Full-test JSON or TRST v1 package, up to 50 MB
                          expanded
                        </p>
                      </>
                    )}
                  </label>
                </div>
              </div>

              {/* Storage mode toggle */}
              <div className="flex items-start gap-3 p-4 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/50 rounded-xl">
                <FileJson className="w-5 h-5 text-blue-600 dark:text-blue-500 mt-0.5 shrink-0" />
                <div className="flex-1">
                  <label className="text-sm font-semibold text-blue-800 dark:text-blue-200">
                    Storage Mode
                  </label>
                  <p className="text-xs text-blue-700/80 dark:text-blue-300 mt-1 mb-3 leading-relaxed">
                    Choose where to store test content. JSON file mode saves
                    question content to the filesystem (saves DB space on
                    Supabase free plan).
                  </p>
                  <div className="flex gap-3 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setStorageMode("database")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                        storageMode === "database"
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-blue-200 dark:border-blue-900/50 text-blue-700 dark:text-blue-300 hover:border-blue-400"
                      }`}
                    >
                      Upload to DB
                    </button>
                    <button
                      type="button"
                      onClick={() => setStorageMode("json-file")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                        storageMode === "json-file"
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-blue-200 dark:border-blue-900/50 text-blue-700 dark:text-blue-300 hover:border-blue-400"
                      }`}
                    >
                      Save as JSON file
                    </button>
                  </div>
                </div>
              </div>

              {/* Expected structure hint */}
              <details className="bg-gray-50 dark:bg-gray-800/30 border border-gray-200 dark:border-gray-800 rounded-xl">
                <summary className="px-4 py-3 text-xs font-semibold text-gray-600 dark:text-gray-400 cursor-pointer select-none hover:bg-gray-100/50 dark:hover:bg-gray-800 transition-colors rounded-xl">
                  Expected JSON format details
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-gray-100 dark:border-gray-800">
                  <pre className="text-[11px] text-gray-500 dark:text-gray-400 overflow-x-auto bg-gray-900 p-3 rounded-lg leading-relaxed">{`[
  {
    "id": "ssc-cgl-2025-paper-1",
    "title": "SSC CGL 2025 Tier 1 - 01 Dec 2022 - Shift 1",
    "examCategoryId": "ssc", "examId": "ssc-cgl", "stageId": "tier-1-pre",
    "testSeriesId": "ssc-cgl-2026", "categoryId": "2025",
    "duration": 60, "totalQuestions": 100, "totalMarks": 200,
    "sections": [
      {
        "name": "General Intelligence", "subjectId": "reasoning",
        "questions": [
          {
            "id": "q-1", "question": "What is 2 + 2?",
            "options": ["3", "4", "5", "6"], "correctAnswer": 2,
            "solution": "2 + 2 is equal to 4."
          }
        ]
      }
    ]
  }
]`}</pre>
                </div>
              </details>
            </div>
          )}

          {/* STEP 2: SELECT TESTS (SPLIT SCREEN: HIERARCHY LEFT, ALERTS RIGHT) */}
          {step === 2 && (
            <div className="grid grid-cols-1 md:grid-cols-5 gap-6 h-auto md:h-[55vh]">
              {/* Left Side: Collapsible Hierarchy Tree (3 cols) */}
              <div className="md:col-span-3 flex flex-col h-auto md:h-full overflow-visible md:overflow-hidden space-y-3 pr-2">
                {/* Search & Selection Count */}
                <div className="flex gap-3 items-center justify-between shrink-0">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                    <input
                      type="text"
                      aria-label="Search by title or subcategory"
                      placeholder="Search by title, subcategory..."
                      value={searchQuery}
                      onChange={(e) => {
                        const query = e.target.value;
                        setSearchQuery(query);
                        setVisibleLimits({});
                        const matches = filterTests(tests, query);
                        if (matches.length <= AUTO_EXPAND_LIMIT) {
                          setExpandedNodes(
                            collectFolderKeys(buildHierarchy(matches)),
                          );
                        }
                      }}
                      className="pl-9 pr-4 py-2 w-full border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2.5 py-1.5 rounded-lg shrink-0">
                    Selected: {selectedIndices.length} / {tests.length}
                  </div>
                </div>

                {/* Tree scrollable container */}
                <div className="flex-1 border border-gray-200 dark:border-gray-800 rounded-xl p-4 bg-white dark:bg-gray-900 overflow-y-auto space-y-2">
                  {Object.keys(hierarchyTree.children || {}).length === 0 ? (
                    <div className="text-center py-8 text-gray-400 dark:text-gray-500 text-xs font-medium">
                      No tests match your search query.
                    </div>
                  ) : (
                    renderChildren(hierarchyTree, 0)
                  )}
                </div>
              </div>

              {/* Right Side: Schema Validation Alerts & Settings (2 cols) */}
              <div className="md:col-span-2 flex flex-col h-auto md:h-full overflow-visible md:overflow-y-auto border-t md:border-t-0 md:border-l border-gray-200 dark:border-gray-800 pt-4 md:pt-0 md:pl-6 space-y-4">
                <div className="shrink-0 border-b border-gray-100 dark:border-gray-800 pb-2">
                  <h3 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                    Schema Validation Status
                  </h3>
                </div>

                {schemaValidation ? (
                  <div className="space-y-4">
                    {/* Missing Core Fields Alert */}
                    {schemaValidation.missingFields?.test?.length > 0 ? (
                      <div className="p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-xl space-y-2.5">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4.5 h-4.5 text-red-600 dark:text-red-500 shrink-0" />
                          <h4 className="text-xs font-bold text-red-800 dark:text-red-300">
                            Missing Core Fields
                          </h4>
                        </div>
                        <p className="text-[11px] text-red-700 dark:text-red-400 leading-relaxed">
                          The following expected fields are missing. The
                          importer will use default fallbacks:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {schemaValidation.missingFields.test.map((f, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300 text-[11px] font-semibold rounded"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-900/30 rounded-xl flex items-center gap-2">
                        <CheckCircle className="w-4 h-4 text-green-600 dark:text-green-500 shrink-0" />
                        <p className="text-[11px] font-semibold text-green-800 dark:text-green-300">
                          All core test fields are present.
                        </p>
                      </div>
                    )}

                    {/* Extra Fields Alert */}
                    {schemaValidation.extraFields?.test?.length > 0 ? (
                      <div className="p-4 bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/50 rounded-xl space-y-2.5">
                        <div className="flex items-center gap-2">
                          <Info className="w-4.5 h-4.5 text-blue-600 dark:text-blue-500 shrink-0" />
                          <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300">
                            Extra Fields Ignored
                          </h4>
                        </div>
                        <p className="text-[11px] text-blue-700 dark:text-blue-400 leading-relaxed">
                          These fields are in the JSON but not in the database.
                          They will be ignored:
                        </p>
                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                          {schemaValidation.extraFields.test.map((f, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 text-[11px] font-medium rounded"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-900/30 rounded-xl flex items-center gap-2">
                        <Info className="w-4 h-4 text-blue-600 dark:text-blue-500 shrink-0" />
                        <p className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                          No extra fields detected in the JSON structure.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-6 text-gray-400 text-xs">
                    No schema data loaded.
                  </div>
                )}

                {/* Settings Block */}
                <div className="bg-gray-50 dark:bg-gray-800/30 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3 mt-auto">
                  <h4 className="text-[11px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                    Import Settings
                  </h4>
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      id="strict-import-toggle"
                      checked={strict}
                      disabled={preflighting}
                      onChange={(e) => {
                        setStrict(e.target.checked);
                        setPreflight(null);
                      }}
                      className="w-3.5 h-3.5 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500 mt-0.5 cursor-pointer"
                    />

                    <label
                      htmlFor="strict-import-toggle"
                      className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 cursor-pointer select-none"
                    >
                      Enable Strict Taxonomy matching
                    </label>
                  </div>
                  <p className="text-[11px] text-gray-500 leading-relaxed">
                    If checked, the import will fail if any referenced exam,
                    stage, test series, or subject does not already exist in the
                    database.
                  </p>
                </div>
                {preflight?.strict === strict && (
                  <div
                    role="status"
                    className="rounded-xl border border-gray-200 dark:border-gray-700 p-3"
                  >
                    <h4 className="text-xs font-semibold">Dry-run results</h4>
                    {preflight.results
                      .filter(({ index }) => selectedSet.has(index))
                      .map((item) => (
                        <details key={item.index} className="mt-2 text-xs">
                          <summary className="cursor-pointer">
                            {item.title || `Test ${item.index + 1}`} —{" "}
                            {item.errors.length} errors, {item.warnings.length}{" "}
                            warnings
                          </summary>
                          <ul className="mt-1 space-y-1">
                            {item.errors.map((error, index) => (
                              <li
                                key={index}
                                className="text-rose-700 dark:text-rose-300"
                              >
                                {formatImportDiagnostic(error)}
                              </li>
                            ))}
                            {item.warnings.map((warning, index) => (
                              <li key={`warning-${index}`}>
                                {formatImportDiagnostic(warning)}
                              </li>
                            ))}
                          </ul>
                        </details>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: DETAILED TEST & QUESTION PREVIEW PANEL */}
          {step === 3 && (
            <div className="h-auto md:h-[55vh] flex flex-col -m-6 bg-gray-50 dark:bg-gray-950 animate-fade-in">
              {loadingPreview ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading test structure"
                  className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0"
                >
                  <span className="sr-only">Loading test structure...</span>

                  {/* Left Sidebar Sections Skeleton */}
                  <div
                    aria-hidden="true"
                    className="w-full md:w-56 bg-white dark:bg-gray-900 border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-800 p-4 flex flex-row md:flex-col gap-2 overflow-hidden shrink-0"
                  >
                    <div className="skeleton-enhanced h-3 w-16 rounded mb-2 hidden md:block" />
                    {[0, 1, 2, 3].map((secIdx) => (
                      <div
                        key={secIdx}
                        className="skeleton-enhanced h-9 w-28 md:w-full rounded-xl shrink-0"
                      />
                    ))}
                  </div>

                  {/* Right Side Questions Preview Skeleton */}
                  <div
                    aria-hidden="true"
                    className="flex-1 p-4 md:p-6 space-y-5 overflow-hidden"
                  >
                    <div className="border-b border-gray-200 dark:border-gray-800 pb-3 flex justify-between items-center">
                      <div className="skeleton-enhanced h-4 w-36 rounded" />
                      <div className="skeleton-enhanced h-3.5 w-24 rounded" />
                    </div>

                    {[0, 1, 2].map((qIdx) => (
                      <div
                        key={qIdx}
                        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4"
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="skeleton-enhanced h-5 w-12 rounded-full" />
                          <div className="skeleton-enhanced h-3.5 w-28 rounded" />
                        </div>
                        <div className="space-y-2">
                          <div className="skeleton-enhanced h-4 w-full rounded" />
                          <div className="skeleton-enhanced h-4 w-5/6 rounded" />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {[0, 1, 2, 3].map((optIdx) => (
                            <div
                              key={optIdx}
                              className="skeleton-enhanced h-10 rounded-lg"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : previewTest ? (
                activePreviewTab === "details" ? (
                  // TAB 1: Test Details & Settings
                  renderTestDetails(previewTest)
                ) : (
                  // TAB 2: Sections & Questions
                  <div className="flex-1 flex flex-col md:flex-row overflow-visible md:overflow-hidden min-h-0">
                    {/* Left sidebar - Sections */}
                    <div className="w-full md:w-56 bg-white dark:bg-gray-900 border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-800 p-4 flex flex-row md:flex-col gap-2 overflow-x-auto md:overflow-y-auto shrink-0">
                      <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 hidden md:block">
                        Sections
                      </h4>
                      {(previewTest.sections || []).map((sec, sIdx) => (
                        <button
                          key={sIdx}
                          type="button"
                          onClick={() => setActivePreviewSectionIndex(sIdx)}
                          className={`w-auto md:w-full px-3 py-2.5 text-left text-xs font-semibold rounded-xl flex items-center justify-between gap-3 shrink-0 md:shrink transition-all ${
                            activePreviewSectionIndex === sIdx
                              ? "bg-indigo-600 text-white shadow-md shadow-indigo-200 dark:shadow-none"
                              : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                          }`}
                        >
                          <span className="truncate pr-2">
                            {sec.name || `Section ${sIdx + 1}`}
                          </span>
                          <span
                            className={`text-[11px] px-1.5 py-0.5 rounded-full font-bold ${
                              activePreviewSectionIndex === sIdx
                                ? "bg-indigo-700 text-white"
                                : "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400"
                            }`}
                          >
                            {(sec.questions || []).length}
                          </span>
                        </button>
                      ))}
                    </div>

                    {/* Right side - Questions list */}
                    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-visible md:overflow-y-auto">
                      <div className="border-b border-gray-200 dark:border-gray-800 pb-3 mb-4 flex justify-between items-center bg-transparent">
                        <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">
                          {previewTest.sections?.[activePreviewSectionIndex]
                            ?.name || "Questions"}
                        </h4>
                        <span className="text-xs text-gray-500">
                          Showing{" "}
                          {
                            (
                              previewTest.sections?.[activePreviewSectionIndex]
                                ?.questions || []
                            ).length
                          }{" "}
                          questions
                        </span>
                      </div>

                      {(
                        previewTest.sections?.[activePreviewSectionIndex]
                          ?.questions || []
                      ).map((q, qIdx) => {
                        const qTextEn = q.text?.en || q.question || "";
                        const qTextHi =
                          q.text?.hi || q.text?.hn || q.question_text_hi || "";

                        const qOptionsEn =
                          q.options_bilingual?.en || q.options || [];
                        const qOptionsHi =
                          q.options_bilingual?.hi ||
                          q.options_bilingual?.hn ||
                          [];

                        const qExpEn =
                          q.solution_bilingual?.en ||
                          q.solution ||
                          q.explanation ||
                          "";
                        const qExpHi =
                          q.solution_bilingual?.hi ||
                          q.solution_bilingual?.hn ||
                          "";

                        // correctAnswer is 1-indexed in JSON (or letter/key variant). Convert to 0-indexed for UI.
                        let correctIdx = -1;
                        if (typeof q.correctAnswer === "number") {
                          correctIdx = q.correctAnswer - 1;
                        } else if (typeof q.correct_option_id === "number") {
                          correctIdx = q.correct_option_id;
                        } else if (
                          q.correctAnswer ||
                          q.answer ||
                          q.correctOption
                        ) {
                          const rawVal =
                            q.correctAnswer ?? q.answer ?? q.correctOption;
                          const letterMap = {
                            A: 0,
                            B: 1,
                            C: 2,
                            D: 3,
                            E: 4,
                            F: 5,
                          };
                          const upper = String(rawVal).trim().toUpperCase();
                          if (letterMap[upper] !== undefined) {
                            correctIdx = letterMap[upper];
                          } else {
                            const parsed = parseInt(upper, 10);
                            if (!isNaN(parsed))
                              correctIdx = parsed >= 1 ? parsed - 1 : parsed;
                          }
                        }

                        return (
                          <div
                            key={q.id || qIdx}
                            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5 shadow-sm space-y-4 font-sans"
                          >
                            <div className="flex justify-between items-start gap-4">
                              <span className="px-2.5 py-0.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 text-xs font-bold rounded-full shrink-0">
                                Q {qIdx + 1}
                              </span>
                              <div className="flex gap-2 text-xs text-gray-500">
                                <span>Marks: {q.marks || 2}</span>
                                <span>•</span>
                                <span className="capitalize">
                                  {q.difficulty || "medium"}
                                </span>
                              </div>
                            </div>

                            {/* Question Text with KaTeX Math Support */}
                            <div className="space-y-2">
                              {qTextEn && (
                                <div className="text-sm text-gray-800 dark:text-gray-200 font-medium leading-relaxed">
                                  <MathRenderer content={qTextEn} />
                                </div>
                              )}
                              {qTextHi && (
                                <div className="text-sm text-gray-600 dark:text-gray-300 font-medium leading-relaxed border-t border-dashed border-gray-200 dark:border-gray-800 pt-2">
                                  <MathRenderer content={qTextHi} />
                                </div>
                              )}
                            </div>

                            {/* Options */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                              {qOptionsEn.map((opt, optIdx) => {
                                const isCorrect = optIdx === correctIdx;
                                const optLetter =
                                  optIdx < 26
                                    ? String.fromCharCode(65 + optIdx)
                                    : String(optIdx + 1);
                                return (
                                  <div
                                    key={optIdx}
                                    className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
                                      isCorrect
                                        ? "bg-green-50 dark:bg-green-950/20 border-green-500 text-green-900 dark:text-green-300"
                                        : "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300"
                                    }`}
                                  >
                                    <div className="flex-1 min-w-0">
                                      <span className="font-bold mr-2">
                                        {optLetter}.
                                      </span>
                                      <span className="inline-block">
                                        <MathRenderer
                                          content={opt}
                                          inline={true}
                                        />
                                      </span>

                                      {qOptionsHi[optIdx] && (
                                        <div className="text-[11px] text-gray-400 dark:text-gray-500 mt-1 border-t border-dashed border-gray-100 dark:border-gray-800/60 pt-1">
                                          <MathRenderer
                                            content={qOptionsHi[optIdx]}
                                            inline={true}
                                          />
                                        </div>
                                      )}
                                    </div>
                                    {isCorrect && (
                                      <Check className="w-4 h-4 text-green-600 dark:text-green-500 shrink-0" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {/* Explanation */}
                            {(qExpEn || qExpHi) && (
                              <div className="mt-4 p-3.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-800 rounded-lg text-xs leading-relaxed">
                                <span className="font-bold text-gray-800 dark:text-gray-200 block mb-1">
                                  Explanation:
                                </span>
                                {qExpEn && (
                                  <div className="text-gray-600 dark:text-gray-400">
                                    <MathRenderer content={qExpEn} />
                                  </div>
                                )}
                                {qExpHi && (
                                  <div className="text-gray-500 mt-2 border-t border-dashed border-gray-200 dark:border-gray-800 pt-2">
                                    <MathRenderer content={qExpHi} />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : (
                <div className="flex-1 flex items-center justify-center text-gray-400">
                  No preview available.
                </div>
              )}
            </div>
          )}

          {/* STEP 4: IMPORT PROGRESS & RESULTS */}
          {step === 4 && (
            <div className="space-y-6 animate-fade-in">
              {importing ? (
                <div className="flex flex-col items-center justify-center p-6 sm:p-8 gap-5 text-center">
                  <Loader2 className="w-10 h-10 text-indigo-600 dark:text-indigo-400 animate-spin" />

                  <div className="w-full max-w-md space-y-2">
                    <h3 className="text-base font-bold text-gray-900 dark:text-white">
                      Importing: {importProgress.current} /{" "}
                      {importProgress.total} (
                      {Math.round(
                        (importProgress.current / importProgress.total) * 100,
                      )}
                      %)
                    </h3>
                    <p className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold truncate max-w-xs mx-auto">
                      {importProgress.currentTitle}
                    </p>

                    <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
                      <div
                        className="bg-indigo-600 h-2.5 rounded-full transition-all duration-300"
                        style={{
                          width: `${(importProgress.current / importProgress.total) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  <p className="text-xs text-gray-400 dark:text-gray-500 max-w-xs">
                    Please do not close this window or navigate away while the
                    import is in progress.
                  </p>
                  <button
                    type="button"
                    onClick={handleAbort}
                    disabled={stopping}
                    className="mt-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs sm:text-sm font-semibold transition-all shadow-sm"
                  >
                    {stopping ? "Stopping…" : "Stop Import"}
                  </button>
                </div>
              ) : importResult ? (
                <div className="space-y-6">
                  {importResult.failed?.length === 0 ? (
                    <div className="flex items-center gap-3 p-4 bg-green-50 dark:bg-green-950/10 border border-green-200 dark:border-green-900/30 rounded-xl">
                      <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-500 shrink-0" />
                      <div>
                        <h3 className="text-base font-bold text-green-900 dark:text-green-300">
                          Import Completed Successfully
                        </h3>
                        <p className="text-xs text-green-700 dark:text-green-400/90 mt-0.5">
                          Processed{" "}
                          {importResult.imported?.length +
                            importResult.failed?.length}{" "}
                          tests.
                        </p>
                      </div>
                    </div>
                  ) : importResult.imported?.length === 0 ? (
                    <div className="flex items-center gap-3 p-4 bg-red-50 dark:bg-red-950/10 border border-red-200 dark:border-red-900/30 rounded-xl">
                      <AlertTriangle className="w-6 h-6 text-red-600 dark:text-red-500 shrink-0" />
                      <div>
                        <h3 className="text-base font-bold text-red-900 dark:text-red-300">
                          {reviewCount
                            ? "Import Stopped — No Confirmed Imports"
                            : "Import Failed — No Tests Imported"}
                        </h3>
                        <p className="text-xs text-red-700 dark:text-red-400/90 mt-0.5">
                          {reviewCount
                            ? `${failedCount} failed, ${unconfirmedCount} unconfirmed, ${notAttemptedCount} not attempted. Check saved drafts before retrying any unconfirmed tests.`
                            : `All ${failedCount} selected test(s) failed. See errors below.`}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 p-4 bg-amber-50 dark:bg-amber-950/10 border border-amber-200 dark:border-amber-900/30 rounded-xl">
                      <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-500 shrink-0" />
                      <div>
                        <h3 className="text-base font-bold text-amber-900 dark:text-amber-300">
                          Import Partially Completed
                        </h3>
                        <p className="text-xs text-amber-700 dark:text-amber-400/90 mt-0.5">
                          {importResult.imported?.length} test(s) imported,{" "}
                          {failedCount} failed
                          {reviewCount
                            ? `, ${unconfirmedCount} unconfirmed, ${notAttemptedCount} not attempted`
                            : ""}
                          .
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Success list */}
                    <div className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden bg-white dark:bg-gray-900">
                      <div className="px-4 py-2.5 bg-green-50/50 dark:bg-green-950/20 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center">
                        <span className="text-xs font-bold text-green-800 dark:text-green-400">
                          Succeeded ({importResult.imported?.length || 0})
                        </span>
                      </div>
                      <div className="p-4 max-h-48 overflow-y-auto space-y-2.5">
                        {importResult.imported?.length === 0 ? (
                          <p className="text-xs text-gray-400 dark:text-gray-500">
                            None
                          </p>
                        ) : (
                          importResult.imported.map((item, i) => (
                            <div
                              key={i}
                              className="flex items-start gap-2 text-xs"
                            >
                              <CheckCircle className="w-3.5 h-3.5 text-green-500 mt-0.5 shrink-0" />
                              <div>
                                <p className="font-semibold text-gray-800 dark:text-gray-200">
                                  {item.testTitle}
                                </p>
                                <p className="text-[11px] text-gray-500 mt-0.5">
                                  Imported {item.questionsCreated} questions in{" "}
                                  {item.sectionsCreated} sections
                                </p>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Failure list */}
                    <div className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden bg-white dark:bg-gray-900">
                      <div className="px-4 py-2.5 bg-red-50/50 dark:bg-red-950/20 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center">
                        <span className="text-xs font-bold text-red-800 dark:text-red-400">
                          {reviewCount
                            ? "Failed / unconfirmed / not attempted"
                            : "Failed"}{" "}
                          ({importResult.failed?.length || 0})
                        </span>
                      </div>
                      <div className="p-4 max-h-48 overflow-y-auto space-y-2.5">
                        {importResult.failed?.length === 0 ? (
                          <p className="text-xs text-gray-400 dark:text-gray-500">
                            None
                          </p>
                        ) : (
                          importResult.failed.map((item, i) => (
                            <div
                              key={i}
                              className="flex items-start gap-2 text-xs"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 text-red-500 mt-0.5 shrink-0" />
                              <div>
                                <p className="font-semibold text-gray-800 dark:text-gray-200">
                                  {item.testTitle || `Test #${item.index}`}
                                </p>
                                <p className="text-[11px] text-red-500 mt-0.5 font-medium">
                                  {item.error}
                                </p>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-t border-gray-200 dark:border-gray-700 flex flex-col-reverse sm:flex-row sm:justify-between gap-2 sm:gap-3 shrink-0 bg-gray-50/90 dark:bg-gray-800/90">
          <div>
            {step === 3 && (
              <button
                type="button"
                onClick={backToList}
                className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs sm:text-sm font-semibold transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to List
              </button>
            )}
          </div>
          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3">
            <button
              aria-label="Close dialog"
              type="button"
              onClick={(event) => {
                if (!(importing || uploading || preflighting))
                  handleClose(event);
              }}
              disabled={uploading || importing || preflighting}
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50 text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300 transition-colors text-center"
            >
              {step === 4 && !importing ? "Close" : "Cancel"}
            </button>

            {step === 1 && (
              <button
                type="button"
                onClick={handleUploadAndValidate}
                disabled={!file || uploading}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-xs sm:text-sm font-semibold shadow-md shadow-indigo-100 dark:shadow-none transition-all text-center"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Uploading...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    Upload & Validate
                  </>
                )}
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                onClick={handlePreflight}
                disabled={
                  selectedIndices.length === 0 || importing || preflighting
                }
                className="w-full sm:w-auto px-4 py-2 rounded-lg border border-indigo-300 text-indigo-700 dark:text-indigo-200 text-xs font-semibold disabled:opacity-50"
              >
                {preflighting ? "Checking selected tests…" : "Dry run selected"}
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                onClick={handleImportSelected}
                disabled={
                  selectedIndices.length === 0 || importing || preflighting
                }
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-xs sm:text-sm font-semibold shadow-md shadow-indigo-100 dark:shadow-none transition-all text-center"
              >
                <CheckCircle className="w-4 h-4" />
                Import Selected ({selectedIndices.length})
                {storageMode === "json-file" ? " → JSON" : ""}
              </button>
            )}
          </div>
        </div>
      </div>
    </DialogSurface>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
};

export default FullTestImportModal;
