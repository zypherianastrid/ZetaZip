import React from 'react';
import { Box } from './Box';
import { Text } from './Text';

export interface KbdProps {
  children: React.ReactNode;
  className?: string;
  accent?: boolean;
  style?: React.CSSProperties;
}

export function Kbd({ children, className, accent = false, style }: KbdProps) {
  return (
    <Box
      as="span"
      className={`ap-kbd ${className ?? ''}`}
      data-accent={accent ? 'true' : undefined}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0 5px',
        height: '18px',
        borderRadius: '6px',
        backgroundColor: accent ? 'var(--zz-kbd-bg)' : 'transparent',
        border: accent ? 0 : '0.5px solid var(--zz-hair2)',
        color: accent ? 'var(--zz-kbd-fg)' : 'var(--zz-t3)',
        lineHeight: '16px',
        flex: 'none',
        ...style,
      }}
    >
      <Text variant="mono" style={{ fontSize: '12px', lineHeight: '16px', color: 'inherit' }}>
        {children}
      </Text>
    </Box>
  );
}
