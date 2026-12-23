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
      style={style}
    >
      <Text variant="mono" style={{ fontSize: '11px', lineHeight: '16px', color: 'inherit' }}>
        {children}
      </Text>
    </Box>
  );
}
