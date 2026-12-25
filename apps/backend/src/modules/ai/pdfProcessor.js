import { ragService } from "./rag.service.js";
import { assertDocumentName, RAG_MAX_DOCUMENT_BYTES } from "./ragChunking.js";
import { assertRagIngestionAuthorized } from "./ragIngestionGuard.js";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import logger from "../../infrastructure/logger/logger.js";

const execFileAsync = promisify(execFile);

// ESM equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_CONCURRENT_PDFS = 2;
let activePdfJobs = 0;

export const pdfProcessor = {
  /**
   * Process and extract text from a file buffer (gracefully handling plain text or PDF format)
   */
  async processFile(documentName, buffer) {
    assertRagIngestionAuthorized();
    assertDocumentName(documentName);
    if (activePdfJobs >= MAX_CONCURRENT_PDFS) {
      throw new Error("Document processor busy; please retry shortly");
    }
    if (!Buffer.isBuffer(buffer)) {
      throw new TypeError("Document input must be a Buffer");
    }
    activePdfJobs++;
    let text = "";
    try {
      // 20MB input cap — oversized uploads fail fast before temp-file + spawn
      const MAX_PDF_BYTES = 20 * 1024 * 1024;
      if (buffer.length > MAX_PDF_BYTES) {
        throw new Error("Document exceeds 20MB size limit");
      }
      // Basic text file / PDF format check
      const isPdf = buffer.slice(0, 4).toString() === "%PDF";

      if (isPdf) {
        // PDF text extraction using Docling (MIT) when installed
        const tempDir = await fs.mkdtemp(
          path.join(os.tmpdir(), "trstprep-rag-"),
        );
        const tempPdfPath = path.join(tempDir, "source.pdf");
        const runExtract = async (pythonBin) => {
          const scriptPath = path.join(__dirname, "extract_pdf.py");
          return execFileAsync(pythonBin, [scriptPath, tempPdfPath], {
            maxBuffer: RAG_MAX_DOCUMENT_BYTES, // Same ceiling as document indexing
            timeout: 60000,
          });
        };
        try {
          await fs.writeFile(tempPdfPath, buffer, { flag: "wx", mode: 0o600 });
          const pythonBins =
            process.platform === "win32"
              ? ["python", "py", "python3"]
              : ["python3", "python"];
          let stdout;
          let lastErr;
          for (const bin of pythonBins) {
            try {
              ({ stdout } = await runExtract(bin));
              lastErr = null;
              // A successfully executed parser with empty output is not a
              // missing interpreter; do not repeat expensive extraction.
              break;
            } catch (err) {
              lastErr = err;
              // Only retry another interpreter binary when missing (ENOENT)
              if (err?.code !== "ENOENT") break;
            }
          }
          if (!stdout && lastErr) throw lastErr;
          text = stdout;
        } finally {
          // Cleanup even if writeFile or the extraction fails.
          await fs
            .rm(tempDir, { recursive: true, force: true })
            .catch((err) =>
              logger.error(
                { err },
                "[PDF Processor] Failed to clean up temp pdf",
              ),
            );
        }
      } else {
        // Reject malformed bytes instead of silently inserting replacement
        // characters into the course corpus.
        if (buffer.length > RAG_MAX_DOCUMENT_BYTES) {
          throw new Error(
            "Document exceeds the 4 MiB extracted-text indexing limit",
          );
        }
        text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(buffer);
      }

      if (!text || text.trim().length === 0) {
        throw new Error("No readable text found in document");
      }

      return await ragService.addDocument(documentName, text);
    } catch (error) {
      logger.error(
        { err: error, document: documentName },
        "[PDF Processor] Document processing failed",
      );
      throw error;
    } finally {
      activePdfJobs--;
    }
  },
};
