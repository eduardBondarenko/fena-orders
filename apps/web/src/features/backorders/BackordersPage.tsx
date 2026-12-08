import { useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { Alert, Box, Breadcrumbs, Button, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import { ArrowBack, CheckCircleOutlined } from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import type { BackorderResponse } from '@fena/contracts';
import { api, apiKeys } from '../../shared/api/client.js';
import { ApiAlert, PageLoading, PageTitle, PaginationControls, StatusChip } from '../../shared/components.js';
import { pageSize } from '../../shared/order-presentation.js';
import { formatDate } from '../../shared/utils/money.js';

export function BackordersPage() {
  const [page, setPage] = useState(1);
  const [email, setEmail] = useState('');
  const query = useQuery({
    queryKey: [...apiKeys.backorders, page, email],
    queryFn: ({ signal }) => api.backorders(page, pageSize, email, signal),
  });
  return (
    <>
      <PageTitle title="Backorder requests" description="Non-binding requests for products under availability review." />
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} sx={{ mb: 2.5 }}>
        <TextField label="Filter by customer email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setPage(1); }} size="small" sx={{ width: { sm: 360 } }} />
        <Button component={RouterLink} to="/" variant="outlined">Browse products</Button>
      </Stack>
      {query.isLoading && <PageLoading />}
      {query.isError && <ApiAlert error={query.error} />}
      {query.data?.items.length === 0 && (
        <Paper sx={{ p: 4, textAlign: 'center' }}><Typography variant="h6">No requests found</Typography><Typography color="text.secondary">Eligible requests will appear here.</Typography></Paper>
      )}
      <Stack spacing={1.5}>
        {query.data?.items.map((item) => <BackorderCard key={item.id} item={item} />)}
      </Stack>
      {query.data && <PaginationControls page={page} total={query.data.total} limit={query.data.limit} onChange={setPage} />}
    </>
  );
}

function BackorderCard({ item }: { item: BackorderResponse }) {
  return (
    <Paper
      component="article"
      aria-label={`Backorder request ${item.id}`}
      sx={{ p: { xs: 2, sm: 2.5 } }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1.5}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="overline" color="text.secondary">Request reference</Typography>
          <Typography variant="h6" sx={{ overflowWrap: 'anywhere' }}>{item.id}</Typography>
          <Typography>{item.productName} · Quantity {item.quantity}</Typography>
          <Typography variant="body2" color="text.secondary">{item.customerEmail} · {formatDate(item.createdAt)}</Typography>
          {item.comment && <Typography variant="body2" sx={{ mt: 1 }}>Comment: {item.comment}</Typography>}
        </Box>
        <Stack direction="row" alignItems="center" gap={1}>
          <StatusChip status={item.status} />
          <Button component={RouterLink} to={`/backorders/${item.id}`}>View request</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

export function BackorderDetailPage() {
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: apiKeys.backorder(id),
    queryFn: ({ signal }) => api.backorder(id, signal),
    enabled: Boolean(id),
  });
  if (query.isLoading) return <PageLoading />;
  if (query.isError || !query.data) return <ApiAlert error={query.error ?? new Error('Backorder request not found')} />;
  const item = query.data;
  return (
    <>
      <Breadcrumbs sx={{ mb: 2 }}><Link component={RouterLink} to="/backorders">Backorder requests</Link><Typography color="text.primary">Request details</Typography></Breadcrumbs>
      <PageTitle eyebrow="Request reference" title={item.id} action={<StatusChip status={item.status} />} />
      <Paper sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={1.5}>
          <Typography><strong>Product:</strong> {item.productName}</Typography>
          <Typography><strong>Quantity:</strong> {item.quantity}</Typography>
          <Typography><strong>Customer email:</strong> {item.customerEmail}</Typography>
          <Typography><strong>Created:</strong> {formatDate(item.createdAt)}</Typography>
          <Typography><strong>Last updated:</strong> {formatDate(item.updatedAt)}</Typography>
          {item.comment && <Typography><strong>Comment:</strong> {item.comment}</Typography>}
          <Alert severity="info">
            This request is non-binding and under review. No payment was taken. Availability, price and delivery are not guaranteed.
          </Alert>
          <Button component={RouterLink} to="/backorders" startIcon={<ArrowBack />} sx={{ alignSelf: 'flex-start' }}>Back to requests</Button>
        </Stack>
      </Paper>
    </>
  );
}

export function NotFoundPage() {
  return (
    <Paper sx={{ p: 5, textAlign: 'center' }}>
      <CheckCircleOutlined color="action" sx={{ fontSize: 40 }} />
      <Typography variant="h5" sx={{ mt: 1 }}>Page not found</Typography>
      <Button component={RouterLink} to="/" sx={{ mt: 2 }}>Return to products</Button>
    </Paper>
  );
}
