import React, { useState, useEffect } from 'react';
import { useSimulation } from '../context/SimulationContext.js';
import { useLocale } from '../context/LocaleContext.js';
import { Shield, Lock, LogIn, X, AlertCircle, Languages } from 'lucide-react';

const LAB_ACCOUNTS_HINT = [
  { username: 'director', label: 'Col. V. Ramanathan (White Cell Director)' },
  { username: 'hq_cmd', label: 'Brig. S. Sengupta (Joint Force HQ)' },
  { username: 'land_cmd', label: 'Lt. Col. A. Rathore (Land Strike Corps)' },
  { username: 'air_ctrl', label: 'Wg. Cdr. K. Nambiar (Air TACDE)' },
  { username: 'maritime_cmd', label: 'Cdr. P. Bhardwaj (Western Fleet)' },
  { username: 'cyber_ew', label: 'Maj. D. Mukherjee (Cyber & EW)' },
  { username: 'observer', label: 'Col. R. Kaushik (Evaluator Observer)' },
  { username: 'admin', label: 'Lt. Gen. H. S. Rawat (System Admin)' },
];

export const LoginModal: React.FC = () => {
  const { authToken, currentUser, isLoginModalOpen, closeLoginModal, loginWithCredentials } = useSimulation();
  const { locale, setLocale, t } = useLocale();
  const showDevQuickSelect = !(import.meta as any).env?.PROD;

  const [username, setUsername] = useState<string>(currentUser?.username || (showDevQuickSelect ? 'director' : ''));
  const [password, setPassword] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const isMandatoryGate = !authToken;

  useEffect(() => {
    if (isMandatoryGate || !isLoginModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLoginModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMandatoryGate, isLoginModalOpen, closeLoginModal]);

  if (!isMandatoryGate && !isLoginModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(t('login.missingCredsError'));
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      await loginWithCredentials(username.trim(), password);
      setPassword('');
      closeLoginModal();
    } catch (err: any) {
      setError(err?.message || t('login.authRejectedError'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9500,
        background: 'rgba(2, 6, 15, 0.92)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="panel"
        style={{
          width: '100%',
          maxWidth: 480,
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-cyan)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.85)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            background: 'rgba(6, 182, 212, 0.08)',
            borderBottom: '1px solid var(--border)',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Shield size={18} color="var(--green-bright)" aria-hidden="true" />
            <div>
              <h1 id="login-modal-title" style={{ fontFamily: 'var(--font-tactical)', fontSize: 15, fontWeight: 700, color: 'var(--text-bright)', margin: 0 }}>
                {t('login.title')}
              </h1>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                {t('login.subtitle')}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => void setLocale(locale === 'en' ? 'hi' : 'en')}
              className="btn btn--tactical"
              aria-label={t('a11y.languageLabel')}
              style={{ fontSize: 10, padding: '4px 8px' }}
            >
              <Languages size={11} aria-hidden="true" /> {locale === 'en' ? 'EN / हिंदी' : 'हिंदी / EN'}
            </button>

            {!isMandatoryGate && (
              <button type="button" onClick={closeLoginModal} className="btn btn--icon" aria-label={t('common.close')}>
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 12px',
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.55)',
                borderRadius: 4,
                color: 'var(--red-bright)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
              }}
            >
              <AlertCircle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {showDevQuickSelect && (
            <div>
              <label
                htmlFor="login-quickselect"
                style={{
                  display: 'block',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  marginBottom: 6,
                  letterSpacing: '0.08em',
                }}
              >
                {t('login.quickSelectLabel')}
              </label>
              <select
                id="login-quickselect"
                className="form-select"
                value={LAB_ACCOUNTS_HINT.some((a) => a.username === username) ? username : ''}
                onChange={(e) => {
                  if (e.target.value) setUsername(e.target.value);
                }}
                style={{ width: '100%' }}
              >
                <option value="" disabled>
                  {t('login.quickSelectPlaceholder')}
                </option>
                {LAB_ACCOUNTS_HINT.map((acc) => (
                  <option key={acc.username} value={acc.username}>
                    {acc.label} [{acc.username}]
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="login-username"
              style={{
                display: 'block',
                fontFamily: 'var(--font-mono)',
                fontSize: 10,
                color: 'var(--text-muted)',
                marginBottom: 6,
                letterSpacing: '0.08em',
              }}
            >
              {t('login.usernameLabel')}
            </label>
            <input
              id="login-username"
              type="text"
              className="input"
              required
              aria-required="true"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t('login.usernamePlaceholder')}
              autoComplete="username"
              style={{ width: '100%' }}
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              style={{
                display: 'block',
                fontFamily: 'var(--font-mono)',
                fontSize: 10,
                color: 'var(--text-muted)',
                marginBottom: 6,
                letterSpacing: '0.08em',
              }}
            >
              {t('login.passwordLabel')}
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="login-password"
                type="password"
                className="input"
                required
                aria-required="true"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('login.passwordPlaceholder')}
                autoComplete="current-password"
                style={{ width: '100%', paddingLeft: 32 }}
              />
              <Lock
                size={13}
                color="var(--text-muted)"
                aria-hidden="true"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
            </div>
          </div>

          <div
            style={{
              padding: '8px 10px',
              background: 'rgba(15, 23, 42, 0.75)',
              border: '1px solid var(--border)',
              borderRadius: 4,
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              color: 'var(--text-muted)',
            }}
          >
            <div>{t('login.securityNote')}</div>
            {showDevQuickSelect && (
              <div style={{ marginTop: 3, color: 'var(--cyan-bright)' }}>{t('login.defaultPassHint')}</div>
            )}
          </div>

          <button
            id="btn-authenticate"
            type="submit"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            className="btn btn--execute"
            style={{ width: '100%', justifyContent: 'center', padding: '10px 14px', fontSize: 12 }}
          >
            <LogIn size={14} aria-hidden="true" />
            {isSubmitting ? t('login.authenticating') : t('login.signInBtn')}
          </button>
        </form>
      </div>
    </div>
  );
};
