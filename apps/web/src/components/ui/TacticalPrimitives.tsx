import React from 'react';

export type BadgeTone = 'live' | 'ok' | 'info' | 'warn' | 'critical' | 'neutral';

export const StatusBadge: React.FC<{
  tone?: BadgeTone;
  children: React.ReactNode;
  title?: string;
  className?: string;
}> = ({ tone = 'neutral', children, title, className = '' }) => (
  <span className={`c2-badge c2-badge--${tone} ${className}`.trim()} title={title}>
    {children}
  </span>
);

export const MetricTile: React.FC<{
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  tone?: 'neutral' | 'info' | 'ok' | 'warn' | 'critical';
}> = ({ label, value, sublabel, tone = 'neutral' }) => (
  <div className={`c2-metric-tile c2-metric-tile--${tone}`}>
    <div className="c2-metric-label">{label}</div>
    <div className="c2-metric-value">{value}</div>
    {sublabel && <div className="c2-metric-sub">{sublabel}</div>}
  </div>
);

export const SectionHeader: React.FC<{
  icon?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ icon, title, badge, actions }) => (
  <div className="c2-section-hdr">
    <div className="c2-section-hdr-left">
      {icon}
      <span>{title}</span>
      {badge}
    </div>
    {actions && <div className="c2-section-hdr-actions">{actions}</div>}
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="c2-empty-state" role="status">
    {icon && <div className="c2-empty-icon" aria-hidden="true">{icon}</div>}
    <div className="c2-empty-title">{title}</div>
    {description && <div className="c2-empty-desc">{description}</div>}
    {action && <div style={{ marginTop: 8 }}>{action}</div>}
  </div>
);
