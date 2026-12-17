import type {
  PlayerRole,
  Entity,
  BeliefTrack,
  CommLink,
  CommNode,
  SimEvent,
  Scenario,
  Message,
} from '@ps26248/schema';

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  rank: string;
  defaultRole: PlayerRole;
  systemRole?: string;
  preferredLang?: 'en' | 'hi';
}

export interface RoomMember {
  id: string;
  roomId: string;
  userId: string;
  username: string;
  displayName: string;
  rank: string;
  assignedRole: PlayerRole;
  isReady: boolean;
  isOnline: boolean;
  joinedAt: string;
}

export interface RoomRecord {
  id: string;
  name: string;
  joinCode: string;
  creatorId: string;
  creatorName: string;
  scenarioId: string;
  scenarioTitle: string;
  curriculumId?: string | null;
  curriculumVersion?: number | null;
  exerciseId?: string | null;
  sessionId: string | null;
  status: 'LOBBY' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CLOSED';
  participantLimit: number;
  members: RoomMember[];
  createdAt: string;
  updatedAt: string;
}

export interface TacticalState {
  sessionId: string;
  scenarioTitle: string;
  tick: number;
  maxTicks: number;
  status: 'CREATED' | 'RUNNING' | 'PAUSED' | 'COMPLETED';
  role: PlayerRole;
  divergence: number;
  // Role specific view
  beliefTracks: BeliefTrack[];
  commLinks: CommLink[];
  unreadMessages: Message[];
  // White Cell Ground Truth
  groundTruth?: {
    entities: Entity[];
    commLinks: CommLink[];
    commNodes: CommNode[];
    events: SimEvent[];
  };
}
