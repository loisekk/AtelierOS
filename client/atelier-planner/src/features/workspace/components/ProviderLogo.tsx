import React, { useState } from 'react';
import antigravityIcon from '../../../assets/logos/antigravity-icon.svg';
import codexIcon from '../../../assets/logos/codex-icon.svg';
import { resolveProviderLogoKind } from '../providerLogoModel';

interface ProviderLogoProps {
  providerKey?: string | null;
  size?: number;
  className?: string;
  fallbackIconClass?: string;
  fallbackColor?: string;
}

/**
 * Renders verified local brand SVG icons for Google Antigravity and OpenAI Codex
 * with preserved aspect ratio, clear padding, zero runtime hotlinking, and neutral fallback.
 */
export const ProviderLogo: React.FC<ProviderLogoProps> = ({
  providerKey,
  size = 14,
  className = '',
  fallbackIconClass = 'fa-microchip',
  fallbackColor = '#d4622b',
}) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const kind = resolveProviderLogoKind(providerKey);
  const src = kind === 'antigravity' ? antigravityIcon : kind === 'codex' ? codexIcon : null;
  const label = kind === 'antigravity' ? 'Google Antigravity' : kind === 'codex' ? 'OpenAI Codex' : '';

  if (src && failedSrc !== src) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          padding: kind === 'codex' ? '0px' : '0.5px',
        }}
        title={label}
        data-testid={`provider-logo-${kind}`}
      >
        <img
          src={src}
          alt={label}
          width={size}
          height={size}
          draggable={false}
          onError={() => setFailedSrc(src)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            borderRadius: kind === 'codex' ? '3px' : undefined,
          }}
        />
      </span>
    );
  }

  return (
    <i
      className={`fa-solid ${fallbackIconClass} shrink-0 ${className}`}
      style={{ fontSize: `${Math.max(10, Math.round(size * 0.82))}px`, color: fallbackColor }}
      aria-hidden="true"
    />
  );
};
