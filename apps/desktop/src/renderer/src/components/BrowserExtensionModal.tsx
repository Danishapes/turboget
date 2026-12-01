import React, { useState, useEffect } from 'react';
import {
  X,
  Puzzle,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Copy,
  ExternalLink,
  ShieldCheck,
  Zap,
  Globe,
  Radio,
} from 'lucide-react';

interface BrowserExtensionModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const BrowserExtensionModal: React.FC<BrowserExtensionModalProps> = ({ isOpen, onClose }) => {
  const [extInfo, setExtInfo] = useState<{
    extensionPath: string;
    nativeHostInstalled: boolean;
    wsPort: number;
  } | null>(null);

  const [registering, setRegistering] = useState(false);
  const [registerStatus, setRegisterStatus] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [selectedBrowser, setSelectedBrowser] = useState<'chrome' | 'edge' | 'brave' | 'opera'>('chrome');
  const platform: string = (window as any).turboGetAPI?.platform ?? 'win32';
  const osName = platform === 'linux' ? 'Linux' : platform === 'darwin' ? 'macOS' : 'Windows';

  useEffect(() => {
    if (isOpen) {
      loadExtensionInfo();
    }
  }, [isOpen]);

  const loadExtensionInfo = async () => {
    try {
      if ((window as any).turboGetAPI?.getExtensionInfo) {
        const info = await (window as any).turboGetAPI.getExtensionInfo();
        setExtInfo(info);
      }
    } catch (e) {
      console.error('Error loading extension info:', e);
    }
  };

  const handleRegisterHost = async () => {
    setRegistering(true);
    setRegisterStatus(null);
    try {
      if ((window as any).turboGetAPI?.registerNativeHost) {
        const res = await (window as any).turboGetAPI.registerNativeHost();
        if (res.success) {
          setRegisterStatus(
            platform === 'win32'
              ? 'Host Nativo registrado correctamente en el Registro de Windows.'
              : `Host Nativo registrado correctamente en ${osName}.`
          );
          await loadExtensionInfo();
        } else {
          setRegisterStatus(`Error al registrar: ${res.error || 'Desconocido'}`);
        }
      }
    } catch (e: any) {
      setRegisterStatus(`Error: ${e.message}`);
    } finally {
      setRegistering(false);
    }
  };

  const handleOpenFolder = async () => {
    try {
      if ((window as any).turboGetAPI?.openExtensionFolder) {
        await (window as any).turboGetAPI.openExtensionFolder();
      }
    } catch (e) {
      console.error('Error opening folder:', e);
    }
  };

  const handleCopy = (text: string, label: string) => {
    if ((window as any).turboGetAPI?.copyToClipboard) {
      (window as any).turboGetAPI.copyToClipboard(text);
    } else {
      navigator.clipboard.writeText(text);
    }
    setCopiedUrl(label);
    setTimeout(() => setCopiedUrl(null), 2500);
  };

  if (!isOpen) return null;

