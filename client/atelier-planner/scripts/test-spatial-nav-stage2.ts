import assert from 'node:assert/strict';
import { UnifiedNavGrid } from '../src/features/simulation/unifiedNav';
import { doorRegistry } from '../src/features/simulation/doorGraph';
import { detectIntegratedWebGL } from '../src/features/canvas/engine/softwareRenderer';

// 1. Spatial obstacle bucket lookup across cell boundaries & ignoreObstacleIds
{
  const nav = new UnifiedNavGrid();
  assert.equal(nav.isPointWalkable(4.0, 4.0), true, 'Open interior floor should start walkable');

  // Obstacle intentionally straddles multiple 2m spatial buckets ([1.8..4.6] x [2.1..4.3])
  nav.setObstacle({
    id: 'desk_straddle',
    kind: 'furniture',
    minX: 1.8,
    maxX: 4.6,
    minZ: 2.1,
    maxZ: 4.3,
  });

  assert.equal(nav.isPointWalkable(1.9, 2.2), false, 'Interior of obstacle blocked');
  assert.equal(nav.isPointWalkable(3.9, 4.1), false, 'Bucket-boundary corner blocked');
  assert.equal(
    nav.isPointWalkable(4.7, 3.2, { pad: 0.24 }),
    false,
    'Padding margin around box must stay blocked across adjacent bucket',
  );
  assert.equal(
    nav.isPointWalkable(3.2, 3.2, { ignoreObstacleIds: new Set(['desk_straddle']) }),
    true,
    'ignoreObstacleIds must still bypass exact obstacle in bucket',
  );

  // Removing or clearing obstacle must invalidate bucket index immediately
  nav.removeObstacle('desk_straddle');
  assert.equal(nav.isPointWalkable(3.2, 3.2), true, 'Removal must clear bucket immediately');
}

// 2. Pooled A* generation reuse across repeated consecutive routes (no stale gScore/closed state)
{
  const nav = new UnifiedNavGrid();
  nav.setObstacle({
    id: 'mid_blocker',
    kind: 'furniture',
    minX: 2.0,
    maxX: 2.8,
    minZ: -2.0,
    maxZ: 2.0,
  });

  const routeBlocked = nav.findPath({ x: 0.5, z: 0 }, { x: 4.5, z: 0 });
  assert.equal(routeBlocked.reachable, true, 'Detour around obstacle should succeed');
  const detourClear = routeBlocked.waypoints.every((pt) => !(pt.x >= 2.0 && pt.x <= 2.8 && pt.z >= -2.0 && pt.z <= 2.0));
  assert.equal(detourClear, true, 'Detour waypoints must stay outside obstacle');

  // Run 80 rapid back-to-back searches including ignored-obstacle direct line & crowd positions
  for (let i = 0; i < 80; i++) {
    nav.updateAgentPosition('peer_1', { x: 2.4, z: (i % 5) - 2 });
    const ignored = nav.findPath(
      { x: 0.5, z: 0 },
      { x: 4.5, z: 0 },
      { ignoreObstacleIds: new Set(['mid_blocker']), agentId: 'walker_1' },
    );
    assert.equal(ignored.reachable, true, `Run ${i}: ignored path reachable`);
    assert.equal(ignored.waypoints.length, 1, `Run ${i}: line-of-sight smoothed directly to goal`);
  }

  // Subsequent normal search still respects obstacle despite prior 80 ignored runs
  const routeAfter = nav.findPath({ x: 0.5, z: 0 }, { x: 4.5, z: 0 });
  assert.equal(routeAfter.reachable, true);
  assert.ok(routeAfter.waypoints.length >= 2, 'Pooled A* generation isolation preserved obstacle detour');
}

// 3. Integrated GPU classification matches Intel UHD without catching NVIDIA RTX 3050
{
  const mockGl = (rendererStr: string) =>
    ({
      RENDERER: 0x1f01,
      getExtension: (name: string) =>
        name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: (param: number) => (param === 0x9246 || param === 0x1f01 ? rendererStr : ''),
    }) as unknown as WebGLRenderingContext;

  assert.equal(
    detectIntegratedWebGL(mockGl('ANGLE (Intel, Intel(R) UHD Graphics (0x0000468B) Direct3D11 vs_5_0 ps_5_0, D3D11)')),
    true,
    'Intel UHD must be classified as integrated GPU',
  );
  assert.equal(
    detectIntegratedWebGL(mockGl('ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025EC) Direct3D11 vs_5_0 ps_5_0, D3D11)')),
    false,
    'NVIDIA RTX 3050 must never be downgraded as integrated GPU',
  );
}

// 4. Closed doors block manual traversal (allowAutoOpenDoors=false) and passability when closed
{
  const nav = new UnifiedNavGrid();
  // Enclose a sealed chamber around (-11.1, -0.3) whose sole portal is door_ch_brain at (-2.05, -0.3)
  nav.setObstacle({ id: 'w_north', kind: 'wall', minX: -16.2, maxX: -1.8, minZ: -5.8, maxZ: -5.2 });
  nav.setObstacle({ id: 'w_south', kind: 'wall', minX: -16.2, maxX: -1.8, minZ: 4.8, maxZ: 5.4 });
  nav.setObstacle({ id: 'w_west', kind: 'wall', minX: -16.2, maxX: -15.6, minZ: -5.8, maxZ: 5.4 });
  nav.setObstacle({ id: 'w_east_top', kind: 'wall', minX: -2.35, maxX: -1.75, minZ: -5.8, maxZ: -1.25 });
  nav.setObstacle({ id: 'w_east_bot', kind: 'wall', minX: -2.35, maxX: -1.75, minZ: 0.65, maxZ: 5.4 });

  doorRegistry.resetDefaults();
  doorRegistry.setOpen('door_ch_brain', false, { instant: true, userAction: false });
  assert.equal(
    nav.isPointWalkable(-2.05, -0.3),
    false,
    'Closed door threshold must block walkability when ignoreClosedDoors is false',
  );
  const blockedRoute = nav.findPath(
    { x: -0.8, z: -0.3 },
    { x: -11.1, z: -0.3 },
    { allowAutoOpenDoors: false },
  );
  assert.equal(
    blockedRoute.reachable,
    false,
    'Path across closed Brain Chamber door must be unreachable when allowAutoOpenDoors=false',
  );
  const autoOpenRoute = nav.findPath(
    { x: -0.8, z: -0.3 },
    { x: -11.1, z: -0.3 },
    { allowAutoOpenDoors: true },
  );
  assert.equal(autoOpenRoute.reachable, true, 'Agents with auto-open enabled can plan across door');
  assert.ok(autoOpenRoute.doorIds.includes('door_ch_brain'));
  doorRegistry.setOpen('door_ch_brain', true, { instant: true, userAction: false });
  assert.equal(nav.isPointWalkable(-2.05, -0.3), true, 'Open door threshold restores walkability');
  doorRegistry.resetDefaults();
}

console.log('✓ Stage 2 spatial nav, pooled A* generation, door blocking, and GPU classifier checks passed');
