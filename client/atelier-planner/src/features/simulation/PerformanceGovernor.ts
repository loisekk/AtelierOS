export type PerformanceMode =
  | 'office_interactive'
  | 'workspace_foreground'
  | 'modal_interaction'
  | 'background_hidden';

export interface PerformancePolicy {
  mode: PerformanceMode;
  allowOfficeSimulation: boolean;
  allowOfficeRendering: boolean;
  allowAmbientAnimations: boolean;
  allowBrainAnimation: boolean;
  allowProjectorRotation: boolean;
  allowOneShotInvalidation: boolean;
}

export interface PerformanceModeInputs {
  activeWorkspace: string;
  modalOpen: boolean;
  documentHidden: boolean;
  windowMinimized: boolean;
}

const POLICY_BY_MODE: Record<PerformanceMode, PerformancePolicy> = {
  office_interactive: {
    mode: 'office_interactive',
    allowOfficeSimulation: true,
    allowOfficeRendering: true,
    allowAmbientAnimations: true,
    allowBrainAnimation: true,
    allowProjectorRotation: true,
    allowOneShotInvalidation: true,
  },
  workspace_foreground: {
    mode: 'workspace_foreground',
    allowOfficeSimulation: false,
    allowOfficeRendering: false,
    allowAmbientAnimations: false,
    allowBrainAnimation: false,
    allowProjectorRotation: false,
    allowOneShotInvalidation: true,
  },
  modal_interaction: {
    mode: 'modal_interaction',
    allowOfficeSimulation: false,
    allowOfficeRendering: false,
    allowAmbientAnimations: false,
    allowBrainAnimation: false,
    allowProjectorRotation: false,
    allowOneShotInvalidation: true,
  },
  background_hidden: {
    mode: 'background_hidden',
    allowOfficeSimulation: false,
    allowOfficeRendering: false,
    allowAmbientAnimations: false,
    allowBrainAnimation: false,
    allowProjectorRotation: false,
    allowOneShotInvalidation: false,
  },
};

/** Pure priority derivation so background visibility beats foreground workspace beats modal beats interactive office. */
export function derivePerformanceMode(inputs: PerformanceModeInputs): PerformanceMode {
  if (inputs.documentHidden || inputs.windowMinimized) {
    return 'background_hidden';
  }
  if (inputs.activeWorkspace !== 'office_home') {
    return 'workspace_foreground';
  }
  if (inputs.modalOpen) {
    return 'modal_interaction';
  }
  return 'office_interactive';
}

export function getPerformancePolicy(mode: PerformanceMode): PerformancePolicy {
  return POLICY_BY_MODE[mode];
}

export type PerformanceModeListener = (policy: PerformancePolicy, prevMode: PerformanceMode) => void;

/**
 * Single centralized governor separating office visual simulation/rendering from real agent execution.
 * Real CLI processes, ConPTY sessions, SQLite writes, and orchestration continue in all modes.
 */
export class PerformanceGovernor {
  private mode: PerformanceMode = 'office_interactive';
  private lastInputs: PerformanceModeInputs = {
    activeWorkspace: 'office_home',
    modalOpen: false,
    documentHidden: false,
    windowMinimized: false,
  };
  private listeners = new Set<PerformanceModeListener>();
  private transitions = 0;

  public getMode(): PerformanceMode {
    return this.mode;
  }

  public getPolicy(): PerformancePolicy {
    return POLICY_BY_MODE[this.mode];
  }

  public getTransitions(): number {
    return this.transitions;
  }

  public updateInputs(patch: Partial<PerformanceModeInputs>): PerformancePolicy {
    this.lastInputs = { ...this.lastInputs, ...patch };
    const nextMode = derivePerformanceMode(this.lastInputs);
    if (nextMode !== this.mode) {
      const prevMode = this.mode;
      this.mode = nextMode;
      this.transitions += 1;
      const policy = POLICY_BY_MODE[nextMode];
      for (const cb of this.listeners) {
        cb(policy, prevMode);
      }
      return policy;
    }
    return POLICY_BY_MODE[this.mode];
  }

  public subscribe(listener: PerformanceModeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
