import { lazy, Suspense, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { AppLayout } from './app/AppLayout.js';
import { PageLoading } from './shared/components.js';
import { theme } from './shared/theme/theme.js';

const ProductsPage = lazy(() =>
  import('./features/catalogue/pages.js').then((module) => ({
    default: module.ProductsPage,
  })),
);
const CartPage = lazy(() =>
  import('./features/catalogue/pages.js').then((module) => ({
    default: module.CartPage,
  })),
);
const CheckoutPage = lazy(() =>
  import('./features/checkout/CheckoutPage.js').then((module) => ({
    default: module.CheckoutPage,
  })),
);
const OrdersPage = lazy(() =>
  import('./features/orders/OrdersPage.js').then((module) => ({
    default: module.OrdersPage,
  })),
);
const OrderDetailPage = lazy(() =>
  import('./features/orders/OrdersPage.js').then((module) => ({
    default: module.OrderDetailPage,
  })),
);
const BackordersPage = lazy(() =>
  import('./features/backorders/BackordersPage.js').then((module) => ({
    default: module.BackordersPage,
  })),
);
const BackorderDetailPage = lazy(() =>
  import('./features/backorders/BackordersPage.js').then((module) => ({
    default: module.BackorderDetailPage,
  })),
);
const NotFoundPage = lazy(() =>
  import('./features/backorders/BackordersPage.js').then((module) => ({
    default: module.NotFoundPage,
  })),
);

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        retry: (count, error) =>
          count < 1 &&
          (!(error instanceof Error) ||
            !('status' in error) ||
            typeof error.status !== 'number' ||
            error.status === 0 ||
            error.status >= 500),
      },
      mutations: { retry: false },
    },
  });
}

export default function App() {
  const [queryClient] = useState(createQueryClient);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout />}>
              <Route index element={<Suspense fallback={<PageLoading />}><ProductsPage /></Suspense>} />
              <Route path="cart" element={<Suspense fallback={<PageLoading />}><CartPage /></Suspense>} />
              <Route path="checkout" element={<Suspense fallback={<PageLoading />}><CheckoutPage /></Suspense>} />
              <Route path="orders" element={<Suspense fallback={<PageLoading />}><OrdersPage /></Suspense>} />
              <Route path="orders/:id" element={<Suspense fallback={<PageLoading />}><OrderDetailPage /></Suspense>} />
              <Route path="backorders" element={<Suspense fallback={<PageLoading />}><BackordersPage /></Suspense>} />
              <Route path="backorders/:id" element={<Suspense fallback={<PageLoading />}><BackorderDetailPage /></Suspense>} />
              <Route path="*" element={<Suspense fallback={<PageLoading />}><NotFoundPage /></Suspense>} />
              <Route path="products" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
