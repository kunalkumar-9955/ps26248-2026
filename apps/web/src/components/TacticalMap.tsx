import React, { useRef, useEffect, useState, useMemo } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { useAnnouncer } from '../context/AnnouncerContext.js';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Eye,
  Table2,
  Radio,
  Crosshair,
  Maximize2,
  Minimize2,
  Layers,
  Tag,
  Compass,
} from 'lucide-react';
import { EmptyState, StatusBadge } from './ui/TacticalPrimitives.js';

export type MapViewMode = 'SPLIT' | 'CANVAS' | 'TABLE';

export interface TacticalMapProps {
  defaultViewMode?: MapViewMode;
}

export const TacticalMap: React.FC<TacticalMapProps> = ({ defaultViewMode = 'SPLIT' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origPanX: number; origPanY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
    moved: false,
  });

  const { tacticalState, currentRole, setSelectedMapTargetId, selectedMapTargetId } = useSimulation();
  const { prefersReducedMotion, t, formatNum } = useLocale();
  const { announce } = useAnnouncer();

  const [viewMode, setViewMode] = useState<MapViewMode>(defaultViewMode);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedTrack, setSelectedTrack] = useState<any | null>(null);
  const [sweepAngle, setSweepAngle] = useState(0);

  // Layer & Force Filters
  const [showTerrain, setShowTerrain] = useState(true);
  const [showCommLinks, setShowCommLinks] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [showFriendly, setShowFriendly] = useState(true);
  const [showHostile, setShowHostile] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  const isWhiteCell = currentRole === 'WHITE_CELL_DIRECTOR';
  const isObserver = currentRole === 'OBSERVER';

  // Sync Escape key to exit fullscreen map
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  // Subtle radar scan sweep (disabled cleanly under reduced-motion preference)
  useEffect(() => {
    if (prefersReducedMotion || viewMode === 'TABLE') return;
    let animId: number;
    const animate = () => {
      setSweepAngle((prev) => (prev + 0.012) % (Math.PI * 2));
      animId = requestAnimationFrame(animate);
    };
    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, [prefersReducedMotion, viewMode]);

  // Fit canvas to container dynamically
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas || viewMode === 'TABLE') return;
    canvas.width = container.clientWidth || 720;
    canvas.height = container.clientHeight || 420;
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (container && canvas) {
          canvas.width = Math.max(240, container.clientWidth);
          canvas.height = Math.max(220, container.clientHeight);
        }
      });
      ro.observe(container);
      return () => ro.disconnect();
    }
  }, [viewMode, isFullscreen]);

  const rawEntities: any[] = isWhiteCell
    ? tacticalState?.groundTruth?.entities || []
    : tacticalState?.beliefTracks || [];

  const liveLinks: any[] = tacticalState?.commLinks || [];

  const filteredEntities = useMemo(() => {
    return rawEntities.filter((item: any) => {
      const isHostile =
        item.side === 'RED' ||
        item.identityEstimate?.toUpperCase?.().includes('RED') ||
        item.identityEstimate?.toUpperCase?.().includes('HOSTILE');
      const isFriendly = item.side === 'BLUE' || item.identityEstimate?.toUpperCase?.().includes('BLUE');
      if (isHostile && !showHostile) return false;
      if (isFriendly && !showFriendly) return false;
      return true;
    });
  }, [rawEntities, showFriendly, showHostile]);

  // Keep selectedTrack synchronized when global target changes from Bottom Unit Table
  useEffect(() => {
    if (!selectedMapTargetId) return;
    const match = rawEntities.find((e: any) => (e.entityIdGuess || e.id) === selectedMapTargetId || e.id === selectedMapTargetId);
    if (match) setSelectedTrack(match);
  }, [selectedMapTargetId, rawEntities]);

  // Canvas Render
  useEffect(() => {
    if (viewMode === 'TABLE') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2 + pan.x;
    const cy = H / 2 + pan.y;

    ctx.fillStyle = '#040a13';
    ctx.fillRect(0, 0, W, H);

    const toCanvas = (coord: { x: number; y: number }) => ({
      x: cx + (coord.x - 30) * 14 * zoom,
      y: cy + (coord.y - 20) * 14 * zoom,
    });

    // Terrain grid & coordinate sectors
    if (showTerrain) {
      const gridSize = 56 * zoom;
      ctx.strokeStyle = 'rgba(31, 51, 84, 0.42)';
      ctx.lineWidth = 0.75;
      for (let x = ((pan.x % gridSize) + gridSize) % gridSize; x < W; x += gridSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = ((pan.y % gridSize) + gridSize) % gridSize; y < H; y += gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // Sector coordinate scale ticks along left & bottom margins
      ctx.fillStyle = 'rgba(131, 151, 179, 0.72)';
      ctx.font = '10px Consolas, monospace';
      for (let gx = 0; gx <= 60; gx += 10) {
        const px = toCanvas({ x: gx, y: 20 }).x;
        if (px > 30 && px < W - 30) {
          ctx.fillText(`${gx}`, px - 6, H - 6);
        }
      }
      for (let gy = 0; gy <= 40; gy += 10) {
        const py = toCanvas({ x: 30, y: gy }).y;
        if (py > 45 && py < H - 25) {
          ctx.fillText(`${gy}`, 6, py + 3);
        }
      }
    }

    // Distance rings
    const rings = [100, 200, 300, 420];
    rings.forEach((r) => {
      const radius = r * zoom;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(8, 145, 178, 0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(34, 211, 238, 0.55)';
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(`${(r / 10).toFixed(0)} KM`, cx + radius + 5, cy - 3);
    });

    // Subtle radar bearing vector
    const sweepR = 425 * zoom;
    const activeAngle = prefersReducedMotion ? 0.65 : sweepAngle;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(activeAngle) * sweepR, cy + Math.sin(activeAngle) * sweepR);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    // Comm Links Overlay (connect nodes when Ground Truth commNodes present or approximate entity positions)
    if (showCommLinks && liveLinks.length > 0) {
      const commNodes: any[] = tacticalState?.groundTruth?.commNodes || [];
      const nodePosById = new Map<string, { x: number; y: number }>();
      for (const n of commNodes) {
        if (n.position) nodePosById.set(n.id, n.position);
      }
      // Fallback map role / entity positions from visible entities
      for (const e of rawEntities) {
        const pos = e.position || e.positionEstimate;
        if (pos && e.commNodeId && !nodePosById.has(e.commNodeId)) {
          nodePosById.set(e.commNodeId, pos);
        }
      }

      liveLinks.forEach((lnk: any, idx: number) => {
        const pFrom = nodePosById.get(lnk.fromNodeId || lnk.sourceNodeId);
        const pTo = nodePosById.get(lnk.toNodeId || lnk.targetNodeId);
        if (!pFrom || !pTo) return;
        const c1 = toCanvas(pFrom);
        const c2 = toCanvas(pTo);
        const isDown = lnk.status === 'DOWN' || lnk.status === 'JAMMED';
        const isDeg = lnk.status === 'DEGRADED';

        ctx.save();
        ctx.beginPath();
        if (isDown || isDeg) ctx.setLineDash([5, 4]);
        ctx.strokeStyle = isDown ? 'rgba(248, 113, 113, 0.55)' : isDeg ? 'rgba(251, 191, 36, 0.55)' : 'rgba(52, 211, 153, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.moveTo(c1.x, c1.y + (idx % 2) * 3);
        ctx.lineTo(c2.x, c2.y + (idx % 2) * 3);
        ctx.stroke();
        ctx.restore();
      });
    }

    // Track Label Anti-Overlap Placement Registry
    const placedLabels: Array<{ x: number; y: number }> = [];
    const pickLabelOffset = (px: number, py: number) => {
      let yOffset = 3;
      let attempts = 0;
      while (
        attempts < 4 &&
        placedLabels.some((lbl) => Math.abs(lbl.x - (px + 14)) < 95 && Math.abs(lbl.y - (py + yOffset)) < 22)
      ) {
        yOffset = yOffset > 0 ? -(yOffset + 18) : -yOffset + 18;
        attempts++;
      }
      placedLabels.push({ x: px + 14, y: py + yOffset });
      return yOffset;
    };

    if (isWhiteCell && tacticalState?.groundTruth) {
      // EW jamming envelopes
      filteredEntities
        .filter((e: any) => e.type === 'EW_TEAM' || e.type === 'EW_ASSET')
        .forEach((e: any) => {
          const pt = toCanvas(e.position);
          const jr = 65 * zoom;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, jr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(220, 38, 38, 0.08)';
          ctx.fill();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#fca5a5';
          ctx.font = '10px Consolas, monospace';
          ctx.fillText('[EW JAM]', pt.x - 26, pt.y - jr - 5);
          ctx.restore();
        });

      filteredEntities.forEach((entity: any) => {
        const pt = toCanvas(entity.position);
        const isHostile = entity.side === 'RED';
        const isFriendly = entity.side === 'BLUE';
        const isSelected = selectedMapTargetId === entity.id || selectedTrack?.id === entity.id;

        if (showRoutes && entity.targetPosition) {
          const tpt = toCanvas(entity.targetPosition);
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = isHostile ? 'rgba(248, 113, 113, 0.5)' : 'rgba(56, 189, 248, 0.5)';
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(tpt.x, tpt.y);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.translate(pt.x, pt.y);
        if (isSelected) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.strokeRect(-14, -14, 28, 28);
        }

        if (isHostile) {
          ctx.strokeStyle = '#f87171';
          ctx.fillStyle = 'rgba(220, 38, 38, 0.32)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -10);
          ctx.lineTo(10, 0);
          ctx.lineTo(0, 10);
          ctx.lineTo(-10, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (isFriendly) {
          ctx.strokeStyle = '#38bdf8';
          ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
          ctx.lineWidth = 2;
          ctx.strokeRect(-9, -9, 18, 18);
          ctx.fillRect(-9, -9, 18, 18);
        } else {
          ctx.strokeStyle = '#34d399';
          ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (showLabels) {
          const lblY = pickLabelOffset(pt.x, pt.y);
          ctx.fillStyle = isHostile ? '#fecaca' : isFriendly ? '#e0f2fe' : '#d1fae5';
          ctx.font = 'bold 11px Segoe UI, sans-serif';
          ctx.fillText(`${isHostile ? '[R]' : isFriendly ? '[B]' : '[N]'} ${entity.displayName || entity.id}`, 14, lblY);
          ctx.font = '10px Consolas, monospace';
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(`${entity.type}`, 14, lblY + 12);
        }
        ctx.restore();
      });
    } else {
      filteredEntities.forEach((track: any) => {
        const pt = toCanvas(track.positionEstimate);
        const isHostile =
          track.identityEstimate?.toUpperCase().includes('RED') ||
          track.identityEstimate?.toUpperCase().includes('HOSTILE');
        const age = (tacticalState?.tick ?? 0) - track.lastUpdateTick;
        const opacity = Math.max(0.4, 1.0 - age * 0.05);
        const errR = Math.max(14, (track.positionUncertaintyRadius || 1.5) * 6 * zoom);
        const isSelected = selectedMapTargetId === track.id || selectedMapTargetId === track.entityIdGuess || selectedTrack?.id === track.id;

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.globalAlpha = opacity;

        if (isSelected) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.strokeRect(-14, -14, 28, 28);
        }

        if (showRoutes) {
          ctx.setLineDash([2, 4]);
          ctx.strokeStyle = isHostile ? 'rgba(248, 113, 113, 0.45)' : 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(0, 0, errR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (isHostile) {
          ctx.strokeStyle = '#f87171';
          ctx.fillStyle = 'rgba(220, 38, 38, 0.32)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -9);
          ctx.lineTo(9, 0);
          ctx.lineTo(0, 9);
          ctx.lineTo(-9, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.strokeStyle = '#38bdf8';
          ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
          ctx.lineWidth = 2;
          ctx.strokeRect(-8, -8, 16, 16);
          ctx.fillRect(-8, -8, 16, 16);
        }

        if (showLabels) {
          const lblY = pickLabelOffset(pt.x, pt.y);
          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 11px Segoe UI, sans-serif';
          ctx.fillText(track.identityEstimate || track.entityIdGuess || track.id, 14, lblY);
          ctx.font = '10px Consolas, monospace';
          ctx.fillStyle = track.isStale ? '#fbbf24' : '#cbd5e1';
          ctx.fillText(
            `${track.isSpoofed ? '[SPOOF] ' : ''}${(track.confidence * 100).toFixed(0)}%${track.isStale ? ' (STALE)' : ''}`,
            14,
            lblY + 12
          );
        }
        ctx.restore();
      });
    }
  }, [
    tacticalState,
    isWhiteCell,
    zoom,
    pan,
    sweepAngle,
    prefersReducedMotion,
    viewMode,
    selectedMapTargetId,
    selectedTrack,
    showTerrain,
    showCommLinks,
    showRoutes,
    showLabels,
    filteredEntities,
    liveLinks,
    rawEntities,
  ]);

  const handleSelectEntity = (item: any, setAsOrderTarget = false) => {
    setSelectedTrack(item);
    const entityKey = item.entityIdGuess || item.id;
    if (setAsOrderTarget && !isObserver) {
      setSelectedMapTargetId(entityKey);
    }
    const name = item.displayName || item.identityEstimate || item.id;
    const coords = item.position || item.positionEstimate;
    announce(`${name} (${coords?.x?.toFixed?.(1) ?? '?'}, ${coords?.y?.toFixed?.(1) ?? '?'})`, 'polite', 'SIM');
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 4) {
      dragRef.current.moved = true;
      setPan({ x: dragRef.current.origPanX + dx, y: dragRef.current.origPanY + dy });
    }
  };

  const handleCanvasMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const cx = canvas.width / 2 + pan.x;
    const cy = canvas.height / 2 + pan.y;

    const found = filteredEntities.find((item: any) => {
      const pos = item.position || item.positionEstimate;
      if (!pos) return false;
      const ex = cx + (pos.x - 30) * 14 * zoom;
      const ey = cy + (pos.y - 20) * 14 * zoom;
      return Math.hypot(clickX - ex, clickY - ey) < 22;
    });
    if (found) handleSelectEntity(found, false);
    else setSelectedTrack(null);
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setZoom((z) => {
      const next = e.deltaY < 0 ? z + 0.12 : z - 0.12;
      return Math.max(0.45, Math.min(2.6, Number(next.toFixed(2))));
    });
  };

  const selAgeTicks =
    selectedTrack && selectedTrack.lastUpdateTick !== undefined
      ? Math.max(0, (tacticalState?.tick ?? 0) - selectedTrack.lastUpdateTick)
      : null;

  return (
    <div className={`${viewMode === 'SPLIT' ? 'map-split-layout' : 'h-full flex flex-col'}${isFullscreen ? ' map-fullscreen-shell' : ''}`}>
      {/* Primary Tactical Map Stage */}
      {viewMode !== 'TABLE' && (
        <div className="map-shell" style={{ flex: 1 }}>
          {/* Dedicated Non-Overlapping Map Control Strip */}
          <div className="map-top-bar">
            <div className="map-overlay-top-left">
              <Eye size={13} color="var(--cyan-bright)" aria-hidden="true" />
              <span>{isWhiteCell ? t('map.directorMode') : t('map.traineeMode')}</span>
              <div className="map-divider" aria-hidden="true" />
              <span className="map-track-count">
                {t('map.tracksCount')}: {filteredEntities.length}
              </span>
            </div>

            <div className="map-toolbar map-overlay-top-right">
              <div role="group" aria-label="Map view mode" style={{ display: 'flex', gap: 3, marginRight: 4 }}>
                {(['CANVAS', 'SPLIT', 'TABLE'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className="btn"
                    aria-pressed={viewMode === m}
                    style={{
                      fontSize: 10,
                      padding: '3px 8px',
                      borderColor: viewMode === m ? 'var(--cyan-bright)' : 'var(--border)',
                      color: viewMode === m ? 'var(--cyan-bright)' : 'var(--text-primary)',
                    }}
                  >
                    {m === 'SPLIT' ? t('map.viewModeSplit') : m === 'CANVAS' ? t('map.viewModeCanvas') : t('map.viewModeTable')}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn--icon" onClick={() => setZoom((z) => Math.min(2.6, z + 0.18))} title={t('map.zoomIn')} aria-label={t('map.zoomIn')}>
                <ZoomIn size={14} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn--icon" onClick={() => setZoom((z) => Math.max(0.45, z - 0.18))} title={t('map.zoomOut')} aria-label={t('map.zoomOut')}>
                <ZoomOut size={14} aria-hidden="true" />
              </button>
              <button
                id="btn-map-reset"
                type="button"
                className="btn btn--icon"
                onClick={() => {
                  setZoom(0.95);
                  setPan({ x: 0, y: 0 });
                }}
                title={t('map.resetView')}
                aria-label={t('map.resetView')}
              >
                <RotateCcw size={14} aria-hidden="true" />
              </button>
              <button
                id="btn-map-fullscreen"
                type="button"
                className="btn btn--icon"
                onClick={() => setIsFullscreen((f) => !f)}
                title={isFullscreen ? 'Exit Fullscreen Map' : 'Fullscreen Tactical Map'}
                aria-label={isFullscreen ? 'Exit Fullscreen Map' : 'Fullscreen Tactical Map'}
                aria-pressed={isFullscreen}
              >
                {isFullscreen ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <div ref={containerRef} className="map-stage">

          <canvas
            ref={canvasRef}
            className="map-canvas"
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
            onMouseLeave={() => {
              dragRef.current.active = false;
            }}
            onWheel={handleWheelZoom}
            role="img"
            aria-label={`${isWhiteCell ? t('map.directorMode') : t('map.traineeMode')} — ${filteredEntities.length} ${t('map.tracksCount')}`}
          />

          {/* Calm Empty State when session hasn't generated tracks yet */}
          {filteredEntities.length === 0 && (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
              <EmptyState
                icon={<Compass size={26} />}
                title="Awaiting Tactical Picture"
                description="Start or step the exercise session, or adjust Friendly/Hostile visibility filters in the map toolbar."
              />
            </div>
          )}

          {/* Bottom-Right Compact Layer & Force Filter Bar */}
          <div className="map-layer-bar" role="group" aria-label="Tactical Map Layers">
            <Layers size={12} color="var(--cyan-bright)" aria-hidden="true" />
            {[
              { id: 'terrain', label: 'Grid', active: showTerrain, toggle: () => setShowTerrain((v) => !v) },
              { id: 'links', label: 'Links', active: showCommLinks, toggle: () => setShowCommLinks((v) => !v) },
              { id: 'routes', label: 'Uncertainty/Routes', active: showRoutes, toggle: () => setShowRoutes((v) => !v) },
              { id: 'friendly', label: '■ Friendly', active: showFriendly, toggle: () => setShowFriendly((v) => !v) },
              { id: 'hostile', label: '◆ Hostile', active: showHostile, toggle: () => setShowHostile((v) => !v) },
              { id: 'labels', label: 'Labels', active: showLabels, toggle: () => setShowLabels((v) => !v), icon: <Tag size={10} /> },
            ].map((lyr) => (
              <button
                key={lyr.id}
                type="button"
                aria-pressed={lyr.active}
                onClick={lyr.toggle}
                className="btn"
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  background: lyr.active ? 'rgba(8, 145, 178, 0.2)' : 'transparent',
                  borderColor: lyr.active ? 'var(--cyan)' : 'var(--border)',
                  color: lyr.active ? 'var(--cyan-bright)' : 'var(--text-dim)',
                }}
              >
                {lyr.icon}
                {lyr.label}
              </button>
            ))}
          </div>

          {/* Rich Selected Unit Details Card */}
          {selectedTrack && (
            <div className="track-popup" role="region" aria-label={t('map.trackDetailsTitle')}>
              <div className="track-popup-hdr">
                <span className="track-popup-name">
                  {selectedTrack.displayName || selectedTrack.identityEstimate || selectedTrack.id}
                </span>
                <button type="button" className="track-popup-close" onClick={() => setSelectedTrack(null)} aria-label={t('common.close')}>
                  ✕
                </button>
              </div>
              <div className="track-popup-row">
                <span className="track-popup-key">{t('map.colUnit')}:</span>
                <span className="track-popup-val">{selectedTrack.type || 'TRACK CONTACT'}</span>
              </div>
              <div className="track-popup-row">
                <span className="track-popup-key">{t('map.colCoords')}:</span>
                <span className="track-popup-val">
                  X:{formatNum(selectedTrack.position?.x ?? selectedTrack.positionEstimate?.x, 1)} Y:
                  {formatNum(selectedTrack.position?.y ?? selectedTrack.positionEstimate?.y, 1)}
                </span>
              </div>
              {selectedTrack.confidence !== undefined && (
                <div className="track-popup-row">
                  <span className="track-popup-key">{t('map.colConfidence')}:</span>
                  <span className="track-popup-val track-popup-val--cyan">{formatNum(selectedTrack.confidence * 100, 0)}%</span>
                </div>
              )}
              {selAgeTicks !== null && (
                <div className="track-popup-row">
                  <span className="track-popup-key">Info Age:</span>
                  <span className="track-popup-val">{selAgeTicks} tick(s)</span>
                </div>
              )}
              <div className="track-popup-row">
                <span className="track-popup-key">{t('map.colStatus')}:</span>
                <span className="track-popup-val">
                  <StatusBadge tone={selectedTrack.isSpoofed || selectedTrack.isStale ? 'warn' : 'ok'}>
                    {selectedTrack.isSpoofed ? t('map.spoofFlag') : selectedTrack.isStale ? t('map.staleFlag') : t('map.activeFlag')}
                  </StatusBadge>
                </span>
              </div>
              {!isObserver && (
                <button
                  type="button"
                  onClick={() => handleSelectEntity(selectedTrack, true)}
                  className="btn btn--tactical"
                  style={{ width: '100%', marginTop: 8, justifyContent: 'center', fontSize: 11 }}
                >
                  <Crosshair size={12} aria-hidden="true" /> {t('map.targetBtn')}
                </button>
              )}
            </div>
          )}
          </div>
        </div>
      )}

      {/* Standalone / Split-View Live Accessible Table (Maintains synced live accessibility & SSR assertions) */}
      {viewMode !== 'CANVAS' && (
        <div className="map-accessible-panel" style={viewMode === 'TABLE' ? { flex: 1, borderTop: 'none' } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-tactical)', fontSize: 12, color: 'var(--cyan-bright)', fontWeight: 700 }}>
              <Table2 size={14} aria-hidden="true" />
              <span>
                {t('map.accessibleSummaryHeading')} ({filteredEntities.length})
              </span>
            </div>

            {viewMode === 'TABLE' && (
              <div role="group" aria-label="Map view mode" style={{ display: 'flex', gap: 4 }}>
                <button type="button" onClick={() => setViewMode('SPLIT')} className="btn" style={{ fontSize: 10, padding: '3px 8px' }}>
                  {t('map.viewModeSplit')}
                </button>
                <button type="button" onClick={() => setViewMode('CANVAS')} className="btn" style={{ fontSize: 10, padding: '3px 8px' }}>
                  {t('map.viewModeCanvas')}
                </button>
              </div>
            )}
          </div>

          <div className="a11y-table-wrap">
            <table className="a11y-table" aria-label={t('map.accessibleSummaryHeading')}>
              <thead>
                <tr>
                  <th scope="col">{t('map.colSymbol')}</th>
                  <th scope="col">{t('map.colUnit')}</th>
                  <th scope="col">{t('map.colSide')}</th>
                  <th scope="col">{t('map.colCoords')}</th>
                  <th scope="col">{t('map.colConfidence')}</th>
                  <th scope="col">{t('map.colStatus')}</th>
                  <th scope="col">{t('map.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEntities.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 14 }}>
                      {t('common.noData')}
                    </td>
                  </tr>
                ) : (
                  filteredEntities.map((item: any) => {
                    const pos = item.position || item.positionEstimate || { x: 0, y: 0 };
                    const isHostile =
                      item.side === 'RED' ||
                      item.identityEstimate?.toUpperCase?.().includes('RED') ||
                      item.identityEstimate?.toUpperCase?.().includes('HOSTILE');
                    const isFriendly = item.side === 'BLUE' || item.identityEstimate?.toUpperCase?.().includes('BLUE');
                    const symbol = isHostile ? '◆ RED' : isFriendly ? '■ BLUE' : '● NTL';
                    const sideLabel = isHostile
                      ? t('map.sideHostile')
                      : isFriendly
                      ? t('map.sideFriendly')
                      : t('map.sideNeutral');
                    const statusLabel = item.isSpoofed
                      ? `⚠ ${t('map.spoofFlag')}`
                      : item.isStale
                      ? `⚠ ${t('map.staleFlag')}`
                      : `✓ ${t('map.activeFlag')}`;
                    const confStr =
                      item.confidence !== undefined
                        ? `${formatNum(item.confidence * 100, 0)}%`
                        : item.strength !== undefined
                        ? `${formatNum(item.strength, 0)}% STR`
                        : '100%';
                    const name = item.displayName || item.identityEstimate || item.id;
                    const rowSelected = selectedTrack?.id === item.id || selectedMapTargetId === (item.entityIdGuess || item.id);

                    return (
                      <tr
                        key={item.id}
                        tabIndex={0}
                        data-selected={rowSelected}
                        onClick={() => handleSelectEntity(item, false)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectEntity(item, !isObserver);
                          }
                        }}
                      >
                        <td style={{ color: isHostile ? 'var(--red-bright)' : isFriendly ? 'var(--cyan-bright)' : 'var(--green-bright)', fontWeight: 700 }}>
                          {symbol}
                        </td>
                        <td style={{ color: 'var(--text-bright)', fontWeight: 600 }}>{name}</td>
                        <td>{sideLabel}</td>
                        <td>
                          ({formatNum(pos.x, 1)}, {formatNum(pos.y, 1)})
                        </td>
                        <td>{confStr}</td>
                        <td style={{ color: item.isStale || item.isSpoofed ? 'var(--amber-bright)' : 'var(--green-bright)' }}>
                          {statusLabel}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ fontSize: 10, padding: '2px 7px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectEntity(item, false);
                              }}
                            >
                              {t('map.inspectBtn')}
                            </button>
                            {!isObserver && (
                              <button
                                type="button"
                                className="btn btn--tactical"
                                style={{ fontSize: 10, padding: '2px 7px' }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectEntity(item, true);
                                }}
                              >
                                {t('map.targetBtn')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {liveLinks.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} aria-label={t('map.accessibleCommsHeading')}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', fontWeight: 700 }}>
                <Radio size={11} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t('map.accessibleCommsHeading')}:
              </span>
              {liveLinks.map((l: any) => {
                const statusTag =
                  l.status === 'DOWN' || l.status === 'JAMMED'
                    ? `✕ ${t('a11y.statusDown')}`
                    : l.status === 'DEGRADED' || l.status === 'UNKNOWN'
                    ? `⚠ ${t('a11y.statusDegraded')}`
                    : `✓ ${t('a11y.statusUp')}`;
                const col =
                  l.status === 'DOWN' || l.status === 'JAMMED'
                    ? 'var(--red-bright)'
                    : l.status === 'DEGRADED' || l.status === 'UNKNOWN'
                    ? 'var(--amber-bright)'
                    : 'var(--green-bright)';
                return (
                  <span
                    key={l.id}
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      padding: '2px 8px',
                      border: '1px solid var(--border)',
                      borderRadius: 3,
                      color: col,
                      background: 'var(--bg-primary)',
                    }}
                  >
                    {l.medium || l.paceTier}: {statusTag}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
