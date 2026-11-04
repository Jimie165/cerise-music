import { argbFromHex, themeFromSourceColor, hexFromArgb } from '@material/material-color-utilities';

export const PRESET_COLORS = [
  { id: 'crimson', name: 'Apple Music 红', value: '#FA233B' },
  { id: 'blue', name: '经典蓝', value: '#007AFF' },
  { id: 'purple', name: '罗兰紫', value: '#AF52DE' },
  { id: 'green', name: '翡翠绿', value: '#30D158' },
  { id: 'orange', name: '活力橙', value: '#FF9F0A' },
  { id: 'pink', name: '樱花粉', value: '#FF2D55' },
  { id: 'cyan', name: '海湾青', value: '#32ADE6' },
];

export interface ThemeVariables {
  [key: string]: string;
}

export function generateThemeVariables(sourceHex: string, isDark: boolean): ThemeVariables {
  const normalizedHex = sourceHex.trim().toUpperCase();
  const isAppleCrimson = normalizedHex === '#FA233B' || normalizedHex === '#D60017';
  const argb = argbFromHex(sourceHex);
  const theme = themeFromSourceColor(argb);
  const scheme = isDark ? theme.schemes.dark : theme.schemes.light;

  if (isAppleCrimson) {
    return {
      '--player-primary-light': '#D60017',
      '--player-primary-dark': '#FA233B',
      '--player-on-primary-light': '#FFFFFF',
      '--player-on-primary-dark': '#FFFFFF',
      '--md-sys-color-primary': isDark ? '#FA233B' : '#D60017',
      '--md-sys-color-on-primary': '#FFFFFF',
      '--md-sys-color-primary-container': isDark
        ? 'rgba(250, 35, 59, 0.18)'
        : 'rgba(214, 0, 23, 0.10)',
      '--md-sys-color-on-primary-container': isDark ? '#FF6978' : '#B80014',
      '--md-sys-color-secondary': isDark ? '#EBEBF5' : '#3C3C43',
      '--md-sys-color-on-secondary': isDark ? '#1C1C1E' : '#FFFFFF',
      '--md-sys-color-secondary-container': isDark
        ? 'rgba(255, 255, 255, 0.10)'
        : 'rgba(60, 60, 67, 0.08)',
      '--md-sys-color-on-secondary-container': isDark ? '#F5F5F7' : '#1D1D1F',
      '--md-sys-color-tertiary': isDark ? '#FF375F' : '#D60017',
      '--md-sys-color-on-tertiary': '#FFFFFF',
      '--md-sys-color-tertiary-container': isDark
        ? 'rgba(255, 55, 95, 0.18)'
        : 'rgba(214, 0, 23, 0.10)',
      '--md-sys-color-on-tertiary-container': isDark ? '#FF859D' : '#9E0010',
      '--md-sys-color-background': isDark ? '#44484B' : '#FDFFFF',
      '--md-sys-color-surface': isDark ? '#262628' : '#F5F5F7',
      '--md-sys-color-on-surface': isDark ? 'rgba(255, 255, 255, 0.92)' : 'rgba(0, 0, 0, 0.88)',
      '--md-sys-color-surface-variant': isDark ? '#2C2C2E' : '#E8E8ED',
      '--md-sys-color-on-surface-variant': isDark
        ? 'rgba(255, 255, 255, 0.64)'
        : 'rgba(0, 0, 0, 0.56)',
      '--md-sys-color-surface-container-lowest': isDark ? '#181818' : '#FFFFFF',
      '--md-sys-color-surface-container-low': isDark ? '#1F1F1F' : '#F9F9FB',
      '--md-sys-color-surface-container': isDark ? '#262628' : '#F5F5F7',
      '--md-sys-color-surface-container-high': isDark ? '#2C2C2E' : '#ECECEF',
      '--md-sys-color-surface-container-highest': isDark ? '#363638' : '#E2E2E7',
      '--md-sys-color-outline': isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.22)',
      '--md-sys-color-outline-variant': isDark
        ? 'rgba(255, 255, 255, 0.10)'
        : 'rgba(0, 0, 0, 0.10)',
      '--glass-surface': isDark ? 'rgba(38, 38, 40, 0.60)' : 'rgba(245, 245, 247, 0.55)',
      '--glass-border': isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',
      '--content-glass-background': isDark ? 'rgba(38, 38, 40, 0.72)' : 'rgba(245, 245, 247, 0.72)',
      '--settings-card': isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.03)',
      '--settings-option': isDark ? '#2C2C2E' : '#FFFFFF',
    };
  }

  const surfaceTone = (tone: number): string => hexFromArgb(theme.palettes.neutral.tone(tone));

  return {
    '--player-primary-light': hexFromArgb(theme.palettes.primary.tone(40)),
    '--player-primary-dark': hexFromArgb(theme.palettes.primary.tone(80)),
    '--player-on-primary-light': hexFromArgb(theme.palettes.primary.tone(100)),
    '--player-on-primary-dark': hexFromArgb(theme.palettes.primary.tone(20)),
    '--md-sys-color-primary': hexFromArgb(scheme.primary),
    '--md-sys-color-on-primary': hexFromArgb(scheme.onPrimary),
    '--md-sys-color-primary-container': hexFromArgb(scheme.primaryContainer),
    '--md-sys-color-on-primary-container': hexFromArgb(scheme.onPrimaryContainer),
    '--md-sys-color-secondary': hexFromArgb(scheme.secondary),
    '--md-sys-color-on-secondary': hexFromArgb(scheme.onSecondary),
    '--md-sys-color-secondary-container': hexFromArgb(scheme.secondaryContainer),
    '--md-sys-color-on-secondary-container': hexFromArgb(scheme.onSecondaryContainer),
    '--md-sys-color-tertiary': hexFromArgb(scheme.tertiary),
    '--md-sys-color-on-tertiary': hexFromArgb(scheme.onTertiary),
    '--md-sys-color-tertiary-container': hexFromArgb(scheme.tertiaryContainer),
    '--md-sys-color-on-tertiary-container': hexFromArgb(scheme.onTertiaryContainer),
    '--md-sys-color-background': isDark ? '#44484B' : '#FDFFFF',
    '--md-sys-color-surface': hexFromArgb(scheme.surface),
    '--md-sys-color-on-surface': hexFromArgb(scheme.onSurface),
    '--md-sys-color-surface-variant': hexFromArgb(scheme.surfaceVariant),
    '--md-sys-color-on-surface-variant': hexFromArgb(scheme.onSurfaceVariant),
    '--md-sys-color-surface-container-lowest': surfaceTone(isDark ? 6 : 100),
    '--md-sys-color-surface-container-low': surfaceTone(isDark ? 11 : 97),
    '--md-sys-color-surface-container': surfaceTone(isDark ? 14 : 95),
    '--md-sys-color-surface-container-high': surfaceTone(isDark ? 19 : 92),
    '--md-sys-color-surface-container-highest': surfaceTone(isDark ? 24 : 89),
    '--md-sys-color-outline': hexFromArgb(scheme.outline),
    '--md-sys-color-outline-variant': hexFromArgb(scheme.outlineVariant),
    '--glass-surface': `color-mix(in srgb, ${surfaceTone(isDark ? 22 : 98)} 80%, transparent)`,
    '--glass-border': `color-mix(in srgb, ${hexFromArgb(scheme.outlineVariant)} 35%, transparent)`,
    '--content-glass-background': isDark ? 'rgba(34, 34, 38, 0.72)' : 'rgba(245, 245, 247, 0.72)',
    '--settings-card': hexFromArgb(scheme.surface),
    '--settings-option': surfaceTone(isDark ? 24 : 100),
  };
}
