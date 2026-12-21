import type { RuntimeAgentRecord, TaskRecord } from '../../platform/orchestration';
import type { ProviderWithVaultView, SidecarLifecycleState } from '../../platform/providerGateway';
import type { RuntimeInstallation } from '../../platform/runtimeSupervisor';

export interface TruthStatusDimension {
  id: 'surface' | 'sidecar' | 'gateway' | 'cli' | 'agents' | 'sessions';
  label: string;
  valueText: string;
  detail: string;
  tone: 'ok' | 'warn' | 'err' | 'muted' | 'ai';
}

export function resolveRuntimeTruthDimensions(input: {
  desktopRuntime: boolean;
  sidecarState: SidecarLifecycleState;
  gatewayConnected: boolean;
  gatewayEnabled?: boolean;
  providers?: readonly ProviderWithVaultView[];
  runtimeInstallations?: readonly RuntimeInstallation[];
  runtimeAgents?: readonly RuntimeAgentRecord[];
  orchestratorTasks?: readonly TaskRecord[];
  liveSessionsCount?: number;
}): TruthStatusDimension[] {
  const {
    desktopRuntime,
    sidecarState,
    gatewayConnected,
    gatewayEnabled = true,
    providers = [],
    runtimeInstallations = [],
    runtimeAgents = [],
    liveSessionsCount = 0,
  } = input;

  const surfaceDim: TruthStatusDimension = {
    id: 'surface',
    label: 'Runtime Host',
    valueText: desktopRuntime ? 'Native Windows' : 'Browser Preview',
    detail: desktopRuntime
      ? 'Tauri v2 host, Windows Vault, ConPTY, and SQLite active.'
      : 'Web preview only — native CLI discovery, ConPTY terminals, and SQLite persistence require the Tauri Windows app.',
    tone: desktopRuntime ? 'ok' : 'warn',
  };

  const sidecarDim: TruthStatusDimension = !desktopRuntime
    ? {
        id: 'sidecar',
        label: 'Python Sidecar',
        valueText: 'Unavailable (Browser)',
        detail: 'Sidecar cannot spawn in browser preview.',
        tone: 'muted',
      }
    : sidecarState === 'ready'
      ? {
          id: 'sidecar',
          label: 'Python Sidecar',
          valueText: 'Ready',
          detail: 'Local Python orchestration & voice sidecar healthy.',
          tone: 'ok',
        }
      : sidecarState === 'starting'
        ? {
            id: 'sidecar',
            label: 'Python Sidecar',
            valueText: 'Starting',
            detail: 'Sidecar booting on demand.',
            tone: 'warn',
          }
        : sidecarState === 'error'
          ? {
              id: 'sidecar',
              label: 'Python Sidecar',
              valueText: 'Error',
              detail: 'Python sidecar reported an error.',
              tone: 'err',
            }
          : {
              id: 'sidecar',
              label: 'Python Sidecar',
              valueText: 'Idle (On-Demand)',
              detail: 'Stopped intentionally until tasks, voice, or gateway run (0 idle RAM).',
              tone: 'muted',
            };

  const enabledProviders = providers.filter((p) => p.enabled).length;
  const gatewayDim: TruthStatusDimension = !gatewayEnabled
    ? {
        id: 'gateway',
        label: 'LLM Gateway',
        valueText: 'Disabled',
        detail: 'Standalone CLI mode (Optional Developer Gateway off).',
        tone: 'muted',
      }
    : gatewayConnected
      ? {
          id: 'gateway',
          label: 'LLM Gateway',
          valueText: `Connected (${enabledProviders} keys)`,
          detail: 'WebSocket gateway stream active.',
          tone: 'ok',
        }
      : sidecarState === 'error'
        ? {
            id: 'gateway',
            label: 'LLM Gateway',
            valueText: 'Error',
            detail: 'Gateway connection failed.',
            tone: 'err',
          }
        : {
            id: 'gateway',
            label: 'LLM Gateway',
            valueText: 'Stopped',
            detail: desktopRuntime
              ? 'Gateway WS stopped; direct CLI tasks still work cleanly.'
              : 'Gateway WS offline in browser preview.',
            tone: 'muted',
          };

  const knownClis = runtimeInstallations.filter((i) => i.adapterId !== 'shell');
  const installedClis = knownClis.filter((i) => i.installationState === 'ready');
  const authedClis = installedClis.filter(
    (i) => i.authState === 'authenticated' || i.authState === 'ok',
  );
  const cliDim: TruthStatusDimension = !desktopRuntime
    ? {
        id: 'cli',
        label: 'Coding CLIs',
        valueText: 'Native Required',
        detail: 'Installed CLIs and models cannot be probed from browser preview.',
        tone: 'muted',
      }
    : knownClis.length === 0
      ? {
          id: 'cli',
          label: 'Coding CLIs',
          valueText: 'Not Probed',
          detail: 'Open Agent Workbench or System & Voice to probe CLIs.',
          tone: 'muted',
        }
      : installedClis.length === 0
        ? {
            id: 'cli',
            label: 'Coding CLIs',
            valueText: 'None Detected',
            detail: 'No supported coding CLI binaries found on PATH.',
            tone: 'warn',
          }
        : authedClis.length > 0
          ? {
              id: 'cli',
              label: 'Coding CLIs',
              valueText: `${authedClis.length} Auth · ${installedClis.length} Installed`,
              detail: installedClis.map((i) => i.displayName).join(', '),
              tone: 'ok',
            }
          : {
              id: 'cli',
              label: 'Coding CLIs',
              valueText: `${installedClis.length} Installed (Auth Unconfirmed)`,
              detail: 'Binary installed on PATH; sign-in/API key not yet confirmed.',
              tone: 'warn',
            };

  const readyAgents = runtimeAgents.filter((a) => a.state !== 'archived' && a.state !== 'failed').length;
  const agentDim: TruthStatusDimension = {
    id: 'agents',
    label: 'Runtime Agents',
    valueText: runtimeAgents.length > 0 ? `${readyAgents}/${runtimeAgents.length} Ready` : 'None Linked',
    detail: 'Persistent operational agent profiles.',
    tone: readyAgents > 0 ? 'ai' : 'muted',
  };

  const sessionDim: TruthStatusDimension = {
    id: 'sessions',
    label: 'Live Sessions',
    valueText: desktopRuntime ? `${liveSessionsCount} Active` : 'N/A (Preview)',
    detail: 'Rust-supervised ConPTY / ACP processes.',
    tone: liveSessionsCount > 0 ? 'ok' : 'muted',
  };

  return [surfaceDim, sidecarDim, gatewayDim, cliDim, agentDim, sessionDim];
}
