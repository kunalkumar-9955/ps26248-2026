import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { Crosshair, ShieldCheck, SendHorizontal } from 'lucide-react';

const DECISION_TYPES = [
  { id: 'ENGAGE_HOSTILE',           label: 'Engage Hostile Track (Kinetic Strike)',         domain: 'ALL'           },
  { id: 'RADAR_EMISSION_CONTROL',   label: 'Emission Control (EMCON / Radar Silence)',      domain: 'AIR/LAND'      },
  { id: 'FREQUENCY_HOPPING',        label: 'Initiate ECCM / Fast Frequency Hopping',        domain: 'CYBER/EW'      },
  { id: 'REPOSITION_UNIT',          label: 'Tactical Reposition / Maneuver to Defilade',   domain: 'LAND/MARITIME' },
  { id: 'SCRAMBLE_CAP',             label: 'Scramble Combat Air Patrol (CAP)',               domain: 'AIR'           },
  { id: 'REQUEST_CROSS_DOMAIN_FIRES', label: 'Request Cross-Domain Joint Fires',            domain: 'JOINT'         },
];

export const DecisionConsole: React.FC = () => {
  const { currentRole, submitDecision } = useSimulation();

  const [decisionType, setDecisionType] = useState('ENGAGE_HOSTILE');
  const [rationale,    setRationale   ] = useState('');
  const [confidence,   setConfidence  ] = useState(0.85);
  const [infoQuality,  setInfoQuality ] = useState(0.75);
  const [statusMsg,    setStatusMsg   ] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rationale.trim() || isSubmitting) return;
    setIsSubmitting(true);
    setStatusMsg(null);
    try {
      await submitDecision({ decisionType, rationale, confidence, assessedInfoQuality: infoQuality } as any);
      setStatusMsg('Operational directive logged and disseminated.');
      setRationale('');
      setTimeout(() => setStatusMsg(null), 3000);
    } catch {
      setStatusMsg('Failed to log directive. Check connectivity.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%' }}>
      {/* Header */}
      <div className="panel-header">
        <div className="panel-header-left">
          <Crosshair size={14} color="var(--green-bright)" />
          <span>Commander Decision &amp; Rationale Console</span>
        </div>
        <span style={{
          fontFamily:'var(--font-mono)', fontSize:9,
          background:'rgba(16,185,129,0.1)', border:'1px solid rgba(16,185,129,0.3)',
          color:'var(--green-bright)', padding:'2px 8px', borderRadius:3,
          letterSpacing:'0.08em',
        }}>
          ROLE: {currentRole}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="decision-form">
        {/* Directive type */}
        <div className="form-field">
          <label className="form-label">Operational Directive:</label>
          <select
            className="form-select"
            value={decisionType}
            onChange={(e) => setDecisionType(e.target.value)}
            style={{ width:'100%', fontSize:12 }}
          >
            {DECISION_TYPES.map((dt) => (
              <option key={dt.id} value={dt.id}>{dt.label}</option>
            ))}
          </select>
        </div>

        {/* Confidence + Info Quality sliders */}
        <div className="slider-grid">
          <div>
            <div className="slider-label">
              <span>Confidence:</span>
              <span className="slider-value slider-value--cyan">{(confidence*100).toFixed(0)}%</span>
            </div>
            <input type="range" min="0.1" max="1.0" step="0.05"
              value={confidence} onChange={(e) => setConfidence(parseFloat(e.target.value))} />
          </div>
          <div>
            <div className="slider-label">
              <span>Info Quality:</span>
              <span className="slider-value slider-value--amber">{(infoQuality*100).toFixed(0)}%</span>
            </div>
            <input type="range" min="0.1" max="1.0" step="0.05"
              value={infoQuality} onChange={(e) => setInfoQuality(parseFloat(e.target.value))}
              style={{ accentColor:'var(--amber)' }} />
          </div>
        </div>

        {/* Rationale */}
        <div className="form-field" style={{ flex:1, minHeight:0 }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:4 }}>
            <label className="form-label" style={{ margin:0 }}>Tactical Rationale &amp; Corroborating Evidence:</label>
            <span style={{ fontFamily:'var(--font-mono)', fontSize:9, color:'var(--cyan-bright)' }}>DSSC Evaluation Factor</span>
          </div>
          <textarea
            className="form-textarea"
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            rows={4}
            placeholder="Document why this directive is issued despite degraded / stale tracks and what contingencies are established..."
          />
        </div>

        {statusMsg && (
          <div className="status-toast">
            <ShieldCheck size={13} /> {statusMsg}
          </div>
        )}

        <button type="submit" disabled={isSubmitting || !rationale.trim()} className="btn btn--success">
          <SendHorizontal size={14} />
          COMMIT OPERATIONAL ORDER
        </button>
      </form>
    </div>
  );
};
