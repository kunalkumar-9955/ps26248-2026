import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { ShieldAlert, CheckCircle, XCircle, Wrench } from 'lucide-react';

const CAUSES = [
  { id: 'EW_JAMMING',          label: 'Hostile Electronic Warfare (RF Jamming / Barrage)'             },
  { id: 'CYBER_ATTACK',        label: 'Tactical Cyber Intrusion (Spoofed Tracks / Protocol Poisoning)'},
  { id: 'PHYSICAL_DAMAGE',     label: 'Kinetic Node Loss / Antenna Destruction / Severed Trunk'       },
  { id: 'WEATHER_ATMOSPHERIC', label: 'Atmospheric Scintillation / Dust Storm / Ducting'              },
];

export const DiagnosisPanel: React.FC = () => {
  const { submitDiagnosis } = useSimulation();

  const [cause,      setCause     ] = useState('EW_JAMMING');
  const [evidence,   setEvidence  ] = useState('');
  const [remediation,setRemediation] = useState('');
  const [result,     setResult    ] = useState<any | null>(null);
  const [loading,    setLoading   ] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidence.trim() || loading) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await submitDiagnosis({
        suspectedCause: cause as any,
        affectedSystems: ['VHF_FM_NET', 'PRIMARY_C2_DATALINK'],
        evidenceText: evidence,
        remediationAttempted: remediation || 'Shifted to secondary frequency agile mode',
      });
      setResult(res);
    } catch (err) {
      console.error('Diagnosis failed:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%' }}>
      {/* Header */}
      <div className="panel-header">
        <div className="panel-header-left">
          <ShieldAlert size={14} color="var(--amber-bright)" />
          <span>Degraded Comms Root-Cause Diagnosis</span>
        </div>
        <span style={{
          fontFamily:'var(--font-mono)', fontSize:9,
          background:'rgba(245,158,11,0.1)', border:'1px solid rgba(245,158,11,0.3)',
          color:'var(--amber-bright)', padding:'2px 8px', borderRadius:3,
          letterSpacing:'0.08em',
        }}>TRIAGE TOOL</span>
      </div>

      <form onSubmit={handleSubmit} className="diag-form">
        <div className="form-field">
          <label className="form-label">Suspected Root Cause:</label>
          <select
            className="form-select"
            value={cause}
            onChange={(e) => setCause(e.target.value)}
            style={{ width:'100%', fontSize:11 }}
          >
            {CAUSES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </div>

        <div className="form-field">
          <label className="form-label">Observed Anomalies &amp; Telemetry Evidence:</label>
          <textarea
            className="form-textarea"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            rows={3}
            placeholder="e.g. SNR dropped to 2dB on VHF channel 4, simultaneous teletype garbling, radar tracks jump 15km..."
          />
        </div>

        <div className="form-field">
          <label className="form-label">Mitigation / Remediation Enacted:</label>
          <input
            type="text"
            className="form-input"
            style={{ width:'100%' }}
            value={remediation}
            onChange={(e) => setRemediation(e.target.value)}
            placeholder="e.g. Switched to HF groundwave, initiated EMCON, alerted Cyber EW..."
          />
        </div>

        {result && (
          <div style={{
            display:'flex', gap:8, padding:'8px 10px', borderRadius:4,
            border:'1px solid', fontSize:11, fontFamily:'var(--font-mono)',
            alignItems:'flex-start',
            background: result.isCorrect ? 'rgba(5,46,22,0.5)'  : 'rgba(69,10,10,0.5)',
            borderColor: result.isCorrect ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)',
            color: result.isCorrect ? 'var(--green-bright)' : 'var(--red-bright)',
          }}>
            {result.isCorrect
              ? <CheckCircle size={14} style={{ flexShrink:0, marginTop:1 }} />
              : <XCircle    size={14} style={{ flexShrink:0, marginTop:1 }} />
            }
            <div>
              <div style={{ fontFamily:'var(--font-tactical)', fontWeight:700, marginBottom:2 }}>
                {result.isCorrect ? 'DIAGNOSIS VERIFIED' : 'DIAGNOSIS FAILED'}
              </div>
              <div>{result.feedback}</div>
            </div>
          </div>
        )}

        <button type="submit" disabled={loading || !evidence.trim()} className="btn btn--success" style={{ marginTop:'auto' }}>
          <Wrench size={13} />
          SUBMIT DIAGNOSTIC ASSESSMENT
        </button>
      </form>
    </div>
  );
};
