/**
 * Who sees host controls on a room page.
 *
 * Real rooms: the server returns cohostToken only to the verified host or a
 * co-host with a valid co-host link, so its presence means host controls.
 * Demo rooms (DEMO, DEMO26): every visitor is a guest by default. A visitor can
 * switch to the demo host view; that choice lives in this tab only and never
 * involves a token.
 */

export const DEMO_ROOM_CODES = ['DEMO', 'DEMO26'];

export function isDemoRoomCode(code: string | null | undefined): boolean {
  return DEMO_ROOM_CODES.includes(String(code || '').toUpperCase());
}

export type RoomViewRole = 'host' | 'guest' | 'demo-host';

export function resolveRoomViewRole(input: {
  code: string;
  hasCohostToken: boolean;
  demoHostView: boolean;
}): RoomViewRole {
  if (isDemoRoomCode(input.code)) return input.demoHostView ? 'demo-host' : 'guest';
  return input.hasCohostToken ? 'host' : 'guest';
}

export function canManageRoom(role: RoomViewRole): boolean {
  return role === 'host' || role === 'demo-host';
}

const DEMO_HOST_PREFIX = 'gatherroom_demo_host_view_';

export function readDemoHostView(code: string): boolean {
  if (typeof window === 'undefined' || !isDemoRoomCode(code)) return false;
  try {
    return window.sessionStorage.getItem(DEMO_HOST_PREFIX + code.toUpperCase()) === '1';
  } catch {
    return false;
  }
}

export function writeDemoHostView(code: string, on: boolean): void {
  if (typeof window === 'undefined' || !isDemoRoomCode(code)) return;
  try {
    if (on) window.sessionStorage.setItem(DEMO_HOST_PREFIX + code.toUpperCase(), '1');
    else window.sessionStorage.removeItem(DEMO_HOST_PREFIX + code.toUpperCase());
  } catch {
    /* sessionStorage unavailable: the switch still works for this page view */
  }
}
