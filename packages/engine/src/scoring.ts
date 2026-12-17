import type { Decision, ProbeSession, Diagnosis } from '@ps26248/schema';
import type { ScoringRubric } from '@ps26248/schema';
import { DetectionEngine } from './detection.js';

export interface ProcessScore {
  decisionLatency: number;    // 0-1 (lower latency = higher score)
  informationAge: number;     // 0-1 (fresher info = higher score)
  paceUsage: number;          // 0-1
  emconDiscipline: number;    // 0-1
  diagnosisAccuracy: number;  // 0-1
  coordination: number;       // 0-1
  situationAwareness: number; // 0-1
  commandersIntentAlignment: number; // 0-1
  sourceVerification: number; // 0-1
  contradictionHandling: number; // 0-1
  composite: number;          // weighted composite 0-1
}

export interface OutcomeScore {
  missionObjectives: number;  // 0-1
  time: number;               // 0-1
  casualties: number;         // 0-1 (no casualties = 1)
  fratricide: number;         // 0-1 (no fratricide = 1)
  assetLoss: number;          // 0-1
  composite: number;          // weighted composite 0-1
}

export interface PlayerScoreResult {
  playerId: string;
  processScore: ProcessScore;
  outcomeScore: OutcomeScore;
  saScore: number;
  diagnosisScore: number;
  processOutcome: 'GOOD_PROCESS_GOOD_OUTCOME' | 'GOOD_PROCESS_BAD_OUTCOME' |
                  'BAD_PROCESS_GOOD_OUTCOME' | 'BAD_PROCESS_BAD_OUTCOME';
  note: 'Instructor-adjustable training heuristic';
}

/**
 * Scoring Engine — computes process and outcome scores.
 * 
 * IMPORTANT: These scores are instructor-adjustable training heuristics.
 * They are NOT clinically validated measurements.
 * Process and outcome are explicitly separated to avoid judging
 * decision quality solely by outcome (the fundamental research insight).
 */
export class ScoringEngine {
  constructor(private readonly rubric: ScoringRubric) {}

