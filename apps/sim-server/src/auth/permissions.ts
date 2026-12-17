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
  | 'VIEW_OTHER_AAR'
  | 'MANAGE_ANNOTATIONS'
  | 'MANAGE_SCENARIOS'
  | 'MANAGE_CURRICULUM'
  | 'REVIEW_TRAINING'
  | 'SUBMIT_REFLECTION'
  | 'VIEW_REPLAY_GROUND_TRUTH'
  | 'VIEW_REPLAY_EVENTS'
  | 'VIEW_ADMIN_OPS'
  | 'MANAGE_BACKUPS'
  | 'MANAGE_ADAPTIVE'
  | 'VIEW_ADAPTIVE'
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
  preferredLang?: 'en' | 'hi';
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
  const isAdmin = user.systemRole === 'ADMIN';
  const isInstructor =
    user.systemRole === 'INSTRUCTOR' ||
    user.defaultRole === 'WHITE_CELL_DIRECTOR' ||
    context?.assignedRole === 'WHITE_CELL_DIRECTOR';
  const role = context?.assignedRole || user.defaultRole;

  switch (action) {
    case 'VIEW_ADMIN_OPS':
    case 'MANAGE_BACKUPS':
      if (isAdmin) return { allowed: true };
      return { allowed: false, reason: 'Administrator (ADMIN) authorization required for system operations and backups' };

    case 'CREATE_ROOM':
    case 'MANAGE_SCENARIOS':
    case 'MANAGE_CURRICULUM':
    case 'REVIEW_TRAINING':
    case 'MANAGE_ADAPTIVE':
      if (isInstructor || isAdmin) return { allowed: true };
      return { allowed: false, reason: 'Only Directing Staff (Instructors/Admins) may manage rooms, scenarios, curriculums, adaptive difficulty, or training reviews' };

    case 'VIEW_ADAPTIVE':
      return { allowed: true };

    case 'SUBMIT_REFLECTION':
      if (role === 'OBSERVER' || user.systemRole === 'OBSERVER') return { allowed: false, reason: 'Observers cannot submit trainee self-reflections' };
      return { allowed: true };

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
      if (role === 'WHITE_CELL_DIRECTOR' || user.systemRole === 'INSTRUCTOR') return { allowed: true };
      return { allowed: false, reason: 'Tactical inject execution is restricted exclusively to White Cell Director' };

    case 'VIEW_GROUND_TRUTH':
    case 'VIEW_REPLAY_GROUND_TRUTH':
    case 'VIEW_REPLAY_EVENTS':
      if (role === 'WHITE_CELL_DIRECTOR' || user.systemRole === 'INSTRUCTOR') return { allowed: true };
      return { allowed: false, reason: 'Unfiltered ground truth is restricted exclusively to White Cell Director / Instructor' };

    case 'MANAGE_ANNOTATIONS':
    case 'VIEW_OTHER_AAR':
      if (isInstructor || isAdmin) return { allowed: true };
      return { allowed: false, reason: 'Directing Staff authorization required' };

    case 'SUBMIT_ORDER':
      if (role === 'OBSERVER' || user.systemRole === 'OBSERVER') return { allowed: false, reason: 'Observers have read-only access and cannot issue orders' };
      if (role === 'WHITE_CELL_DIRECTOR') return { allowed: false, reason: 'White Cell directs exercise events, not tactical unit orders' };
      return { allowed: true };

    case 'SEND_MESSAGE':
      if (role === 'OBSERVER' || user.systemRole === 'OBSERVER') return { allowed: false, reason: 'Observers cannot transmit tactical comms' };
      return { allowed: true };

    case 'SUBMIT_DIAGNOSIS':
    case 'SUBMIT_PROBE':
      if (role === 'OBSERVER' || user.systemRole === 'OBSERVER') return { allowed: false, reason: 'Observers do not participate in evaluated trainee probes' };
      if (role === 'WHITE_CELL_DIRECTOR') return { allowed: false, reason: 'White Cell Director oversees evaluation and does not submit trainee responses' };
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
