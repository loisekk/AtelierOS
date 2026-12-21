import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  isTauriDesktop,
  pickProjectFolder,
  type DiscoveredProjectRecord,
} from '../../../platform/desktopBridge';
import {
  dispatchOrchestratorTask,
  listAgentHierarchies,
  makeClientId,
  sendCeoTurn,
  sendSubagentMessage,
  upsertTask,
  type RuntimeAgentRecord,
} from '../../../platform/orchestration';
import type { SupervisedSessionInfo } from '../../../platform/runtimeSupervisor';
import { fetchDiscoveredProjectsCached } from '../projectRoutingModel';
import { ProjectPicker } from './ProjectPicker';
import type { CeoVoiceState } from '../hooks/useVoice';
import type { VoicePreferences } from '../voice/voicePreferences';
import { parseOfficeNlIntent, type OfficeNlAction } from '../voice/voiceCommands';

export type ComposerMode = 'direct_message' | 'dispatch_task' | 'atlas_command';

export interface ComposerAttachment {
  id: string;
  kind: 'file' | 'folder';
  label: string;
  canonicalPath: string;
}

interface OfficeCommandComposerProps {
  runtimeAgents: RuntimeAgentRecord[];
  liveSessions: SupervisedSessionInfo[];
  pendingApprovalsCount: number;
  activeProjectRoot: string;
  onSelectProjectRoot: (canonicalPath: string) => void;
  selectedEmployeeAgentId?: string | null;
  voiceState: CeoVoiceState;
  isListening: boolean;
  voicePrefs?: VoicePreferences;
  voiceError?: string | null;
  lastTranscript?: string;
  onToggleListening: () => void;
  onRunOfficeIntent: (intent: OfficeNlAction) => boolean;
  onRunRawAtlasText?: (text: string) => void;
  onOpenAgents: () => void;
  onOpenProcesses: () => void;
  onOpenApprovals: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onNotify: (msg: string) => void;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

const ATLAS_RECIPIENT_ID = 'agent-ceo-root';

export const OfficeCommandComposer: React.FC<OfficeCommandComposerProps> = ({
  runtimeAgents,
  liveSessions,
  pendingApprovalsCount,
  activeProjectRoot,
  onSelectProjectRoot,
  selectedEmployeeAgentId,
  voiceState,
  isListening,
  voicePrefs,
  voiceError,
  lastTranscript,
  onToggleListening,
  onRunOfficeIntent,
  onOpenAgents,
  onOpenProcesses,
  onOpenApprovals,
  onRefreshWorkspace,
  onNotify,
  inputRef,
}) => {
  const desktop = isTauriDesktop();
  const [expanded, setExpanded] = useState(false);
  const [recipientOverride, setRecipientOverride] = useState<string | null>(null);
  const [mode, setMode] = useState<ComposerMode>('direct_message');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [discoveredProjects, setDiscoveredProjects] = useState<DiscoveredProjectRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!contextMenuOpen) return;
    if (desktop) {
      void fetchDiscoveredProjectsCached(false)
        .then(setDiscoveredProjects)
        .catch(() => {});
    }
    const onDocDown = (e: MouseEvent) => {
      if (!contextMenuRef.current?.contains(e.target as Node)) {
        setContextMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenuOpen(false);
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenuOpen, desktop]);

  const recipientId = useMemo(() => {
    if (recipientOverride) return recipientOverride;
    if (selectedEmployeeAgentId && runtimeAgents.some((a) => a.id === selectedEmployeeAgentId)) {
      return selectedEmployeeAgentId;
    }
    const firstDispatchable = runtimeAgents.find((a) => a.runtimeAdapter.toLowerCase() !== 'shell');
    return firstDispatchable?.id ?? ATLAS_RECIPIENT_ID;
  }, [recipientOverride, selectedEmployeeAgentId, runtimeAgents]);

  const activeRecipientAgent = useMemo(
    () => runtimeAgents.find((a) => a.id === recipientId) ?? null,
    [runtimeAgents, recipientId],
  );

  const isAtlasTarget = recipientId === ATLAS_RECIPIENT_ID || !activeRecipientAgent;

