# Stack Inspector

A full-stack application for operating and visualizing a LIFO stack of **signed 64-bit integers** (`-9223372036854775808` to `9223372036854775807`) with **O(1) minimum tracking** and exact decimal-string round-tripping.

## Features

- **Exact 64-bit precision**: Every value travels as a canonical decimal JSON string end to end (no `Number()` or `parseInt()` conversions, validated with `BigInt` on the client and strict ASCII-only parsing on the server).
- **Custom array-backed `MinStack`**: Uses two parallel primitive `BigInt64Array` buffers (`values` and `mins`) with dynamic doubling growth and shrinking (`size <= capacity / 4`, floor `16`) so `push` and `pop` remain amortised O(1).
- **Hardened REST API**: Strict JSON error payloads (`{"error","message"}`) for invalid input (`400`), empty stack (`409`), unknown paths (`404`), wrong methods (`405`), and oversized bodies (`413`, 1 KB limit).
- **Resilient React + Tailwind v4 UI**:
  - Vertical LIFO stack visualizer (top element badged `TOP`, every minimum highlighted in amber with `MIN`)
  - Windowed rendering for large stacks (`> 500` items shows top 200 and bottom 50)
  - 10-second `AbortController` request timeout, error-to-UI mapping, automatic resync after failures, and persistent `"Out of sync, retry"` lock
  - Visibility-aware 3-second polling plus `focus` / `visibilitychange` refresh
  - Single-flight operation guard (`busy` flag + `useRef` + monotonic request sequence counter)
  - Built-in **API Contract** tab for running raw edge-case requests and copying `curl` commands
  - Client-side **Recent actions** log (last 10 operations) and React `ErrorBoundary`

## Getting Started

```bash
npm install
npm run dev
```

The Express API and Vite frontend run together on `http://localhost:3000`.

### Build & Type Check

```bash
npm run lint
npm run build
```

## API Contract (`/api/stack`)

All stack values are **JSON strings** (never JSON numbers).

State object:
```json
{
  "items": ["5", "2", "8"],
  "size": 3,
  "top": "8",
  "min": "2"
}
```

Empty stack state:
```json
{
  "items": [],
  "size": 0,
  "top": null,
  "min": null
}
```

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| `GET` | `/api/stack` | none | `200` + state |
| `POST` | `/api/stack/push` | `{"value":"42"}` | `200` + state |
| `POST` | `/api/stack/pop` | none | `200` + `{"popped":"42","state":{...}}` |
| `GET` | `/api/stack/peek` | none | `200` + `{"value":"42"}` |
| `GET` | `/api/stack/min` | none | `200` + `{"value":"2"}` |
| `DELETE` | `/api/stack` | none | `200` + empty state |

### Error Codes

| Code | HTTP | Cause |
| --- | --- | --- |
| `INVALID_VALUE` | `400` | Missing/malformed JSON, wrong root type, missing/non-string `value`, non-canonical string (`-0`, `007`, `+5`, `1.0`, `1e3`, `0x10`, whitespace, Unicode digits), length `> 25`, or outside signed 64-bit range |
| `STACK_EMPTY` | `409` | `pop`, `peek`, or `min` on an empty stack |
| `NOT_FOUND` | `404` | Unknown path under `/api` |
| `METHOD_NOT_ALLOWED` | `405` | Unsupported HTTP method on a `/api/stack` route |
| `PAYLOAD_TOO_LARGE` | `413` | Request body exceeds `1024` bytes |
| `INTERNAL_ERROR` | `500` | Unexpected server error |

## Quick `curl` Checks

```bash
BASE="http://localhost:3000/api/stack"
curl -i -X POST "$BASE/push" -H "Content-Type: application/json" -d '{"value":"9223372036854775807"}'
curl -i -X POST "$BASE/push" -H "Content-Type: application/json" -d '{"value":"-9223372036854775808"}'
curl -i -X POST "$BASE/push" -H "Content-Type: application/json" -d '{"value":42}'
curl -i -X POST "$BASE/push" -H "Content-Type: application/json" -d '{"value":"-0"}'
curl -i -X POST "$BASE/pop"
curl -i -X DELETE "$BASE"
```

## Project Structure

```text
server.ts                     # Express API + MinStack (BigInt64Array) + Vite dev middleware
src/
  api.ts                      # Typed fetch client with timeout and defensive JSON parsing
  validation.ts               # Canonical ASCII signed 64-bit BigInt validator
  App.tsx                     # Main UI, polling, resync lock, and Recent actions log
  main.tsx                    # React entry point wrapped in ErrorBoundary
  components/
    StackCanvas.tsx           # Vertical LIFO visualizer with >500 item windowing
    ContractTester.tsx        # Interactive raw API probe table & curl copy helper
    ErrorBoundary.tsx         # Top-level crash fallback UI
SUBMISSION.md                 # Assessment notes, design decisions, and assumptions
```
