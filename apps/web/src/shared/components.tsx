import type { ReactNode } from 'react';
import { Alert, Box, Button, Chip, Divider, Skeleton, Stack, Typography } from '@mui/material';
import type { OrderResponse } from '@fena/contracts';
import { formatDate, formatMinor } from './utils/money.js';

export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      justifyContent="space-between"
      alignItems={{ xs: 'flex-start', sm: 'flex-end' }}
      gap={2}
      sx={{ mb: 3 }}
    >
      <Box>
        {eyebrow && (
          <Typography variant="overline" color="secondary.main" fontWeight={700}>
            {eyebrow}
          </Typography>
        )}
        <Typography variant="h3" component="h1" sx={{ fontSize: { xs: 30, sm: 38 } }}>
          {title}
        </Typography>
        {description && (
          <Typography color="text.secondary" sx={{ mt: 0.75, maxWidth: 720 }}>
            {description}
          </Typography>
        )}
      </Box>
      {action}
    </Stack>
  );
}

export function PageLoading() {
  return (
    <Stack spacing={2} aria-label="Loading content">
      <Skeleton variant="rounded" height={54} />
      <Skeleton variant="rounded" height={190} />
      <Skeleton variant="rounded" height={190} />
    </Stack>
  );
}

export function ApiAlert({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert severity="error" role="alert">
      {error instanceof Error ? error.message : 'Something went wrong. Please try again.'}
    </Alert>
  );
}

export function StatusChip({ status }: { status: string }) {
  const color =
    status === 'completed' || status === 'paid' || status === 'approved' || status === 'refunded'
      ? 'success'
      : status === 'pending' || status === 'pending_review'
        ? 'warning'
        : status === 'cancelled' || status === 'expired' || status === 'failed' || status === 'rejected'
          ? 'error'
          : 'default';
  return (
    <Chip
      size="small"
      color={color}
      variant="outlined"
      label={status.replaceAll('_', ' ')}
      sx={{ textTransform: 'capitalize', fontWeight: 650 }}
    />
  );
}

export function PaginationControls({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 3 }}>
      <Typography variant="body2" color="text.secondary">
        {total === 0 ? 'No results' : `Showing ${(page - 1) * limit + 1}–${Math.min(page * limit, total)} of ${total}`}
      </Typography>
      <Stack direction="row" gap={1}>
        <Button disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
        <Button disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</Button>
      </Stack>
    </Stack>
  );
}

export function Totals({ totals, currency }: { totals: OrderResponse['totals']; currency: OrderResponse['currency'] }) {
  return (
    <Stack spacing={1}>
      <MoneyRow label="Subtotal" amount={totals.subtotalMinor} currency={currency} />
      <MoneyRow label="Discount" amount={totals.discountMinor} currency={currency} />
      <MoneyRow label="VAT" amount={totals.vatMinor} currency={currency} />
      <Divider />
      <MoneyRow label="Total payable" amount={totals.totalMinor} currency={currency} bold />
    </Stack>
  );
}

function MoneyRow({ label, amount, currency, bold = false }: { label: string; amount: string; currency: OrderResponse['currency']; bold?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography fontWeight={bold ? 750 : 400}>{label}</Typography>
      <Typography fontWeight={bold ? 750 : 500}>{formatMinor(amount, currency)}</Typography>
    </Stack>
  );
}

export function DateFact({ label, value }: { label: string; value: string }) {
  return <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography>{formatDate(value)}</Typography></Box>;
}