  const activityCounts = useMemo(() => {
    const workingAgents = runtimeAgents.filter((a) => a.state === 'working' || a.state === 'starting').length;
    const runningSessions = liveSessions.filter((s) => s.state === 'running' || s.state === 'starting').length;
    const working = Math.max(workingAgents, runningSessions);
    const waiting = pendingApprovalsCount + runtimeAgents.filter((a) => a.state === 'waiting_approval' || a.state === 'waiting_input').length;
    const idle = runtimeAgents.filter((a) => a.state === 'idle' || a.state === 'ready').length;
    return { working, waiting, idle };
  }, [runtimeAgents, liveSessions, pendingApprovalsCount]);

  const recipientStatus = isAtlasTarget
    ? voiceState !== 'idle' ? voiceState : 'Ready'
    : activeRecipientAgent?.state ?? 'ready';

  const routingExplanation = useMemo(() => {
    const targetName = isAtlasTarget ? 'Atlas Orchestrator' : activeRecipientAgent!.displayName;
    if (mode === 'atlas_command' || isAtlasTarget) {
      return 'Atlas will coordinate this request, check approved office actions, and select the right agent.';
    }
    if (mode === 'dispatch_task') {
      return `Creates and dispatches a canonical SQLite task to ${targetName}.`;
    }
    return `Goes straight to ${targetName}. Atlas Orchestrator is not involved.`;
  }, [mode, isAtlasTarget, activeRecipientAgent]);

  const placeholderText = useMemo(() => {
    const targetName = isAtlasTarget ? 'Atlas' : activeRecipientAgent!.displayName;
    if (mode === 'atlas_command' || isAtlasTarget) {
      return 'Ask Atlas or run an office command (e.g. "open Tasks", "create a research agent")…';
    }
    if (mode === 'dispatch_task') {
      return `Describe a task to dispatch to ${targetName}. Enter sends, Shift+Enter for newline.`;
    }
    return `Message ${targetName}. Enter sends, Shift+Enter for a new line.`;
  }, [mode, isAtlasTarget, activeRecipientAgent]);

