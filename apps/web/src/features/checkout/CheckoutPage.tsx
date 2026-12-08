import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Divider, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import type { CreateOrderRequest } from '@fena/contracts';
import { api, apiKeys } from '../../shared/api/client.js';
import {
  getOrCreateOperation,
  getPendingOperation,
  resolveOperationKey,
  shouldRetainOperationKey,
  type PendingOperation,
} from '../../shared/api/idempotency.js';
import { ApiAlert, PageTitle, Totals } from '../../shared/components.js';
import { useCartStore } from '../cart/cart-store.js';
import { formatDate, formatMinor } from '../../shared/utils/money.js';

const checkoutSchema = z.object({
  email: z.string().trim().email('Enter a valid customer email address'),
  couponCode: z.string().max(64, 'Coupon code must be 64 characters or fewer'),
});

type CheckoutValues = z.infer<typeof checkoutSchema>;

const QUOTE_STALE_TIME_MS = 30_000;

function isCreateOrderRequest(value: unknown): value is CreateOrderRequest {
  if (typeof value !== 'object' || value === null) return false;
  const request = value as Partial<CreateOrderRequest>;
  return (
    typeof request.email === 'string' &&
    Array.isArray(request.items) &&
    request.items.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.productId === 'string' &&
        Number.isSafeInteger(item.quantity) &&
        item.quantity > 0,
    ) &&
    (request.couponCode === undefined ||
      request.couponCode === null ||
      typeof request.couponCode === 'string')
  );
}

