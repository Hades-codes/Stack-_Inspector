import { useState } from 'react';
import { Copy, Check, Play } from 'lucide-react';
import { probeRaw, type RawProbeResult } from '../api';

interface ProbeCase {
  id: string;
  label: string;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: string;
  contentType?: string;
  extraHeaders?: Record<string, string>;
  expected: string;
  curl: string;
}

const OVERSIZE_BODY = JSON.stringify({ value: '1'.repeat(1200) });

const PROBE_CASES: ProbeCase[] = [
  {
    id: 'max',
    label: 'Push INT64_MAX',
    method: 'POST',
    path: '/push',
    body: '{"value":"9223372036854775807"}',
    expected: '200 OK',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":"9223372036854775807"}'`,
  },
  {
    id: 'min',
    label: 'Push INT64_MIN',
    method: 'POST',
    path: '/push',
    body: '{"value":"-9223372036854775808"}',
    expected: '200 OK',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":"-9223372036854775808"}'`,
  },
  {
    id: 'number',
    label: 'Reject JSON number',
    method: 'POST',
    path: '/push',
    body: '{"value":42}',
    expected: '400 INVALID_VALUE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":42}'`,
  },
  {
    id: 'negzero',
    label: 'Reject "-0"',
    method: 'POST',
    path: '/push',
    body: '{"value":"-0"}',
    expected: '400 INVALID_VALUE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":"-0"}'`,
  },
  {
    id: 'unicode',
    label: 'Reject Arabic-Indic digits',
    method: 'POST',
    path: '/push',
    body: '{"value":"١٢٣"}',
    expected: '400 INVALID_VALUE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":"١٢٣"}'`,
  },
  {
    id: 'hex',
    label: 'Reject hex "0x10"',
    method: 'POST',
    path: '/push',
    body: '{"value":"0x10"}',
    expected: '400 INVALID_VALUE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d '{"value":"0x10"}'`,
  },
  {
    id: 'textplain',
    label: 'text/plain Content-Type',
    method: 'POST',
    path: '/push',
    body: 'not json',
    contentType: 'text/plain',
    expected: '400 INVALID_VALUE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: text/plain" -d 'not json'`,
  },
  {
    id: 'oversize',
    label: 'Oversize body (>1 KB)',
    method: 'POST',
    path: '/push',
    body: OVERSIZE_BODY,
    expected: '413 PAYLOAD_TOO_LARGE',
    curl: `curl -i -X POST http://localhost:8080/api/stack/push -H "Content-Type: application/json" -d "$(python3 -c 'print("{\\"value\\":\\"" + "1"*1200 + "\\"}")')"`,
  },
  {
    id: 'notfound',
    label: 'Unknown /api path',
    method: 'GET',
    path: '/api/stack/unknown',
    expected: '404 NOT_FOUND',
    curl: `curl -i http://localhost:8080/api/stack/unknown`,
  },
  {
    id: 'wrongmethod',
    label: 'Wrong HTTP method',
    method: 'GET',
    path: '/push',
    expected: '405 METHOD_NOT_ALLOWED',
    curl: `curl -i http://localhost:8080/api/stack/push`,
  },
  {
    id: 'pop',
    label: 'Pop (409 if empty)',
    method: 'POST',
    path: '/pop',
    expected: '200 / 409 STACK_EMPTY',
    curl: `curl -i -X POST http://localhost:8080/api/stack/pop`,
  },
  {
    id: 'clear',
    label: 'Clear stack',
    method: 'DELETE',
    path: '',
    expected: '200 OK',
    curl: `curl -i -X DELETE http://localhost:8080/api/stack`,
  },
];

interface ContractTesterProps {
  onMutated: () => Promise<void>;
}

export function ContractTester({ onMutated }: ContractTesterProps) {
  const [runningId, setRunningId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ probe: ProbeCase; res: RawProbeResult } | null>(null);

  async function runProbe(probe: ProbeCase) {
    setRunningId(probe.id);
    try {
      const res = await probeRaw(
        probe.method,
        probe.path,
        probe.body,
        probe.contentType,
        probe.extraHeaders,
      );
      setLastResult({ probe, res });
      await onMutated();
    } finally {
      setRunningId(null);
    }
  }

  async function copyCurl(probe: ProbeCase) {
    try {
      await navigator.clipboard.writeText(probe.curl);
      setCopiedId(probe.id);
      setTimeout(() => setCopiedId((curr) => (curr === probe.id ? null : curr)), 1500);
    } catch {
      // Clipboard may be unavailable in restricted iframes.
    }
  }

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-600">
              <th className="px-4 py-3">Case</th>
              <th className="px-4 py-3">Request</th>
              <th className="px-4 py-3">Expected</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {PROBE_CASES.map((probe) => {
              const displayPath = probe.path.startsWith('/api') ? probe.path : `/api/stack${probe.path}`;
              const displayBody =
                probe.body && probe.body.length > 48
                  ? `${probe.body.slice(0, 48)}... (${probe.body.length}B)`
                  : probe.body;

              return (
                <tr key={probe.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                    {probe.label}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">
                    <span className="font-semibold text-slate-900">{probe.method}</span>{' '}
                    {displayPath}
                    {displayBody ? <span className="ml-2 text-slate-500">{displayBody}</span> : null}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                    {probe.expected}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyCurl(probe)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        {copiedId === probe.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            curl
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={runningId !== null}
                        onClick={() => runProbe(probe)}
                        className="inline-flex h-8 items-center gap-1 rounded-md bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        <Play className="h-3 w-3" />
                        {runningId === probe.id ? 'Running...' : 'Run'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {lastResult && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Last response: {lastResult.probe.label}
            </span>
            <span
              className={`font-mono font-semibold ${
                lastResult.res.ok ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              HTTP {lastResult.res.status}
            </span>
          </div>
          <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800">
            {lastResult.res.parsedJson
              ? JSON.stringify(lastResult.res.parsedJson, null, 2)
              : lastResult.res.bodyText || '(empty body)'}
          </pre>
        </div>
      )}
    </div>
  );
}
