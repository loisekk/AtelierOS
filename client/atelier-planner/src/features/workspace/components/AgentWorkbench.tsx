import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { getDesktopRuntimeInfo } from '../../../platform/desktopBridge';
import {
  ackAgentMessage,
  buildPolicyProfileJson,
  cancelSubagentActivation,
  formatIpcError,
  getAgentCapabilityProfile,
  interruptSupervisedProcess,
  listAgentHierarchies,
  listAgentMessages,
  listExecutionEvents,
  listLiveSupervisedSessions,
  listMcpServersRuntime,
  listProcessRuns,
  listRoleProfiles,
  listSkillsCatalog,
  listSubagentActivations,
  listUsageLedger,
  parseCheckerReviewFromTask,
  parsePolicyProfileName,
  requestIndependentTaskReview,
  searchInboxItems,
  sendCeoTurn,
  sendSubagentMessage,
  terminateSupervisedProcess,
  transitionInboxItem,
  transitionRuntimeAgent,
  upsertAgentCapabilityProfile,
  upsertRuntimeAgent,
  type AgentCapabilityProfileRecord,
  type AgentHierarchyRecord,
  type AgentMessageRecord,
  type ApprovalRequestRecord,
  type InboxItemRecord,
  type McpPublicServerRecord,
  type PermissionProfileKind,
  type ProcessRunRecord,
  type RoleProfileRecord,
  type RuntimeAgentRecord,
  type SkillCatalogEntry,
  type SubagentActivationRecord,
  type TaskRecord,
  type UsageLedgerRecord,
} from '../../../platform/orchestration';
import { type ProviderWithVaultView, buildUnifiedModelOptions } from '../../../platform/providerGateway';
import {
  getPersistedSessionHistory,
  listPersistedRuntimeSessions,
  type AgentSessionRecord,
  type ExecutionEventRecord,
  type RuntimeInstallation,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import { redactSensitivePayload, resolveLinkedEmployee, safeParseJsonRecord } from '../phase4Contracts';
import { isStaffEmployee, type PlacedItemMeta } from '../../ai-agents/types';
import { AgentPermissionsSection } from './AgentPermissionsSection';
import { MemoryWorkspace } from './MemoryWorkspace';
import {
  formatShortTimestamp,
  parseJsonStringList,
} from './inspectorHelpers';
import {
  EmptyOperationalState,
  StatusPill,
} from './OperationalInspectorSections';
import { CliModelPicker } from './CliModelPicker';
import { ProjectPicker } from './ProjectPicker';
import { TaskCompletionCard } from './TaskCompletionCard';
import { getCachedDiscoveredProjects } from '../projectRoutingModel';
import type { InspectorTargetContext } from './RightPanel';
import type { LinkedRuntimeAgent } from './RuntimeTerminalWorkspace';

export type AgentWorkbenchTab =
  | 'inbox'
  | 'tasks'
  | 'terminal'
  | 'history'
  | 'knowledge'
  | 'capabilities';

export interface AgentWorkbenchProps {
  desktop: boolean;
  agents: RuntimeAgentRecord[];
  placedItems?: PlacedItemMeta[];
  tasks: TaskRecord[];
  approvals: ApprovalRequestRecord[];
  runtimes: RuntimeInstallation[];
  providers?: ProviderWithVaultView[];
  preselectedAgentId?: string | null;
  initialMode?: 'workbench' | 'temps';
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onRefreshAll: () => Promise<void>;
  onOpenTerminal?: (agent: LinkedRuntimeAgent) => void;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onFocusEmployeeInOffice?: (agentIdOrDeskId: string) => void;
  onSyncEmployeeConfigFromAgent?: (
    deskItemId: string,
    cfg: { displayName: string; runtimeAdapter: string; modelPreference?: string | null; providerId?: string | null },
  ) => void;
  onNotify?: (msg: string) => void;
}

const ADAPTER_CHOICES = [
  { id: 'opencode', label: 'OpenCode CLI' },
  { id: 'codex', label: 'OpenAI Codex CLI' },
  { id: 'claude_code', label: 'Claude Code CLI' },
  { id: 'gemini_cli', label: 'Gemini CLI' },
  { id: 'qwen_code', label: 'Qwen Code CLI' },
  { id: 'aider', label: 'Aider CLI' },
  { id: 'agy', label: 'Antigravity (agy)' },
  { id: 'gateway_api', label: 'Gateway API' },
];

const POLICY_CHOICES: Array<{ id: PermissionProfileKind; label: string }> = [
  { id: 'workspace_approve_writes', label: 'Workspace Approve Writes (Default)' },
  { id: 'read_only', label: 'Read Only' },
  { id: 'supervised_auto_edits', label: 'Supervised Auto Edits' },
];

function makeAgentId(): string {
  return `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseJsonObj(raw?: string | null): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const val: unknown = JSON.parse(raw);
    return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const AgentWorkbench: FC<AgentWorkbenchProps> = ({
  desktop,
  agents,
  placedItems = [],
  tasks,
  approvals,
  runtimes,
  providers = [],
  preselectedAgentId,
  initialMode = 'workbench',
  activeProjectRoot,
  onSelectProjectRoot,
  onRefreshAll,
  onOpenTerminal,
  onOpenInspector,
  onFocusEmployeeInOffice,
  onSyncEmployeeConfigFromAgent,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'workbench' | 'temps'>(initialMode);
  const [manualSelection, setManualSelection] = useState<{
    agentId: string;
    forPreselected: string | null | undefined;
  }>({
    agentId: '',
    forPreselected: preselectedAgentId,
  });
  const selectedAgentId = useMemo(() => {
    if (
      manualSelection.forPreselected === preselectedAgentId &&
      manualSelection.agentId
    ) {
      return manualSelection.agentId;
    }
    if (preselectedAgentId && agents.some((a) => a.id === preselectedAgentId)) {
      return preselectedAgentId;
    }
    return agents[0]?.id ?? '';
  }, [agents, manualSelection, preselectedAgentId]);
  const setSelectedAgentId = useCallback(
    (agentId: string) => {
      setManualSelection({ agentId, forPreselected: preselectedAgentId });
    },
    [preselectedAgentId],
  );
  const [activeTab, setActiveTab] = useState<AgentWorkbenchTab>('inbox');
  const [userHomeDefault, setUserHomeDefault] = useState<string>('');

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void getDesktopRuntimeInfo()
      .then((info) => {
        if (active && info?.defaultWorkspaceRoot) {
          setUserHomeDefault(info.defaultWorkspaceRoot);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [desktop]);
  const [searchRoster, setSearchRoster] = useState('');
  const [tempsFilter, setTempsFilter] = useState<string>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Backend context for selected agent & temps
  const [hierarchies, setHierarchies] = useState<AgentHierarchyRecord[]>([]);
  const [roleProfiles, setRoleProfiles] = useState<RoleProfileRecord[]>([]);
  const [activations, setActivations] = useState<SubagentActivationRecord[]>([]);
  const [agentMessages, setAgentMessages] = useState<AgentMessageRecord[]>([]);
  const [inboxItems, setInboxItems] = useState<InboxItemRecord[]>([]);
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [liveSessions, setLiveSessions] = useState<SupervisedSessionInfo[]>([]);
  const [processRuns, setProcessRuns] = useState<ProcessRunRecord[]>([]);
  const [events, setEvents] = useState<ExecutionEventRecord[]>([]);
  const [usageRows, setUsageRows] = useState<UsageLedgerRecord[]>([]);
  const [terminalTail, setTerminalTail] = useState<string>('');
  const [capProfile, setCapProfile] = useState<AgentCapabilityProfileRecord | null>(null);
  const [mcpServers, setMcpServers] = useState<McpPublicServerRecord[]>([]);
  const [skillsCatalog, setSkillsCatalog] = useState<SkillCatalogEntry[]>([]);

  // Composer for Agent Inbox tab
  const [messageDraft, setMessageDraft] = useState('');
  const [messageRecipient, setMessageRecipient] = useState<string>('');

  // Unified Create / Edit / Import modal/form state
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('coding_agent');
  const [formTemplateId, setFormTemplateId] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [formGoal, setFormGoal] = useState('');
  const [formAdapter, setFormAdapter] = useState('opencode');
  const [formProviderId, setFormProviderId] = useState('');
  const [formModel, setFormModel] = useState('');
  const [formWorkspace, setFormWorkspace] = useState(
    () => activeProjectRoot || getCachedDiscoveredProjects()[0]?.canonicalPath || agents[0]?.workspaceRoot || '',
  );
  const [formPolicy, setFormPolicy] = useState<PermissionProfileKind>('workspace_approve_writes');
  const [formBudgetUsd, setFormBudgetUsd] = useState('25');
  const [formMaxConcurrent, setFormMaxConcurrent] = useState('2');
  const [formDeskItemId, setFormDeskItemId] = useState('');
  const [importJsonText, setImportJsonText] = useState('');
  const [showImportBox, setShowImportBox] = useState(false);

  const modelOptions = useMemo(() => buildUnifiedModelOptions(providers), [providers]);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null,
    [agents, selectedAgentId],
  );

  const loadWorkbenchData = useCallback(async () => {
    if (!desktop) return;
    try {
      const targetId = selectedAgent?.id ?? '';
      const [hierRows, rpRows, actRows, liveRows, mcpRows, skillRows] = await Promise.all([
        listAgentHierarchies().catch(() => []),
        listRoleProfiles().catch(() => []),
        listSubagentActivations({ limit: 150 }).catch(() => []),
        listLiveSupervisedSessions().catch(() => []),
        listMcpServersRuntime(selectedAgent?.workspaceRoot || undefined).catch(() => []),
        listSkillsCatalog().catch(() => []),
      ]);
      setHierarchies(hierRows);
      setRoleProfiles(rpRows);
      setActivations(actRows);
      setLiveSessions(liveRows);
      setMcpServers(mcpRows);
      setSkillsCatalog(skillRows);

      if (!targetId) return;
      const [msgs, inb, sessRows, runRows, evRows, uRows, prof] = await Promise.all([
        listAgentMessages({ recipientAgentId: targetId, limit: 80 }).catch(() => []),
        searchInboxItems({ agentId: targetId, statusFilter: 'all', limit: 80 }).catch(() => []),
        listPersistedRuntimeSessions(targetId, 40).catch(() => []),
        listProcessRuns({ agentId: targetId, limit: 40 }).catch(() => []),
        listExecutionEvents({ agentId: targetId, afterSeq: 0, limit: 100 }).catch(() => []),
        listUsageLedger({ agentId: targetId, limit: 50 }).catch(() => []),
        getAgentCapabilityProfile(targetId).catch(() => null),
      ]);
      setAgentMessages(msgs);
      setInboxItems(inb);
      setSessions(sessRows);
      setProcessRuns(runRows);
      setEvents(evRows);
      setUsageRows(uRows);
      setCapProfile(prof);

      const latestSess = sessRows[0];
      if (latestSess?.id) {
        try {
          const hist = await getPersistedSessionHistory(latestSess.id);
          setTerminalTail((hist.transcriptText || '').slice(-3000));
        } catch {
          setTerminalTail('');
        }
      } else {
        setTerminalTail('');
      }
    } catch (err) {
      setErrorBanner(formatIpcError(err, 'Failed loading Agent Workbench context.'));
    }
  }, [desktop, selectedAgent]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWorkbenchData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkbenchData]);

  const filteredAgents = useMemo(() => {
    const q = searchRoster.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.displayName.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.runtimeAdapter.toLowerCase().includes(q),
    );
  }, [agents, searchRoster]);

  const hierarchyByAgent = useMemo(
    () => new Map(hierarchies.map((h) => [h.agentId, h])),
    [hierarchies],
  );
  const runtimeByAdapter = useMemo(
    () => new Map(runtimes.map((r) => [r.adapterId, r])),
    [runtimes],
  );

  const agentTasks = useMemo(
    () =>
      selectedAgent
        ? tasks.filter(
            (t) =>
              t.ownerAgentId === selectedAgent.id ||
              (t.parentTaskId && tasks.some((p) => p.id === t.parentTaskId && p.ownerAgentId === selectedAgent.id)),
          )
        : [],
    [selectedAgent, tasks],
  );

  const agentApprovals = useMemo(
    () => (selectedAgent ? approvals.filter((a) => a.agentId === selectedAgent.id) : []),
    [approvals, selectedAgent],
  );

  const activeSession = sessions[0] ?? null;
  const activeLiveSession = useMemo(() => {
    if (!selectedAgent) return null;
    const sessIds = new Set(sessions.map((s) => s.id));
    return (
      liveSessions.find((ls) => sessIds.has(ls.sessionId) && (ls.state === 'running' || ls.state === 'starting')) ??
      null
    );
  }, [liveSessions, selectedAgent, sessions]);

  const openCreateForm = () => {
    setEditingAgentId(null);
    setFormName('');
    setFormRole('coding_agent');
    setFormTemplateId('');
    setFormDepartment('Engineering');
    setFormGoal('');
    setFormAdapter('opencode');
    setFormProviderId('');
    setFormModel('');
    setFormWorkspace(activeProjectRoot?.trim() || userHomeDefault || selectedAgent?.workspaceRoot || '');
    setFormPolicy('workspace_approve_writes');
    setFormBudgetUsd('25');
    setFormMaxConcurrent('2');
    setFormDeskItemId('');
    setShowProfileForm(true);
  };

  const openEditForm = (ag: RuntimeAgentRecord) => {
    const budget = parseJsonObj(ag.budgetProfileJson);
    setEditingAgentId(ag.id);
    setFormName(ag.displayName);
    setFormRole(ag.role);
    setFormTemplateId('');
    setFormDepartment(ag.department || '');
    setFormGoal(ag.goal || '');
    setFormAdapter(ag.runtimeAdapter || 'opencode');
    setFormProviderId(ag.providerId || '');
    setFormModel(ag.modelPreference || '');
    setFormWorkspace(ag.workspaceRoot || '.');
    setFormPolicy(parsePolicyProfileName(ag.policyProfileJson));
    setFormBudgetUsd(String(budget.maxMonthlyUsd ?? '25'));
    setFormMaxConcurrent(String(budget.maxConcurrency ?? '2'));
    setFormDeskItemId(ag.deskItemId || '');
    setShowProfileForm(true);
  };

  const applyRoleTemplate = (tplId: string) => {
    setFormTemplateId(tplId);
    const rp = roleProfiles.find((r) => r.id === tplId);
    if (!rp) return;
    setFormRole(rp.id);
    setFormGoal(rp.instructions || rp.description || '');
    setFormAdapter(rp.defaultAdapter || 'gateway_api');
    if (rp.providerId) setFormProviderId(rp.providerId);
    if (rp.approvalPolicy === 'read_only' || rp.approvalPolicy === 'workspace_approve_writes' || rp.approvalPolicy === 'supervised_auto_edits') {
      setFormPolicy(rp.approvalPolicy);
    }
    if (!formName.trim()) {
      setFormName(`${rp.displayRole} Agent`);
    }
  };

  const handleSaveAgentProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!desktop || !formName.trim() || !formWorkspace.trim()) {
      setErrorBanner('Agent name and canonical workspace root are required.');
      return;
    }
    setBusyAction('save-agent');
    setErrorBanner(null);
    try {
      const existing = editingAgentId ? agents.find((a) => a.id === editingAgentId) : null;
      const now = new Date().toISOString();
      const budgetJson = JSON.stringify({
        maxMonthlyUsd: Number(formBudgetUsd) || 25,
        maxConcurrency: Math.max(1, Math.min(8, Number(formMaxConcurrent) || 2)),
      });
      const runtimeChangedWhileLive =
        Boolean(existing && activeLiveSession) &&
        (existing?.runtimeAdapter !== formAdapter ||
          (existing?.providerId ?? '') !== formProviderId ||
          (existing?.modelPreference ?? '') !== formModel ||
          existing?.workspaceRoot !== formWorkspace.trim());

      const saved = await upsertRuntimeAgent({
        id: existing?.id ?? makeAgentId(),
        displayName: formName.trim(),
        role: formRole.trim() || 'coding_agent',
        goal: formGoal.trim(),
        department: formDepartment.trim() || null,
        runtimeAdapter: formAdapter,
        providerId: formProviderId || null,
        modelPreference: formModel.trim() || null,
        effortPreference: existing?.effortPreference ?? null,
        workspaceRoot: formWorkspace.trim(),
        isolationMode: existing?.isolationMode ?? 'host_supervised',
        policyProfileJson: buildPolicyProfileJson(formPolicy),
        budgetProfileJson: budgetJson,
        state: existing?.state ?? 'ready',
        deskItemId: formDeskItemId.trim() || null,
        lastTransitionReason: existing ? 'profile_updated' : 'workbench_registered',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      if (saved.deskItemId && onSyncEmployeeConfigFromAgent) {
        onSyncEmployeeConfigFromAgent(saved.deskItemId, {
          displayName: saved.displayName,
          runtimeAdapter: saved.runtimeAdapter,
          modelPreference: saved.modelPreference,
          providerId: saved.providerId,
        });
      }

      setSelectedAgentId(saved.id);
      setShowProfileForm(false);
      setEditingAgentId(null);
      if (runtimeChangedWhileLive) {
        onNotify?.(
          `Saved "${saved.displayName}". Restart its running terminal/session for runtime or workspace changes to take effect.`,
        );
      } else {
        onNotify?.(`Saved agent "${saved.displayName}" cleanly.`);
      }
      await onRefreshAll();
      await loadWorkbenchData();
    } catch (err) {
      setErrorBanner(formatIpcError(err, 'Failed saving agent profile.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportJson = async () => {
    if (!selectedAgent) return;
    const exportObj = {
      schema: 'atelier.agent-config.v1',
      displayName: selectedAgent.displayName,
      role: selectedAgent.role,
      goal: selectedAgent.goal,
      department: selectedAgent.department,
      runtimeAdapter: selectedAgent.runtimeAdapter,
      providerId: selectedAgent.providerId ?? null,
      modelPreference: selectedAgent.modelPreference ?? null,
      workspaceRoot: selectedAgent.workspaceRoot,
      policyProfile: parsePolicyProfileName(selectedAgent.policyProfileJson),
      budgetProfile: parseJsonObj(selectedAgent.budgetProfileJson),
      allowedMcpServers: parseJsonStringList(capProfile?.allowedMcpServersJson),
      allowedSkills: parseJsonStringList(capProfile?.allowedSkillsJson),
    };
    const serialized = JSON.stringify(exportObj, null, 2);
    try {
      await navigator.clipboard.writeText(serialized);
      onNotify?.(`Copied secret-free config JSON for "${selectedAgent.displayName}"`);
    } catch {
      setImportJsonText(serialized);
      setShowImportBox(true);
    }
  };

  const handleImportJson = async () => {
    if (!desktop || !importJsonText.trim()) return;
    setErrorBanner(null);
    try {
      const parsed = JSON.parse(importJsonText) as Record<string, unknown>;
      for (const forbiddenKey of ['apiKey', 'secret', 'token', 'password', 'credentials']) {
        if (forbiddenKey in parsed) {
          throw new Error(`Refusing config import containing credential field "${forbiddenKey}". Store secrets in Vault only.`);
        }
      }
      const displayName = String(parsed.displayName || '').trim();
      const ws = String(parsed.workspaceRoot || activeProjectRoot?.trim() || userHomeDefault || '').trim();
      if (!displayName) throw new Error('Imported JSON must define "displayName".');
      const policyKind: PermissionProfileKind =
        parsed.policyProfile === 'read_only' || parsed.policyProfile === 'supervised_auto_edits'
          ? parsed.policyProfile
          : 'workspace_approve_writes';
      const now = new Date().toISOString();
      const created = await upsertRuntimeAgent({
        id: makeAgentId(),
        displayName,
        role: String(parsed.role || 'coding_agent'),
        goal: String(parsed.goal || ''),
        department: typeof parsed.department === 'string' ? parsed.department : null,
        runtimeAdapter: String(parsed.runtimeAdapter || 'opencode'),
        providerId: typeof parsed.providerId === 'string' ? parsed.providerId : null,
        modelPreference: typeof parsed.modelPreference === 'string' ? parsed.modelPreference : null,
        effortPreference: null,
        workspaceRoot: ws,
        isolationMode: 'host_supervised',
        policyProfileJson: buildPolicyProfileJson(policyKind),
        budgetProfileJson: JSON.stringify(parsed.budgetProfile ?? {}),
        state: 'ready',
        deskItemId: null,
        lastTransitionReason: 'imported_json_config',
        createdAt: now,
        updatedAt: now,
      });
      setSelectedAgentId(created.id);
      setShowImportBox(false);
      setImportJsonText('');
      onNotify?.(`Imported agent "${created.displayName}" cleanly.`);
      await onRefreshAll();
    } catch (err) {
      setErrorBanner(formatIpcError(err, 'Invalid agent configuration JSON.'));
    }
  };

  const handleSendAgentMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!desktop || !selectedAgent || !messageDraft.trim()) return;
    setBusyAction('send-msg');
    setErrorBanner(null);
    try {
      const hierarchy = hierarchyByAgent.get(selectedAgent.id);
      const isCeo = hierarchy?.isRoot || selectedAgent.role.toLowerCase() === 'ceo' || selectedAgent.id === 'agent-ceo-root';
      if (isCeo && !messageRecipient) {
        const res = await sendCeoTurn({
          message: messageDraft.trim(),
          workspaceRoot: selectedAgent.workspaceRoot || '.',
          providerId: selectedAgent.providerId ?? undefined,
          model: selectedAgent.modelPreference ?? undefined,
          allowDelegation: true,
        });
        onNotify?.(`CEO responded (${res.delegated ? `delegated: ${res.batchStatus}` : 'direct reply'})`);
      } else {
        const recipient = messageRecipient || hierarchy?.parentAgentId || selectedAgent.id;
        await sendSubagentMessage({
          rootAgentId: hierarchy?.rootAgentId ?? 'agent-ceo-root',
          senderAgentId: selectedAgent.id,
          recipientAgentId: recipient,
          taskId: agentTasks[0]?.id,
          messageType: 'direct_message',
          payload: { text: messageDraft.trim(), from: selectedAgent.displayName },
        });
        onNotify?.(`Routed message to ${recipient}`);
      }
      setMessageDraft('');
      await loadWorkbenchData();
    } catch (err) {
      setErrorBanner(formatIpcError(err, 'Failed sending message.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCapabilityList = async (
    kind: 'mcp' | 'skill',
    itemId: string,
    currentlyAllowed: boolean,
  ) => {
    if (!desktop || !selectedAgent) return;
    setBusyAction(`${kind}:${itemId}`);
    setErrorBanner(null);
    try {
      const currentMcp = parseJsonStringList(capProfile?.allowedMcpServersJson);
      const currentSkills = parseJsonStringList(capProfile?.allowedSkillsJson);
      const nextMcp =
        kind === 'mcp'
          ? currentlyAllowed
            ? currentMcp.filter((x) => x !== itemId)
            : Array.from(new Set([...currentMcp, itemId]))
          : currentMcp;
      const nextSkills =
        kind === 'skill'
          ? currentlyAllowed
            ? currentSkills.filter((x) => x !== itemId)
            : Array.from(new Set([...currentSkills, itemId]))
          : currentSkills;

      await upsertAgentCapabilityProfile({
        agentId: selectedAgent.id,
        allowedCapabilitiesJson: capProfile?.allowedCapabilitiesJson ?? '[]',
        deniedCapabilitiesJson: capProfile?.deniedCapabilitiesJson ?? '[]',
        allowedMcpServersJson: JSON.stringify(nextMcp),
        allowedSkillsJson: JSON.stringify(nextSkills),
        allowedMemoryScopesJson: capProfile?.allowedMemoryScopesJson ?? '["project","shared","agent_private"]',
        allowedWorkspaceRootsJson: capProfile?.allowedWorkspaceRootsJson ?? '[]',
        defaultApprovalLevel:
          capProfile?.defaultApprovalLevel ?? parsePolicyProfileName(selectedAgent.policyProfileJson),
        updatedAt: new Date().toISOString(),
      });
      await loadWorkbenchData();
      onNotify?.(`Updated ${kind} assignment for ${selectedAgent.displayName}`);
    } catch (err) {
      setErrorBanner(formatIpcError(err, 'Failed updating capability profile.'));
    } finally {
      setBusyAction(null);
    }
  };

  const filteredTemps = useMemo(() => {
    if (tempsFilter === 'all') return activations;
    if (tempsFilter === 'running') {
      return activations.filter((a) => ['running', 'spawning', 'queued', 'waiting'].includes(a.status.toLowerCase()));
    }
    return activations.filter((a) => a.status.toLowerCase() === tempsFilter);
  }, [activations, tempsFilter]);

  const allowedMcpSet = useMemo(
    () => new Set(parseJsonStringList(capProfile?.allowedMcpServersJson)),
    [capProfile?.allowedMcpServersJson],
  );
  const allowedSkillsSet = useMemo(
    () => new Set(parseJsonStringList(capProfile?.allowedSkillsJson)),
    [capProfile?.allowedSkillsJson],
  );

  return (
    <div className="space-y-3" data-testid="agent-workbench">
      {/* Top Mode Switcher: Agent Workbench vs Temps / Workers */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={`btn text-[11px] ${viewMode === 'workbench' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('workbench')}
            data-testid="workbench-mode-agents"
          >
            <i className="fa-solid fa-robot text-[10px]" aria-hidden="true" /> Registered Agents ({agents.length})
          </button>
          <button
            type="button"
            className={`btn text-[11px] ${viewMode === 'temps' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('temps')}
            data-testid="workbench-mode-temps"
          >
            <i className="fa-solid fa-people-arrows text-[10px]" aria-hidden="true" /> Temps &amp; Workers ({activations.length})
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!desktop}
            className="btn btn-primary text-[11px]"
            onClick={openCreateForm}
            data-testid="workbench-new-agent-btn"
          >
            <i className="fa-solid fa-plus text-[10px]" aria-hidden="true" /> New Agent
          </button>
          <button
            type="button"
            disabled={!desktop}
            className="btn text-[11px]"
            onClick={() => setShowImportBox((prev) => !prev)}
            data-testid="workbench-import-json-btn"
          >
            Import JSON
          </button>
          {selectedAgent && (
            <button
              type="button"
              className="btn text-[11px]"
              onClick={() => void handleExportJson()}
              data-testid="workbench-export-json-btn"
            >
              Export JSON
            </button>
          )}
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="px-3 py-2 rounded border text-[11px]"
          style={{ borderColor: 'rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.1)', color: '#fca5a5' }}
        >
          {errorBanner}
        </div>
      )}

      {showImportBox && (
        <div className="glass-card p-3 space-y-2 text-xs" data-testid="workbench-import-box">
          <div className="font-semibold">Import Agent Config JSON (`atelier.agent-config.v1`, secret-free)</div>
          <textarea
            rows={4}
            value={importJsonText}
            onChange={(e) => setImportJsonText(e.target.value)}
            placeholder='{"displayName":"Docs Specialist","role":"documentation_agent","runtimeAdapter":"opencode","workspaceRoot":"."}'
            className="w-full p-2 rounded border font-mono text-[11px] bg-transparent"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn text-[11px]" onClick={() => setShowImportBox(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary text-[11px]" onClick={() => void handleImportJson()}>
              Import Profile
            </button>
          </div>
        </div>
      )}

      {/* Unified Create / Edit Agent Form */}
      {showProfileForm && (
        <form
          onSubmit={(e) => void handleSaveAgentProfile(e)}
          className="glass-card p-3.5 space-y-2.5 text-xs"
          data-testid="workbench-agent-form"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[12.5px]">
              {editingAgentId ? `Edit Agent (${formName})` : 'Create Persistent Agent'}
            </span>
            <button type="button" className="btn text-[10.5px]" onClick={() => setShowProfileForm(false)}>
              Close
            </button>
          </div>

          {!editingAgentId && roleProfiles.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Role Template:
              </span>
              {roleProfiles.map((rp) => (
                <button
                  key={rp.id}
                  type="button"
                  className={`btn text-[10px] py-0.5 px-2 ${formTemplateId === rp.id ? 'btn-primary' : ''}`}
                  onClick={() => applyRoleTemplate(rp.id)}
                >
                  {rp.displayRole}
                </button>
              ))}
            </div>
          )}

          {editingAgentId && activeLiveSession && (
            <div
              className="rounded border px-2.5 py-1.5 text-[11px]"
              style={{ borderColor: 'rgba(212,98,43,0.45)', background: 'rgba(212,98,43,0.1)', color: '#fdba74' }}
            >
              Active runtime session detected (`{activeLiveSession.sessionId.slice(0, 10)}`). Changes to CLI adapter, provider/model, or workspace root require restarting the session to take effect.
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <label className="block space-y-1 text-[10.5px]">
              <span>Name</span>
              <input
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Security Auditor"
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
            </label>
            <label className="block space-y-1 text-[10.5px]">
              <span>Role</span>
              <input
                value={formRole}
                onChange={(e) => setFormRole(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
            </label>
            <label className="block space-y-1 text-[10.5px]">
              <span>Department</span>
              <input
                value={formDepartment}
                onChange={(e) => setFormDepartment(e.target.value)}
                placeholder="Engineering / QA"
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
            </label>
          </div>

          <label className="block space-y-1 text-[10.5px]">
            <span>Goal / Instructions</span>
            <textarea
              rows={2}
              value={formGoal}
              onChange={(e) => setFormGoal(e.target.value)}
              placeholder="Concise operational objective and constraints…"
              className="w-full px-2 py-1 rounded border bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <label className="block space-y-1 text-[10.5px]">
              <span>Runtime / CLI</span>
              <select
                value={formAdapter}
                onChange={(e) => setFormAdapter(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              >
                {ADAPTER_CHOICES.map((opt) => {
                  const p = runtimeByAdapter.get(opt.id);
                  const lbl = p
                    ? p.installationState === 'ready'
                      ? p.authState === 'authenticated'
                        ? `Authenticated${p.version ? ` v${p.version}` : ''}`
                        : `Installed${p.version ? ` v${p.version}` : ''}`
                      : 'Not installed'
                    : opt.id === 'gateway_api'
                      ? 'HTTP'
                      : 'Unprobed';
                  return (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} ({lbl})
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="block space-y-1 text-[10.5px]">
              <span>Provider Preference</span>
              <select
                value={formProviderId}
                onChange={(e) => setFormProviderId(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              >
                <option value="">Default / CLI Native</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1 text-[10.5px]">
              <span>Model Selection</span>
              <CliModelPicker
                adapterId={formAdapter}
                providerId={formProviderId || null}
                workspaceRoot={formWorkspace.trim() && formWorkspace.trim() !== '.' ? formWorkspace.trim() : null}
                value={formModel}
                onChange={setFormModel}
                runtimeInstallation={runtimeByAdapter.get(formAdapter) ?? null}
                gatewayModels={modelOptions}
                selectTestId="workbench-model-select"
              />
            </div>

            <label className="block space-y-1 text-[10.5px]">
              <span>Permission Profile</span>
              <select
                value={formPolicy}
                onChange={(e) => setFormPolicy(e.target.value as PermissionProfileKind)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              >
                {POLICY_CHOICES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <div className="md:col-span-2 space-y-1 text-[10.5px]">
              <span>Project / Workspace</span>
              <ProjectPicker
                value={formWorkspace}
                onChange={(next) => {
                  setFormWorkspace(next);
                  onSelectProjectRoot?.(next);
                }}
                knownPaths={[activeProjectRoot ?? '', ...agents.map((a) => a.workspaceRoot)].filter(Boolean)}
                selectTestId="workbench-project-select"
                onNotify={onNotify}
              />
            </div>
            <label className="block space-y-1 text-[10.5px]">
              <span>Monthly Budget ($ USD)</span>
              <input
                type="number"
                min={1}
                step={1}
                value={formBudgetUsd}
                onChange={(e) => setFormBudgetUsd(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
            </label>
            <label className="block space-y-1 text-[10.5px]">
              <span>Max Concurrency</span>
              <input
                type="number"
                min={1}
                max={8}
                value={formMaxConcurrent}
                onChange={(e) => setFormMaxConcurrent(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              />
            </label>
          </div>

          {placedItems.some((item) => isStaffEmployee(item)) && (
            <label className="block space-y-1 text-[10.5px]">
              <span>Linked Office Desk / Employee</span>
              <select
                data-testid="workbench-agent-desk-select"
                value={formDeskItemId}
                onChange={(e) => setFormDeskItemId(e.target.value)}
                className="w-full px-2 py-1 rounded border bg-[#141110]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              >
                <option value="">No office seat (background / unseated)</option>
                {placedItems
                  .filter((item) => isStaffEmployee(item))
                  .map((emp) => {
                    const claimedBy = agents.find((a) => a.deskItemId === emp.id && a.id !== editingAgentId);
                    return (
                      <option key={emp.id} value={emp.id} disabled={Boolean(claimedBy)}>
                        {emp.config?.name || emp.name} ({emp.role || emp.type})
                        {claimedBy ? ` — linked to ${claimedBy.displayName}` : ''}
                      </option>
                    );
                  })}
              </select>
            </label>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" className="btn text-[11px]" onClick={() => setShowProfileForm(false)}>
              Cancel
            </button>
            <button type="submit" disabled={busyAction === 'save-agent'} className="btn btn-primary text-[11px]">
              {busyAction === 'save-agent' ? 'Saving…' : 'Save Agent Profile'}
            </button>
          </div>
        </form>
      )}

      {/* VIEW 1: TEMPS & WORKERS */}
      {viewMode === 'temps' ? (
        <div className="glass-card p-3 space-y-3" data-testid="workbench-temps-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold">Ephemeral Child Workers (`subagent_activations`)</div>
              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Backed exclusively by persisted SQLite worker activations spawned by CEO/parent orchestration.
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {['all', 'running', 'completed', 'failed', 'cancelled'].map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`btn text-[10.5px] py-0.5 px-2 ${tempsFilter === f ? 'btn-primary' : ''}`}
                  onClick={() => setTempsFilter(f)}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {filteredTemps.length === 0 ? (
            <EmptyOperationalState
              icon="fa-user-astronaut"
              title="No Subagent Workers Recorded"
              detail="Ask the CEO to delegate multi-step work or trigger an independent checker review to see real worker lifecycles."
            />
          ) : (
            <div className="space-y-2 max-h-[460px] overflow-y-auto scroll-thin">
              {filteredTemps.map((act) => {
                const parsedResult = parseJsonObj(act.resultJson);
                const parsedUsage = parseJsonObj(act.usageJson);
                const isRunning = ['running', 'spawning', 'queued', 'waiting'].includes(act.status.toLowerCase());
                return (
                  <div
                    key={act.activationId}
                    className="rounded border p-2.5 space-y-1.5 text-[11px]"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}
                    data-testid={`temp-worker-${act.activationId}`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold" style={{ color: 'var(--charcoal)' }}>
                          {act.childAgentId}
                        </span>
                        {act.roleProfileId && <StatusPill value={act.roleProfileId} tone="ai" />}
                        <StatusPill value={act.status} />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {act.sessionId && onOpenTerminal && (
                          <button
                            type="button"
                            className="btn text-[10px] py-0.5 px-2"
                            onClick={() =>
                              onOpenTerminal({
                                id: act.childAgentId,
                                name: act.childAgentId,
                                harness: act.providerAdapter,
                                model: act.modelResolved ?? undefined,
                                sessionId: act.sessionId ?? undefined,
                              })
                            }
                          >
                            Terminal
                          </button>
                        )}
                        {onOpenInspector && (
                          <button
                            type="button"
                            className="btn text-[10px] py-0.5 px-2"
                            onClick={() =>
                              onOpenInspector({
                                agentId: act.childAgentId,
                                taskId: act.taskId ?? undefined,
                                sessionId: act.sessionId ?? undefined,
                              })
                            }
                          >
                            Inspect
                          </button>
                        )}
                        {isRunning && desktop && (
                          <button
                            type="button"
                            className="btn text-[10px] py-0.5 px-2"
                            style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.4)' }}
                            onClick={() => void cancelSubagentActivation(act.activationId).then(() => loadWorkbenchData())}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-1.5 font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                      <div>Parent: {act.parentAgentId}</div>
                      <div>Runtime: {act.providerAdapter} · {act.modelResolved || 'default'}</div>
                      <div>
                        Task: {act.taskId || 'none'} · Session: {act.sessionId ? act.sessionId.slice(0, 10) : 'none'}
                      </div>
                    </div>
                    <div className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                      Created: {formatShortTimestamp(act.createdAt)} · Started: {formatShortTimestamp(act.startedAt)} · Finished: {formatShortTimestamp(act.finishedAt)}
                      {typeof parsedUsage.totalTokens === 'number' ? ` · Tokens: ${parsedUsage.totalTokens}` : ''}
                    </div>
                    {typeof parsedResult.summary === 'string' && parsedResult.summary && (
                      <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                        {parsedResult.summary}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* VIEW 2: REGISTERED AGENT WORKBENCH */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Roster rail */}
          <aside className="lg:col-span-4 space-y-2" aria-label="Registered Agents">
            <input
              type="search"
              aria-label="Filter registered agents"
              value={searchRoster}
              onChange={(e) => setSearchRoster(e.target.value)}
              placeholder="Filter agents by name, role, runtime…"
              className="w-full px-2.5 py-1.5 rounded border text-xs bg-transparent"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            />

            {filteredAgents.length === 0 ? (
              <EmptyOperationalState
                icon="fa-robot"
                title="No Registered Persistent Agents"
                detail="Create a persistent agent profile or import a config JSON to start working."
                actionLabel="New Agent"
                onAction={openCreateForm}
                testId="workbench-empty-agents"
              />
            ) : (
              <div className="space-y-1.5 max-h-[520px] overflow-y-auto scroll-thin pr-1">
                {filteredAgents.map((ag) => {
                  const selected = selectedAgent?.id === ag.id;
                  const hier = hierarchyByAgent.get(ag.id);
                  const ownedCount = tasks.filter((t) => t.ownerAgentId === ag.id).length;
                  return (
                    <button
                      key={ag.id}
                      type="button"
                      onClick={() => setSelectedAgentId(ag.id)}
                      data-testid={`workbench-agent-item-${ag.id}`}
                      className="w-full text-left rounded border p-2.5 space-y-1 transition-colors"
                      style={{
                        borderColor: selected ? 'var(--accent)' : 'var(--line-soft)',
                        background: selected ? 'rgba(212,98,43,0.1)' : 'rgba(255,255,255,0.02)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs truncate" style={{ color: 'var(--charcoal)' }}>
                          {ag.displayName}
                        </span>
                        <StatusPill value={ag.state} />
                      </div>
                      <div className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                        {ag.role} · {ag.runtimeAdapter} · {ownedCount} tasks
                        {hier?.parentAgentId ? ` · child of ${hier.parentAgentId}` : hier?.isRoot ? ' · Root CEO' : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Right Detail Workbench */}
          <div className="lg:col-span-8 glass-card p-3 space-y-3 min-w-0">
            {!selectedAgent ? (
              <EmptyOperationalState
                icon="fa-id-card"
                title="Select or Create an Agent"
                detail="Every agent gets a unified Inbox, Tasks, Terminal, History, Knowledge, and Capabilities workspace."
                actionLabel="New Agent"
                onAction={openCreateForm}
              />
            ) : (
              <>
                {/* Selected Agent Header */}
                <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold" style={{ color: 'var(--charcoal)' }}>
                        {selectedAgent.displayName}
                      </span>
                      <StatusPill value={selectedAgent.state} />
                      <StatusPill value={selectedAgent.runtimeAdapter} tone="ai" />
                      {(() => {
                        const seat = resolveLinkedEmployee(selectedAgent, placedItems);
                        return seat ? (
                          <StatusPill value={`Seat: ${seat.config?.name || seat.name}`} tone="ok" />
                        ) : (
                          <StatusPill value="No office seat" tone="neutral" />
                        );
                      })()}
                    </div>
                    <div className="text-[10.5px] font-mono mt-0.5 truncate" style={{ color: 'var(--charcoal-3)' }}>
                      ID: {selectedAgent.id} · Model: {selectedAgent.modelPreference || 'Default'} · Root: {selectedAgent.workspaceRoot}
                    </div>
                    {selectedAgent.goal && (
                      <div className="text-[11px] mt-1" style={{ color: 'var(--charcoal-2)' }}>
                        {selectedAgent.goal}
                      </div>
                    )}
                    {(selectedAgent.state === 'failed' || selectedAgent.state === 'blocked') && selectedAgent.lastTransitionReason && (
                      <div
                        data-testid="workbench-failed-reason"
                        className="mt-1 px-2 py-1 rounded border text-[10.5px] font-mono"
                        style={{
                          borderColor: 'rgba(239, 68, 68, 0.42)',
                          background: 'rgba(239, 68, 68, 0.12)',
                          color: '#fca5a5',
                        }}
                      >
                        Last reason: {selectedAgent.lastTransitionReason}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    {selectedAgent.state !== 'ready' && selectedAgent.state !== 'working' && desktop && (
                      <button
                        type="button"
                        disabled={Boolean(activeLiveSession)}
                        title={
                          activeLiveSession
                            ? `Active process PID ${activeLiveSession.pid} is still running — stop it before resetting Ready.`
                            : 'Reset failed/stale state back to Ready (preserves config, tasks, and history).'
                        }
                        className="btn text-[10.5px] disabled:opacity-40 disabled:cursor-not-allowed"
                        onClick={() => void transitionRuntimeAgent(selectedAgent.id, 'ready', 'workbench_reset').then(() => onRefreshAll())}
                      >
                        Mark Ready
                      </button>
                    )}
                    <button type="button" className="btn text-[10.5px]" onClick={() => openEditForm(selectedAgent)}>
                      Edit Config
                    </button>
                    {onFocusEmployeeInOffice && resolveLinkedEmployee(selectedAgent, placedItems) && (
                      <button
                        type="button"
                        data-testid="workbench-focus-office-btn"
                        className="btn text-[10.5px]"
                        onClick={() => onFocusEmployeeInOffice(selectedAgent.id)}
                      >
                        Locate Desk
                      </button>
                    )}
                    {onOpenTerminal && (
                      <button
                        type="button"
                        className="btn text-[10.5px]"
                        onClick={() =>
                          onOpenTerminal({
                            id: selectedAgent.id,
                            name: selectedAgent.displayName,
                            harness: selectedAgent.runtimeAdapter,
                            model: selectedAgent.modelPreference ?? undefined,
                            sessionId: activeSession?.id,
                          })
                        }
                      >
                        Open Terminal
                      </button>
                    )}
                    {onOpenInspector && (
                      <button
                        type="button"
                        className="btn btn-primary text-[10.5px]"
                        onClick={() =>
                          onOpenInspector({
                            agentId: selectedAgent.id,
                            taskId: agentTasks[0]?.id,
                            sessionId: activeSession?.id,
                          })
                        }
                      >
                        Inspect State
                      </button>
                    )}
                  </div>
                </div>

                {/* Workbench 6 Canonical Tabs */}
                <div className="flex items-center gap-1.5 flex-wrap border-b pb-2" style={{ borderColor: 'var(--line-soft)' }} role="tablist">
                  {(
                    [
                      { id: 'inbox', label: `Inbox (${agentMessages.length + inboxItems.length})` },
                      { id: 'tasks', label: `Tasks (${agentTasks.length})` },
                      { id: 'terminal', label: `Terminal (${sessions.length})` },
                      { id: 'history', label: `History (${processRuns.length})` },
                      { id: 'knowledge', label: 'Knowledge' },
                      { id: 'capabilities', label: 'Capabilities' },
                    ] as Array<{ id: AgentWorkbenchTab; label: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === t.id}
                      data-testid={`workbench-tab-${t.id}`}
                      className={`btn text-[11px] py-1 px-2.5 ${activeTab === t.id ? 'btn-primary' : ''}`}
                      onClick={() => setActiveTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* TAB: INBOX */}
                {activeTab === 'inbox' && (
                  <div className="space-y-3" data-testid="workbench-panel-inbox">
                    <form onSubmit={(e) => void handleSendAgentMessage(e)} className="flex flex-wrap gap-2">
                      {agents.length > 1 && (
                        <select
                          aria-label="Message recipient"
                          value={messageRecipient}
                          onChange={(e) => setMessageRecipient(e.target.value)}
                          className="px-2 py-1.5 rounded border text-xs bg-[#141110]"
                          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                        >
                          <option value="">
                            {selectedAgent.role.toLowerCase() === 'ceo' || selectedAgent.id === 'agent-ceo-root'
                              ? 'Prompt CEO Turn'
                              : 'Route to Parent / Self'}
                          </option>
                          {agents.map((a) => (
                            <option key={a.id} value={a.id}>
                              To: {a.displayName}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={messageDraft}
                        onChange={(e) => setMessageDraft(e.target.value)}
                        placeholder={`Send instruction or routed message for ${selectedAgent.displayName}…`}
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border text-xs bg-transparent"
                        style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                      />
                      <button type="submit" disabled={!desktop || busyAction === 'send-msg'} className="btn btn-primary text-[11px]">
                        Send
                      </button>
                    </form>

                    {agentMessages.length === 0 && inboxItems.length === 0 ? (
                      <EmptyOperationalState
                        icon="fa-envelope-open"
                        title="No Agent Messages or Alerts Yet"
                        detail="Routed subagent messages, inbox alerts, and approvals for this agent appear here."
                      />
                    ) : (
                      <div className="space-y-1.5 max-h-[340px] overflow-y-auto scroll-thin text-[11px]">
                        {agentMessages.map((m) => (
                          <div key={m.id} className="rounded border p-2 flex items-start justify-between gap-2" style={{ borderColor: 'var(--line-soft)' }}>
                            <div className="min-w-0">
                              <div className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                                {m.senderAgentId} → {m.recipientAgentId} · {m.messageType} · {formatShortTimestamp(m.createdAt)}
                              </div>
                              <div className="truncate" style={{ color: 'var(--charcoal-2)' }}>{m.payloadJson}</div>
                            </div>
                            {m.deliveryState !== 'acked' && desktop && (
                              <button
                                type="button"
                                className="btn text-[10px] py-0.5 px-2 shrink-0"
                                onClick={() => void ackAgentMessage(m.id).then(() => loadWorkbenchData())}
                              >
                                Ack
                              </button>
                            )}
                          </div>
                        ))}
                        {inboxItems.map((item) => (
                          <div key={item.id} className="rounded border p-2 flex items-start justify-between gap-2" style={{ borderColor: 'var(--line-soft)' }}>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold">{item.title}</span>
                                <StatusPill value={item.status} />
                              </div>
                              <div style={{ color: 'var(--charcoal-2)' }}>{item.summary}</div>
                            </div>
                            {item.status === 'unread' && desktop && (
                              <button
                                type="button"
                                className="btn text-[10px] py-0.5 px-2 shrink-0"
                                onClick={() => void transitionInboxItem(item.id, 'acknowledged').then(() => loadWorkbenchData())}
                              >
                                Acknowledge
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB: TASKS */}
                {activeTab === 'tasks' && (
                  <div className="space-y-2 max-h-[380px] overflow-y-auto scroll-thin" data-testid="workbench-panel-tasks">
                    {agentTasks.length === 0 ? (
                      <EmptyOperationalState
                        icon="fa-list-check"
                        title="No Tasks Owned by This Agent"
                        detail="Dispatch or assign a task to this agent from Command Desk or Tasks."
                      />
                    ) : (
                      agentTasks.map((t) => {
                        const review = parseCheckerReviewFromTask(t);
                        return (
                          <div key={t.id} className="rounded border p-2.5 space-y-1.5 text-[11px]" style={{ borderColor: 'var(--line-soft)' }}>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-semibold" style={{ color: 'var(--charcoal)' }}>{t.title}</span>
                              <div className="flex items-center gap-1.5">
                                {review && <StatusPill value={`Checker: ${review.verdict}`} tone={review.verdict === 'PASS' ? 'ok' : 'err'} />}
                                <StatusPill value={t.status} />
                              </div>
                            </div>
                            {t.acceptanceCriteria && (
                              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                                Acceptance: {t.acceptanceCriteria}
                              </div>
                            )}
                            <TaskCompletionCard task={t} ownerAgent={selectedAgent} compact />
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {onOpenInspector && (
                                <button
                                  type="button"
                                  className="btn text-[10px] py-0.5 px-2"
                                  onClick={() => onOpenInspector({ agentId: selectedAgent.id, taskId: t.id })}
                                >
                                  Inspect
                                </button>
                              )}
                              {desktop && (
                                <button
                                  type="button"
                                  disabled={busyAction === `chk:${t.id}`}
                                  className="btn text-[10px] py-0.5 px-2"
                                  onClick={() => {
                                    setBusyAction(`chk:${t.id}`);
                                    void requestIndependentTaskReview(t.id, { workspaceRoot: t.projectWorkspace || selectedAgent.workspaceRoot })
                                      .then((r) => {
                                        onNotify?.(`Checker verdict: ${r.review.verdict}`);
                                        return onRefreshAll();
                                      })
                                      .catch((err) => setErrorBanner(formatIpcError(err, 'Review request failed.')))
                                      .finally(() => setBusyAction(null));
                                  }}
                                >
                                  {busyAction === `chk:${t.id}` ? 'Reviewing…' : 'Request Checker Review'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* TAB: TERMINAL */}
                {activeTab === 'terminal' && (
                  <div className="space-y-2.5 text-[11px]" data-testid="workbench-panel-terminal">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                        Anchor: {selectedAgent.id} + {activeSession?.id ?? 'no-session'} ·{' '}
                        {activeLiveSession ? `LIVE PID ${activeLiveSession.pid ?? '?'}` : activeSession?.status ?? 'idle'}
                      </div>
                      <div className="flex gap-1.5">
                        {activeLiveSession && desktop && (
                          <>
                            <button
                              type="button"
                              className="btn text-[10.5px]"
                              onClick={() =>
                                void interruptSupervisedProcess({ sessionId: activeLiveSession.sessionId }).then(() =>
                                  loadWorkbenchData(),
                                )
                              }
                            >
                              Interrupt
                            </button>
                            <button
                              type="button"
                              className="btn text-[10.5px]"
                              style={{ color: '#fca5a5' }}
                              onClick={() =>
                                void terminateSupervisedProcess({ sessionId: activeLiveSession.sessionId }).then(() =>
                                  loadWorkbenchData(),
                                )
                              }
                            >
                              Stop
                            </button>
                          </>
                        )}
                        {onOpenTerminal && (
                          <button
                            type="button"
                            className="btn btn-primary text-[10.5px]"
                            onClick={() =>
                              onOpenTerminal({
                                id: selectedAgent.id,
                                name: selectedAgent.displayName,
                                harness: selectedAgent.runtimeAdapter,
                                model: selectedAgent.modelPreference ?? undefined,
                                sessionId: activeSession?.id,
                              })
                            }
                          >
                            Open Interactive Terminal
                          </button>
                        )}
                      </div>
                    </div>
                    {terminalTail ? (
                      <pre className="p-2.5 rounded border font-mono text-[10.5px] max-h-72 overflow-auto scroll-thin" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.4)', color: 'var(--charcoal-2)' }}>
                        {terminalTail}
                      </pre>
                    ) : (
                      <EmptyOperationalState
                        icon="fa-terminal"
                        title="No Session Output Captured Yet"
                        detail="Launch or resume an interactive terminal for this agent to inspect live output."
                        actionLabel={onOpenTerminal ? 'Open Terminal' : undefined}
                        onAction={
                          onOpenTerminal
                            ? () =>
                                onOpenTerminal({
                                  id: selectedAgent.id,
                                  name: selectedAgent.displayName,
                                  harness: selectedAgent.runtimeAdapter,
                                  model: selectedAgent.modelPreference ?? undefined,
                                  sessionId: activeSession?.id,
                                })
                            : undefined
                        }
                      />
                    )}
                  </div>
                )}

                {/* TAB: HISTORY */}
                {activeTab === 'history' && (
                  <div className="space-y-3 text-[11px] max-h-[380px] overflow-y-auto scroll-thin" data-testid="workbench-panel-history">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono text-[10.5px]">
                      <div className="rounded border p-2" style={{ borderColor: 'var(--line-soft)' }}>
                        Sessions: {sessions.length}
                      </div>
                      <div className="rounded border p-2" style={{ borderColor: 'var(--line-soft)' }}>
                        Approvals: {agentApprovals.length}
                      </div>
                      <div className="rounded border p-2" style={{ borderColor: 'var(--line-soft)' }}>
                        Usage Records: {usageRows.length}
                      </div>
                    </div>
                    {events.length === 0 && processRuns.length === 0 ? (
                      <EmptyOperationalState
                        icon="fa-clock-rotate-left"
                        title="No Historical Runs Recorded"
                        detail="Completed runs, approvals, and redacted execution events appear here once executed."
                      />
                    ) : (
                      <div className="space-y-1 font-mono text-[10px]">
                        {events.slice(-40).reverse().map((ev) => (
                          <div key={ev.eventId} className="rounded border p-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                            <div className="flex justify-between gap-2">
                              <span style={{ color: 'var(--accent)' }}>{ev.eventType}</span>
                              <span style={{ color: 'var(--charcoal-3)' }}>{formatShortTimestamp(ev.occurredAt)}</span>
                            </div>
                            <div className="truncate opacity-80">
                              {JSON.stringify(redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? ev.payloadJson))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB: KNOWLEDGE */}
                {activeTab === 'knowledge' && (
                  <div data-testid="workbench-panel-knowledge">
                    <MemoryWorkspace
                      desktop={desktop}
                      workspaceRoot={selectedAgent.workspaceRoot || '.'}
                      agents={agents}
                      selectedAgentId={selectedAgent.id}
                      onOpenInspector={onOpenInspector}
                      onNotify={onNotify}
                    />
                  </div>
                )}

                {/* TAB: CAPABILITIES */}
                {activeTab === 'capabilities' && (
                  <div className="space-y-3" data-testid="workbench-panel-capabilities">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                      <div className="rounded border p-2.5 space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                        <div className="font-semibold">Allowed MCP Servers ({allowedMcpSet.size})</div>
                        {mcpServers.length === 0 ? (
                          <div style={{ color: 'var(--charcoal-3)' }}>No MCP servers configured.</div>
                        ) : (
                          mcpServers.map((srv) => {
                            const allowed = allowedMcpSet.has(srv.id);
                            return (
                              <label key={srv.id} className="flex items-center justify-between gap-2 py-0.5">
                                <span className="truncate">{srv.displayName} ({srv.connectionState})</span>
                                <input
                                  type="checkbox"
                                  disabled={!desktop || busyAction === `mcp:${srv.id}`}
                                  checked={allowed}
                                  onChange={() => void handleToggleCapabilityList('mcp', srv.id, allowed)}
                                />
                              </label>
                            );
                          })
                        )}
                      </div>

                      <div className="rounded border p-2.5 space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                        <div className="font-semibold">Assigned Skills ({allowedSkillsSet.size})</div>
                        {skillsCatalog.length === 0 ? (
                          <div style={{ color: 'var(--charcoal-3)' }}>No skills discovered yet.</div>
                        ) : (
                          <div className="max-h-40 overflow-y-auto scroll-thin space-y-1">
                            {skillsCatalog.map((sk) => {
                              const allowed = allowedSkillsSet.has(sk.slug);
                              return (
                                <label key={sk.skillId} className="flex items-center justify-between gap-2 py-0.5">
                                  <span className="truncate">{sk.name} ({sk.trustState})</span>
                                  <input
                                    type="checkbox"
                                    disabled={!desktop || busyAction === `skill:${sk.slug}`}
                                    checked={allowed}
                                    onChange={() => void handleToggleCapabilityList('skill', sk.slug, allowed)}
                                  />
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <AgentPermissionsSection
                      desktop={desktop}
                      runtimeAgents={agents}
                      selectedAgentId={selectedAgent.id}
                      onNotify={onNotify}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
