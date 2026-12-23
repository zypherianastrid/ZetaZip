import React from 'react';
import { Box } from '@/ui/primitives/Box';
import { Stack } from '@/ui/primitives/Stack';
import { Text } from '@/ui/primitives/Text';
import { Icon } from '@/ui/primitives/Icon';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import './TitleBar.css';

export interface TitleBarProps {
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onOpenAnotherArchive?: () => void;
  compactMode?: boolean;
}

function handleButtonKeyDown(event: React.KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key === 'Enter') {
    event.preventDefault();
    onActivate();
  } else if (event.key === ' ') {
    event.preventDefault();
  }
}

function handleButtonKeyUp(event: React.KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key === ' ') {
    event.preventDefault();
    onActivate();
  }
}

export function TitleBar({
  onMinimize,
  onToggleMaximize,
  onClose,
  onOpenAnotherArchive,
  compactMode = false,
}: TitleBarProps) {
  const locale = useAppStore((s) => s.locale);
  const isMaximized = useAppStore((s) => s.isMaximized);
  const activeNav = useAppStore((s) => s.activeNav);
  const archiveTabs = useAppStore((s) => s.archiveTabs);
  const activeArchiveTabId = useAppStore((s) => s.activeArchiveTabId);
  const selectArchiveTab = useAppStore((s) => s.selectArchiveTab);
  const closeArchiveTab = useAppStore((s) => s.closeArchiveTab);
  const t = useT(locale);

  return (
    <Box
      as="header"
      className="zz-titlebar"
      data-testid="custom-titlebar"
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('[data-no-drag="true"]')) return;
        onToggleMaximize();
      }}
    >
      <Box className="zz-titlebar-left" data-tauri-drag-region="">
        <Stack
          direction="row"
          align="center"
          gap="8px"
          className="zz-titlebar-brand"
          data-tauri-drag-region=""
        >
          <img
            src={compactMode ? '/zetazip-icon.svg' : '/zetazip-logo.svg'}
            alt=""
            height={compactMode ? 22 : 22}
            data-tauri-drag-region=""
            style={{
              display: 'block',
              width: compactMode ? '22px' : 'auto',
              borderRadius: compactMode ? '6px' : undefined,
              flex: 'none',
            }}
          />
          <Text
            weight="medium"
            tone="primary"
            data-tauri-drag-region=""
            style={{ fontSize: '13px', lineHeight: '20px', fontWeight: 500 }}
          >
            {t.app.name}
          </Text>
        </Stack>

        {!compactMode ? (
          <Box className="zz-tabs-strip" role="tablist" aria-label="Open archives" data-no-drag="true">
            {archiveTabs.map((tab) => {
              const isTabActive = activeNav === 'browse' && activeArchiveTabId === tab.id;
              return (
                <Box
                  key={tab.id}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isTabActive}
                  data-testid={`titlebar-tab-${tab.id}`}
                  data-active={isTabActive ? 'true' : 'false'}
                  className="zz-tab"
                  onClick={() => selectArchiveTab(tab.id)}
                  onKeyDown={(e) => handleButtonKeyDown(e, () => selectArchiveTab(tab.id))}
                  onKeyUp={(e) => handleButtonKeyUp(e, () => selectArchiveTab(tab.id))}
                >
                  <Icon
                    name={tab.encrypted ? 'lock' : 'archive-box'}
                    size={16}
                    className="zz-tab-icon"
                  />
                  <Text truncate className="zz-tab-label">
                    {tab.name}
                  </Text>
                  <Box
                    role="button"
                    tabIndex={0}
                    aria-label={`Close ${tab.name}`}
                    data-testid={`titlebar-tab-close-${tab.id}`}
                    className="zz-tab-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeArchiveTab(tab.id);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      handleButtonKeyDown(e, () => closeArchiveTab(tab.id));
                    }}
                    onKeyUp={(e) => {
                      e.stopPropagation();
                      handleButtonKeyUp(e, () => closeArchiveTab(tab.id));
                    }}
                  >
                    <Icon name="close" size={12} />
                  </Box>
                </Box>
              );
            })}

            {onOpenAnotherArchive ? (
              <Box
                role="button"
                tabIndex={0}
                aria-label={t.titlebar.openArchive}
                data-testid="titlebar-open-tab-btn"
                className="zz-tab-add"
                onClick={onOpenAnotherArchive}
                onKeyDown={(e) => handleButtonKeyDown(e, onOpenAnotherArchive)}
                onKeyUp={(e) => handleButtonKeyUp(e, onOpenAnotherArchive)}
              >
                <Icon name="plus" size={16} />
              </Box>
            ) : null}
          </Box>
        ) : null}

        <Box
          className="zz-titlebar-drag-spacer"
          data-testid="titlebar-drag-region"
          data-tauri-drag-region=""
        />
      </Box>

      <Box className="zz-titlebar-right" data-no-drag="true">
        <Box
          className="zz-titlebar-controls"
          data-no-drag="true"
        >
          <Box
            role="button"
            tabIndex={0}
            aria-label={t.titlebar.minimize}
            data-testid="window-minimize"
            data-no-drag="true"
            className="zz-wc"
            onClick={onMinimize}
            onKeyDown={(e) => handleButtonKeyDown(e, onMinimize)}
            onKeyUp={(e) => handleButtonKeyUp(e, onMinimize)}
          >
            <Icon name="minimize" size={14} />
          </Box>

          <Box
            role="button"
            tabIndex={0}
            aria-label={isMaximized ? t.titlebar.restore : t.titlebar.maximize}
            data-testid="window-maximize"
            data-no-drag="true"
            className="zz-wc"
            onClick={onToggleMaximize}
            onKeyDown={(e) => handleButtonKeyDown(e, onToggleMaximize)}
            onKeyUp={(e) => handleButtonKeyUp(e, onToggleMaximize)}
          >
            <Icon name={isMaximized ? 'restore' : 'maximize'} size={14} />
          </Box>

          <Box
            role="button"
            tabIndex={0}
            aria-label={t.titlebar.close}
            data-testid="window-close"
            data-variant="close"
            data-no-drag="true"
            className="zz-wc zz-wc-close"
            onClick={onClose}
            onKeyDown={(e) => handleButtonKeyDown(e, onClose)}
            onKeyUp={(e) => handleButtonKeyUp(e, onClose)}
          >
            <Icon name="close" size={14} />
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
