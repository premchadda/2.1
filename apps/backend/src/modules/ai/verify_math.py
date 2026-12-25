"""
Safe optional SymPy math equivalence verifier (Stage 2).

Reads a JSON payload on stdin:
  {"lhs": "x^2 - 1", "rhs": "(x - 1)*(x + 1)", "numericTolerance": 1e-6}

Outputs strictly one JSON object on stdout:
  {"available": true, "equivalent": true, "difference": "0", "method": "symbolic"}
or when SymPy is missing / input is unsafe:
  {"available": false, "equivalent": null, "reason": "..."}

Security: never invokes Python eval() on untrusted strings; restricts parsing to
SymPy's safe parse_expr local_dict allowlist, normalizes '^' to '**', and enforces
maximum expression length.
"""

import json
import math
import re
import sys

MAX_EXPR_LENGTH = 256
# Reject suspicious characters/constructs before parsing
FORBIDDEN_PATTERN = re.compile(r"(__|import|lambda|exec|eval|open|os\.|sys\.|[\[\]{};\\])")


def _emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def _normalize_expr(raw):
    text = str(raw or "").strip()
    if not text:
        raise ValueError("Empty expression")
    if len(text) > MAX_EXPR_LENGTH:
        raise ValueError("Expression exceeds length limit")
    if FORBIDDEN_PATTERN.search(text):
        raise ValueError("Unsupported token in expression")
    # Common math notation -> Python/SymPy syntax
    text = text.replace("^", "**").replace("×", "*").replace("÷", "/").replace("−", "-")
    return text


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

    try:
        import sympy as sp
        from sympy.parsing.sympy_parser import (
            convert_xor,
            implicit_multiplication_application,
            parse_expr,
            standard_transformations,
        )
    except ImportError:
        _emit({"available": False, "equivalent": None, "reason": "sympy_not_installed"})
        return

    try:
        raw_input = sys.stdin.read(4096)
        payload = json.loads(raw_input or "{}")
        lhs_raw = _normalize_expr(payload.get("lhs"))
        rhs_raw = _normalize_expr(payload.get("rhs"))
        tol = float(payload.get("numericTolerance", 1e-6))
        if not math.isfinite(tol) or tol < 0:
            tol = 1e-6
    except Exception as exc:
        _emit({"available": True, "equivalent": None, "reason": f"invalid_input: {exc}"})
        return

    # Restricted safe symbol/function namespace
    allowed_locals = {
        "pi": sp.pi,
        "e": sp.E,
        "E": sp.E,
        "oo": sp.oo,
        "sqrt": sp.sqrt,
        "abs": sp.Abs,
        "sin": sp.sin,
        "cos": sp.cos,
        "tan": sp.tan,
        "cot": sp.cot,
        "sec": sp.sec,
        "csc": sp.csc,
        "asin": sp.asin,
        "acos": sp.acos,
        "atan": sp.atan,
        "log": sp.log,
        "ln": sp.log,
        "exp": sp.exp,
        "Rational": sp.Rational,
        "Integer": sp.Integer,
        "Float": sp.Float,
    }
    transformations = standard_transformations + (
        implicit_multiplication_application,
        convert_xor,
    )

    # Strictly minimal safe globals required by SymPy's AST rewrite (no builtins!)
    safe_globals = {
        "__builtins__": {},
        "Symbol": sp.Symbol,
        "Integer": sp.Integer,
        "Float": sp.Float,
        "Rational": sp.Rational,
    }
    try:
        lhs = parse_expr(
            lhs_raw,
            local_dict=allowed_locals,
            global_dict=safe_globals,
            transformations=transformations,
            evaluate=True,
        )
        rhs = parse_expr(
            rhs_raw,
            local_dict=allowed_locals,
            global_dict=safe_globals,
            transformations=transformations,
            evaluate=True,
        )
        diff = sp.simplify(lhs - rhs)
        if diff == 0:
            _emit(
                {
                    "available": True,
                    "equivalent": True,
                    "difference": "0",
                    "method": "symbolic",
                }
            )
            return

        # Check numeric tolerance when difference is free of symbols
        if len(diff.free_symbols) == 0:
            numeric = complex(diff.evalf())
            if abs(numeric.imag) <= tol and abs(numeric.real) <= tol:
                _emit(
                    {
                        "available": True,
                        "equivalent": True,
                        "difference": str(diff),
                        "method": "numeric_tolerance",
                    }
                )
                return

        _emit(
            {
                "available": True,
                "equivalent": False,
                "difference": str(diff)[:120],
                "method": "symbolic",
            }
        )
    except Exception as exc:
        _emit({"available": True, "equivalent": None, "reason": f"parse_error: {exc}"})


if __name__ == "__main__":
    main()
