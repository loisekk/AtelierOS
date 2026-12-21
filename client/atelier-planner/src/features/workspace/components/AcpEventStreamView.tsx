import React, { useMemo, useState } from 'react';
import type { AcpNormalizedEvent } from '../../../platform/runtimeSupervisor';
import { redactSensitivePayload } from '../phase4Contracts';

type AcpDisplayItem =
  | {
      kind: 'message';
      id: string;
      role: 'agent' | 'user' | 'thought';
      text: string;
      occurredAt: string;
      rawEvents: AcpNormalizedEvent[];
    }
  | {
      kind: 'tool';
      id: string;
      toolCallId: string;
      title: string;
      toolKind: string;
      status: string;
      locations: string[];
      diffText: string | null;
      inputSummary: unknown;
      outputSummary: unknown;
      occurredAt: string;
      rawEvents: AcpNormalizedEvent[];
    }
  | {
      kind: 'plan';
      id: string;
      entries: Array<{ content: string; status: string; priority?: string }>;
      occurredAt: string;
      rawEvents: AcpNormalizedEvent[];
    }
  | {
      kind: 'permission';
      id: string;
      title: string;
      options: string[];
      occurredAt: string;
      rawEvents: AcpNormalizedEvent[];
    }
  | {
      kind: 'status';
      id: string;
      tone: 'ok' | 'warn' | 'err' | 'muted' | 'ai';
      label: string;
      detail: string;
      hint?: string;
      occurredAt: string;
      rawEvents: AcpNormalizedEvent[];
    };