export function CheckoutPage() {
  const lines = useCartStore((state) => state.lines);
  const clearCart = useCartStore((state) => state.clear);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [lookupEmail, setLookupEmail] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [settledCoupon, setSettledCoupon] = useState('');
  const [quoteClock, setQuoteClock] = useState(Date.now);
  const [pendingOrder, setPendingOrder] = useState<
    PendingOperation<CreateOrderRequest> | null
  >(() => {
    const stored = getPendingOperation('order-create');
    return stored && isCreateOrderRequest(stored.payload)
      ? { key: stored.key, payload: stored.payload }
      : null;
  });
  const form = useForm<CheckoutValues>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: { email: '', couponCode: '' },
  });
  const { register, handleSubmit, formState } = form;
  const email = useWatch({ control: form.control, name: 'email' }) ?? '';
  useEffect(() => {
    const timer = setTimeout(() => setSettledCoupon(couponInput.trim().toUpperCase()), 250);
    return () => clearTimeout(timer);
  }, [couponInput]);
  const normalizedEmail = email.trim().toLowerCase();
  const customerQuery = useQuery({
    queryKey: ['customer-lookup', lookupEmail],
    queryFn: ({ signal }) => api.lookupCustomer({ email: lookupEmail }, signal),
    enabled: Boolean(lookupEmail && lookupEmail === normalizedEmail),
    retry: false,
  });
  const normalizedItems = useMemo(
    () => [...lines].sort((a, b) => a.productId.localeCompare(b.productId)),
    [lines],
  );
  const quoteBody: CreateOrderRequest | null =
    customerQuery.data && lookupEmail === normalizedEmail && lines.length > 0
      ? {
          email: normalizedEmail,
          items: normalizedItems,
          ...(settledCoupon ? { couponCode: settledCoupon } : {}),
        }
      : null;
  const quoteQuery = useQuery({
    queryKey: ['quote', quoteBody],
    queryFn: ({ signal }) => api.quote(quoteBody!, signal),
    enabled: Boolean(quoteBody && settledCoupon === couponInput.trim().toUpperCase()),
    retry: false,
    staleTime: QUOTE_STALE_TIME_MS,
  });
  const createOrder = useMutation({
    mutationFn: async (operation: PendingOperation<CreateOrderRequest>) => {
      try {
        const order = await api.createOrder(
          operation.payload,
          operation.key,
        );
        return order;
      } catch (error) {
        if (!shouldRetainOperationKey(error)) {
          resolveOperationKey('order-create');
          setPendingOrder(null);
        }
        throw error;
      }
    },
    onSuccess: async (order) => {
      resolveOperationKey('order-create');
      setPendingOrder(null);
      clearCart();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: apiKeys.products }),
        queryClient.invalidateQueries({ queryKey: apiKeys.orders }),
      ]);
      navigate(`/orders/${order.id}`, { state: { created: true } });
    },
  });
  const currentQuote = quoteBody ? quoteQuery.data : undefined;
  const quoteIsStale =
    quoteQuery.isStale ||
    (currentQuote !== undefined &&
      (!Number.isFinite(Date.parse(currentQuote.calculatedAt)) ||
        quoteClock - Date.parse(currentQuote.calculatedAt) >= QUOTE_STALE_TIME_MS));
  useEffect(() => {
    const calculatedAt = quoteQuery.data?.calculatedAt;
    if (!calculatedAt) return;

    const remaining =
      Date.parse(calculatedAt) + QUOTE_STALE_TIME_MS - Date.now();

    const timer = window.setTimeout(
      () => setQuoteClock(Date.now()),
      Number.isFinite(remaining) ? Math.max(0, remaining) : 0,
    );
    return () => window.clearTimeout(timer);
  }, [quoteQuery.data?.calculatedAt]);
  const canCreate =
    formState.isValid &&
    settledCoupon === couponInput.trim().toUpperCase() &&
    Boolean(currentQuote) &&
    !quoteIsStale &&
    !quoteQuery.isError &&
    !quoteQuery.isFetching &&
    !createOrder.isPending &&
    pendingOrder === null;

  const lookup = handleSubmit((values) => {
    setLookupEmail(values.email.trim().toLowerCase());
  });
  const placeOrder = () => {
    if (quoteBody && currentQuote && canCreate) {
      const operation = getOrCreateOperation('order-create', quoteBody);
      setPendingOrder(operation);
      createOrder.mutate(operation);
    }
  };
  const retryOrder = () => {
    if (pendingOrder && !createOrder.isPending) createOrder.mutate(pendingOrder);
  };

  if (lines.length === 0) {
    return (
      <>
        <PageTitle title="Checkout" />
        <Alert severity="info" action={<Button component={RouterLink} to="/">Browse products</Button>}>
          Your cart is empty.
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageTitle
        title="Checkout"
        description="Customer country and currency come from the saved customer profile. Quotes are not reservations or a guaranteed final price."
      />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.25fr) minmax(300px, .75fr)' }, gap: 3, alignItems: 'start' }}>
        <Stack spacing={2.5}>
          <Paper sx={{ p: { xs: 2, sm: 3 } }}>
            <Typography variant="h6" sx={{ mb: 2 }}>Customer</Typography>
            <Stack component="form" spacing={2} onSubmit={lookup}>
              <TextField
                label="Customer email"
                type="email"
                autoComplete="email"
                {...register('email')}
                error={Boolean(formState.errors.email)}
                helperText={formState.errors.email?.message}
                required
                onChange={(event) => {
                  register('email').onChange(event);
                  setLookupEmail('');
                }}
              />
              <Button type="submit" variant="outlined" disabled={!formState.isValid}>
                Look up customer
              </Button>
            </Stack>
            {customerQuery.isFetching && <CircularProgress size={22} sx={{ mt: 2 }} />}
            <ApiAlert error={customerQuery.error} />
            {customerQuery.data && lookupEmail === normalizedEmail && (
              <Alert severity="success" sx={{ mt: 2 }}>
                <strong>{customerQuery.data.name}</strong><br />
                Delivery: {customerQuery.data.deliveryCountry} · Currency: {customerQuery.data.orderCurrency}
              </Alert>
            )}
          </Paper>
          <Paper sx={{ p: { xs: 2, sm: 3 } }}>
            <Typography variant="h6" sx={{ mb: 2 }}>Coupon (optional)</Typography>
            <TextField
              label="Coupon code"
              value={couponInput}
              onChange={(event) => setCouponInput(event.target.value)}
              fullWidth
              inputProps={{ maxLength: 64 }}
              helperText="Eligibility and discount are determined by the server."
            />
            <ApiAlert error={quoteQuery.error} />
          </Paper>
          <Paper sx={{ p: { xs: 2, sm: 3 } }}>
            <Typography variant="h6" sx={{ mb: 2 }}>Order items</Typography>
            <Stack spacing={1.5}>
              {lines.map((line) => (
                <Stack key={line.productId} direction="row" justifyContent="space-between" gap={2}>
                  <Typography>{line.quantity} × {quoteQuery.data?.items.find((item) => item.productId === line.productId)?.productName ?? 'Product'}</Typography>
                  <Typography fontWeight={650}>
                    {quoteQuery.data?.items.find((item) => item.productId === line.productId)
                      ? formatMinor(quoteQuery.data.items.find((item) => item.productId === line.productId)!.totalMinor, quoteQuery.data.currency)
                      : '—'}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>
        </Stack>

        <Paper sx={{ p: { xs: 2, sm: 3 }, position: { md: 'sticky' }, top: 96 }}>
          <Typography variant="h6">Server quote</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
            Prices exclude VAT until calculated here. The quote does not reserve stock.
          </Typography>
          {quoteQuery.isFetching && (
            <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={28} /><Typography variant="body2" sx={{ mt: 1 }}>Calculating current quote…</Typography></Stack>
          )}
          {currentQuote && (
            <>
              <Stack spacing={1.4}>
                {currentQuote.items.map((item) => (
                  <Box key={item.productId}>
                    <Stack direction="row" justifyContent="space-between" gap={1}>
                      <Typography fontWeight={650}>{item.productName} × {item.quantity}</Typography>
                      <Typography>{formatMinor(item.totalMinor, item.currency)}</Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      Unit {formatMinor(item.unitPriceMinor, item.currency)} · Discount {formatMinor(item.discountMinor, item.currency)} · VAT {formatMinor(item.vatMinor, item.currency)}
                    </Typography>
                    {item.priceSource === 'converted' && (
                      <Typography variant="caption" display="block" color="text.secondary">
                        Converted from {item.originalCurrency} at {item.exchangeRate}; rate effective {item.exchangeRateEffectiveAt ? formatDate(item.exchangeRateEffectiveAt) : '—'}.
                      </Typography>
                    )}
                  </Box>
                ))}
              </Stack>
              <Divider sx={{ my: 2 }} />
              <Totals totals={currentQuote.totals} currency={currentQuote.currency} />
              <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1.5 }}>
                Quote calculated {formatDate(currentQuote.calculatedAt)}. Inventory and eligibility are checked again when placing the order.
              </Typography>
            </>
          )}
          {currentQuote && quoteIsStale && (
            <Alert
              severity="warning"
              sx={{ mt: 2 }}
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => void quoteQuery.refetch()}
                  disabled={quoteQuery.isFetching}
                >
                  Refresh quote
                </Button>
              }
            >
              This quote is more than 30 seconds old. Refresh it before placing the order.
            </Alert>
          )}
          {!customerQuery.data && !customerQuery.isFetching && (
            <Alert severity="info">Look up an existing customer to calculate a quote.</Alert>
          )}
          {customerQuery.data && !quoteQuery.data && !quoteQuery.isFetching && !quoteQuery.isError && (
            <Alert severity="info">A current quote will appear when the cart and coupon input are ready.</Alert>
          )}
          <Button fullWidth variant="contained" sx={{ mt: 2.5 }} disabled={!canCreate} onClick={placeOrder}>
            {createOrder.isPending ? <CircularProgress size={22} color="inherit" /> : 'Place order'}
          </Button>
          <ApiAlert error={createOrder.error} />
          {pendingOrder && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              The order request may already have reached the server. Retry it to recover the same order safely.
            </Alert>
          )}
          {pendingOrder && !createOrder.isPending && (
            <Button sx={{ mt: 1 }} fullWidth onClick={retryOrder}>
              Retry same order request
            </Button>
          )}
        </Paper>
      </Box>
    </>
  );
}
