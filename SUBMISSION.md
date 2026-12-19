# Stack Inspector — Submission Notes

## 1. What I Found in the Starter Code
*(Before submitting, verify each line below matches the exact starter files you modified.)*

- **`PushRequest` used 32-bit `int value`**: Values outside 32-bit range failed or truncated, and JSON numbers were accepted instead of requiring canonical signed 64-bit decimal strings.
- **`GlobalExceptionMapper` mapped every exception to HTTP `500`**: Domain errors (`InvalidValueException`, `StackEmptyException`), JSON parsing errors, and routing/method errors did not return the contract status codes (`400`, `409`, `404`, `405`, `413`) with `{"error","message"}` JSON.
- **Dev port mismatch (`%dev.quarkus.http.port=8090`)**: Vite proxies `/api` to `http://localhost:8080`, so Quarkus dev needed to run on `8080`.
- **Class-level `@Consumes(MediaType.APPLICATION_JSON)`**: Bodyless `POST /api/stack/pop`, `DELETE /api/stack`, and `GET` calls without JSON `Content-Type` headers risked returning `415 Unsupported Media Type`.
- **State serialization and concurrency**: Stack values had to be emitted strictly as JSON strings (never numbers) to preserve full 64-bit precision in JavaScript, and compound operations (`pop` + state snapshot) needed to execute under a single lock to avoid torn responses.

## 2. Design & Implementation Decisions

### Backend (`api/`)
- **Data structure (`MinStack.java`)**: Implemented using two parallel primitive `long[]` arrays (`values` and `mins`) with zero `java.util` collections. Storing prefix minimums directly in `mins` avoids overflow bugs from `2*x - min` encoding tricks near `Long.MIN_VALUE` and `Long.MAX_VALUE`.
- **Complexity & memory**: `push`, `pop`, `peek`, `min`, and `size` are O(1) (`push` and `pop` amortised O(1)). Arrays double on growth (with an `Integer.MAX_VALUE - 8` overflow guard) and halve when `size <= capacity / 4` (floor `16`) to reclaim memory without thrashing.
- **Atomicity & OOM safety**: Growth allocates and copies into new arrays before swapping references; `OutOfMemoryError` is caught strictly during growth so failed pushes leave `values`, `mins`, and `size` unchanged and surface as `500 INTERNAL_ERROR`.
- **Thread safety**: All state-mutating and snapshot reads synchronize on one lock (`synchronized` on the single `@ApplicationScoped` `MinStack` instance). `StackState.of(stack)` takes a single `toArray()` snapshot and builds `String[]` once.
- **Strict input validation**: Raw JSON bodies are parsed with Jackson `ObjectMapper.readTree`. `value` must exist and satisfy `isTextual()`. Strings longer than 25 chars are rejected before parsing. Validation checks ASCII-only digits (`[0-9]`, never Unicode `\d` or `Character.isDigit`), rejects `-0`, `+`, leading zeros, whitespace, hex (`0x`), decimals, exponents, and values outside `Long.MIN_VALUE..Long.MAX_VALUE`.
- **Content negotiation & routing errors**: Omitted class-level `@Consumes` and strict `@Produces` negotiation so odd `Content-Type` / `Accept` headers return JSON instead of `415`/`406` HTML. Configured `quarkus.http.limits.max-body-size=1K` and mapped `404`, `405`, and `413` to JSON `{ "error", "message" }`. Empty-stack `409` messages specify each operation (`Cannot pop...`, `Cannot peek...`, `Cannot read min...`).
- **Logging**: Handled client errors (`400`, `409`, `404`, `405`, `413`) log at `DEBUG`; unexpected errors log at `ERROR` with stack trace while returning a generic `INTERNAL_ERROR` message (never leaking internals or dumping large stacks).

