export type ShortcutCategory = 'Office' | 'Agents' | 'Work' | 'Composer / Voice' | 'Navigation';

export interface ShortcutEntry {
  id: string;
  category: ShortcutCategory;
  keys: string;
  label: string;
  scope: string;
}

export const SHORTCUT_CATEGORIES: ShortcutCategory[] = [
  'Office',
  'Agents',
  'Work',
  'Composer / Voice',
  'Navigation',
];

/**
 * Single source of truth for real, implemented AtelierOS keyboard shortcuts.
 * Never advertise an unbound action.
 */
export const SHORTCUT_CATALOG: ShortcutEntry[] = [
  // Office
  { id: 'office_labels', category: 'Office', keys: 'L', label: 'Toggle Room Labels (agent labels stay visible)', scope: 'Office' },
  { id: 'office_mode', category: 'Office', keys: 'V', label: 'Switch between 2D and 3D Office view', scope: 'Office' },
  { id: 'office_reset_cam', category: 'Office', keys: 'R / 0', label: 'Reset camera to Office overview', scope: 'Office' },
  { id: 'office_zoom', category: 'Office', keys: 'Scroll / + / -', label: 'Zoom toward pointer or step zoom', scope: 'Office' },
  { id: 'office_pan_2d', category: 'Office', keys: 'Drag / WASD', label: 'Pan camera inside office bounds (2D)', scope: 'Office 2D' },
  { id: 'office_fs_2d', category: 'Office', keys: 'F', label: 'Toggle Full Screen frame (2D)', scope: 'Office 2D' },
  { id: 'office_rotate', category: 'Office', keys: 'Q / E · Shift+R', label: 'Rotate ghost or selected item (Customize Mode)', scope: 'Customize' },
  { id: 'office_delete', category: 'Office', keys: 'Delete / Backspace', label: 'Remove selected furniture item', scope: 'Customize' },
  { id: 'office_undo', category: 'Office', keys: 'Ctrl + Z', label: 'Undo last layout action', scope: 'Customize' },

  // Agents
  { id: 'agents_open', category: 'Agents', keys: 'Alt + 6', label: 'Open Agents workspace', scope: 'Global' },
  { id: 'agents_inspector', category: 'Agents', keys: 'Alt + I', label: 'Open Operational Inspector', scope: 'Global' },
  { id: 'agents_terminal', category: 'Agents', keys: 'Alt + 4', label: 'Open Terminals & Sessions', scope: 'Global' },

  // Work
  { id: 'work_tasks', category: 'Work', keys: 'Alt + 2', label: 'Open Tasks workspace', scope: 'Global' },
  { id: 'work_inbox', category: 'Work', keys: 'Alt + 3', label: 'Open Inbox workspace', scope: 'Global' },
  { id: 'work_processes', category: 'Work', keys: 'Alt + 5', label: 'Open Processes workspace', scope: 'Global' },
  { id: 'work_projects', category: 'Work', keys: 'Alt + 7', label: 'Open Projects workspace', scope: 'Global' },
  { id: 'work_memory', category: 'Work', keys: 'Alt + 8', label: 'Open Memory workspace', scope: 'Global' },

  // Composer / Voice
  { id: 'composer_focus', category: 'Composer / Voice', keys: 'Ctrl + K', label: 'Focus bottom Office Command Composer', scope: 'Office' },
  { id: 'composer_send', category: 'Composer / Voice', keys: 'Enter', label: 'Send message or task from composer', scope: 'Composer' },
  { id: 'composer_newline', category: 'Composer / Voice', keys: 'Shift + Enter', label: 'Insert newline in composer', scope: 'Composer' },
  { id: 'voice_ptt', category: 'Composer / Voice', keys: 'Hold Ctrl + Alt + Space', label: 'Hold-to-talk to Atlas (STT -> command -> optional TTS)', scope: 'Global' },

  // Navigation
  { id: 'nav_office', category: 'Navigation', keys: 'Alt + 1', label: 'Return to Office Home', scope: 'Global' },
  { id: 'nav_help', category: 'Navigation', keys: 'Ctrl + /  or  ?', label: 'Open searchable Shortcuts panel', scope: 'Global' },
  { id: 'nav_esc', category: 'Navigation', keys: 'Esc', label: 'Close active panel/dialog or exit Customize/Fullscreen', scope: 'Global' },
];

export function filterShortcuts(entries: readonly ShortcutEntry[], query: string): ShortcutEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter(
    (s) =>
      s.label.toLowerCase().includes(q) ||
      s.keys.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      s.scope.toLowerCase().includes(q),
  );
}
