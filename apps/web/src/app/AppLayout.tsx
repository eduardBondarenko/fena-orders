import { Link as RouterLink, Outlet } from 'react-router-dom';
import { AppBar, Avatar, Box, Button, Container, Stack, Toolbar, Typography } from '@mui/material';
import { ShoppingCartOutlined, StorefrontOutlined } from '@mui/icons-material';
import { useCartStore } from '../features/cart/cart-store.js';

export function AppLayout() {
  const lines = useCartStore((state) => state.lines);
  const cartCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <AppBar
        position="sticky"
        color="inherit"
        elevation={0}
        sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'rgba(255,255,255,.94)' }}
      >
        <Container maxWidth="lg">
          <Toolbar
            disableGutters
            sx={{
              minHeight: { xs: 108, sm: 72 },
              gap: { xs: 1, sm: 2 },
              flexWrap: { xs: 'wrap', sm: 'nowrap' },
              py: { xs: 1, sm: 0 },
            }}
          >
            <Avatar sx={{ bgcolor: 'primary.main', width: 38, height: 38 }}>
              <StorefrontOutlined fontSize="small" />
            </Avatar>
            <Typography
              component={RouterLink}
              to="/"
              variant="h6"
              color="text.primary"
              sx={{ textDecoration: 'none', fontWeight: 750, flexGrow: 1, minWidth: 0 }}
            >
              Fena Orders
            </Typography>
            <Stack
              component="nav"
              aria-label="Main navigation"
              direction="row"
              spacing={{ xs: 0.25, sm: 1 }}
              sx={{
                alignItems: 'center',
                width: { xs: '100%', sm: 'auto' },
                justifyContent: { xs: 'space-between', sm: 'flex-start' },
              }}
            >
              <Button component={RouterLink} to="/" color="inherit" size="small" sx={{ minWidth: 0, px: { xs: 0.75, sm: 1.5 }, fontSize: { xs: '0.72rem', sm: '0.875rem' } }}>
                Products
              </Button>
              <Button
                component={RouterLink}
                to="/cart"
                color="inherit"
                size="small"
                startIcon={<ShoppingCartOutlined />}
                aria-label={`Cart, ${cartCount} items`}
                sx={{ minWidth: 0, px: { xs: 0.75, sm: 1.5 }, fontSize: { xs: '0.72rem', sm: '0.875rem' } }}
              >
                <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                  Cart ({cartCount})
                </Box>
                <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>
                  {cartCount}
                </Box>
              </Button>
              <Button component={RouterLink} to="/orders" color="inherit" size="small" sx={{ minWidth: 0, px: { xs: 0.75, sm: 1.5 }, fontSize: { xs: '0.72rem', sm: '0.875rem' } }}>
                Orders
              </Button>
              <Button component={RouterLink} to="/backorders" color="inherit" size="small" sx={{ minWidth: 0, px: { xs: 0.75, sm: 1.5 }, fontSize: { xs: '0.72rem', sm: '0.875rem' } }}>
                Backorders
              </Button>
            </Stack>
          </Toolbar>
        </Container>
      </AppBar>
      <Container maxWidth="lg" sx={{ py: { xs: 3, sm: 5 }, flexGrow: 1 }}>
        <Outlet />
      </Container>
      <Box component="footer" sx={{ borderTop: '1px solid', borderColor: 'divider', py: 2.5 }}>
        <Container maxWidth="lg">
          <Typography variant="body2" color="text.secondary">
            Fena Orders · Prices exclude VAT. Checkout quotes are not reservations.
          </Typography>
        </Container>
      </Box>
    </Box>
  );
}
