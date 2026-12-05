import assert from 'node:assert/strict';
import { UnifiedNavGrid } from '../src/features/simulation/unifiedNav';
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

console.log('✓ Stage 2 spatial nav, pooled A* generation, and GPU classifier checks passed');