  const browserConfigs = {
    chrome: {
      name: 'Google Chrome',
      url: 'chrome://extensions',
      icon: '🌐',
    },
    edge: {
      name: 'Microsoft Edge',
      url: 'edge://extensions',
      icon: '🌊',
    },
    brave: {
      name: 'Brave Browser',
      url: 'brave://extensions',
      icon: '🦁',
    },
    opera: {
      name: 'Opera',
      url: 'opera://extensions',
      icon: '🔴',
    },
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 680, width: '92%', maxHeight: '90vh', overflowY: 'auto' }}
      >
        {/* Modal Header */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '18px 24px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'linear-gradient(180deg, rgba(59, 130, 246, 0.08) 0%, transparent 100%)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'linear-gradient(135deg, #3b82f6, #06b6d4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              boxShadow: '0 0 15px rgba(59, 130, 246, 0.4)',
            }}>
              <Puzzle size={20} />
            </div>
            <div>
              <h2 className="font-heading" style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>
                Extensión para Navegadores Web
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Integración con Chrome, Edge, Brave y Opera
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              padding: 4,
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Status Badges Row */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {/* WebSocket status */}
            <div style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Radio size={18} style={{ color: '#10b981' }} />
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>PUENTE LOCAL</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-main)' }}>
                    {extInfo?.wsPort ? `Puerto ${extInfo.wsPort}` : 'No disponible (se usa el host nativo)'}
                  </div>
                </div>
              </div>
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#10b981',
                background: 'rgba(16, 185, 129, 0.15)',
                padding: '3px 8px',
                borderRadius: 20,
              }}>
                Activo
              </span>
            </div>

            {/* Native Messaging Host status */}
            <div style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <ShieldCheck size={18} style={{ color: extInfo?.nativeHostInstalled ? '#10b981' : '#f59e0b' }} />
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>HOST NATIVO {osName.toUpperCase()}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-main)' }}>
                    {extInfo?.nativeHostInstalled ? `Registrado en ${osName}` : 'Pendiente de Registro'}
                  </div>
                </div>
              </div>
              <span style={{
                fontSize: 11,
                fontWeight: 700,
                color: extInfo?.nativeHostInstalled ? '#10b981' : '#f59e0b',
                background: extInfo?.nativeHostInstalled ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                padding: '3px 8px',
                borderRadius: 20,
              }}>
                {extInfo?.nativeHostInstalled ? 'OK' : 'Pendiente'}
              </span>
            </div>
          </div>

          {/* Quick Action: Register Host Button */}
          {(!extInfo?.nativeHostInstalled || registerStatus) && (
            <div style={{
              background: 'rgba(59, 130, 246, 0.08)',
              border: '1px solid rgba(59, 130, 246, 0.25)',
              borderRadius: 10,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-main)' }}>
                  Registro de Host Nativo en el Sistema
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Permite a los navegadores enviar descargas directamente a TurboGet mediante la API de Mensajería Nativa.
                </div>
                {registerStatus && (
                  <div style={{ fontSize: 12, color: '#10b981', marginTop: 4, fontWeight: 600 }}>
                    {registerStatus}
                  </div>
                )}
              </div>
              <button
                className="btn btn-primary"
                onClick={handleRegisterHost}
                disabled={registering}
                style={{ padding: '8px 16px', whiteSpace: 'nowrap' }}
              >
                <Zap size={14} />
                <span>{registering ? 'Registrando...' : `Registrar Host en ${osName}`}</span>
              </button>
            </div>
          )}

          {/* Primary Action: Open Unpacked Extension Folder */}
          <div style={{
            background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.12) 0%, rgba(6, 182, 212, 0.12) 100%)',
            border: '1px solid rgba(59, 130, 246, 0.35)',
            borderRadius: 12,
            padding: '18px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <FolderOpen size={18} style={{ color: 'var(--accent)' }} />
                <span>Carpeta de la Extensión Lista para Instalar</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Ubicación: <code style={{ fontSize: 11, background: 'rgba(0,0,0,0.3)', padding: '2px 6px', borderRadius: 4 }}>
                  {extInfo?.extensionPath || 'Cargando...'}
                </code>
              </div>
            </div>
            <button
              className="btn btn-primary"
              onClick={handleOpenFolder}
              style={{
                padding: '10px 18px',
                fontSize: 13,
                fontWeight: 700,
                boxShadow: '0 0 15px rgba(59, 130, 246, 0.4)',
                whiteSpace: 'nowrap',
              }}
            >
              <FolderOpen size={16} />
              <span>Abrir Carpeta</span>
            </button>
          </div>

          {/* Browser Selection Tabs */}
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 8 }}>
              SELECCIONA TU NAVEGADOR WEB:
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {(Object.keys(browserConfigs) as Array<keyof typeof browserConfigs>).map((key) => {
                const b = browserConfigs[key];
                const isSelected = selectedBrowser === key;
                return (
                  <button
                    key={key}
                    onClick={() => setSelectedBrowser(key)}
                    style={{
                      background: isSelected ? 'var(--accent)' : 'var(--bg-card)',
                      color: isSelected ? '#fff' : 'var(--text-muted)',
                      border: isSelected ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
                      borderRadius: 8,
                      padding: '10px 8px',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      fontWeight: 600,
                      fontSize: 12,
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <span style={{ fontSize: 18 }}>{b.icon}</span>
                    <span>{b.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step-by-Step Installation Instructions */}
          <div style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 12,
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-main)', letterSpacing: 0.3 }}>
              PASOS PARA INSTALAR EN {browserConfigs[selectedBrowser].name.toUpperCase()}:
            </div>

            {/* Step 1 */}
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                background: 'var(--accent)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 12,
                flexShrink: 0,
              }}>
                1
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, color: 'var(--text-main)' }}>
                  Abre tu navegador y pega esta dirección en la barra de búsqueda:
                </div>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: 6,
                  background: 'var(--bg-primary)',
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                }}>
                  <code style={{ fontSize: 12, color: 'var(--accent)', flex: 1, fontWeight: 600 }}>
                    {browserConfigs[selectedBrowser].url}
                  </code>
                  <button
                    onClick={() => handleCopy(browserConfigs[selectedBrowser].url, 'url')}
                    className="btn btn-secondary"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    title="Copiar dirección"
                  >
                    <Copy size={12} />
                    <span>{copiedUrl === 'url' ? '¡Copiado!' : 'Copiar'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Step 2 */}
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                background: 'var(--accent)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 12,
                flexShrink: 0,
              }}>
                2
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, color: 'var(--text-main)' }}>
                  Activa la casilla <strong>"Modo de desarrollador"</strong> (Developer mode) en la esquina superior derecha de la página.
                </div>
              </div>
            </div>

            {/* Step 3 */}
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                background: 'var(--accent)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 12,
                flexShrink: 0,
              }}>
                3
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, color: 'var(--text-main)' }}>
                  Haz clic en el botón <strong>"Cargar descomprimida"</strong> (Load unpacked) y selecciona la carpeta de la extensión de TurboGet.
                </div>
              </div>
            </div>
          </div>

          {/* Benefits summary footer */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 16px',
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.2)',
            borderRadius: 8,
          }}>
            <CheckCircle2 size={18} style={{ color: '#10b981', flexShrink: 0 }} />
            <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.4 }}>
              Una vez cargada la extensión, TurboGet capturará automáticamente todas tus descargas, videos de YouTube y enlaces desde el menú con clic derecho.
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div style={{
          padding: '14px 24px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          justifyContent: 'flex-end',
          background: 'var(--bg-secondary)',
        }}>
          <button className="btn btn-secondary" onClick={onClose} style={{ padding: '8px 20px' }}>
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
