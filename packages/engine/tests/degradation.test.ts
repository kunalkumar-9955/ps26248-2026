import { describe, it, expect } from 'vitest';
import { DegradationPipeline } from '../src/degradation.js';
import { CommGraph } from '../src/commgraph.js';
import { TerrainGrid } from '../src/terrain.js';
import { SeededRNG } from '../src/rng.js';
import type { Message, CommLink, CommNode, DegradationProfile } from '@ps26248/schema';

describe('DegradationPipeline', () => {
  const dummyMessage: Message = {
    messageId: '00000000-0000-0000-0000-000000000001',
    type: 'SITREP',
    sender: 'node-hq',
    recipient: 'node-alpha',
    originTick: 10,
    sourceReliability: 'CONFIRMED',
    informationCredibility: 'PROBABLE',
    content: { text: 'EXECUTE OPERATION TRIDENT' },
    status: 'SENT',
    degradationHistory: [],
    isSpoofed: false,
    isContradiction: false,
  };

  const node1: CommNode = {
    id: 'node-hq',
    type: 'HQ',
    position: { x: 5, y: 5 },
    activePace: 'PRIMARY',
    emcon: 'EMCON_ALPHA',
    availablePace: ['PRIMARY', 'ALTERNATE'],
  };

  const node2: CommNode = {
    id: 'node-alpha',
    type: 'PLATOON',
    position: { x: 10, y: 10 },
    activePace: 'PRIMARY',
    emcon: 'EMCON_ALPHA',
    availablePace: ['PRIMARY'],
  };

  const profileClean: DegradationProfile = {
    delay: { type: 'fixed', fixedMs: 1000 },
    dropout: { type: 'random', lossRate: 0.0 },
    corruption: { enabled: false, positionOffsetMax: 0, strengthErrorMax: 0, wrongIdProbability: 0, wrongTimestampMax: 0, partialMessageProbability: 0 },
    spoofing: { enabled: false, fakeSourcProbability: 0, impersonationProbability: 0, fakePositionProbability: 0 },
    gpsDenialEnabled: false,
    gpsDriftRatePerTick: 0,
    contradictionRate: 0,
    jammingLevel: 0,
    cyberCompromised: false,
  };

  const link1: CommLink = {
    id: 'link-hq-alpha',
    fromNodeId: 'node-hq',
    toNodeId: 'node-alpha',
    paceTier: 'PRIMARY',
    bandwidthKbps: 64,
    latencyMs: 100,
    reliability: 1.0,
    jammingLevel: 0,
    cyberCompromised: false,
    terrainMasking: 0,
    status: 'ACTIVE',
    degradation: profileClean,
  };

  const terrain = new TerrainGrid([], 60, 40);
  const rng = new SeededRNG(42);
  const commGraph = new CommGraph([node1, node2], [link1], terrain, rng);

  it('delivers message on clear link without dropout', () => {
    const pipeline = new DegradationPipeline(new SeededRNG(42), commGraph);
    const result = pipeline.process(dummyMessage, 'link-hq-alpha', profileClean, 10);

    expect(result.dropped).toBe(false);
    expect(result.processed.content).toEqual(dummyMessage.content);
  });

  it('drops message when dropout lossRate is 1.0', () => {
    const profileDropped: DegradationProfile = {
      ...profileClean,
      dropout: { type: 'random', lossRate: 1.0 },
    };
    const pipeline = new DegradationPipeline(new SeededRNG(42), commGraph);
    const result = pipeline.process(dummyMessage, 'link-hq-alpha', profileDropped, 10);

    expect(result.dropped).toBe(true);
    expect(result.processed.status).toBe('DROPPED');
  });
});
