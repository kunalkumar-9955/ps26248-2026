import React, { useState } from 'react';
import { SimulationProvider, useSimulation } from './context/SimulationContext.js';
import { Header } from './components/Header.js';
import { TacticalMap } from './components/TacticalMap.js';
import { CommsTerminal } from './components/CommsTerminal.js';
import { DecisionConsole } from './components/DecisionConsole.js';
import { DiagnosisPanel } from './components/DiagnosisPanel.js';
import { WhiteCellControls } from './components/WhiteCellControls.js';
import { ProbeModal } from './components/ProbeModal.js';
import { AARModal } from './components/AARModal.js';
import { ReplayTimelineBar } from './components/ReplayTimelineBar.js';
import { RoomLobbyModal } from './components/RoomLobbyModal.js';
import { ScenarioLibraryModal } from './components/ScenarioLibraryModal.js';
import { ScenarioEditorModal } from './components/ScenarioEditorModal.js';
import { Radio, Crosshair, Wrench, AlertTriangle } from 'lucide-react';

const MainLayout: React.FC = () => {
  const { tacticalState, currentRole } = useSimulation();
  const [activeTab, setActiveTab] = useState<'comms' | 'decisions' | 'diagnosis'>('comms');

  const isDiverged = (tacticalState?.divergence || 0) > 0.4;

  return (
    <div className="app-shell">
      <Header />

      {/* White Cell Director Controls */}
      <WhiteCellControls />

      {/* SA Divergence Warning Banner */}
      {isDiverged && currentRole !== 'WHITE_CELL_DIRECTOR' && (
        <div className="warn-banner">
          <div className="warn-banner-left">
            <AlertTriangle size={13} />
            <span>
              ELEVATED SITUATIONAL AWARENESS DIVERGENCE DETECTED
              &nbsp;({(tacticalState?.divergence ? tacticalState.divergence * 100 : 0).toFixed(0)}% ERROR RATE)
            </span>
          </div>
          <span className="warn-banner-right">
            RADAR / TELEMETRY CORRUPTED BY ADVERSARIAL EW
          </span>
        </div>
      )}

      {/* Main workspace */}
      <div className="app-workspace">
        {/* Left: Tactical Map */}
        <div className="app-map-col panel">
          <TacticalMap />
        </div>

        {/* Right: Operational Panels */}
        <div className="app-side-col">
          {/* Tab bar */}
          <div className="tab-bar">
            <button
              className={`tab-btn${activeTab === 'comms' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('comms')}
            >
              <Radio size={12} />
              COMMS NET
            </button>
            <button
              className={`tab-btn${activeTab === 'decisions' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('decisions')}
            >
              <Crosshair size={12} />
              ORDERS
            </button>
            <button
              className={`tab-btn${activeTab === 'diagnosis' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('diagnosis')}
            >
              <Wrench size={12} />
              DIAGNOSIS
            </button>
          </div>

          {/* Active panel */}
          <div className="panel flex flex-col flex-1 min-h-0 overflow-hidden">
            {activeTab === 'comms'     && <CommsTerminal />}
            {activeTab === 'decisions' && <DecisionConsole />}
            {activeTab === 'diagnosis' && <DiagnosisPanel />}
          </div>
        </div>
      </div>

      <ReplayTimelineBar />
      <RoomLobbyModal />
      <ScenarioLibraryModal />
      <ScenarioEditorModal />
      <ProbeModal />
      <AARModal />
    </div>
  );
};

export function App() {
  return (
    <SimulationProvider>
      <MainLayout />
    </SimulationProvider>
  );
}

export default App;
