import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';
import { Alert, Box, Breadcrumbs, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Link, Paper, Snackbar, Stack, TextField, Typography } from '@mui/material';
import { ArrowForward } from '@mui/icons-material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiKeys, ApiError } from '../../shared/api/client.js';
import { getOperationKey, resolveOperationKey, shouldRetainOperationKey } from '../../shared/api/idempotency.js';
import { ApiAlert, DateFact, PageLoading, PageTitle, PaginationControls, StatusChip, Totals } from '../../shared/components.js';
import { formatCountdown, pageSize } from '../../shared/order-presentation.js';
import { formatDate, formatMinor } from '../../shared/utils/money.js';

const INITIAL_CLOCK_TIME = Date.now();

export function OrdersPage() {
  const [page, setPage] = useState(1);
  const [email, setEmail] = useState('');
  const query = useQuery({
    queryKey: [...apiKeys.orders, page, email],
    queryFn: ({ signal }) => api.orders(page, pageSize, email, signal),
  });

  return (
    <>
      <PageTitle title="Orders" description="Review persisted orders and their current payment status." />
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} sx={{ mb: 2.5 }}>
        <TextField label="Filter by customer email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setPage(1); }} size="small" sx={{ width: { sm: 360 } }} />
        <Button component={RouterLink} to="/" variant="contained">Shop products</Button>
      </Stack>
      {query.isLoading && <PageLoading />}
      {query.isError && <ApiAlert error={query.error} />}
      {query.data?.items.length === 0 && (
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <Typography variant="h6">No orders found</Typography>
          <Typography color="text.secondary">Orders placed with this customer email will appear here.</Typography>
        </Paper>
      )}
      <Stack spacing={1.5}>
        {query.data?.items.map((order) => (
          <Paper
            key={order.id}
            component="article"
            aria-label={`Order ${order.id}`}
            sx={{ p: { xs: 2, sm: 2.5 } }}
          >
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2} alignItems={{ sm: 'center' }}>
              <Box>
                <Typography variant="overline" color="text.secondary">Order reference</Typography>
                <Typography variant="h6" sx={{ overflowWrap: 'anywhere' }}>{order.id}</Typography>
                <Typography variant="body2" color="text.secondary">{order.customerName} · {formatDate(order.createdAt)}</Typography>
              </Box>
              <Stack direction="row" gap={1} flexWrap="wrap">
                <StatusChip status={order.status} />
                <StatusChip status={order.paymentStatus} />
              </Stack>
              <Stack direction={{ xs: 'row', sm: 'column' }} alignItems={{ sm: 'flex-end' }} justifyContent="space-between" gap={1}>
                <Typography variant="h6">{formatMinor(order.totalMinor, order.currency)}</Typography>
                <Button component={RouterLink} to={`/orders/${order.id}`} endIcon={<ArrowForward />}>View order</Button>
              </Stack>
            </Stack>
          </Paper>
        ))}
      </Stack>
      {query.data && (
        <PaginationControls page={page} total={query.data.total} limit={query.data.limit} onChange={setPage} />
      )}
    </>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [now, setNow] = useState(INITIAL_CLOCK_TIME);
  const [refundOpen, setRefundOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [lastPaymentOutcome, setLastPaymentOutcome] = useState<'success' | 'failure'>('success');
  const query = useQuery({
    queryKey: apiKeys.order(id),
    queryFn: ({ signal }) => api.order(id, signal),
    enabled: Boolean(id),
    refetchInterval: (state) =>
      state.state.data?.status === 'pending' && state.state.data.paymentStatus === 'pending'
        ? 15_000
        : false,
  });
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  const paymentExpired =
    query.data !== undefined && new Date(query.data.expiresAt).getTime() <= now;
  const orderStatus = query.data?.status;
  const paymentStatus = query.data?.paymentStatus;
  const refetchOrder = query.refetch;
  useEffect(() => {
    if (orderStatus === 'pending' && paymentStatus === 'pending' && paymentExpired) {
      void refetchOrder();
    }
  }, [orderStatus, paymentStatus, paymentExpired, refetchOrder]);

  const payment = useMutation({
    mutationFn: async (outcome: 'success' | 'failure') => {
      const payload = { outcome };
      const operation = `payment-${id}`;
      const key = getOperationKey(operation, payload);
      try {
        const response = await api.payment(id, payload, key);
        resolveOperationKey(operation);
        return response;
      } catch (error) {
        if (!shouldRetainOperationKey(error)) resolveOperationKey(operation);
        throw error;
      }
    },
    onSuccess: async (response) => {
      setMessage(response.paymentAttempt.status === 'success' ? 'Payment simulation succeeded.' : 'Payment simulation failed; the order remains pending.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: apiKeys.order(id) }),
        queryClient.invalidateQueries({ queryKey: apiKeys.orders }),
        queryClient.invalidateQueries({ queryKey: apiKeys.products }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiError && ['order_expired', 'order_terminal'].includes(error.code ?? '')) {
        await queryClient.invalidateQueries({ queryKey: apiKeys.order(id) });
      }
    },
  });
  const refund = useMutation({
    mutationFn: async () => {
      const operation = `refund-${id}`;
      const body = {};
      const key = getOperationKey(operation, body);
      try {
        const response = await api.refund(id, key);
        resolveOperationKey(operation);
        return response;
      } catch (error) {
        if (!shouldRetainOperationKey(error)) resolveOperationKey(operation);
        throw error;
      }
    },
    onSuccess: async (response) => {
      setRefundOpen(false);
      setMessage(`Full refund recorded for ${formatMinor(response.refund.amountMinor, response.refund.currency)}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: apiKeys.order(id) }),
        queryClient.invalidateQueries({ queryKey: apiKeys.orders }),
        queryClient.invalidateQueries({ queryKey: apiKeys.products }),
      ]);
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: apiKeys.order(id) });
    },
  });

  if (query.isLoading) return <PageLoading />;
  if (query.isError || !query.data) return <ApiAlert error={query.error ?? new Error('Order not found')} />;
  const order = query.data;
  const remainingMs = new Date(order.expiresAt).getTime() - now;
  const paymentEligible =
    order.status === 'pending' &&
    order.paymentStatus === 'pending' &&
    remainingMs > 0;
  const refundEligible = order.status === 'completed' && order.paymentStatus === 'paid' && !order.refund;
  const created = (location.state as { created?: boolean } | null)?.created;

  return (
    <>
      <Breadcrumbs sx={{ mb: 2 }}><Link component={RouterLink} to="/orders">Orders</Link><Typography color="text.primary">Order details</Typography></Breadcrumbs>
      {created && <Alert severity="success" sx={{ mb: 2 }}>Order placed. Review the persisted order total before starting the payment simulation.</Alert>}
      <PageTitle
        eyebrow="Order reference"
        title={order.id}
        description={`${order.customerName} · ${order.customerEmail}`}
        action={<Stack direction="row" gap={1}><StatusChip status={order.status} /><StatusChip status={order.paymentStatus} /></Stack>}
      />
      <Stack spacing={2.5}>
        <Paper sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography variant="h6" sx={{ mb: 2 }}>Order summary</Typography>
          <Stack spacing={1.5}>
            {order.items.map((item) => (
              <Box key={item.productId}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1}>
                  <Box>
                    <Typography fontWeight={700}>{item.productName} × {item.quantity}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Unit {formatMinor(item.unitPriceMinor, item.currency)} · {item.priceSource}
                      {item.priceSource === 'converted' && item.exchangeRate
                        ? ` from ${item.originalCurrency} at ${item.exchangeRate}`
                        : ''}
                    </Typography>
                  </Box>
                  <Stack direction="row" gap={2}>
                    <Typography variant="body2">Discount {formatMinor(item.discountMinor, item.currency)}</Typography>
                    <Typography variant="body2">VAT {formatMinor(item.vatMinor, item.currency)}</Typography>
                    <Typography fontWeight={700}>{formatMinor(item.totalMinor, item.currency)}</Typography>
                  </Stack>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {item.category ?? 'General'} · VAT rate {item.vatRate}%
                  {item.exchangeRateEffectiveAt ? ` · Rate effective ${formatDate(item.exchangeRateEffectiveAt)}` : ''}
                </Typography>
                <Divider sx={{ mt: 1.5 }} />
              </Box>
            ))}
          </Stack>
          <Box sx={{ maxWidth: 420, ml: 'auto', mt: 2 }}>
            <Totals totals={order.totals} currency={order.currency} />
          </Box>
        </Paper>
        <Paper sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography variant="h6" sx={{ mb: 1.5 }}>Order timeline</Typography>
          <Stack direction="row" flexWrap="wrap" gap={3}>
            <DateFact label="Created" value={order.createdAt} />
            <DateFact label="Payment deadline" value={order.expiresAt} />
            {order.paidAt && <DateFact label="Paid" value={order.paidAt} />}
            {order.expiredAt && <DateFact label="Expired" value={order.expiredAt} />}
            {order.refundedAt && <DateFact label="Refunded" value={order.refundedAt} />}
          </Stack>
          {paymentEligible && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              Payment simulation is available for {formatCountdown(remainingMs)}. This countdown is indicative; the server decides the actual order status.
            </Alert>
          )}
        </Paper>
        <Paper sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography variant="h6" sx={{ mb: 1.5 }}>Payment simulation</Typography>
          <Alert severity="info" sx={{ mb: 2 }}>No card information is collected. These controls simulate an outcome and are not a real payment.</Alert>
          {order.paymentAttempts.length > 0 ? (
            <Stack spacing={1.5} sx={{ mb: 2 }}>
              {order.paymentAttempts.map((attempt) => (
                <Stack key={attempt.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1}>
                  <Typography component="div">
                    {formatDate(attempt.createdAt)} · <StatusChip status={attempt.status} />
                  </Typography>
                  <Typography>{formatMinor(attempt.amountMinor, attempt.currency)}{attempt.failureReason ? ` · ${attempt.failureReason.replaceAll('_', ' ')}` : ''}</Typography>
                </Stack>
              ))}
            </Stack>
          ) : <Typography color="text.secondary" sx={{ mb: 2 }}>No payment attempts recorded.</Typography>}
          {paymentEligible ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
              <Button variant="contained" disabled={payment.isPending} onClick={() => { setLastPaymentOutcome('success'); payment.mutate('success'); }}>Simulate successful payment</Button>
              <Button variant="outlined" disabled={payment.isPending} onClick={() => { setLastPaymentOutcome('failure'); payment.mutate('failure'); }}>Simulate failed payment</Button>
            </Stack>
          ) : (
            <Typography color="text.secondary">Payment actions are unavailable for this order state.</Typography>
          )}
          <ApiAlert error={payment.error} />
          {payment.isSuccess && payment.data.paymentAttempt.status === 'success' && (
            <Alert severity="success" sx={{ mt: 2 }}>
              Payment confirmed for {formatMinor(payment.data.paymentAttempt.amountMinor, payment.data.paymentAttempt.currency)}. The notification is queued for the local asynchronous simulation; no email delivery is claimed.
            </Alert>
          )}
          {payment.isSuccess && payment.data.paymentAttempt.status === 'failed' && (
            <Alert severity="warning" sx={{ mt: 2 }}>The simulated payment failed. The original payment deadline remains unchanged; a new attempt will use a new idempotency key.</Alert>
          )}
          {payment.isError && shouldRetainOperationKey(payment.error) && (
            <Button sx={{ mt: 1 }} onClick={() => payment.mutate(lastPaymentOutcome)}>Retry same request</Button>
          )}
        </Paper>
        <Paper sx={{ p: { xs: 2, sm: 3 } }}>
          <Typography variant="h6" sx={{ mb: 1 }}>Full refund</Typography>
          {order.refund ? (
            <Alert severity="success">
              Refund {order.refund.id} · {formatMinor(order.refund.amountMinor, order.refund.currency)} · {formatDate(order.refund.createdAt)}
            </Alert>
          ) : refundEligible ? (
            <>
              <Typography color="text.secondary" sx={{ mb: 1.5 }}>A full simulated refund returns the original payment amount.</Typography>
              <Button variant="outlined" color="error" disabled={refund.isPending} onClick={() => setRefundOpen(true)}>Request full refund</Button>
            </>
          ) : <Typography color="text.secondary">A refund is available only for a completed, paid order.</Typography>}
          <ApiAlert error={refund.error} />
        </Paper>
      </Stack>
      <Dialog open={refundOpen} onClose={() => !refund.isPending && setRefundOpen(false)}>
        <DialogTitle>Confirm full simulated refund</DialogTitle>
        <DialogContent>
          <Typography>
            Refund order {order.id} for the original amount of{' '}
            <strong>{formatMinor(order.totals.totalMinor, order.currency)}</strong>? This is a full refund simulation; no payment provider is contacted.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={refund.isPending} onClick={() => setRefundOpen(false)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={refund.isPending} onClick={() => refund.mutate()}>
            {refund.isPending ? <CircularProgress size={20} color="inherit" /> : 'Confirm refund'}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={Boolean(message)} autoHideDuration={4000} onClose={() => setMessage('')} message={message} />
    </>
  );
}
