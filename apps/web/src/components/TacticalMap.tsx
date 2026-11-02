import React, { useRef, useEffect, useState } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { ZoomIn, ZoomOut, RotateCcw, Eye } from 'lucide-react';

export const TacticalMap: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { tacticalState, currentRole } = useSimulation();

  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan]   = useState({ x: 0, y: 0 });
  const [selectedTrack, setSelectedTrack] = useState<any | null>(null);
  const [sweepAngle, setSweepAngle] = useState(0);

  const isWhiteCell = currentRole === 'WHITE_CELL_DIRECTOR';

  // Radar sweep animation
  useEffect(() => {
    let animId: number;
    const animate = () => {
      setSweepAngle((prev) => (prev + 0.018) % (Math.PI * 2));
      animId = requestAnimationFrame(animate);
    };
    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, []);

  // Fit canvas to container
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ro = new ResizeObserver(() => {
      canvas.width  = container.clientWidth;
      canvas.height = container.clientHeight;
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  // Main render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2 + pan.x;
    const cy = H / 2 + pan.y;

    // --- Background ---
    ctx.fillStyle = '#040b14';
    ctx.fillRect(0, 0, W, H);

    // Subtle vignette
    const vign = ctx.createRadialGradient(cx, cy, H * 0.3, cx, cy, H * 0.9);
    vign.addColorStop(0, 'rgba(0,0,0,0)');
    vign.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vign;
    ctx.fillRect(0, 0, W, H);

    // --- Grid ---
    const gridSize = 50 * zoom;
    ctx.strokeStyle = 'rgba(30,49,82,0.35)';
    ctx.lineWidth = 0.5;
    for (let x = pan.x % gridSize; x < W; x += gridSize) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = pan.y % gridSize; y < H; y += gridSize) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // --- Range rings ---
    const rings = [100, 200, 300, 420];
    rings.forEach((r) => {
      const radius = r * zoom;
      const grad = ctx.createRadialGradient(cx, cy, radius - 1, cx, cy, radius + 1);
      grad.addColorStop(0, 'rgba(6,182,212,0.18)');
      grad.addColorStop(1, 'rgba(6,182,212,0)');
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(6,182,212,0.15)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = 'rgba(6,182,212,0.5)';
      ctx.font = '9px "JetBrains Mono"';
      ctx.fillText(`${(r / 10).toFixed(0)} KM`, cx + radius + 4, cy - 3);
    });

    // --- Radar sweep (wedge) ---
    const sweepR = 425 * zoom;
    ctx.save();
    {
      // Fallback: simple wedge
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, sweepR, sweepAngle, sweepAngle + 0.12);
      ctx.closePath();
      const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, sweepR);
      rg.addColorStop(0, 'rgba(16,185,129,0.35)');
      rg.addColorStop(0.7, 'rgba(16,185,129,0.12)');
      rg.addColorStop(1, 'rgba(16,185,129,0)');
      ctx.fillStyle = rg;
      ctx.fill();
    }
    ctx.restore();

    // Sweep line
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAngle) * sweepR, cy + Math.sin(sweepAngle) * sweepR);
    ctx.strokeStyle = 'rgba(52,211,153,0.7)';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = '#34d399';
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.restore();

    // Center dot
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6,182,212,0.8)';
    ctx.shadowColor = '#06b6d4';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Map coords helper
    const toCanvas = (coord: { x: number; y: number }) => ({
      x: cx + (coord.x - 30) * 14 * zoom,
      y: cy + (coord.y - 20) * 14 * zoom,
    });

    // ── White Cell Ground Truth ──
    if (isWhiteCell && tacticalState?.groundTruth) {
      const entities = tacticalState.groundTruth.entities || [];

      // EW jamming domes
      entities.filter((e: any) => e.type === 'EW_TEAM' || e.type === 'EW_ASSET').forEach((e: any) => {
        const pt = toCanvas(e.position);
        const jr = 65 * zoom;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, jr, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(239,68,68,0.08)';
        ctx.fill();
        ctx.setLineDash([5,4]);
        ctx.strokeStyle = 'rgba(239,68,68,0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(239,68,68,0.7)';
        ctx.font = '9px "JetBrains Mono"';
        ctx.fillText('⚡ EW JAM SECTOR', pt.x - 44, pt.y - jr - 5);
        ctx.restore();
      });

      entities.forEach((entity: any) => {
        const pt = toCanvas(entity.position);
        const isHostile  = entity.side === 'RED';
        const isFriendly = entity.side === 'BLUE';

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.shadowBlur = 10;

        if (isHostile) {
          ctx.shadowColor = '#ef4444';
          ctx.strokeStyle = '#ef4444';
          ctx.fillStyle = 'rgba(239,68,68,0.28)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -10); ctx.lineTo(10, 0); ctx.lineTo(0, 10); ctx.lineTo(-10, 0);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        } else if (isFriendly) {
          ctx.shadowColor = '#38bdf8';
          ctx.strokeStyle = '#38bdf8';
          ctx.fillStyle = 'rgba(56,189,248,0.22)';
          ctx.lineWidth = 2;
          ctx.strokeRect(-9, -9, 18, 18);
          ctx.fillRect(-9, -9, 18, 18);
        } else {
          ctx.shadowColor = '#10b981';
          ctx.strokeStyle = '#10b981';
          ctx.fillStyle = 'rgba(16,185,129,0.25)';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }

        ctx.shadowBlur = 0;
        const nameColor = isHostile ? '#fca5a5' : isFriendly ? '#bae6fd' : '#a7f3d0';
        ctx.fillStyle = nameColor;
        ctx.font = 'bold 10px "Chakra Petch"';
        ctx.fillText(entity.displayName || entity.id, 14, 3);
        ctx.font = '8px "JetBrains Mono"';
        ctx.fillStyle = 'rgba(148,163,184,0.8)';
        ctx.fillText(`${entity.type}`, 14, 13);
        ctx.restore();
      });

    } else {
      // ── Belief State Tracks ──
      const tracks = tacticalState?.beliefTracks || [];

      tracks.forEach((track: any) => {
        const pt = toCanvas(track.positionEstimate);
        const isHostile = track.identityEstimate?.toUpperCase().includes('RED') ||
                          track.identityEstimate?.toUpperCase().includes('HOSTILE');
        const age     = (tacticalState?.tick ?? 0) - track.lastUpdateTick;
        const opacity = Math.max(0.2, 1.0 - age * 0.07);
        const errR    = Math.max(14, (track.positionUncertaintyRadius || 1.5) * 6 * zoom);

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.globalAlpha = opacity;

        // Uncertainty circle
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = isHostile ? 'rgba(239,68,68,0.35)' : 'rgba(56,189,248,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(0, 0, errR, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);

        ctx.shadowBlur = 8;
        if (isHostile) {
          ctx.shadowColor = '#ef4444';
          ctx.strokeStyle = '#ef4444';
          ctx.fillStyle = 'rgba(239,68,68,0.28)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -9); ctx.lineTo(9, 0); ctx.lineTo(0, 9); ctx.lineTo(-9, 0);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        } else {
          ctx.shadowColor = '#38bdf8';
          ctx.strokeStyle = '#38bdf8';
          ctx.fillStyle = 'rgba(56,189,248,0.22)';
          ctx.lineWidth = 2;
          ctx.strokeRect(-8, -8, 16, 16);
          ctx.fillRect(-8, -8, 16, 16);
        }
        ctx.shadowBlur = 0;

        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 10px "Chakra Petch"';
        ctx.fillText(track.identityEstimate || track.entityIdGuess || track.id, 13, 3);

        ctx.font = '8px "JetBrains Mono"';
        ctx.fillStyle = track.isStale ? '#f59e0b' : 'rgba(100,116,139,0.9)';
        ctx.fillText(
          `${track.isSpoofed ? '[SPOOF] ' : ''}${(track.confidence * 100).toFixed(0)}% ${track.isStale ? '(STALE)' : ''}`,
          13, 13,
        );

        ctx.restore();
      });
    }

    // --- Compass rose ---
    ctx.save();
    const cx2 = 22, cy2 = 22, cr = 18;
    ctx.strokeStyle = 'rgba(6,182,212,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx2, cy2, cr, 0, Math.PI * 2); ctx.stroke();

    ctx.fillStyle = 'rgba(7,12,20,0.7)';
    ctx.beginPath(); ctx.arc(cx2, cy2, cr, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(cx2, cy2 - cr + 3); ctx.lineTo(cx2, cy2 + cr - 3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx2 - cr + 3, cy2); ctx.lineTo(cx2 + cr - 3, cy2); ctx.stroke();

    ctx.fillStyle = 'rgba(6,182,212,0.9)';
    ctx.font = 'bold 10px "Chakra Petch"';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx2, cy2 - 7);
    ctx.fillStyle = 'rgba(148,163,184,0.6)';
    ctx.font = '7px "Chakra Petch"';
    ctx.fillText('S', cx2, cy2 + 12);
    ctx.fillText('E', cx2 + 9, cy2 + 3);
    ctx.fillText('W', cx2 - 9, cy2 + 3);
    ctx.textAlign = 'left';
    ctx.restore();

  }, [tacticalState, isWhiteCell, zoom, pan, sweepAngle]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const cx = canvas.width / 2 + pan.x;
    const cy = canvas.height / 2 + pan.y;

    if (isWhiteCell && tacticalState?.groundTruth) {
      const found = tacticalState.groundTruth.entities.find((ent: any) => {
        const ex = cx + (ent.position.x - 30) * 14 * zoom;
        const ey = cy + (ent.position.y - 20) * 14 * zoom;
        return Math.hypot(clickX - ex, clickY - ey) < 20;
      });
      setSelectedTrack(found || null);
    } else {
      const tracks = tacticalState?.beliefTracks || [];
      const found = tracks.find((tr: any) => {
        const tx = cx + (tr.positionEstimate.x - 30) * 14 * zoom;
        const ty = cy + (tr.positionEstimate.y - 20) * 14 * zoom;
        return Math.hypot(clickX - tx, clickY - ty) < 20;
      });
      setSelectedTrack(found || null);
    }
  };

  return (
    <div ref={containerRef} className="map-shell">
      {/* Top-left overlay: mode label */}
      <div className="map-overlay-top-left">
        <Eye size={13} color="var(--cyan)" />
        <span>{isWhiteCell ? 'GROUND TRUTH TELEMETRY (DIRECTOR)' : 'LOCAL PERCEPTION RADAR (BELIEF STATE)'}</span>
        <div className="map-divider" />
        <span className="map-track-count">
          TRACKS: {isWhiteCell
            ? (tacticalState?.groundTruth?.entities.length ?? 0)
            : (tacticalState?.beliefTracks?.length ?? 0)
          }
        </span>
      </div>

      {/* Top-right overlay: zoom controls */}
      <div className="map-overlay-top-right">
        <button
          className="btn btn--icon"
          onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}
          title="Zoom In"
        ><ZoomIn size={14} /></button>
        <button
          className="btn btn--icon"
          onClick={() => setZoom((z) => Math.max(0.4, z - 0.15))}
          title="Zoom Out"
        ><ZoomOut size={14} /></button>
        <button
          className="btn btn--icon"
          onClick={() => { setZoom(1.0); setPan({ x: 0, y: 0 }); }}
          title="Reset View"
        ><RotateCcw size={14} /></button>
      </div>

      {/* The canvas */}
      <canvas
        ref={canvasRef}
        className="map-canvas"
        onClick={handleCanvasClick}
      />

      {/* Track popup */}
      {selectedTrack && (
        <div className="track-popup">
          <div className="track-popup-hdr">
            <span className="track-popup-name">
              {selectedTrack.displayName || selectedTrack.identityEstimate || selectedTrack.id}
            </span>
            <button className="track-popup-close" onClick={() => setSelectedTrack(null)}>✕</button>
          </div>
          <div className="track-popup-row">
            <span className="track-popup-key">TYPE:</span>
            <span className="track-popup-val">{selectedTrack.type || 'CONTACT'}</span>
          </div>
          <div className="track-popup-row">
            <span className="track-popup-key">SIDE:</span>
            <span className={`track-popup-val ${
              (selectedTrack.side === 'RED' || selectedTrack.identityEstimate?.includes('RED'))
                ? 'track-popup-val--hostile' : 'track-popup-val--friendly'
            }`}>
              {selectedTrack.side || selectedTrack.identityEstimate || 'UNKNOWN'}
            </span>
          </div>
          <div className="track-popup-row">
            <span className="track-popup-key">COORDINATES:</span>
            <span className="track-popup-val">
              X:{(selectedTrack.position?.x ?? selectedTrack.positionEstimate?.x)?.toFixed(1)}&nbsp;
              Y:{(selectedTrack.position?.y ?? selectedTrack.positionEstimate?.y)?.toFixed(1)}
            </span>
          </div>
          {selectedTrack.confidence !== undefined && (
            <div className="track-popup-row">
              <span className="track-popup-key">CONFIDENCE:</span>
              <span className="track-popup-val track-popup-val--cyan">
                {(selectedTrack.confidence * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {selectedTrack.isStale && (
            <div style={{ marginTop:4, fontSize:9, fontFamily:'var(--font-mono)', color:'var(--amber-bright)', fontWeight:700 }}>
              ⚠ STALE TRACK — DATA MAY BE UNRELIABLE
            </div>
          )}
        </div>
      )}
    </div>
  );
};
