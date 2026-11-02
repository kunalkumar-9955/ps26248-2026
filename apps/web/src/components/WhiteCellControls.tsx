import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { Zap, Radio, Globe, Wind, Skull, Sliders, Shield } from 'lucide-react';

export const WhiteCellControls: React.FC = () => {
  const { currentRole, setTickRate, triggerInject, tacticalState, openAAR } = useSimulation();
  const [currentSpeed, setCurrentSpeed] = useState(1000);
  const [injectStatus, setInjectStatus] = useState<string | null>(null);

  if (currentRole !== 'WHITE_CELL_DIRECTOR') return null;

  const handleSpeedChange = (ms: number) => {
    setCurrentSpeed(ms);
    setTickRate(ms);
  };

  const handleInject = async (type: string) => {
    const tick = tacticalState?.tick ?? 0;
    let payload: any;

    if (type === 'EW_JAM') {
      payload = {
        id: 'inj-ew-' + Date.now(), triggerTick: tick, type: 'EW_JAMMING',
        description: 'White Cell triggered high-power VHF/UHF barrage jamming',
        parameters: { targetMedium:'RF_VHF', durationTicks:25, lossRate:0.85, garbleRate:0.7 },
      };
    } else if (type === 'CYBER_SPOOF') {
      payload = {
        id: 'inj-cyber-' + Date.now(), triggerTick: tick, type: 'CYBER_ATTACK',
        description: 'White Cell injected phantom radar ghost tracks',
        parameters: { targetSystem:'AIR_SURVEILLANCE_RADAR', durationTicks:20 },
      };
    } else if (type === 'LINK_CUT') {
      payload = {
        id: 'inj-cut-' + Date.now(), triggerTick: tick, type: 'COMM_JAM',
        description: 'White Cell severed primary Land C4I fiber trunk',
        parameters: { targetLink:'link-land-fiber' },
      };
    } else if (type === 'WEATHER_STORM') {
      payload = {
        id: 'inj-wx-' + Date.now(), triggerTick: tick, type: 'WEATHER_EVENT',
        description: 'White Cell generated severe Haboob dust storm',
        parameters: { severity:'SEVERE', visibilityReductionPct:75 },
      };
    }

    if (payload) {
      await triggerInject(payload);
      setInjectStatus(`✓ INJECT DEPLOYED: ${type}`);
      setTimeout(() => setInjectStatus(null), 3000);
    }
  };

  const speeds = [
    { label: '0.5×', ms: 2000 },
    { label: '1×',   ms: 1000 },
    { label: '2×',   ms: 500  },
    { label: '5×',   ms: 200  },
  ];

  return (
    <div className="whitecell-bar">
      <div className="whitecell-hdr">
        <div className="whitecell-title">
          <Shield size={14} />
          WHITE CELL DIRECTOR — OVERRIDE &amp; INJECT CONTROLS
        </div>
        <span className="badge-godmode">GOD MODE</span>
      </div>

      <div className="whitecell-grid">
        {/* Speed Controls */}
        <div className="whitecell-section">
          <div className="whitecell-section-title">
            <Sliders size={10} /> Tick Execution Rate:
          </div>
          <div className="speed-btns">
            {speeds.map((s) => (
              <button
                key={s.ms}
                className={`speed-btn ${currentSpeed === s.ms ? 'speed-btn--active' : 'speed-btn--idle'}`}
                onClick={() => handleSpeedChange(s.ms)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dynamic Injects */}
        <div className="whitecell-section">
          <div className="whitecell-section-title">
            <Zap size={10} color="var(--amber)" /> Instant Adversarial Injects:
          </div>
          <div className="inject-grid">
            <button className="inject-btn inject-btn--ew"    onClick={() => handleInject('EW_JAM')}>
              <Radio size={9} /> BARRAGE EW JAM
            </button>
            <button className="inject-btn inject-btn--cyber" onClick={() => handleInject('CYBER_SPOOF')}>
              <Skull size={9} /> CYBER SPOOF
            </button>
            <button className="inject-btn inject-btn--fiber" onClick={() => handleInject('LINK_CUT')}>
              <Globe size={9} /> SEVER FIBER
            </button>
            <button className="inject-btn inject-btn--storm" onClick={() => handleInject('WEATHER_STORM')}>
              <Wind size={9} /> HABOOB STORM
            </button>
          </div>
        </div>

        {/* Phase 7: Direct AAR Debrief Dossier button */}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
          <button
            id="btn-whitecell-aar"
            onClick={openAAR}
            className="btn btn--aar"
            style={{ fontWeight: 700, borderColor: 'var(--green-bright)', color: 'var(--green-bright)', padding: '5px 14px' }}
          >
            AAR DEBRIEF DOSSIER
          </button>
        </div>
      </div>

      {injectStatus && (
        <div className="inject-status">{injectStatus}</div>
      )}
    </div>
  );
};
