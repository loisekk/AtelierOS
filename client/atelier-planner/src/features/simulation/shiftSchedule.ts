import type { AgentConfig, PlacedItemMeta, ShiftType } from '../ai-agents/types';

export interface ShiftDefinition {
  id: ShiftType;
  label: string;
  shortLabel: string;
  hoursLabel: string;
  badgeColor: string;
}

export const SHIFT_DEFINITIONS: Record<ShiftType, ShiftDefinition> = {
  day: {
    id: 'day',
    label: 'Day Shift',
    shortLabel: 'Day',
    hoursLabel: '08:00 – 18:00',
    badgeColor: '#F59E0B',
  },
  evening: {
    id: 'evening',
    label: 'Evening Shift',
    shortLabel: 'Evening',
    hoursLabel: '14:00 – 23:30',
    badgeColor: '#FB7185',
  },
  night: {
    id: 'night',
    label: 'Night Shift',
    shortLabel: 'Night',
    hoursLabel: '19:00 – 06:30',
    badgeColor: '#60A5FA',
  },
  flexible: {
    id: 'flexible',
    label: 'Flexible Hours',
    shortLabel: 'Flex',
    hoursLabel: '07:00 – 01:00',
    badgeColor: '#34D399',
  },
};

export const SHIFT_LIST: readonly ShiftDefinition[] = [
  SHIFT_DEFINITIONS.day,
  SHIFT_DEFINITIONS.evening,
  SHIFT_DEFINITIONS.night,
  SHIFT_DEFINITIONS.flexible,
];

export function inferDefaultShift(role?: string, name?: string): ShiftType {
  const key = `${role ?? ''} ${name ?? ''}`.toLowerCase();
  if (key.includes('reception') || key.includes('robin')) return 'night';
  if (key.includes('backend') || key.includes('bob')) return 'night';
  if (key.includes('research') || key.includes('elena')) return 'night';
  if (key.includes('knowledge') || key.includes('charlie') || key.includes('marketing')) return 'evening';
  return 'day';
}

export function getAgentShift(agent?: Pick<PlacedItemMeta, 'config' | 'role' | 'name'> | null): ShiftType {
  if (!agent) return 'day';
  const configured = (agent.config as AgentConfig | undefined)?.shift;
  if (configured && configured in SHIFT_DEFINITIONS) return configured;
  return inferDefaultShift(agent.role, agent.name);
}

export function isShiftActiveAtTime(shift: ShiftType, minutesOfDay: number): boolean {
  const m = ((minutesOfDay % 1440) + 1440) % 1440;
  switch (shift) {
    case 'day':
      return m >= 480 && m < 1080; // 08:00 - 18:00
    case 'evening':
      return m >= 840 && m < 1410; // 14:00 - 23:30
    case 'night':
      return m >= 1140 || m < 390; // 19:00 - 06:30
    case 'flexible':
      return m >= 420 || m < 60; // 07:00 - 01:00
  }
}

export function isAgentOnDuty(
  agent: Pick<PlacedItemMeta, 'config' | 'role' | 'name' | 'status'>,
  minutesOfDay: number,
): boolean {
  if (agent.status === 'on_leave') return false;
  if (agent.status === 'working' || agent.status === 'walking' || agent.status === 'celebrate') {
    return true;
  }
  const shift = getAgentShift(agent);
  return isShiftActiveAtTime(shift, minutesOfDay);
}
