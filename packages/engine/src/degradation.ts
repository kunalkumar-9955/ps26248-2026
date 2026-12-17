import type {
  Message,
  DegradationProfile,
  DegradationStage,
  GridPosition,
} from '@ps26248/schema';
import { SeededRNG } from './rng.js';
import { CommGraph } from './commgraph.js';
import { uuidv4 } from './uuid.js';

/**
 * Information Degradation Pipeline
 * 
 * Every message passes through this pipeline.
 * Pipeline stages are applied in order.
 * Each stage is recorded in the degradation audit trail.
 * 
 * This is the CORE differentiating feature of the system.
 * Ground truth is never leaked — trainees only see what passes the pipeline.
 */
export class DegradationPipeline {
  constructor(
    private readonly rng: SeededRNG,
    private readonly commGraph: CommGraph,
  ) {}

  /**
   * Process a message through the degradation pipeline.
   * Returns the processed message and audit record.
   * 
   * @param message The message from ground truth
   * @param linkId The communication link to use
   * @param profile The degradation profile for this link
   * @param currentTick Current simulation tick
   */
  process(
    message: Message,
    linkId: string,
    profile: DegradationProfile,
    currentTick: number,
  ): DegradationResult {
    const stages: DegradationStage[] = [];
    let processed = { ...message, content: { ...message.content } };
    let dropped = false;
    let deliveryDelayMs = 0;

    // ── Stage 0: Link Outage / Total Denial Guard ───────────────────────────
    const linkStatus = this.commGraph.getLinkStatus(linkId);
    const linkObj = this.commGraph.getLink(linkId);
    if (!linkObj || linkStatus === 'DOWN' || (linkObj.jammingLevel ?? 0) >= 0.85) {
      stages.push({
        type: 'DROPOUT',
        appliedAt: currentTick,
        parameters: { linkId, status: linkStatus, jammingLevel: linkObj?.jammingLevel ?? 1 },
        cause: 'Communication channel offline or totally jammed',
        description: `Transmission blocked: bearer ${linkId} is ${linkStatus}`,
      });
      return {
        processed: { ...processed, status: 'DROPPED' },
        dropped: true,
        stages,
        deliveryDelayTicks: 0,
      };
    }

    // ── Stage 1: Dropout ────────────────────────────────────────────────────
    if (this.commGraph.shouldDropMessage(linkId, profile)) {
      dropped = true;
      stages.push({
        type: 'DROPOUT',
        appliedAt: currentTick,
        parameters: { linkId, lossRate: profile.dropout.lossRate },
        cause: 'Message dropped by communication link',
        description: `Message lost due to ${profile.dropout.type} packet loss`,
      });
      return {
        processed: { ...processed, status: 'DROPPED' },
        dropped: true,
        stages,
        deliveryDelayTicks: 0,
      };
    }

    // ── Stage 2: Spoofing (before other stages) ─────────────────────────────
    if (profile.spoofing.enabled) {
      const spoofResult = this.applySpoofing(processed, profile, currentTick, stages);
      processed = spoofResult;
    }

    // ── Stage 3: Corruption ─────────────────────────────────────────────────
    if (profile.corruption.enabled) {
      const corruptResult = this.applyCorruption(processed, profile, currentTick, stages);
      processed = corruptResult;
    }

    // ── Stage 4: GPS Denial (positional drift) ──────────────────────────────
    if (profile.gpsDenialEnabled && profile.gpsDriftRatePerTick > 0) {
      processed = this.applyGpsDenial(processed, profile, currentTick, stages);
    }

    // ── Stage 5: Delay ──────────────────────────────────────────────────────
    deliveryDelayMs = this.commGraph.getEffectiveDelay(linkId, profile);
    const deliveryDelayTicks = Math.ceil(deliveryDelayMs / 1000);
    if (deliveryDelayTicks > 0) {
      stages.push({
        type: 'DELAY',
        appliedAt: currentTick,
        parameters: { delayMs: deliveryDelayMs, delayTicks: deliveryDelayTicks },
        cause: 'Communication delay',
        description: `Message delayed by ${(deliveryDelayMs / 1000).toFixed(1)}s`,
      });
    }

    // ── Stage 6: Staleness tracking ─────────────────────────────────────────
    const ageSecs = (currentTick - message.originTick) + deliveryDelayTicks;
    stages.push({
      type: 'STALENESS',
      appliedAt: currentTick,
      parameters: { originTick: message.originTick, ageSecs },
      cause: 'Information age',
      description: `Information is ${ageSecs}s old at delivery`,
    });

    return {
      processed: {
        ...processed,
        status: dropped ? 'DROPPED' : deliveryDelayTicks > 0 ? 'IN_TRANSIT' : 'DELIVERED',
        degradationHistory: [...(processed.degradationHistory ?? []), ...stages],
        ageSecs,
      },
      dropped: false,
      stages,
      deliveryDelayTicks,
    };
  }

