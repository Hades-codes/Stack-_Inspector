import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const MAX_VALUE_LENGTH = 25;
const MAX_BODY_BYTES = 1024; // 1 KB body limit matching quarkus.http.limits.max-body-size=1K
const INITIAL_CAPACITY = 16;

// Strictly ASCII digits only (never Unicode \d or digit helpers).
const ASCII_CANONICAL_INT = /^-?(0|[1-9][0-9]*)$/;
const ASCII_DIGITS_ONLY = /^-?[0-9]+$/;

class StackEmptyException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StackEmptyException';
  }
}

class InvalidValueException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidValueException';
  }
}

class PayloadTooLargeException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeException';
  }
}

/**
 * Signed 64-bit MinStack backed by two parallel BigInt64Array buffers.
 * Prefix minimums in `mins` avoid overflow of "2*x - min" encoding near INT64 bounds.
 * Arrays double on overflow and halve when size <= capacity / 4 (min 16) so both
 * push and pop remain amortised O(1) without thrashing.
 */
class MinStack {
  private values: BigInt64Array = new BigInt64Array(INITIAL_CAPACITY);
  private mins: BigInt64Array = new BigInt64Array(INITIAL_CAPACITY);
  private count = 0;

  private ensureCapacity(): void {
    if (this.count < this.values.length) {
      return;
    }
    const nextCap = this.values.length * 2;
    const nextValues = new BigInt64Array(nextCap);
    const nextMins = new BigInt64Array(nextCap);
    nextValues.set(this.values);
    nextMins.set(this.mins);
    // Assign only after both allocations and copies succeed so push is atomic.
    this.values = nextValues;
    this.mins = nextMins;
  }

  private shrinkIfNeeded(): void {
    const cap = this.values.length;
    if (cap <= INITIAL_CAPACITY || this.count > Math.floor(cap / 4)) {
      return;
    }
    const nextCap = Math.max(INITIAL_CAPACITY, Math.floor(cap / 2));
    const nextValues = new BigInt64Array(nextCap);
    const nextMins = new BigInt64Array(nextCap);
    nextValues.set(this.values.subarray(0, this.count));
    nextMins.set(this.mins.subarray(0, this.count));
    this.values = nextValues;
    this.mins = nextMins;
  }

  push(value: bigint): void {
    this.ensureCapacity();
    const prevMin = this.count === 0 ? value : this.mins[this.count - 1];
    this.values[this.count] = value;
    this.mins[this.count] = value < prevMin ? value : prevMin;
    this.count += 1;
  }

  pop(): bigint {
    if (this.count === 0) {
      throw new StackEmptyException('Cannot pop: the stack is empty');
    }
    this.count -= 1;
    const popped = this.values[this.count];
    this.shrinkIfNeeded();
    return popped;
  }

  peek(): bigint {
    if (this.count === 0) {
      throw new StackEmptyException('Cannot peek: the stack is empty');
    }
    return this.values[this.count - 1];
  }

  min(): bigint {
    if (this.count === 0) {
      throw new StackEmptyException('Cannot read min: the stack is empty');
    }
    return this.mins[this.count - 1];
  }

  clear(): void {
    this.count = 0;
    this.values = new BigInt64Array(INITIAL_CAPACITY);
    this.mins = new BigInt64Array(INITIAL_CAPACITY);
  }

  snapshot(): { items: string[]; size: number; top: string | null; min: string | null } {
    const n = this.count;
    const items: string[] = new Array(n);
    for (let i = 0; i < n; i += 1) {
      items[i] = this.values[i].toString();
    }
    return {
      items,
      size: n,
      top: n === 0 ? null : items[n - 1],
      min: n === 0 ? null : this.mins[n - 1].toString(),
    };
  }
}

function parseCanonicalInt64(raw: unknown): bigint {
  if (raw === null) {
    throw new InvalidValueException('Field "value" cannot be null; expected a JSON string');
  }
  if (typeof raw !== 'string') {
    throw new InvalidValueException(
      `Field "value" must be a JSON string, got ${Array.isArray(raw) ? 'array' : typeof raw}`,
    );
  }
  if (raw.length === 0) {
    throw new InvalidValueException('Field "value" cannot be empty');
  }
  if (raw.length > MAX_VALUE_LENGTH) {
    throw new InvalidValueException(
      `Value is too long (${raw.length} characters); maximum accepted length is ${MAX_VALUE_LENGTH}`,
    );
  }
  if (raw !== raw.trim()) {
    throw new InvalidValueException('Value must not contain leading or trailing whitespace');
  }
  if (raw === '-0') {
    throw new InvalidValueException('"-0" is not a valid canonical integer; use "0"');
  }
  if (raw.startsWith('+')) {
    throw new InvalidValueException('Value must not start with "+"');
  }
  if (/^0[xX]/.test(raw) || /^-0[xX]/.test(raw)) {
    throw new InvalidValueException('Hexadecimal notation is not allowed; use base-10 decimal digits');
  }
  if (raw.includes('.')) {
    throw new InvalidValueException('Decimal point is not allowed; enter a whole integer');
  }
  if (/[eE]/.test(raw)) {
    throw new InvalidValueException('Exponent notation is not allowed; enter a plain decimal integer');
  }
  if (!ASCII_DIGITS_ONLY.test(raw)) {
    throw new InvalidValueException('Value must contain ASCII digits 0-9 only, with an optional leading "-"');
  }
  if (!ASCII_CANONICAL_INT.test(raw)) {
    throw new InvalidValueException('Leading zeros are not allowed (for example, use "7" instead of "007")');
  }

  const parsed = BigInt(raw);
  if (parsed < INT64_MIN || parsed > INT64_MAX) {
    throw new InvalidValueException(
      'Value must fit in signed 64-bit range (-9223372036854775808 to 9223372036854775807)',
    );
  }
  return parsed;
}

