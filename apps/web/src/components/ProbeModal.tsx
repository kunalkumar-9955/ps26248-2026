import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { ShieldAlert, Clock, Send } from 'lucide-react';

export const ProbeModal: React.FC = () => {
  const { activeProbes, respondToProbe } = useSimulation();
  const [answer,     setAnswer    ] = useState('');
  const [timeLeft,   setTimeLeft  ] = useState(30);
  const [submitting, setSubmitting] = useState(false);

  const currentProbe = activeProbes[0];

  useEffect(() => {
    if (!currentProbe) return;
    setTimeLeft(30);
    setAnswer('');
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) { clearInterval(timer); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [currentProbe]);

  if (!currentProbe) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answer.trim() || submitting) return;
    setSubmitting(true);
    try {
      await respondToProbe(currentProbe.id, currentProbe.question, currentProbe.level || 1, answer);
    } catch (err) {
      console.error('Failed to answer probe:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const levelName =
    currentProbe.level === 1 ? 'LEVEL 1: PERCEPTION OF DATA'        :
    currentProbe.level === 2 ? 'LEVEL 2: COMPREHENSION OF MEANING'  :
                               'LEVEL 3: PROJECTION OF NEAR FUTURE';

  const timerPct = (timeLeft / 30) * 100;
  const timerColor = timeLeft > 15 ? 'var(--cyan)' : timeLeft > 8 ? 'var(--amber)' : 'var(--red)';

  return (
    <div className="modal-backdrop">
      <div className="modal-box probe-box" style={{
        border:'2px solid rgba(245,158,11,0.6)',
        boxShadow:'0 0 60px rgba(245,158,11,0.2), 0 24px 80px rgba(0,0,0,0.8)',
      }}>
        {/* Header */}
        <div className="modal-header" style={{
          background:'rgba(92,34,5,0.5)',
          borderBottom:'1px solid rgba(245,158,11,0.35)',
        }}>
          <div className="modal-title" style={{ color:'var(--amber-bright)' }}>
            <ShieldAlert size={18} style={{ animation:'pulse-dot 1.5s infinite' }} />
            SITUATIONAL AWARENESS FLASH PROBE (SAGAT)
          </div>
          <div style={{
            display:'flex', alignItems:'center', gap:6,
            fontFamily:'var(--font-mono)', fontSize:13, fontWeight:700,
            color: timerColor, background:'rgba(0,0,0,0.4)',
            border:'1px solid currentColor', borderRadius:4,
            padding:'4px 10px',
          }}>
            <Clock size={13} />
            00:{String(timeLeft).padStart(2,'0')}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ padding:'16px 20px', display:'flex', flexDirection:'column', gap:12 }}>
          {/* Timer bar */}
          <div className="probe-timer">
            <div className="probe-timer-bar"
              style={{ width:`${timerPct}%`, background:`linear-gradient(90deg, ${timerColor}, ${timerColor}aa)` }} />
          </div>

          {/* Level badge */}
          <div style={{
            fontFamily:'var(--font-mono)', fontSize:10, color:'var(--cyan-bright)',
            letterSpacing:'0.1em', textTransform:'uppercase',
          }}>
            {levelName}
          </div>

          {/* Question */}
          <div style={{
            padding:'12px 14px',
            background:'rgba(4,8,16,0.9)',
            border:'1px solid var(--border-bright)',
            borderRadius:'var(--radius)',
            fontFamily:'var(--font-tactical)',
            fontSize:14,
            color:'var(--text-bright)',
            lineHeight:1.5,
            letterSpacing:'0.02em',
          }}>
            {currentProbe.question}
          </div>

          {/* Answer field */}
          <div className="form-field">
            <label className="form-label">Officer Assessment &amp; Response:</label>
            <textarea
              autoFocus
              className="form-textarea"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              rows={3}
              placeholder="State concise operational assessment without consulting external notes..."
              style={{ borderColor:'rgba(245,158,11,0.4)' }}
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !answer.trim()}
            className="btn btn--success"
            style={{
              background:'rgba(245,158,11,0.2)',
              borderColor:'rgba(245,158,11,0.5)',
              color:'var(--amber-bright)',
            }}
          >
            <Send size={13} /> SUBMIT IMMEDIATE ASSESSMENT
          </button>
        </form>
      </div>
    </div>
  );
};