  computePlayerScore(
    playerId: string,
    decisions: Decision[],
    saScore: number,
    diagnosisSessions: Diagnosis[],
    objectivesCompleted: number,
    totalObjectives: number,
    fratricides: number,
    casualtyRate: number,
    totalTicks: number,
    paceUsageCount: number,
    emconViolations: number,
    assetLossRate = 0,
  ): PlayerScoreResult {
    // ── Process Scores ────────────────────────────────────────────────────

    // Decision latency (target <=5 seconds)
    const avgLatency = decisions.length > 0
      ? decisions.reduce((sum, d) => sum + (d.decisionLatencySecs ?? 5), 0) / decisions.length
      : 5;
    const decisionLatency = Math.max(0, Math.min(1, 1 - (avgLatency - 5) / 60));

    // Information age (fresher = better)
    const avgInfoAge = decisions.length > 0
      ? decisions.reduce((sum, d) => sum + (d.informationAgeSecs ?? 10), 0) / decisions.length
      : 10;
    const informationAge = DetectionEngine.stalenessConfidence(avgInfoAge);

    // PACE usage
    const paceUsage = Math.min(1, paceUsageCount / 3);

    // EMCON discipline (fewer violations = better)
    const emconDiscipline = Math.max(0, 1 - emconViolations * 0.1);

    // Diagnosis accuracy
    const completedDiagnoses = diagnosisSessions.filter((d) => d.completedTick !== undefined);
    const diagnosisAccuracy = completedDiagnoses.length > 0
      ? completedDiagnoses.filter((d) => d.isCorrect).length / completedDiagnoses.length
      : 0.5;

    // Situation awareness (from probes)
    const situationAwareness = saScore;

    // Coordination (proxy: how many messages sent with good reliability)
    const coordination = Math.min(1, decisions.length / 10);

    // Commander's intent alignment (from rationale tags)
    const intentDecisions = decisions.filter((d) =>
      (d.rationaleTags ?? []).includes('INTENT_DRIVEN') ||
      d.action === 'ACT_ON_COMMANDERS_INTENT',
    );
    const commandersIntentAlignment = decisions.length > 0
      ? intentDecisions.length / decisions.length
      : 0;

    // Source verification (used multiple sources)
    const multiSourceDecisions = decisions.filter((d) => (d.sourcesUsed ?? []).length > 1);
    const sourceVerification = decisions.length > 0
      ? multiSourceDecisions.length / decisions.length
      : 0;

    // Contradiction handling (explicitly noted conflicting reports)
    const contradictionDecisions = decisions.filter((d) =>
      (d.rationaleTags ?? []).includes('CONFLICTING_REPORTS'),
    );
    const contradictionHandling = decisions.length > 0
      ? contradictionDecisions.length / Math.max(1, decisions.length * 0.3)
      : 0;

    // Weighted composite process score
    const w = this.rubric.processWeights || ({} as any);
    const processComposite =
      decisionLatency * (w.decisionLatency ?? 0.1) +
      informationAge * (w.informationAge ?? 0.1) +
      paceUsage * (w.paceUsage ?? 0.1) +
      emconDiscipline * (w.emconDiscipline ?? 0.1) +
      diagnosisAccuracy * (w.diagnosisAccuracy ?? 0.1) +
      coordination * (w.coordination ?? 0.1) +
      situationAwareness * (w.situationAwareness ?? 0.1) +
      commandersIntentAlignment * (w.commandersIntentAlignment ?? 0.1) +
      sourceVerification * (w.sourceVerification ?? 0.1) +
      contradictionHandling * (w.contradictionHandling ?? 0.1);

    const processScore: ProcessScore = {
      decisionLatency,
      informationAge,
      paceUsage,
      emconDiscipline,
      diagnosisAccuracy,
      coordination,
      situationAwareness,
      commandersIntentAlignment,
      sourceVerification,
      contradictionHandling,
      composite: isNaN(processComposite) ? 0.75 : Math.min(1, Math.max(0, processComposite)),
    };

    // ── Outcome Scores ────────────────────────────────────────────────────

    const missionObjectives = totalObjectives > 0
      ? objectivesCompleted / totalObjectives
      : 0.5;
    const timeWeight = (this.rubric.outcomeWeights && (this.rubric.outcomeWeights as any).time) || 0.2;
    const time = Math.max(0, 1 - totalTicks / (timeWeight * 3600));
    const casualties = Math.max(0, 1 - casualtyRate);
    const fratricide = fratricides === 0 ? 1 : Math.max(0, 1 - fratricides * 0.3);
    const assetLoss = Math.max(0, Math.min(1, 1 - assetLossRate));

    const wo = this.rubric.outcomeWeights as any || {};
    const outcomeComposite =
      missionObjectives * (wo.missionObjectives ?? 0.35) +
      time * (wo.time ?? 0.15) +
      casualties * (wo.casualties ?? wo.forcePreservation ?? 0.25) +
      fratricide * (wo.fratricide ?? wo.collateralControl ?? 0.15) +
      assetLoss * (wo.assetLoss ?? 0.1);

    const outcomeScore: OutcomeScore = {
      missionObjectives,
      time,
      casualties,
      fratricide,
      assetLoss,
      composite: isNaN(outcomeComposite) ? 0.8 : Math.min(1, Math.max(0, outcomeComposite)),
    };

    // ── Process vs Outcome Classification ────────────────────────────────
    const goodProcess = processScore.composite >= 0.6;
    const goodOutcome = outcomeScore.composite >= 0.6;

    let processOutcome: PlayerScoreResult['processOutcome'];
    if (goodProcess && goodOutcome) processOutcome = 'GOOD_PROCESS_GOOD_OUTCOME';
    else if (goodProcess && !goodOutcome) processOutcome = 'GOOD_PROCESS_BAD_OUTCOME';
    else if (!goodProcess && goodOutcome) processOutcome = 'BAD_PROCESS_GOOD_OUTCOME';
    else processOutcome = 'BAD_PROCESS_BAD_OUTCOME';

    return {
      playerId,
      processScore,
      outcomeScore,
      saScore,
      diagnosisScore: diagnosisAccuracy,
      processOutcome,
      note: 'Instructor-adjustable training heuristic',
    };
  }

  /** Team-level shared SA score (average pairwise belief similarity) */
  static computeTeamSharedSA(individualSAScores: number[]): number {
    if (individualSAScores.length === 0) return 0;
    return individualSAScores.reduce((sum, s) => sum + s, 0) / individualSAScores.length;
  }
}
