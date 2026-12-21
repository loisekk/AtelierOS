import React, { useSyncExternalStore } from 'react';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { RuntimeAgentRecord, SubagentActivationRecord, TaskRecord } from '../../../platform/orchestration';
import {
  buildAgentBadgeViewModels,
  getPublishedAgentAnchors,
  subscribeAgentAnchors,
  type AgentBadgeViewModel,
} from '../agentBadgeModel';

interface AgentBadgeOverlayProps {
  badges?: readonly AgentBadgeViewModel[];
  viewMode?: '2d' | '3d';
  items?: readonly PlacedItemMeta[];
  runtimeAgents?: readonly RuntimeAgentRecord[];
  tasks?: readonly TaskRecord[];
  activations?: readonly SubagentActivationRecord[];
  pinnedId?: string | null;
  hoveredId?: string | null;
  labelsVisible: boolean;
  onHoverAgent: (deskItemId: string | null) => void;
  onPinAgent: (deskItemId: string) => void;
  onSelectChildWorker?: (badge: AgentBadgeViewModel) => void;
}

function statusDotColor(status: string): string {
  const s = status.toLowerCase();
  if (s === 'working' || s === 'running' || s === 'starting') return '#34d399';
  if (s === 'waiting' || s === 'waiting_approval' || s === 'waiting_input') return '#fbbf24';
  if (s === 'failed' || s === 'error' || s === 'blocked') return '#f87171';
  if (s === 'on_leave' || s === 'offline' || s === 'stopped') return '#94a3b8';
  if (s === 'not_linked') return '#64748b';
  return '#a78bfa';
}

export const AgentBadgeOverlay: React.FC<AgentBadgeOverlayProps> = ({
  badges,
  viewMode = '3d',
  items = [],
  runtimeAgents = [],
  tasks = [],
  activations = [],
  pinnedId = null,
  hoveredId = null,
  labelsVisible,
  onHoverAgent,
  onPinAgent,
  onSelectChildWorker,
}) => {
  const anchors = useSyncExternalStore(
    subscribeAgentAnchors,
    () => getPublishedAgentAnchors(viewMode),
  );
  if (!labelsVisible) return null;
  const resolvedBadges =
    badges ??
    buildAgentBadgeViewModels({
      items,
      anchors,
      runtimeAgents,
      tasks,
      activations,
      pinnedId,
      hoveredId,
    });
  if (resolvedBadges.length === 0) return null;

  const childTethers = resolvedBadges.filter(
    (b) =>
      b.isChildSubagent &&
      typeof b.parentScreenX === 'number' &&
      typeof b.parentScreenY === 'number',
  );

  return (
    <div
      data-testid="agent-badges-overlay"
      className="absolute inset-0 pointer-events-none overflow-hidden"
      style={{ zIndex: 18 }}
    >
      {childTethers.length > 0 && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
          data-testid="subagent-tether-svg"
        >
          {childTethers.map((b) => (
            <line
              key={`tether-${b.agentId}`}
              x1={b.parentScreenX}
              y1={(b.parentScreenY ?? 0) - 10}
              x2={b.screenX}
              y2={b.screenY - 6}
              stroke={statusDotColor(b.status)}
              strokeOpacity={0.55}
              strokeWidth={1.5}
              strokeDasharray="3 3"
            />
          ))}
        </svg>
      )}
      {resolvedBadges.map((badge) => {
        const expanded = badge.hovered;
        const dot = statusDotColor(badge.status);
        const isChild = Boolean(badge.isChildSubagent);
        return (
          <button
            key={isChild ? `child-${badge.activationId ?? badge.agentId}` : badge.agentId}
            type="button"
            data-testid={
              isChild
                ? `child-badge-${badge.activationId ?? badge.agentId}`
                : `agent-badge-${badge.deskItemId}`
            }
            aria-label={`${isChild ? 'Child Worker ' : ''}${badge.displayName} (${badge.role}, ${badge.linked ? badge.status : 'not linked'})`}
            aria-pressed={badge.pinned}
            onMouseEnter={() => onHoverAgent(badge.deskItemId)}
            onMouseLeave={() => onHoverAgent(null)}
            onPointerEnter={() => onHoverAgent(badge.deskItemId)}
            onPointerLeave={() => onHoverAgent(null)}
            onFocus={() => onHoverAgent(badge.deskItemId)}
            onBlur={() => onHoverAgent(null)}
            onClick={(e) => {
              e.stopPropagation();
              if (isChild && onSelectChildWorker) {
                onSelectChildWorker(badge);
              } else {
                onPinAgent(badge.deskItemId);
              }
            }}
            className="rounded-full px-2 py-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold tracking-tight whitespace-nowrap overflow-hidden select-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4622b]"
            style={{
              ...{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate(${badge.screenX}px, ${badge.screenY}px) translate(-50%, -100%)`,
                pointerEvents: 'auto',
                minHeight: '24px',
                maxWidth: expanded || badge.pinned ? '240px' : isChild ? '110px' : '64px',
                transition: 'max-width 150ms ease, background-color 140ms ease, border-color 140ms ease',
                background: badge.pinned
                  ? 'rgba(124, 58, 237, 0.92)'
                  : isChild
                    ? 'rgba(30, 22, 42, 0.92)'
                    : expanded
                      ? 'rgba(20, 17, 16, 0.95)'
                      : 'rgba(20, 17, 16, 0.86)',
                border: badge.pinned
                  ? '1px solid rgba(196, 181, 253, 0.85)'
                  : isChild
                    ? '1px solid rgba(168, 85, 247, 0.55)'
                    : expanded
                      ? '1px solid rgba(212, 98, 43, 0.75)'
                      : '1px solid rgba(255, 255, 255, 0.22)',
                color: '#f5f2ed',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.42)',
              },
            }}
            title={`${isChild ? `[Child of ${badge.parentAgentId}] ` : ''}${badge.displayName} · ${badge.linked ? badge.status : 'Not linked to runtime agent'}`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: dot }}
              aria-hidden="true"
            />
            <span>
              {expanded || badge.pinned
                ? (!isChild && !badge.linked
                    ? `${badge.displayName} · Not linked`
                    : `${badge.displayName} · ${badge.status}`)
                : isChild
                  ? `${badge.initials} · ${badge.status.slice(0, 4)}`
                  : badge.initials}
            </span>
          </button>
        );
      })}
    </div>
  );
};