  private applySpoofing(
    msg: Message,
    profile: DegradationProfile,
    tick: number,
    stages: DegradationStage[],
  ): Message {
    // Fake source injection
    if (this.rng.next() < profile.spoofing.fakeSourcProbability) {
      stages.push({
        type: 'SPOOFING',
        appliedAt: tick,
        parameters: { spoofType: 'FAKE_SOURCE' },
        cause: 'EW/Cyber spoofing',
        description: 'Message source spoofed — sender identity falsified',
      });
      return { ...msg, isSpoofed: true, spoofedSender: msg.sender, sender: 'UNKNOWN_SPOOFED' };
    }
    // Fake position injection
    if (this.rng.next() < profile.spoofing.fakePositionProbability) {
      const fakePos: GridPosition = {
        x: this.rng.nextInt(0, 59),
        y: this.rng.nextInt(0, 39),
      };
      const content = msg.content as Record<string, unknown>;
      stages.push({
        type: 'SPOOFING',
        appliedAt: tick,
        parameters: { spoofType: 'FAKE_POSITION', fakePos },
        cause: 'GPS/ISR spoofing',
        description: 'Position data spoofed — reported location falsified',
      });
      return {
        ...msg,
        isSpoofed: true,
        content: { ...content, position: fakePos, isSpoofed: true },
      };
    }
    return msg;
  }

  private applyCorruption(
    msg: Message,
    profile: DegradationProfile,
    tick: number,
    stages: DegradationStage[],
  ): Message {
    const cfg = profile.corruption;
    const content = { ...(msg.content as Record<string, unknown>) };
    let corrupted = false;

    // Position offset
    if (content['position'] && this.rng.next() < 0.3) {
      const pos = content['position'] as GridPosition;
      const dx = this.rng.nextInt(-cfg.positionOffsetMax, cfg.positionOffsetMax);
      const dy = this.rng.nextInt(-cfg.positionOffsetMax, cfg.positionOffsetMax);
      content['position'] = {
        x: Math.max(0, pos.x + dx),
        y: Math.max(0, pos.y + dy),
      };
      content['positionCorrupted'] = true;
      corrupted = true;
    }

    // Strength error
    if (content['strength'] !== undefined && this.rng.next() < 0.2) {
      const str = content['strength'] as number;
      const err = this.rng.nextInt(-cfg.strengthErrorMax, cfg.strengthErrorMax);
      content['strength'] = Math.max(0, Math.min(100, str + err));
      corrupted = true;
    }

    // Wrong ID
    if (content['entityId'] && this.rng.next() < cfg.wrongIdProbability) {
      content['entityId'] = `CORRUPT_${content['entityId']}`;
      corrupted = true;
    }

    // Partial message
    if (this.rng.next() < cfg.partialMessageProbability) {
      content['isPartial'] = true;
      // Remove some fields
      const keys = Object.keys(content).filter((k) => k !== 'isPartial');
      const removeCount = this.rng.nextInt(1, Math.max(1, Math.floor(keys.length / 2)));
      for (let i = 0; i < removeCount; i++) {
        const key = this.rng.pick(keys);
        delete content[key];
      }
      corrupted = true;
    }

    if (corrupted) {
      stages.push({
        type: 'CORRUPTION',
        appliedAt: tick,
        parameters: { cfg },
        cause: 'Signal corruption / noise',
        description: 'Message content corrupted during transmission',
      });
      return { ...msg, status: 'CORRUPTED', content };
    }

    return msg;
  }

  private applyGpsDenial(
    msg: Message,
    profile: DegradationProfile,
    tick: number,
    stages: DegradationStage[],
  ): Message {
    const content = { ...(msg.content as Record<string, unknown>) };
    if (content['position']) {
      const pos = content['position'] as GridPosition;
      const drift = Math.round(profile.gpsDriftRatePerTick * tick);
      const driftX = this.rng.nextInt(-drift, drift);
      const driftY = this.rng.nextInt(-drift, drift);
      content['position'] = {
        x: Math.max(0, pos.x + driftX),
        y: Math.max(0, pos.y + driftY),
      };
      content['gpsDenied'] = true;
      content['positionUncertainty'] = drift;

      stages.push({
        type: 'GPS_DENIAL',
        appliedAt: tick,
        parameters: { drift, driftX, driftY },
        cause: 'GPS denial effect',
        description: `Position estimate drifted by ±${drift} grid units`,
      });
    }
    return { ...msg, content };
  }

  /**
   * Inject a contradiction: create a conflicting report.
   * Returns a spoofed/fabricated message contradicting the original.
   */
  injectContradiction(
    originalMessage: Message,
    tick: number,
  ): Message {
    const content = { ...(originalMessage.content as Record<string, unknown>) };
    const origPos = content['position'] as GridPosition | undefined;
    if (origPos) {
      const offset = 5 + Math.floor(this.rng.next() * 10);
      content['position'] = {
        x: Math.max(0, origPos.x + offset),
        y: Math.max(0, origPos.y + offset),
      };
    }

    return {
      ...originalMessage,
      messageId: uuidv4(),
      content,
      isSpoofed: false,
      isContradiction: true,
      contradictingMessageId: originalMessage.messageId,
      status: 'DELIVERED',
      degradationHistory: [
        {
          type: 'CONTRADICTION',
          appliedAt: tick,
          parameters: {},
          cause: 'Instructor inject',
          description: 'Contradictory report injected by instructor',
        },
      ],
    };
  }
}

export interface DegradationResult {
  processed: Message;
  dropped: boolean;
  stages: DegradationStage[];
  deliveryDelayTicks: number;
}
