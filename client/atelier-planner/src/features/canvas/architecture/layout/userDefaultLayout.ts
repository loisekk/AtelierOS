import type { LayoutEntry } from './layoutTypes';
import { STARTER_WORKSPACE_V1_FURNITURE } from '../../../../data/starter-workspace/starterWorkspaceV1';

/**
 * Canonical default furniture layout for AtelierOS Starter Workspace v1.
 * Sourced directly from the bundled 291-object localhost customization export
 * (284 furniture/decor/lighting placements + 7 paired role anchors = 291 objects).
 */
export const USER_DEFAULT_LAYOUT: readonly LayoutEntry[] = STARTER_WORKSPACE_V1_FURNITURE.map((entry) => ({
  type: entry.type,
  x: entry.x,
  z: entry.z,
  r: entry.r,
  ws: entry.ws,
  dy: entry.dy,
}));