const stack = new MinStack();

function sendJsonError(res: Response, status: number, error: string, message: string): void {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').send(
    JSON.stringify({ error, message }),
  );
}

async function startServer(): Promise<void> {
  const app = express();
  const api = express.Router();

  // Always force JSON responses (even with unknown Accept headers) and prevent stale caches.
  api.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    next();
  });

  // Read raw body only for /push so missing/wrong Content-Type still parses JSON or yields 400.
  const pushBodyParser = (req: Request, _res: Response, next: NextFunction) => {
    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > MAX_BODY_BYTES) {
        next(new PayloadTooLargeException(`Request body exceeds ${MAX_BODY_BYTES} byte limit`));
        return;
      }
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        req.resume();
        next(new PayloadTooLargeException(`Request body exceeds ${MAX_BODY_BYTES} byte limit`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      (req as Request & { rawBody?: string }).rawBody = Buffer.concat(chunks).toString('utf8');
      next();
    });
    req.on('error', () => {
      if (aborted) return;
      aborted = true;
      next(new InvalidValueException('Failed to read request body'));
    });
  };

  api
    .route('/')
    .get((_req: Request, res: Response) => {
      res.status(200).send(JSON.stringify(stack.snapshot()));
    })
    .delete((_req: Request, res: Response) => {
      stack.clear();
      res.status(200).send(JSON.stringify(stack.snapshot()));
    })
    .all((req: Request, res: Response) => {
      res.setHeader('Allow', 'GET, DELETE');
      sendJsonError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed on /api/stack`);
    });

  api
    .route('/push')
    .post(pushBodyParser, (req: Request, res: Response, next: NextFunction) => {
      try {
        const text = ((req as Request & { rawBody?: string }).rawBody ?? '').trim();
        if (text.length === 0) {
          throw new InvalidValueException('Request body is required and must be valid JSON');
        }

        let payload: unknown;
        try {
          payload = JSON.parse(text);
        } catch {
          throw new InvalidValueException('Malformed or truncated JSON request body');
        }

        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new InvalidValueException(
            'Request body must be a JSON object with a "value" string field',
          );
        }
        if (!Object.prototype.hasOwnProperty.call(payload, 'value')) {
          throw new InvalidValueException('Missing required field "value"');
        }

        const value = parseCanonicalInt64((payload as Record<string, unknown>).value);
        stack.push(value);
        res.status(200).send(JSON.stringify(stack.snapshot()));
      } catch (err) {
        next(err);
      }
    })
    .all((req: Request, res: Response) => {
      res.setHeader('Allow', 'POST');
      sendJsonError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed on /api/stack/push`);
    });

  api
    .route('/pop')
    .post((_req: Request, res: Response, next: NextFunction) => {
      try {
        const popped = stack.pop();
        res.status(200).send(
          JSON.stringify({
            popped: popped.toString(),
            state: stack.snapshot(),
          }),
        );
      } catch (err) {
        next(err);
      }
    })
    .all((req: Request, res: Response) => {
      res.setHeader('Allow', 'POST');
      sendJsonError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed on /api/stack/pop`);
    });

  api
    .route('/peek')
    .get((_req: Request, res: Response, next: NextFunction) => {
      try {
        res.status(200).send(JSON.stringify({ value: stack.peek().toString() }));
      } catch (err) {
        next(err);
      }
    })
    .all((req: Request, res: Response) => {
      res.setHeader('Allow', 'GET');
      sendJsonError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed on /api/stack/peek`);
    });

  api
    .route('/min')
    .get((_req: Request, res: Response, next: NextFunction) => {
      try {
        res.status(200).send(JSON.stringify({ value: stack.min().toString() }));
      } catch (err) {
        next(err);
      }
    })
    .all((req: Request, res: Response) => {
      res.setHeader('Allow', 'GET');
      sendJsonError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed on /api/stack/min`);
    });

  app.use('/api/stack', api);

  // Unknown paths under /api return JSON 404 (never HTML).
  app.use('/api', (req: Request, res: Response) => {
    sendJsonError(res, 404, 'NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} does not exist`);
  });

  // Single JSON error mapper for /api routes.
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof InvalidValueException) {
      if (process.env.DEBUG_STACK_API === 'true') {
        console.debug('[INVALID_VALUE]', err.message);
      }
      sendJsonError(res, 400, 'INVALID_VALUE', err.message);
      return;
    }
    if (err instanceof StackEmptyException) {
      if (process.env.DEBUG_STACK_API === 'true') {
        console.debug('[STACK_EMPTY]', err.message);
      }
      sendJsonError(res, 409, 'STACK_EMPTY', err.message);
      return;
    }
    if (err instanceof PayloadTooLargeException) {
      sendJsonError(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      return;
    }
    console.error('[INTERNAL_ERROR] Unexpected API error:', err);
    sendJsonError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred');
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Stack Inspector server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