  const handleAttachFolder = async () => {
    if (!desktop) {
      onNotify('Folder attachment requires the native AtelierOS Windows desktop runtime.');
      return;
    }
    try {
      const picked: DiscoveredProjectRecord | null = await pickProjectFolder('Attach approved project folder');
      if (!picked) return;
      setAttachments((prev) => {
        if (prev.some((a) => a.canonicalPath.toLowerCase() === picked.canonicalPath.toLowerCase())) return prev;
        return [...prev, { id: makeClientId('att'), kind: 'folder', label: picked.displayName, canonicalPath: picked.canonicalPath }];
      });
      setExpanded(true);
      onNotify(`Attached folder: ${picked.displayName}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Folder attachment failed.');
    }
  };

  const handleAttachFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    if (!activeProjectRoot.trim()) {
      setErrorMsg('Select an approved project root before attaching file references.');
      e.target.value = '';
      return;
    }
    const base = activeProjectRoot.replace(/[\\/]+$/, '');
    const added: ComposerAttachment[] = files.map((f) => ({
      id: makeClientId('att'),
      kind: 'file',
      label: f.name,
      canonicalPath: `${base}/${f.name}`,
    }));
    setAttachments((prev) => {
      const seen = new Set(prev.map((p) => p.canonicalPath.toLowerCase()));
      return [...prev, ...added.filter((a) => !seen.has(a.canonicalPath.toLowerCase()))];
    });
    setExpanded(true);
    e.target.value = '';
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setErrorMsg(null);

    const attachmentNote =
      attachments.length > 0
        ? `\n\n[Attached Context References]\n${attachments.map((a) => `- (${a.kind}) ${a.canonicalPath}`).join('\n')}`
        : '';
    const fullBody = `${text}${attachmentNote}`;

    if (mode === 'atlas_command' || isAtlasTarget) {
      // Safe deterministic office intents execute through existing UI handlers & confirmation modals (never bypassing approvals).
      const intent = parseOfficeNlIntent(text);
      if (intent && onRunOfficeIntent(intent)) {
        setDraft('');
        setAttachments([]);
        return;
      }
    }

    if (!desktop) {
      onNotify('Native AtelierOS Windows desktop runtime required to send messages or dispatch tasks.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'atlas_command' || isAtlasTarget) {
        const res = await sendCeoTurn({
          message: fullBody,
          workspaceRoot: activeProjectRoot.trim() || undefined,
          allowDelegation: true,
        });
        onNotify(res.delegated ? `Atlas delegated (${res.batchStatus ?? 'queued'})` : 'Atlas responded.');
      } else if (mode === 'dispatch_task') {
        if (!activeProjectRoot.trim()) {
          setErrorMsg('Select an approved project before dispatching a task.');
          setBusy(false);
          return;
        }
        if ((activeRecipientAgent?.runtimeAdapter ?? '').toLowerCase() === 'shell') {
          setErrorMsg('Interactive Shell cannot run orchestrated tasks. Select an agent backed by a coding CLI (OpenCode, Codex, Claude, Antigravity, or Gemini).');
          setBusy(false);
          return;
        }
        const now = new Date().toISOString();
        const taskId = makeClientId('task');
        const title = text.split('\n')[0].slice(0, 64);
        await upsertTask({
          id: taskId,
          title,
          description: fullBody,
          acceptanceCriteria: null,
          ownerAgentId: activeRecipientAgent!.id,
          parentTaskId: null,
          priority: 2,
          status: 'todo',
          executionMode: 'direct',
          dependenciesJson: '[]',
          projectWorkspace: activeProjectRoot.trim(),
          createdSource: 'office_composer',
          createdAt: now,
          updatedAt: now,
        });
        await dispatchOrchestratorTask(taskId, { wait: false, timeoutS: 300 });
        onNotify(`Dispatched task "${title}" to ${activeRecipientAgent!.displayName}`);
      } else {
        const hierarchies = await listAgentHierarchies().catch(() => []);
        const recHier = hierarchies.find((h) => h.agentId === activeRecipientAgent!.id);
        const targetRootId = recHier?.rootAgentId || activeRecipientAgent!.id;
        await sendSubagentMessage({
          rootAgentId: targetRootId,
          senderAgentId: targetRootId,
          recipientAgentId: activeRecipientAgent!.id,
          messageType: 'direct_message',
          payload: {
            subject: text.split('\n')[0].slice(0, 60),
            body: fullBody,
            text: fullBody,
            sentBy: 'desktop_operator',
          },
          idempotencyKey: makeClientId('msg'),
        });
        onNotify(`Message delivered directly to ${activeRecipientAgent!.displayName}`);
      }
      setDraft('');
      setAttachments([]);
      await onRefreshWorkspace();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="office-command-composer"
      className="pointer-events-auto w-[min(640px,92vw)] rounded-xl border transition-colors"
      style={{
        borderColor: expanded ? 'rgba(212, 98, 43, 0.55)' : 'var(--glass-border)',
        background: 'rgba(20, 17, 16, 0.94)',
        boxShadow: '0 14px 38px rgba(0, 0, 0, 0.62)',
      }}
    >
      {/* Top compact row: recipient + routing explanation + live canonical agent counts */}
      <div className="px-3 pt-2 pb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="text-[10.5px] shrink-0" style={{ color: 'var(--charcoal-3)' }}>To</span>
          <select
            data-testid="composer-recipient-select"
            aria-label="Select recipient agent or Atlas"
            value={recipientId}
            onChange={(e) => {
              setRecipientOverride(e.target.value);
              if (e.target.value === ATLAS_RECIPIENT_ID) setMode('atlas_command');
            }}
            className="rounded-md px-2 py-0.5 text-[11px] font-semibold border bg-[#1b1614] shrink-0 max-w-[190px]"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          >
            <option value={ATLAS_RECIPIENT_ID}>Atlas · CEO Orchestrator</option>
            {runtimeAgents.map((ag) => (
              <option key={ag.id} value={ag.id}>
                {ag.displayName} ({ag.state})
              </option>
            ))}
          </select>
          <span className="flex items-center gap-1 text-[10px] font-mono shrink-0" style={{ color: isAtlasTarget ? '#c084fc' : '#94a3b8' }}>
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{
                background:
                  recipientStatus === 'working' || recipientStatus === 'starting' || recipientStatus === 'listening'
                    ? '#34d399'
                    : recipientStatus === 'waiting_approval' || recipientStatus === 'waiting_input'
                      ? '#fbbf24'
                      : '#64748b',
              }}
            />
            {recipientStatus}
          </span>
          <span className="text-[10px] truncate hidden md:inline" style={{ color: 'var(--charcoal-3)' }}>
            {routingExplanation}
          </span>
        </div>

        <button
          type="button"
          data-testid="composer-expand-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-transparent border-0 cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--charcoal-3)' }}
          title={expanded ? 'Collapse composer' : 'Expand composer options'}
        >
          <i className={`fa-solid fa-chevron-${expanded ? 'down' : 'up'} text-[9px]`} />
        </button>
      </div>

      {/* Mode selector + ProjectPicker when expanded */}
      {expanded && (
        <div className="px-3 pb-1.5 flex flex-wrap items-center justify-between gap-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
          <div className="flex items-center gap-1">
            {([
              ['direct_message', 'Direct Message'],
              ['dispatch_task', 'Dispatch Task'],
              ['atlas_command', 'Office Command'],
            ] as Array<[ComposerMode, string]>).map(([m, label]) => (
              <button
                key={m}
                type="button"
                data-testid={`composer-mode-${m}`}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className="px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer"
                style={{
                  borderColor: mode === m ? 'var(--accent)' : 'var(--line-soft)',
                  background: mode === m ? 'rgba(212, 98, 43, 0.2)' : 'transparent',
                  color: mode === m ? '#fed7aa' : 'var(--charcoal-3)',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="w-[220px] max-w-full">
            <ProjectPicker
              compact
              allowAdvancedRawInput={false}
              value={activeProjectRoot}
              onChange={(path) => onSelectProjectRoot(path)}
              onNotify={onNotify}
            />
          </div>
        </div>
      )}

      {/* Multiline instruction input */}
      <div className="px-3 py-1">
        <textarea
          ref={inputRef}
          data-testid="composer-input"
          rows={expanded ? 3 : 1}
          value={draft}
          onFocus={() => setExpanded(true)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={placeholderText}
          className="w-full resize-none bg-transparent border-0 outline-none text-[12px] leading-snug placeholder:opacity-55"
          style={{ color: 'var(--charcoal)' }}
        />
      </div>

      {/* Attachment chips */}
      {attachments.length > 0 && (
        <div className="px-3 pb-1.5 flex flex-wrap gap-1.5">
          {attachments.map((att) => (
            <span
              key={att.id}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-mono"
              style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.04)', color: 'var(--charcoal-2)' }}
            >
              <i className={`fa-solid ${att.kind === 'folder' ? 'fa-folder' : 'fa-paperclip'} text-[9px]`} style={{ color: '#d4622b' }} />
              <span className="max-w-[160px] truncate">{att.label}</span>
              <button
                type="button"
                aria-label={`Remove ${att.label}`}
                onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                className="bg-transparent border-0 p-0 cursor-pointer opacity-70 hover:opacity-100"
                style={{ color: 'var(--charcoal-3)' }}
              >
                <i className="fa-solid fa-xmark text-[9px]" />
              </button>
            </span>
          ))}
        </div>
      )}

      {(errorMsg || voiceError) && (
        <div className="mx-3 mb-1.5 px-2 py-1 rounded text-[10px]" style={{ background: 'rgba(239, 68, 68, 0.14)', color: '#fca5a5' }}>
          {errorMsg || voiceError}
        </div>
      )}

      {/* Bottom action row */}
      <div className="px-3 pb-2 pt-0.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleAttachFileChange}
          />
          <div className="relative" ref={contextMenuRef}>
            <button
              type="button"
              data-testid="composer-attach-context-btn"
              aria-expanded={contextMenuOpen}
              onClick={() => setContextMenuOpen((v) => !v)}
              className="btn px-2 h-7 text-[10.5px]"
              title="Attach files, folders, or approved project references as context"
            >
              <i className="fa-solid fa-paperclip text-[10px]" />
              <span>Attach Context</span>
              {attachments.length > 0 && (
                <span className="font-mono text-[9.5px] px-1 rounded bg-white/10">{attachments.length}</span>
              )}
            </button>
            {contextMenuOpen && (
              <div
                data-testid="composer-attach-context-menu"
                className="absolute bottom-full left-0 mb-1.5 w-64 rounded-lg border p-1.5 text-[11px] space-y-1 z-50"
                style={{
                  borderColor: 'var(--glass-border)',
                  background: 'rgba(18, 15, 14, 0.98)',
                  boxShadow: '0 14px 36px rgba(0, 0, 0, 0.72)',
                }}
              >
                <button
                  type="button"
                  data-testid="composer-context-select-files"
                  onClick={() => {
                    setContextMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-white/10 flex items-center gap-2 bg-transparent border-0 cursor-pointer"
                  style={{ color: 'var(--charcoal)' }}
                >
                  <i className="fa-solid fa-file-lines text-[10px] w-3.5 text-center" style={{ color: '#fb923c' }} />
                  <span>Select Files…</span>
                </button>
                <button
                  type="button"
                  data-testid="composer-context-select-folder"
                  onClick={() => {
                    setContextMenuOpen(false);
                    void handleAttachFolder();
                  }}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-white/10 flex items-center gap-2 bg-transparent border-0 cursor-pointer"
                  style={{ color: 'var(--charcoal)' }}
                >
                  <i className="fa-solid fa-folder-open text-[10px] w-3.5 text-center" style={{ color: '#fb923c' }} />
                  <span>Select Folder…</span>
                </button>
                {discoveredProjects.length > 0 && (
                  <div className="pt-1 mt-1 border-t space-y-0.5 max-h-36 overflow-y-auto scroll-thin" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="px-2 py-0.5 text-[9.5px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                      Approved Project References
                    </div>
                    {discoveredProjects.slice(0, 8).map((proj) => (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => {
                          setAttachments((prev) => {
                            if (prev.some((a) => a.canonicalPath.toLowerCase() === proj.canonicalPath.toLowerCase())) return prev;
                            return [...prev, { id: makeClientId('att'), kind: 'folder', label: proj.displayName, canonicalPath: proj.canonicalPath }];
                          });
                          setContextMenuOpen(false);
                          setExpanded(true);
                          onNotify(`Attached project context: ${proj.displayName}`);
                        }}
                        className="w-full text-left px-2 py-1 rounded hover:bg-white/10 flex items-center justify-between gap-2 bg-transparent border-0 cursor-pointer"
                        style={{ color: 'var(--charcoal-2)' }}
                        title={proj.canonicalPath}
                      >
                        <span className="truncate">{proj.displayName}</span>
                        <span className="text-[9px] font-mono shrink-0" style={{ color: 'var(--charcoal-3)' }}>
                          {proj.locationLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            data-testid="composer-voice-btn"
            onClick={onToggleListening}
            className={`btn px-2 h-7 text-[10.5px] ${isListening ? 'active' : ''}`}
            style={
              isListening
                ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' }
                : undefined
            }
            title={`STT: ${voicePrefs?.sttMode ?? 'auto'} · TTS: ${voicePrefs?.ttsMode ?? 'disabled'}`}
          >
            <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[10px]`} />
            <span className="hidden sm:inline">
              {isListening ? 'Listening…' : 'Hold Ctrl + Alt + Space'}
            </span>
          </button>
          {expanded && lastTranscript && (
            <span className="text-[9.5px] font-mono truncate max-w-[140px]" style={{ color: 'var(--charcoal-3)' }}>
              “{lastTranscript}”
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-[10px] font-mono" data-testid="composer-activity-summary">
            <button
              type="button"
              onClick={onOpenProcesses}
              className="bg-transparent border-0 p-0 cursor-pointer hover:underline"
              style={{ color: activityCounts.working > 0 ? '#86efac' : 'var(--charcoal-3)' }}
            >
              {activityCounts.working} Working
            </button>
            <span style={{ color: 'var(--charcoal-3)' }}>·</span>
            <button
              type="button"
              onClick={onOpenApprovals}
              className="bg-transparent border-0 p-0 cursor-pointer hover:underline"
              style={{ color: activityCounts.waiting > 0 ? '#fde68a' : 'var(--charcoal-3)' }}
            >
              {activityCounts.waiting} Waiting
            </button>
            <span style={{ color: 'var(--charcoal-3)' }}>·</span>
            <button
              type="button"
              onClick={onOpenAgents}
              className="bg-transparent border-0 p-0 cursor-pointer hover:underline"
              style={{ color: 'var(--charcoal-3)' }}
            >
              {activityCounts.idle} Idle
            </button>
          </div>
          <button
            type="button"
            data-testid="composer-send-btn"
            disabled={busy || !draft.trim()}
            onClick={() => void handleSend()}
            className="btn btn-primary px-3 h-7 text-[11px] disabled:opacity-45"
          >
            <i className={`fa-solid ${busy ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'} text-[10px]`} />
            <span>Send</span>
          </button>
        </div>
      </div>
    </div>
  );
};
