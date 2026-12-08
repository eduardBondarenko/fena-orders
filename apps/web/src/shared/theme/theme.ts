import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#24483f', dark: '#17362f', contrastText: '#ffffff' },
    secondary: { main: '#bc6a3c' },
    background: { default: '#f5f6f2', paper: '#ffffff' },
    text: { primary: '#1e2b27', secondary: '#65736d' },
    success: { main: '#26734d' },
    warning: { main: '#a65b16' },
    error: { main: '#b33d39' },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: '"Inter", "Segoe UI", Arial, sans-serif',
    h1: { fontWeight: 700, letterSpacing: '-0.04em' },
    h2: { fontWeight: 700, letterSpacing: '-0.03em' },
    h3: { fontWeight: 700, letterSpacing: '-0.025em' },
    button: { textTransform: 'none', fontWeight: 650 },
  },
  components: {
    MuiButton: { styleOverrides: { root: { borderRadius: 10, minHeight: 42 } } },
    MuiCard: {
      styleOverrides: {
        root: {
          border: '1px solid #e6e9e4',
          boxShadow: '0 3px 14px rgba(27, 47, 39, 0.045)',
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: { root: { backgroundColor: '#ffffff' } },
    },
  },
});