function shortTime(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function extractDiffOrContent(content: unknown): string | null {
  if (typeof content === 'string' && content.trim()) return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === 'diff') {
      const p = typeof obj.path === 'string' ? obj.path : 'file';
      const oldT = typeof obj.oldText === 'string' ? obj.oldText : '';
      const newT = typeof obj.newText === 'string' ? obj.newText : '';
      parts.push(`--- ${p}\n${oldT ? `- ${oldT.slice(0, 400)}\n` : ''}+ ${newT.slice(0, 400)}`);
    } else if (obj.type === 'content' && obj.content && typeof obj.content === 'object') {
      const inner = obj.content as Record<string, unknown>;
      if (typeof inner.text === 'string' && inner.text.trim()) {
        parts.push(inner.text.slice(0, 600));
      }
    } else if (typeof obj.text === 'string' && obj.text.trim()) {
      parts.push(obj.text.slice(0, 600));
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function extractLocations(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const loc of raw) {
    if (typeof loc === 'string') out.push(loc);
    else if (loc && typeof loc === 'object' && typeof (loc as Record<string, unknown>).path === 'string') {
      const rec = loc as Record<string, unknown>;
      out.push(typeof rec.line === 'number' ? `${rec.path}:${rec.line}` : String(rec.path));
    }
  }
  return out;
}

function buildDisplayItems(events: AcpNormalizedEvent[]): AcpDisplayItem[] {
  const items: AcpDisplayItem[] = [];
  const toolIndex = new Map<string, number>();

  for (const ev of events) {
    const p = ev.payload ?? {};
    const channel = typeof p.channel === 'string' ? p.channel : '';

    if (ev.type === 'terminal.output' && channel === 'user_prompt') {
      items.push({
        kind: 'message',
        id: ev.eventId,
        role: 'user',
        text: String(p.text ?? ''),
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'terminal.output' && channel === 'agent_message') {
      const text = String(p.text ?? '');
      if (!text) continue;
      const last = items[items.length - 1];
      if (last && last.kind === 'message' && last.role === 'agent') {
        last.text += text;
        last.occurredAt = ev.occurredAt;
        last.rawEvents.push(ev);
      } else {
        items.push({
          kind: 'message',
          id: ev.eventId,
          role: 'agent',
          text,
          occurredAt: ev.occurredAt,
          rawEvents: [ev],
        });
      }
      continue;
    }

    if (ev.type === 'terminal.output' && channel === 'agent_thought') {
      const text = String(p.text ?? '');
      if (!text) continue;
      const last = items[items.length - 1];
      if (last && last.kind === 'message' && last.role === 'thought') {
        last.text += text;
        last.occurredAt = ev.occurredAt;
        last.rawEvents.push(ev);
      } else {
        items.push({
          kind: 'message',
          id: ev.eventId,
          role: 'thought',
          text,
          occurredAt: ev.occurredAt,
          rawEvents: [ev],
        });
      }
      continue;
    }

    if (ev.type === 'terminal.output' && channel === 'plan') {
      const rawEntries = Array.isArray(p.entries)
        ? p.entries
        : Array.isArray((p.update as Record<string, unknown> | undefined)?.entries)
          ? ((p.update as Record<string, unknown>).entries as unknown[])
          : [];
      const entries = rawEntries
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .map((e) => ({
          content: String(e.content ?? e.title ?? ''),
          status: String(e.status ?? 'pending'),
          priority: typeof e.priority === 'string' ? e.priority : undefined,
        }))
        .filter((e) => e.content.length > 0);
      if (entries.length > 0) {
        items.push({
          kind: 'plan',
          id: ev.eventId,
          entries,
          occurredAt: ev.occurredAt,
          rawEvents: [ev],
        });
      }
      continue;
    }

    if (ev.type === 'tool.requested' || ev.type === 'tool.started' || ev.type === 'tool.completed' || ev.type === 'tool.failed') {
      const callId = String(p.toolCallId ?? p.callId ?? ev.eventId);
      const status = String(
        p.status ??
          (ev.type === 'tool.completed' ? 'completed' : ev.type === 'tool.failed' ? 'failed' : ev.type === 'tool.started' ? 'in_progress' : 'pending'),
      );
      const existingIdx = toolIndex.get(callId);
      if (existingIdx !== undefined) {
        const cur = items[existingIdx];
        if (cur && cur.kind === 'tool') {
          cur.status = status;
          if (typeof p.title === 'string' && p.title.trim()) cur.title = p.title;
          if (typeof p.kind === 'string' && p.kind.trim()) cur.toolKind = p.kind;
          const nextLocs = extractLocations(p.locations);
          if (nextLocs.length > 0) cur.locations = nextLocs;
          const diff = extractDiffOrContent(p.content);
          if (diff) cur.diffText = diff;
          if (p.rawOutput !== undefined) cur.outputSummary = p.rawOutput;
          if (p.output !== undefined) cur.outputSummary = p.output;
          cur.occurredAt = ev.occurredAt;
          cur.rawEvents.push(ev);
          continue;
        }
      }
      toolIndex.set(callId, items.length);
      items.push({
        kind: 'tool',
        id: ev.eventId,
        toolCallId: callId,
        title: String(p.title ?? p.tool ?? 'Tool action'),
        toolKind: String(p.kind ?? 'tool'),
        status,
        locations: extractLocations(p.locations),
        diffText: extractDiffOrContent(p.content),
        inputSummary: p.rawInput ?? p.input ?? null,
        outputSummary: p.rawOutput ?? p.output ?? null,
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'tool.approval_required') {
      const tc = (p.toolCall && typeof p.toolCall === 'object' ? p.toolCall : {}) as Record<string, unknown>;
      const opts = Array.isArray(p.options)
        ? p.options
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
            .map((o) => String(o.name ?? o.kind ?? o.optionId ?? ''))
            .filter(Boolean)
        : [];
      items.push({
        kind: 'permission',
        id: ev.eventId,
        title: String(tc.title ?? 'Permission requested by ACP agent'),
        options: opts,
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'tool.denied') {
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'warn',
        label: 'Permission Denied',
        detail: String(p.reason ?? 'Fail-closed policy denied tool permission request.'),
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'session.created' || ev.type === 'session.resumed') {
      const mode = String(p.replayMode ?? (ev.type === 'session.resumed' ? 'resume_reconnect' : 'new'));
      const upstream = typeof p.upstreamSessionId === 'string' ? p.upstreamSessionId : '';
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'ai',
        label: ev.type === 'session.resumed' ? 'Session Resumed' : 'ACP Session Connected',
        detail:
          upstream
            ? `Upstream ID: ${upstream}${mode === 'load_replay' ? ' · Replayed history' : mode === 'resume_reconnect' ? ' · Resumed' : ' · New conversation'}`
            : `Mode: ${mode}`,
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'model.requested') {
      continue;
    }

    if (ev.type === 'model.completed') {
      const stop = typeof p.stopReason === 'string' ? p.stopReason : '';
      if (channel === 'usage_update') continue;
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'ok',
        label: 'Turn Completed',
        detail: stop ? `Stop reason: ${stop}` : 'Agent finished responding.',
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'model.failed' || ev.type === 'agent.failed') {
      const msg = String(p.message ?? p.error ?? 'ACP error occurred');
      const isAuth = Boolean(p.isAuthError) || /auth|login|api key|expired|unauthorized/i.test(msg);
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'err',
        label: isAuth ? 'Authentication Required' : 'Agent Error',
        detail: msg,
        hint: isAuth
          ? 'Open Mode A · Shell or Mode B · CLI TUI to sign in / renew your API key, then start a new ACP session.'
          : undefined,
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'agent.stopping') {
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'warn',
        label: 'Turn Cancelled',
        detail: String(p.reason ?? 'Cancellation sent via session/cancel.'),
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (ev.type === 'session.closed') {
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: 'muted',
        label: 'Session Closed',
        detail: `State: ${String(p.state ?? 'closed')}${p.exitCode !== undefined && p.exitCode !== null ? ` · exit ${String(p.exitCode)}` : ''}`,
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
      continue;
    }

    if (channel === 'available_commands_update' || channel === 'config_option_update' || channel === 'current_mode_update') {
      continue;
    }

    if (ev.type === 'terminal.output' && typeof p.text === 'string' && p.text.trim()) {
      items.push({
        kind: 'status',
        id: ev.eventId,
        tone: p.stream === 'stderr' ? 'warn' : 'muted',
        label: p.stream === 'stderr' ? 'Adapter Output (stderr)' : 'Output',
        detail: p.text.slice(0, 600),
        occurredAt: ev.occurredAt,
        rawEvents: [ev],
      });
    }
  }
  return items;
}

function toneColors(tone: 'ok' | 'warn' | 'err' | 'muted' | 'ai'): { bg: string; border: string; text: string } {
  if (tone === 'ok') return { bg: 'rgba(52,211,153,0.1)', border: 'rgba(52,211,153,0.35)', text: '#86efac' };
  if (tone === 'warn') return { bg: 'rgba(245,158,11,0.1)', border: 'rgba(245,158,11,0.4)', text: '#fde68a' };
  if (tone === 'err') return { bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.45)', text: '#fca5a5' };
  if (tone === 'ai') return { bg: 'rgba(168,85,247,0.12)', border: 'rgba(168,85,247,0.4)', text: '#d8b4fe' };
  return { bg: 'rgba(255,255,255,0.03)', border: 'var(--line-soft)', text: 'var(--charcoal-2)' };
}

export const AcpEventStreamView: React.FC<{ events: AcpNormalizedEvent[] }> = ({ events }) => {
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});

  const items = useMemo(() => buildDisplayItems(events), [events]);

  if (items.length === 0) {
    return (
      <div className="py-8 text-center text-xs" style={{ color: 'var(--charcoal-3)' }}>
        Connected. Send a prompt below to stream agent messages, plan updates, tool calls, and permission requests.
      </div>
    );
  }

  return (
    <div className="space-y-2.5" data-testid="acp-structured-stream">
      {items.map((item) => {
        const showRaw = Boolean(expandedDetails[item.id]);
        const toggleRaw = () => setExpandedDetails((prev) => ({ ...prev, [item.id]: !prev[item.id] }));

        if (item.kind === 'message' && item.role === 'thought') {
          const open = Boolean(expandedThoughts[item.id]);
          return (
            <div key={item.id} className="rounded-lg border px-3 py-1.5 text-[11px]" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}>
              <button
                type="button"
                onClick={() => setExpandedThoughts((p) => ({ ...p, [item.id]: !p[item.id] }))}
                className="w-full flex items-center justify-between gap-2 bg-transparent border-0 p-0 cursor-pointer text-left"
                style={{ color: 'var(--charcoal-3)' }}
              >
                <span><i className="fa-solid fa-brain mr-1.5 text-[10px]" style={{ color: '#c084fc' }} />Reasoning ({item.text.length} chars)</span>
                <span className="text-[10px]">{open ? 'Hide' : 'Show'}</span>
              </button>
              {open && (
                <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>
                  {item.text}
                </pre>
              )}
            </div>
          );
        }

        if (item.kind === 'message') {
          const isUser = item.role === 'user';
          return (
            <div
              key={item.id}
              className={`rounded-lg border px-3 py-2 text-xs ${isUser ? 'ml-10' : 'mr-6'}`}
              style={{
                background: isUser ? 'rgba(212, 98, 43, 0.14)' : 'rgba(255,255,255,0.035)',
                borderColor: isUser ? 'rgba(212, 98, 43, 0.45)' : 'var(--line-soft)',
              }}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] mb-1" style={{ color: isUser ? '#fdba74' : '#d8b4fe' }}>
                <span className="font-semibold">{isUser ? 'You' : 'Agent'}</span>
                <span className="font-mono" style={{ color: 'var(--charcoal-3)' }}>{shortTime(item.occurredAt)}</span>
              </div>
              <div className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--charcoal)' }}>
                {item.text}
              </div>
            </div>
          );
        }

        if (item.kind === 'plan') {
          return (
            <div key={item.id} className="rounded-lg border px-3 py-2 text-xs space-y-1.5" style={{ background: 'rgba(168,85,247,0.08)', borderColor: 'rgba(168,85,247,0.35)' }}>
              <div className="flex items-center justify-between text-[10.5px] font-semibold" style={{ color: '#e9d5ff' }}>
                <span><i className="fa-solid fa-list-check mr-1.5" />Agent Plan</span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>{shortTime(item.occurredAt)}</span>
              </div>
              <ul className="space-y-1">
                {item.entries.map((entry, i) => (
                  <li key={i} className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                    <span className="font-mono text-[9.5px] px-1 rounded bg-white/5 uppercase">{entry.status}</span>
                    <span>{entry.content}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        }

        if (item.kind === 'permission') {
          return (
            <div key={item.id} className="rounded-lg border px-3 py-2 text-xs space-y-1" style={{ background: 'rgba(245,158,11,0.1)', borderColor: 'rgba(245,158,11,0.45)' }}>
              <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold" style={{ color: '#fde68a' }}>
                <span><i className="fa-solid fa-shield-halved mr-1.5" />Permission Request: {item.title}</span>
                <span className="font-mono text-[10px]">{shortTime(item.occurredAt)}</span>
              </div>
              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-2)' }}>
                Options: {item.options.length > 0 ? item.options.join(', ') : 'Approve / Deny via Inspector Approvals'}
              </div>
              <button type="button" onClick={toggleRaw} className="text-[10px] underline bg-transparent border-0 p-0 cursor-pointer" style={{ color: '#fdba74' }}>
                {showRaw ? 'Hide technical details' : 'Technical details'}
              </button>
              {showRaw && (
                <pre className="p-2 rounded bg-black/45 text-[10px] font-mono overflow-x-auto" style={{ color: 'var(--charcoal-2)' }}>
                  {JSON.stringify(redactSensitivePayload(item.rawEvents[0]?.payload ?? {}), null, 2)}
                </pre>
              )}
            </div>
          );
        }

        if (item.kind === 'tool') {
          const stTone =
            item.status === 'completed'
              ? toneColors('ok')
              : item.status === 'failed' || item.status === 'error' || item.status === 'cancelled'
                ? toneColors('err')
                : toneColors('warn');
          return (
            <div key={item.id} className="rounded-lg border px-3 py-2 text-xs space-y-1" style={{ background: 'rgba(255,255,255,0.025)', borderColor: 'var(--line-soft)' }}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <i className="fa-solid fa-wrench text-[10px]" style={{ color: 'var(--charcoal-3)' }} />
                  <span className="font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{item.title}</span>
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>{item.toolKind}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-1.5 py-0.5 rounded border text-[9.5px] font-mono uppercase" style={{ background: stTone.bg, borderColor: stTone.border, color: stTone.text }}>
                    {item.status}
                  </span>
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>{shortTime(item.occurredAt)}</span>
                </div>
              </div>
              {item.locations.length > 0 && (
                <div className="text-[10px] font-mono truncate" style={{ color: '#86efac' }}>
                  Files: {item.locations.join(', ')}
                </div>
              )}
              {item.diffText && (
                <pre className="p-2 rounded bg-black/45 text-[10px] font-mono max-h-40 overflow-auto whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                  {item.diffText}
                </pre>
              )}
              <button type="button" onClick={toggleRaw} className="text-[10px] underline bg-transparent border-0 p-0 cursor-pointer" style={{ color: '#fdba74' }}>
                {showRaw ? 'Hide technical details' : 'Technical details'}
              </button>
              {showRaw && (
                <pre className="p-2 rounded bg-black/45 text-[10px] font-mono overflow-x-auto max-h-48" style={{ color: 'var(--charcoal-2)' }}>
                  {JSON.stringify(
                    redactSensitivePayload({ input: item.inputSummary, output: item.outputSummary }),
                    null,
                    2,
                  )}
                </pre>
              )}
            </div>
          );
        }

        const c = toneColors(item.tone);
        return (
          <div key={item.id} className="rounded-lg border px-3 py-1.5 text-[11px] space-y-1" style={{ background: c.bg, borderColor: c.border }}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold" style={{ color: c.text }}>{item.label}</span>
              <span className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>{shortTime(item.occurredAt)}</span>
            </div>
            <div className="text-[11px] break-words" style={{ color: 'var(--charcoal-2)' }}>{item.detail}</div>
            {item.hint && <div className="text-[10.5px]" style={{ color: '#fde68a' }}>{item.hint}</div>}
          </div>
        );
      })}
    </div>
  );
};