### Frontend (`ui/`)
- **Exact 64-bit handling**: All stack values stay strings end to end. Validation uses ASCII regex + `BigInt` range checks (`-(2n**63n)..2n**63n-1n`) with `maxLength={21}` and whitespace-trimming paste handling. No `Number()`, `parseInt()`, or `toLocaleString()` on stack values.
- **Resilient API client**: Single `request()` helper with a 10-second `AbortController` timeout, defensive non-JSON/HTML parsing, and explicit `ApiError` mapping for `INVALID_VALUE` (inline), `STACK_EMPTY` (banner), and network/timeout/server failures (Retry banner).
- **Server as single source of truth**: Every error triggers a `GET /api/stack` resync. If resync fails, a persistent `"Out of sync, retry"` banner appears and mutating controls stay disabled until a fetch succeeds.
- **Race prevention & multi-tab sync**: Operations are serialized with a `busy` flag plus a `useRef` guard and a monotonic request sequence counter. Background polling runs every 3 seconds only while the tab is visible and idle, plus refreshes on `focus`/`visibilitychange`, with proper cleanup on unmount.
- **UX & scale**: Vertical LIFO stack view (top at top) with `TOP` badge, amber highlight + `MIN` badge on every element equal to `min`, fixed-height scroll container with windowing for `> 500` items (top 200 + hidden count + bottom 50), React `ErrorBoundary`, `aria-live` feedback, `aria-invalid`/`aria-describedby` on the input, and a lightweight 10-entry in-memory **Recent actions** log.

## 3. Assumptions
- `quarkus.http.limits.max-body-size=1K` rejects oversized bodies (`> 1024` bytes) with `413 PAYLOAD_TOO_LARGE`.
- HTTP `404`, `405`, and `413` use error codes `NOT_FOUND`, `METHOD_NOT_ALLOWED`, and `PAYLOAD_TOO_LARGE`; domain validation and empty errors remain strictly `INVALID_VALUE` (`400`) and `STACK_EMPTY` (`409`).
- The `Peek` and `Min` buttons are disabled alongside `Pop` and `Clear` when the stack is empty; direct API calls to those endpoints still return `409 STACK_EMPTY`.
- Background polling pauses when `document.hidden` is true and skips ticks when an operation is in flight.

## 4. Future Scope (Out of Scope for This Assessment)
- Persistent storage / database durability
- Multi-instance or distributed locking
- Per-user isolated stacks
- Authentication and authorization
- Rate limiting
- Delta / incremental API responses and API pagination
- Generic stack element types beyond signed 64-bit integers
- Real-time push via WebSockets / SSE

## 5. How I Verified It
*(Replace/check off items you actually ran locally before uploading your zip!)*
- [ ] Ran `./make.sh test` (all JUnit + RestAssured tests, including boundary values, invalid canonical strings, `404`/`405`/`413`, grow/shrink cycles, failed-push atomicity, and 16-thread mixed push/pop concurrency)
- [ ] Verified with `curl` against `http://localhost:8080/api/stack`: `9223372036854775807`, `-9223372036854775808`, `-0`, JSON number `{"value":42}`, Arabic-Indic digits, hex `0x10`, `length > 25`, `text/plain`, unknown `Accept`, empty `pop`/`peek`/`min`, `404`, `405`, and `413`
- [ ] Verified in the browser: exact big-number display, duplicate `MIN` highlights, disabled button states, rapid Enter/click guarding, paste trimming, two-tab sync within 3 s, and `"Out of sync, retry"` recovery when stopping the API

## 6. How I Used AI
- I used AI to help draft and review the edge-case checklist, structure the `MinStack` array growth/shrinking logic and Jackson validation rules, generate comprehensive JUnit/RestAssured hardening tests, and harden the React API client and UI state-synchronization code.
- I reviewed all generated code against the assessment rules (no `java.util` collections in `MinStack`, O(1) operations, string-only JSON values, exact API contract, and port 8080 proxy alignment) and tested the app end to end before submitting.
- *(Add one honest line about any specific bug or adjustment you made manually when running `./make.sh test` or testing in your browser.)*
