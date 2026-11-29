import type { RoomBuilder } from '../layoutTypes';
import { cGaze, img } from '../coords';

// ── RECEPTION v3.6 — curved desk facing +X entrance, receptionist chair
// seated behind counter facing visitors, woven entrance mat at the gate
// (brand sign now wall-mounted behind receptionist). ──
export const reception: RoomBuilder = (add, r) => {
  add('entrance_mat', ...img(r, 0, 0.86), 0, false, 0, true);     // woven architectural runner at gate (essential)
  add('reception_desk', ...img(r, 0, 0.15), 0, false, 0, true);   // 1 arc at rot 0, faces the entrance (essential)
  add('chair', ...img(r, 0, -0.12), cGaze('down'));               // 2 receptionist gazes the entrance
  add('pendant', ...img(r, 0, 0.15));                             // 3 pendant over the desk
  add('plant_large', ...img(r, -0.55, 0.72));                     // 4,5 welcome greens
  add('plant_large', ...img(r, 0.55, 0.72));
  add('path_light', ...img(r, -0.62, 0.9));                       // 6,7 flanking the gate walkway (emissive caps)
  add('path_light', ...img(r, 0.62, 0.9));
};