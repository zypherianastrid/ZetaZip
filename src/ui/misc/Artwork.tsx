import React from 'react';

export interface ArtworkProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

/** Crisp lavender folder + zip tag illustration matching Design-Baru Create screen */
export function CreateDropArtwork({ size = 104, className, style }: ArtworkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 112 96"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {/* Soft accents */}
      <circle cx="24" cy="22" r="2.2" fill="#C4BDF6" />
      <circle cx="92" cy="18" r="2" fill="#C4BDF6" />
      <path d="M18 38l2-4 2 4 4 2-4 2-2 4-2-4-4-2 4-2Z" fill="#D4CFFA" />
      <path d="M88 30l1.5-3 1.5 3 3 1.5-3 1.5-1.5 3-1.5-3-3-1.5 3-1.5Z" fill="#CFC9F8" />
      {/* Folder back */}
      <path
        d="M16 32c0-4.4 3.6-8 8-8h18l7 8h33c4.4 0 8 3.6 8 8v34c0 4.4-3.6 8-8 8H24c-4.4 0-8-3.6-8-8V32Z"
        fill="#DBD5FC"
        stroke="#6355E8"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Stacked papers */}
      <rect
        x="34"
        y="12"
        width="32"
        height="40"
        rx="4"
        transform="rotate(-8 34 12)"
        fill="#FFFFFF"
        stroke="#7A6EEA"
        strokeWidth="2"
      />
      <rect
        x="42"
        y="14"
        width="34"
        height="42"
        rx="4"
        transform="rotate(6 42 14)"
        fill="#FFFFFF"
        stroke="#6355E8"
        strokeWidth="2"
      />
      <line x1="48" y1="26" x2="68" y2="28" stroke="#C4BDF6" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="47" y1="33" x2="67" y2="35" stroke="#C4BDF6" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="46" y1="40" x2="60" y2="41.5" stroke="#DBD5FC" strokeWidth="2.2" strokeLinecap="round" />
      {/* Folder front */}
      <path
        d="M21 44c1.2-3.6 4.6-6 8.4-6H86c4.2 0 7.2 4 6 8l-7.2 26c-1 3.6-4.3 6-8 6H22c-4.4 0-7.7-4.1-6.7-8.4L21 44Z"
        fill="#EAE6FE"
        stroke="#6355E8"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Small zip badge on bottom right */}
      <rect x="68" y="47" width="28" height="36" rx="5" fill="#FFFFFF" stroke="#6355E8" strokeWidth="2.2" />
      <path d="M82 47v16" stroke="#6355E8" strokeWidth="2" strokeDasharray="3 2.5" />
      <rect x="78.5" y="59" width="7" height="5" rx="1.5" fill="#6355E8" />
      <text
        x="82"
        y="76"
        textAnchor="middle"
        fill="#4F40D1"
        fontSize="11"
        fontWeight="700"
        fontFamily="var(--font-sans)"
      >
        zip
      </text>
    </svg>
  );
}

/** Crisp lavender folder + zipper + unzip upward arrow illustration matching Design-Baru Extract screen */
export function ExtractDropArtwork({ size = 104, className, style }: ArtworkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 112 96"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {/* Sparkles */}
      <path d="M22 28l1.6-3.2L25.2 28l3.2 1.6-3.2 1.6-1.6 3.2-1.6-3.2L18.8 29.6 22 28Z" fill="#CFC9F8" />
      <path d="M84 22l1.8-3.5L87.6 22l3.5 1.8-3.5 1.8-1.8 3.5-1.8-3.5L80.5 23.8 84 22Z" fill="#C4BDF6" />
      <circle cx="94" cy="36" r="2.2" fill="#D4CFFA" />
      {/* Upward extract arrow */}
      <path
        d="M56 38V11m0 0L45 22m11-11 11 11"
        stroke="#6355E8"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Folder back */}
      <path
        d="M22 36c0-4.4 3.6-8 8-8h13l6 7h31c4.4 0 8 3.6 8 8v29c0 4.4-3.6 8-8 8H30c-4.4 0-8-3.6-8-8V36Z"
        fill="#DBD5FC"
        stroke="#6355E8"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Inner sheet */}
      <rect x="33" y="40" width="44" height="30" rx="4" fill="#FFFFFF" stroke="#897DF0" strokeWidth="1.8" />
      {/* Open front flap with zipper */}
      <path
        d="M27 50c1.1-3.6 4.4-6 8.2-6h48c4.4 0 7.5 4.2 6.2 8.4l-6.4 20.5c-1.1 3.6-4.5 6.1-8.3 6.1H29.4c-4.5 0-7.7-4.3-6.4-8.6L27 50Z"
        fill="#EAE6FE"
        stroke="#6355E8"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Zipper teeth */}
      <path d="M58 44v24" stroke="#6355E8" strokeWidth="2.4" strokeDasharray="3.5 3" />
      <rect x="53.5" y="64" width="9" height="12" rx="3" fill="#FFFFFF" stroke="#6355E8" strokeWidth="2.2" />
      <circle cx="58" cy="70" r="1.8" fill="#6355E8" />
    </svg>
  );
}

