import os
import sys
from contextlib import redirect_stdout

MAX_PDF_BYTES = 50 * 1024 * 1024


def extract(pdf_path):
    if not pdf_path.lower().endswith(".pdf"):
        print("Error: only .pdf files are supported", file=sys.stderr)
        sys.exit(1)
    if not os.path.isfile(pdf_path):
        print(f"Error: PDF file not found: {pdf_path}", file=sys.stderr)
        sys.exit(1)
    if os.path.getsize(pdf_path) > MAX_PDF_BYTES:
        print("Error: PDF exceeds 50 MB size limit", file=sys.stderr)
        sys.exit(1)

    try:
        # The Node caller treats stdout as document content. Parsers may print
        # progress/OCR diagnostics (even for a document with no readable text);
        # never index these as if they were source material.
        with redirect_stdout(sys.stderr):
            try:
                # Prefer MIT-licensed Docling when installed
                from docling.document_converter import DocumentConverter
            except ImportError:
                if os.environ.get("ALLOW_AGPL_PYMUPDF4LLM") != "true":
                    print(
                        "Error: Docling (MIT) is not installed in .venv. Install optional "
                        "ai-ocr extra (`docling`) or explicitly set ALLOW_AGPL_PYMUPDF4LLM=true.",
                        file=sys.stderr,
                    )
                    sys.exit(2)
                import pymupdf4llm

                md_text = pymupdf4llm.to_markdown(pdf_path)
            else:
                converter = DocumentConverter()
                result = converter.convert(pdf_path)
                md_text = result.document.export_to_markdown()
        print(md_text)
    except Exception as e:
        print(f"Error during PDF extraction: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python extract_pdf.py <pdf_path>", file=sys.stderr)
        sys.exit(1)
    # Ensure stdout & stderr use utf-8 encoding on Windows
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    extract(sys.argv[1])
