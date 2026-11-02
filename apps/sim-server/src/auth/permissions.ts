import type { PlayerRole } from '@ps26248/schema';

export type SystemRole = 'ADMIN' | 'INSTRUCTOR' | 'TRAINEE' | 'OBSERVER';

export type ActionType =
  | 'CREATE_ROOM'
  | 'CLOSE_ROOM'
  | 'ASSIGN_ROLE'
  | 'KICK_MEMBER'
  | 'START_EXERCISE'
  | 'PAUSE_EXERCISE'
  | 'RESUME_EXERCISE'
  | 'STEP_EXERCISE'
  | 'SET_SPEED'
  | 'TRIGGER_INJECT'
  | 'VIEW_GROUND_TRUTH'
  | 'SUBMIT_ORDER'
  | 'SEND_MESSAGE'
  | 'SUBMIT_DIAGNOSIS'
  | 'SUBMIT_PROBE'
  | 'VIEW_AAR'
  | 'EXPORT_AAR'
  | 'JOIN_ROOM'
  | 'LEAVE_ROOM'
  | 'SET_READY';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  rank: string;
  defaultRole: PlayerRole;
  systemRole: SystemRole;
}

export interface PermissionContext {
  isRoomCreator?: boolean;
  assignedRole?: PlayerRole;
  targetRole?: PlayerRole;
}

/**
 * Check whether a user is authorized to perform a specific action.
 */
export function checkPermission(
  user: AuthUser,
  action: ActionType,
  context?: PermissionContext
): { allowed: boolean; reason?: string } {
  const isInstructor = user.systemRole === 'INSTRUCTOR' || user.systemRole === 'ADMIN' || user.defaultRole === 'WHITE_CELL_DIRECTOR' || context?.assignedRole === 'WHITE_CELL_DIRECTOR';
  const isAdmin = user.systemRole === 'ADMIN';
  const role = context?.assignedRole || user.defaultRole;

  switch (action) {
    case 'CREATE_ROOM':
      if (isInstructor || isAdmin) return { allowed: true };
      return { allowed: false, reason: 'Only Directing Staff (Instructors/Admins) may create exercise rooms' };

    case 'CLOSE_ROOM':
      if (isInstructor || isAdmin || context?.isRoomCreator) return { allowed: true };
      return { allowed: false, reason: 'Only the room creator or Directing Staff may close this room' };

    case 'ASSIGN_ROLE':
    case 'KICK_MEMBER':
      if (isInstructor || isAdmin || context?.isRoomCreator) return { allowed: true };
      return { allowed: false, reason: 'Only Directing Staff or room creator may manage participant roles' };

    case 'START_EXERCISE':
    case 'PAUSE_EXERCISE':
    case 'RESUME_EXERCISE':
    case 'STEP_EXERCISE':
    case 'SET_SPEED':
      if (role === 'WHITE_CELL_DIRECTOR' || isInstructor || isAdmin || context?.isRoomCreator) return { allowed: true };
      return { allowed: false, reason: 'Simulation lifecycle controls are restricted to White Cell Director' };

    case 'TRIGGER_INJECT':
      if (role === 'WHITE_CELL_DIRECTOR') return { allowed: true };
      return { allowed: false, reason: 'Tactical inject execution is restricted exclusively to White Cell Director' };

    case 'VIEW_GROUND_TRUTH':
      if (role === 'WHITE_CELL_DIRECTOR') return { allowed: true };
      return { allowed: false, reason: 'Unfiltered ground truth is restricted to White Cell Director' };

    case 'SUBMIT_ORDER':
      if (role === 'OBSERVER') return { allowed: false, reason: 'Observers have read-only access and cannot issue orders' };
      if (role === 'WHITE_CELL_DIRECTOR') return { allowed: false, reason: 'White Cell directs exercise events, not tactical unit orders' };
      return { allowed: true };

    case 'SEND_MESSAGE':
      if (role === 'OBSERVER') return { allowed: false, reason: 'Observers cannot transmit tactical comms' };
      return { allowed: true };

    case 'SUBMIT_DIAGNOSIS':
    case 'SUBMIT_PROBE':
      if (role === 'OBSERVER') return { allowed: false, reason: 'Observers do not participate in evaluated trainee probes' };
      return { allowed: true };

    case 'VIEW_AAR':
    case 'EXPORT_AAR':
    case 'JOIN_ROOM':
    case 'LEAVE_ROOM':
    case 'SET_READY':
      return { allowed: true };

    default:
      return { allowed: false, reason: 'Unrecognized action' };
  }
}
