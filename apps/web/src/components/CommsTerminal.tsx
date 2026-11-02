import React, { useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { Radio, Send, AlertOctagon, Wifi, WifiOff } from 'lucide-react';

export const CommsTerminal: React.FC = () => {
  const { tacticalState, sendMessage, currentRole } = useSimulation();
  const [toRole, setToRole]     = useState<string>('LAND_COMMANDER');
  const [content, setContent]   = useState<string>('');
  const [isSending, setIsSending] = useState(false);

  const commLinks = tacticalState?.commLinks || [];
  const messages  = tacticalState?.unreadMessages || [];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || isSending) return;
    setIsSending(true);
    try {
      await sendMessage(toRole, content);
      setContent('');
    } catch (err) {
      console.error('Send failed:', err);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%' }}>
      {/* Header */}
      <div className="panel-header">
        <div className="panel-header-left">
          <Radio size={14} color="var(--cyan)" />
          <span>Tactical Comms &amp; Degradation Matrix</span>
        </div>
        <span style={{
          fontFamily:'var(--font-mono)', fontSize:9,
          background:'rgba(6,182,212,0.12)', border:'1px solid rgba(6,182,212,0.3)',
          color:'var(--cyan-bright)', padding:'2px 8px', borderRadius:3,
          letterSpacing:'0.08em',
        }}>
          CHANNELS: {commLinks.length} ACTIVE
        </span>
      </div>

      {/* Link Matrix */}
      <div style={{
        padding:'8px 10px', borderBottom:'1px solid var(--border)',
        background:'rgba(7,12,20,0.5)',
      }}>
        <div style={{
          display:'flex', justifyContent:'space-between',
          fontFamily:'var(--font-mono)', fontSize:9, color:'var(--text-muted)',
          textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:6,
        }}>
          <span>RF / SATCOM Link Health</span>
          <span>PACE / LOSS / LATENCY</span>
        </div>
        <div className="comms-grid">
          {commLinks.length === 0 && (
            <div style={{ gridColumn:'span 2', color:'var(--text-dim)', fontSize:10, fontFamily:'var(--font-mono)', padding:'6px 0' }}>
              No comm links in current scenario.
            </div>
          )}
          {commLinks.map((link) => {
            const l = link as any;
            const lossRate  = l.lossRate ?? l.degradation?.dropout?.lossRate ?? 0;
            const isJammed  = link.status === 'DOWN'      || lossRate > 0.6  || l.jammingLevel > 0.6;
            const isDegraded= link.status === 'DEGRADED'  || (lossRate > 0.2 && lossRate <= 0.6);
            const medium    = l.medium || l.paceTier || 'PRIMARY';
            const latency   = l.latencyMs ?? 200;
            const cls = isJammed ? 'link-card link-card--jammed' : isDegraded ? 'link-card link-card--degraded' : 'link-card link-card--ok';
            return (
              <div key={link.id} className={cls}>
                <div className="link-card-left">
                  {isJammed
                    ? <WifiOff size={12} style={{ flexShrink:0, animation:'flicker 0.9s infinite' }} />
                    : <Wifi size={12} style={{ flexShrink:0, color:'var(--green-bright)' }} />
                  }
                  <span className="link-card-name">{medium}</span>
                </div>
                <div className="link-card-right">
                  {isJammed
                    ? <span style={{ color:'var(--red-bright)' }}>JAMMED</span>
                    : <span>{(lossRate*100).toFixed(0)}% L | {latency}ms</span>
                  }
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Message Log */}
      <div className="msg-log">
        {messages.length === 0 ? (
          <div className="msg-empty">No radio traffic intercepted on current cryptographic net.</div>
        ) : (
          messages.map((msg, i) => {
            const m = msg as any;
            const isCorrupted = m.status === 'CORRUPTED' || m.status === 'DROPPED' || Boolean(m.garbledContent);
            const from        = m.from_role || m.sender || 'UNKNOWN';
            const to          = m.to_role   || m.recipient || 'ALL';
            const sentAt      = m.sent_at_tick || m.originTick || 0;
            const text        = m.garbledContent || (typeof m.content === 'object' ? m.content?.text : m.content) || '*** SIGNAL DEGRADED ***';
            return (
              <div key={m.id || m.messageId || i} className="msg-entry">
                <div className="msg-entry-hdr">
                  <span className="msg-from">{from} ➔ {to}</span>
                  <span>T+{String(sentAt).padStart(4,'0')}</span>
                </div>
                <div className={isCorrupted ? 'msg-text msg-text--jammed' : 'msg-text'}>{text}</div>
                {isCorrupted && (
                  <div className="msg-corrupt-tag">
                    <AlertOctagon size={10} /> SIGNAL MUTATED BY JAMMING / NOISE
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Transmit Form */}
      <form onSubmit={handleSend} className="transmit-form">
        <select
          className="form-select"
          value={toRole}
          onChange={(e) => setToRole(e.target.value)}
        >
          <option value="HQ_COMMANDER">HQ C4I</option>
          <option value="LAND_COMMANDER">Land Corps</option>
          <option value="AIR_CONTROLLER">Air TACDE</option>
          <option value="MARITIME_OFFICER">Naval Fleet</option>
          <option value="CYBER_EW_SPECIALIST">Cyber / EW</option>
        </select>
        <input
          type="text"
          className="form-input"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Transmit order / sitrep..."
        />
        <button type="submit" disabled={isSending || !content.trim()} className="btn btn--primary">
          <Send size={11} />
          TRANSMIT
        </button>
      </form>
    </div>
  );
};