/** Layered rounded 3D-style violet ZIP icon tile matching Design-Baru Mini Window */
export function MiniZipBadge({ size = 48, className, style }: ArtworkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <defs>
        <linearGradient id="zzMiniZipBg" x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8B7CF6" />
          <stop offset="1" stopColor="#5B4CE0" />
        </linearGradient>
      </defs>
      <path
        d="M6 15a5 5 0 0 1 5-5h9.5l3.5 4H37a5 5 0 0 1 5 5v19a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5V15Z"
        fill="url(#zzMiniZipBg)"
      />
      <rect x="6" y="16" width="36" height="4" fill="rgba(255,255,255,0.18)" />
      <rect x="21" y="10" width="6" height="16" rx="1" fill="rgba(255,255,255,0.3)" />
      <path d="M24 11v13" stroke="#FFFFFF" strokeWidth="2" strokeDasharray="2 2" />
      <rect x="20.5" y="25" width="7" height="9" rx="2" fill="#FFFFFF" />
      <rect x="22.5" y="29" width="3" height="3" rx="0.8" fill="#6355E8" />
    </svg>
  );
}

/** Compact archive + green check badge matching Design-Baru Batch Extract header */
export function BatchDoneBadge({ size = 44, done = true }: { size?: number; done?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <rect x="6" y="5" width="26" height="32" rx="5" fill="#F1F5F9" stroke="#64748B" strokeWidth="1.8" />
      <path d="M19 5v14" stroke="#64748B" strokeWidth="1.8" strokeDasharray="2.5 2" />
      <rect x="16" y="19" width="6" height="7" rx="1.5" fill="#FFFFFF" stroke="#64748B" strokeWidth="1.6" />
      <circle
        cx="31"
        cy="31"
        r="9"
        fill={done ? '#14B8A6' : 'var(--accent)'}
        stroke="#FFFFFF"
        strokeWidth="2.5"
      />
      {done ? (
        <path
          d="m27.2 31.1 2.4 2.4 5-5"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M31 27.5v7m0 0-2.6-2.6M31 34.5l2.6-2.6"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/** Compact archive + status badge matching Design-Baru Quick/Batch Compress header */
export function CompressDoneBadge({
  size = 44,
  state = 'running',
}: {
  size?: number;
  state?: 'running' | 'done' | 'error';
}) {
  const badgeColor =
    state === 'done'
      ? '#14B8A6'
      : state === 'error'
        ? '#DC2626'
        : 'var(--accent)';
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
      <rect
        x="6"
        y="5"
        width="26"
        height="32"
        rx="5"
        fill="var(--zz-acc-bg)"
        stroke="var(--accent)"
        strokeWidth="1.8"
      />
      <path d="M19 5v14" stroke="var(--accent)" strokeWidth="1.8" strokeDasharray="2.5 2" />
      <rect
        x="16"
        y="19"
        width="6"
        height="7"
        rx="1.5"
        fill="var(--zz-card-bg)"
        stroke="var(--accent)"
        strokeWidth="1.6"
      />
      <circle cx="31" cy="31" r="9" fill={badgeColor} stroke="var(--zz-card-bg)" strokeWidth="2.5" />
      {state === 'done' ? (
        <path
          d="m27.2 31.1 2.4 2.4 5-5"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : state === 'error' ? (
        <path
          d="m28.2 28.2 5.6 5.6m0-5.6-5.6 5.6"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M31 34.5v-7m0 0-2.6 2.6M31 27.5l2.6 2.6"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/** Rounded white tile displaying the default ZetaZip app icon */
export function ZetaAppIconTile({ size = 96 }: { size?: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.24),
        backgroundColor: '#FFFFFF',
        border: '1px solid var(--zz-preview-border)',
        boxShadow: '0 8px 20px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.04)',
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        flex: 'none',
      }}
    >
      <img
        src="/zetazip-icon.svg"
        alt="ZetaZip"
        width={Math.round(size * 0.78)}
        height={Math.round(size * 0.78)}
        style={{ display: 'block', borderRadius: Math.round(size * 0.16) }}
      />
    </div>
  );
}

/** Crisp lavender empty-queue illustration matching Create & Extract artwork */
export function QueueEmptyArtwork({ size = 108, className, style }: ArtworkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 112 96"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <circle cx="20" cy="22" r="2.2" fill="var(--zz-dropzone-border)" />
      <circle cx="94" cy="20" r="2" fill="var(--zz-dropzone-border)" />
      <path d="M90 36l1.5-3 1.5 3 3 1.5-3 1.5-1.5 3-1.5-3-3-1.5 3-1.5Z" fill="var(--zz-dropzone-border)" />
      {/* Back card */}
      <rect x="26" y="18" width="60" height="22" rx="6" fill="var(--zz-dropzone-bg)" stroke="var(--accent)" strokeWidth="2.2" />
      <circle cx="38" cy="29" r="3.5" fill="var(--accent)" />
      <rect x="48" y="26.5" width="28" height="5" rx="2.5" fill="var(--zz-dropzone-border)" />
      {/* Middle card */}
      <rect x="22" y="38" width="68" height="22" rx="6" fill="#FFFFFF" stroke="var(--accent)" strokeWidth="2.2" />
      <circle cx="35" cy="49" r="3.5" fill="var(--accent)" opacity="0.7" />
      <rect x="45" y="46.5" width="34" height="5" rx="2.5" fill="var(--zz-dropzone-border)" />
      {/* Front card with check */}
      <rect x="18" y="58" width="76" height="22" rx="6" fill="var(--zz-acc-bg)" stroke="var(--accent)" strokeWidth="2.2" />
      <rect x="30" y="66.5" width="40" height="5" rx="2.5" fill="var(--accent)" opacity="0.5" />
      <circle cx="80" cy="69" r="6.5" fill="#14B8A6" />
      <path d="m77 69 2 2 4-4" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Crisp lavender empty-history illustration matching Create & Extract artwork */
export function HistoryEmptyArtwork({ size = 108, className, style }: ArtworkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 112 96"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <circle cx="22" cy="24" r="2.2" fill="var(--zz-dropzone-border)" />
      <path d="M88 22l1.6-3.2L91.2 22l3.2 1.6-3.2 1.6-1.6 3.2-1.6-3.2L84.8 23.6 88 22Z" fill="var(--zz-dropzone-border)" />
      <circle cx="92" cy="68" r="2" fill="var(--zz-dropzone-border)" />
      {/* Document back */}
      <rect x="28" y="14" width="46" height="60" rx="7" fill="var(--zz-dropzone-bg)" stroke="var(--accent)" strokeWidth="2.2" />
      <line x1="38" y1="28" x2="62" y2="28" stroke="var(--zz-dropzone-border)" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="38" y1="37" x2="58" y2="37" stroke="var(--zz-dropzone-border)" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="38" y1="46" x2="50" y2="46" stroke="var(--zz-dropzone-border)" strokeWidth="2.5" strokeLinecap="round" />
      {/* History clock overlay */}
      <circle cx="68" cy="56" r="20" fill="#FFFFFF" stroke="var(--accent)" strokeWidth="2.4" />
      <circle cx="68" cy="56" r="15" fill="var(--zz-acc-bg)" />
      <path d="M68 47v9.5l6.5 3.5" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Colored file-type icon matching Design-Baru Browse & Mini archive tables */
export function FileTypeIcon({ name, isDir, size = 16 }: { name: string; isDir?: boolean; size?: number }) {
  if (isDir) {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <path
          d="M2 5.2A2.2 2.2 0 0 1 4.2 3h3.4l1.8 2h6.4A2.2 2.2 0 0 1 18 7.2v7.6a2.2 2.2 0 0 1-2.2 2.2H4.2A2.2 2.2 0 0 1 2 14.8V5.2Z"
          fill="#FBBF24"
        />
        <path
          d="M2 7.5h16v7.3a2.2 2.2 0 0 1-2.2 2.2H4.2A2.2 2.2 0 0 1 2 14.8V7.5Z"
          fill="#F59E0B"
        />
      </svg>
    );
  }
  const lower = name.toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop()! : '';

  if (ext === 'pdf') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="3" y="2" width="14" height="16" rx="2.5" fill="#EF4444" />
        <path d="M6.5 11.5c1.5-2.5 5-3.5 7-1" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M6.5 14h5" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
      </svg>
    );
  }
  if (ext === 'json') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="3" y="2" width="14" height="16" rx="2.5" fill="#F59E0B" />
        <text x="10" y="13.4" textAnchor="middle" fill="#FFFFFF" fontSize="9.5" fontWeight="700" fontFamily="var(--font-mono)">
          {'{}'}
        </text>
      </svg>
    );
  }
  if (ext === 'txt' || ext === 'md' || ext === 'nfo') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="3" y="2" width="14" height="16" rx="2.5" fill="#3B82F6" />
        <line x1="6.5" y1="7" x2="13.5" y2="7" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
        <line x1="6.5" y1="10" x2="13.5" y2="10" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
        <line x1="6.5" y1="13" x2="11" y2="13" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (ext === 'bin' || ext === 'exe' || ext === 'dll') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="3" y="2" width="14" height="16" rx="2.5" fill="#64748B" />
        <circle cx="10" cy="10" r="3" stroke="#FFFFFF" strokeWidth="1.5" />
        <path d="M10 5.5v1.4M10 13.1v1.4M5.5 10h1.4M13.1 10h1.4" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (lower.startsWith('zeta-') || ext === 'ico') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="2" y="2" width="16" height="16" rx="4" fill="#F4F2FF" stroke="#DDD6FE" strokeWidth="1" />
        <path d="M5.5 6h9L5.5 14h9" stroke={lower.includes('mono') ? '#18181B' : '#6355E8'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'svg' || ext === 'webp') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
        <rect x="2.5" y="3" width="15" height="14" rx="2.5" fill="#E0F2FE" stroke="#7DD3FC" strokeWidth="1" />
        <circle cx="7" cy="7.5" r="1.5" fill="#0284C7" />
        <path d="m4.5 14.5 3.5-3.5 2.5 2.5 2.5-2.5 2.5 3.5H4.5Z" fill="#0EA5E9" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
      <rect x="3" y="2" width="14" height="16" rx="2.5" fill="#E2E8F0" />
      <line x1="6.5" y1="7.5" x2="13.5" y2="7.5" stroke="#64748B" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="6.5" y1="11" x2="11.5" y2="11" stroke="#64748B" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Distinct 18x18 mini icon badge per archive format for menus & lists */
export function ArchiveFormatIcon({ format, size = 18 }: { format: string; size?: number }) {
  const specs: Record<string, { bg: string; fg: string; glyph: React.ReactNode }> = {
    zip: {
      bg: '#2563EB',
      fg: '#FFFFFF',
      glyph: (
        <>
          <line x1="10" y1="3.5" x2="10" y2="11" stroke="#FFFFFF" strokeWidth="1.7" strokeDasharray="1.8 1.5" />
          <rect x="8.2" y="11" width="3.6" height="4.5" rx="1" fill="#FFFFFF" />
        </>
      ),
    },
    sevenZ: {
      bg: '#6355E8',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="8.8" fontWeight="700" fontFamily="var(--font-sans)">
          7z
        </text>
      ),
    },
    rar: {
      bg: '#DC2626',
      fg: '#FFFFFF',
      glyph: (
        <>
          <rect x="4.5" y="4.5" width="11" height="2.8" rx="1" fill="#FFFFFF" opacity="0.95" />
          <rect x="4.5" y="8.6" width="11" height="2.8" rx="1" fill="#FDE68A" />
          <rect x="4.5" y="12.7" width="11" height="2.8" rx="1" fill="#FFFFFF" opacity="0.88" />
        </>
      ),
    },
    iso: {
      bg: '#475569',
      fg: '#FFFFFF',
      glyph: (
        <>
          <circle cx="10" cy="10" r="5.6" stroke="#FFFFFF" strokeWidth="1.6" />
          <circle cx="10" cy="10" r="1.9" fill="#FFFFFF" />
        </>
      ),
    },
    tar: {
      bg: '#D97706',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          TR
        </text>
      ),
    },
    tarGz: {
      bg: '#0D9488',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.2" fontWeight="700" fontFamily="var(--font-mono)">
          TG
        </text>
      ),
    },
    tarBz2: {
      bg: '#059669',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.2" fontWeight="700" fontFamily="var(--font-mono)">
          TB
        </text>
      ),
    },
    tarXz: {
      bg: '#4F46E5',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.2" fontWeight="700" fontFamily="var(--font-mono)">
          TX
        </text>
      ),
    },
    tarZst: {
      bg: '#0284C7',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.2" fontWeight="700" fontFamily="var(--font-mono)">
          TZ
        </text>
      ),
    },
    gz: {
      bg: '#0EA5E9',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          GZ
        </text>
      ),
    },
    bz2: {
      bg: '#16A34A',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          BZ
        </text>
      ),
    },
    xz: {
      bg: '#7C3AED',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          XZ
        </text>
      ),
    },
    zst: {
      bg: '#0891B2',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          ZS
        </text>
      ),
    },
    lz4: {
      bg: '#EA580C',
      fg: '#FFFFFF',
      glyph: (
        <text x="10" y="13.2" textAnchor="middle" fill="#FFFFFF" fontSize="7.4" fontWeight="700" fontFamily="var(--font-mono)">
          L4
        </text>
      ),
    },
  };
  const item = specs[format] ?? specs.zip!;
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
      <rect x="1.5" y="1.5" width="17" height="17" rx="4.5" fill={item.bg} />
      {item.glyph}
    </svg>
  );
}
