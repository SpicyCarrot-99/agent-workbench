import React from 'react';
import type { RoleAvatar } from '@workbench/shared';

interface Props {
  avatar: RoleAvatar;
  themeColor?: string;
  size?: number;
}

const CHARACTER_MAP: Record<string, { body: string; accent: string; accessory: 'glasses' | 'beret' | 'beanie' | 'monocle' | 'sprout' | 'ears' | 'leaf' | 'none' }> = {
  pm: { body: '#8E94A0', accent: '#6B7280', accessory: 'none' },
  editor: { body: '#5B4BDB', accent: '#4338CA', accessory: 'glasses' },
  frontend: { body: '#E64980', accent: '#BE185D', accessory: 'beret' },
  backend: { body: '#4C6EF5', accent: '#3B5BDB', accessory: 'beanie' },
  reviewer: { body: '#2EAD6D', accent: '#15803D', accessory: 'monocle' },
  idea: { body: '#F59E0B', accent: '#D97706', accessory: 'sprout' },
  writer: { body: '#9353D3', accent: '#7E22CE', accessory: 'ears' },
  researcher: { body: '#0EA5E9', accent: '#0369A1', accessory: 'leaf' },
  checker: { body: '#787D87', accent: '#52525B', accessory: 'ears' },
  architect: { body: '#2563EB', accent: '#1D4ED8', accessory: 'glasses' },
  qa: { body: '#10B981', accent: '#047857', accessory: 'none' },
  ops: { body: '#F43F5E', accent: '#BE123C', accessory: 'beanie' }
};

export const RoleAvatarSvg: React.FC<Props> = ({ avatar, size = 40 }) => {
  const cfg = CHARACTER_MAP[avatar.value] || CHARACTER_MAP.pm;
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-xl select-none"
      style={{ width: size, height: size, backgroundColor: avatar.bgColor || '#EEF0F4' }}
    >
      <svg viewBox="0 0 64 64" width={size * 0.85} height={size * 0.85}>
        {cfg.accessory === 'ears' && (
          <>
            <ellipse cx="22" cy="14" rx="5" ry="10" fill={cfg.body} />
            <ellipse cx="42" cy="14" rx="5" ry="10" fill={cfg.body} />
          </>
        )}
        {cfg.accessory === 'sprout' && (
          <path d="M32 14 C32 8, 38 6, 40 10 C38 14, 32 14, 32 14 Z" fill="#FBBF24" />
        )}
        {cfg.accessory === 'leaf' && (
          <path d="M32 16 L32 8 M32 10 C36 6, 42 8, 39 12 C36 14, 32 12, 32 10 Z" stroke="#10B981" strokeWidth="2.5" fill="#34D399" />
        )}
        {/* Cute rounded pill body */}
        <rect x="16" y="16" width="32" height="40" rx="16" fill={cfg.body} />
        <ellipse cx="26" cy="24" rx="6" ry="3" fill="white" opacity="0.22" />
        {cfg.accessory === 'beret' && (
          <ellipse cx="32" cy="17" rx="15" ry="5" fill="#1F2937" />
        )}
        {cfg.accessory === 'beanie' && (
          <path d="M16 24 C16 14, 48 14, 48 24 Z" fill={cfg.accent} />
        )}
        {/* Eyes */}
        <circle cx="26" cy="34" r="2.4" fill="#18181B" />
        <circle cx="38" cy="34" r="2.4" fill="#18181B" />
        <circle cx="25.2" cy="33.2" r="0.8" fill="white" />
        <circle cx="37.2" cy="33.2" r="0.8" fill="white" />
        {/* Blush */}
        <ellipse cx="21" cy="38" rx="2.5" ry="1.4" fill="#FDA4AF" opacity="0.65" />
        <ellipse cx="43" cy="38" rx="2.5" ry="1.4" fill="#FDA4AF" opacity="0.65" />
        {/* Glasses / Monocle */}
        {cfg.accessory === 'glasses' && (
          <g stroke="#FDE047" strokeWidth="1.6" fill="none">
            <circle cx="26" cy="34" r="5" />
            <circle cx="38" cy="34" r="5" />
            <line x1="31" y1="34" x2="33" y2="34" />
          </g>
        )}
        {cfg.accessory === 'monocle' && (
          <circle cx="38" cy="34" r="5.5" stroke="#FDE047" strokeWidth="1.8" fill="none" />
        )}
        {/* Smile */}
        <path d="M29 40 Q32 42.5 35 40" stroke="#18181B" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      </svg>
    </div>
  );
};
