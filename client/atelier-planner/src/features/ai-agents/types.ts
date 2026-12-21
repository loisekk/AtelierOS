import * as THREE from 'three';

export type AgentStatus = 'idle' | 'working' | 'waiting' | 'error' | 'walking' | 'celebrate' | 'on_leave';

export type ShiftType = 'day' | 'evening' | 'night' | 'flexible';

export interface AgentConfig {
  name: string;
  harness: string;
  model: string;
  provider: string;
  providerId?: string;
  shift?: ShiftType;
  linkRuntimeAgent?: boolean;
}

export interface PlacedItemMeta {
  id: string;
  type: string;
  name: string;
  price: number;
  seats: number;
  position: { x: number; z: number };
  y?: number; // absolute world Y — lets the validator skip intentional dy-stacking
  rotation: number;
  role?: string;
  status?: AgentStatus;
  config?: AgentConfig;
  ws?: boolean; // screen-linked workstation desk (registry mirrors this via deskItemId)
}

/**
 * True for hireable/walkable staff employees; false for the permanent Home Workspace
 * CEO Desk Avatar (`ceo_desk`), which stays seated at the executive computer.
 */
export function isStaffEmployee(item: { type?: string | null; role?: string | null }): boolean {
  return Boolean(item.role && item.type !== 'ceo_desk');
}

export interface CatalogItem {
  name: string;
  icon: string;
  price: number;
  seats: number;
  dim: [number, number];
  factory: (brandColor: string) => THREE.Group;
  role?: string;
}

export type Catalog = Record<string, CatalogItem>;

export interface Task {
  id: string;
  prompt: string;
  assigneeIds: string[];
  priority: 'low' | 'medium' | 'high';
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: number;
}