import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, CardActions, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Snackbar, Stack, TextField, Typography } from '@mui/material';
import { Add, ArrowBack, ArrowForward, Remove, ShoppingBagOutlined, ShoppingCartOutlined } from '@mui/icons-material';
import type { BackorderResponse, CreateBackorderRequest, ProductResponse } from '@fena/contracts';
import { api, apiKeys } from '../../shared/api/client.js';
import { getOperationKey, resolveOperationKey, shouldRetainOperationKey } from '../../shared/api/idempotency.js';
import { ApiAlert, PageLoading, PageTitle } from '../../shared/components.js';
import { useCartStore } from '../cart/cart-store.js';
import { formatMinor } from '../../shared/utils/money.js';

function BackorderDialog({
  product,
  onClose,
}: {
  product: ProductResponse | null;
  onClose: () => void;
}) {
  const [submitted, setSubmitted] = useState<BackorderResponse | null>(null);
  const schema = z.object({
    email: z.string().trim().email('Enter a valid email address'),
    quantity: z.coerce.number().int().min(1).max(100),
    comment: z.string().max(1000, 'Comment must be 1000 characters or fewer'),
  });
  type Values = z.output<typeof schema>;
  const form = useForm<z.input<typeof schema>, unknown, Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', quantity: 1, comment: '' },
  });
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (values: Values) => {
      if (!product) throw new Error('Choose a product first');
      const body: CreateBackorderRequest = {
        email: values.email.trim().toLowerCase(),
        productId: product.id,
        quantity: values.quantity,
        ...(values.comment.trim() ? { comment: values.comment.trim() } : {}),
      };
      const operation = `backorder-${product.id}`;
      const key = getOperationKey(operation, body);
      try {
        const result = await api.createBackorder(body, key);
        resolveOperationKey(operation);
        return result;
      } catch (error) {
        if (!shouldRetainOperationKey(error)) resolveOperationKey(operation);
        throw error;
      }
    },
    onSuccess: async (result) => {
      setSubmitted(result);
      await queryClient.invalidateQueries({ queryKey: apiKeys.backorders });
    },
  });

  return (
    <Dialog
      open={Boolean(product)}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>Request availability review</DialogTitle>
      <DialogContent>
        {submitted ? (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="success">
              Request {submitted.id} is under review. No payment was taken.
            </Alert>
            <Typography>
              We expect to respond within 2–3 business days. Availability, price and delivery are
              not guaranteed.
            </Typography>
            <Button component={RouterLink} to={`/backorders/${submitted.id}`} onClick={onClose}>
              View request
            </Button>
          </Stack>
        ) : (
          <Stack
            component="form"
            id="backorder-form"
            spacing={2}
            sx={{ pt: 1 }}
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <Typography color="text.secondary">
              {product?.name}. This is a non-binding request. No payment is required; a response
              is expected in 2–3 business days. Availability, price and delivery are not guaranteed.
            </Typography>
            <TextField
              label="Customer email"
              type="email"
              autoComplete="email"
              {...form.register('email')}
              error={Boolean(form.formState.errors.email)}
              helperText={form.formState.errors.email?.message}
              required
            />
            <TextField
              label="Requested quantity"
              type="number"
              slotProps={{ htmlInput: { min: 1, max: 100 } }}
              {...form.register('quantity')}
              error={Boolean(form.formState.errors.quantity)}
              helperText={form.formState.errors.quantity?.message}
              required
            />
            <TextField
              label="Comment (optional)"
              multiline
              minRows={2}
              {...form.register('comment')}
              error={Boolean(form.formState.errors.comment)}
              helperText={form.formState.errors.comment?.message}
            />
            <ApiAlert error={mutation.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={mutation.isPending}>Close</Button>
        {!submitted && (
          <Button
            type="submit"
            form="backorder-form"
            variant="contained"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? <CircularProgress size={20} /> : 'Send request'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function ProductsPage() {
  const query = useQuery({ queryKey: apiKeys.products, queryFn: ({ signal }) => api.products(signal) });
  const add = useCartStore((state) => state.add);
  const cartLines = useCartStore((state) => state.lines);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [backorderProduct, setBackorderProduct] = useState<ProductResponse | null>(null);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [stockPrompt, setStockPrompt] = useState<{
    product: ProductResponse;
    quantity: number;
  } | null>(null);
  const onAdd = (product: ProductResponse) => {
    const quantity = quantities[product.id] ?? 1;
    const alreadyInCart =
      cartLines.find((line) => line.productId === product.id)?.quantity ?? 0;
    if (alreadyInCart + quantity > product.availableStock) {
      const availableToAdd = Math.max(0, product.availableStock - alreadyInCart);
      if (availableToAdd > 0) {
        setStockPrompt({ product, quantity: availableToAdd });
        return;
      }
      setNotice(
        product.allowSellingWhenOutOfStock
          ? 'No additional units are currently available. Remaining units may be requested separately after available units are reserved through order creation.'
          : 'No additional units are currently available.',
      );
      return;
    }
    if (!add(product.id, quantity)) {
      setNotice('The cart limit is 50 products and 100 units per product.');
      return;
    }
    setMessage(`${quantity} × ${product.name} added to cart.`);
    setNotice('');
  };

  return (
    <>
      <PageTitle
        eyebrow="Thoughtful picks for your home"
        title="Products"
        description="Browse the current catalogue. Prices exclude VAT; any missing currency price is resolved by the server at checkout."
        action={
          <Button component={RouterLink} to="/cart" variant="contained" startIcon={<ShoppingBagOutlined />}>
            View cart
          </Button>
        }
      />
      {notice && <Alert severity="warning" sx={{ mb: 2 }}>{notice}</Alert>}
      {query.isLoading && <PageLoading />}
      {query.isError && <ApiAlert error={query.error} />}
      {query.data?.length === 0 && (
        <Paper sx={{ p: 5, textAlign: 'center' }}>
          <Typography variant="h6">No products available right now</Typography>
          <Typography color="text.secondary">Please check back soon.</Typography>
        </Paper>
      )}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' },
          gap: 2.5,
        }}
      >
        {query.data?.map((product) => {
          const currentQuantity = quantities[product.id] ?? 1;
          const price = (value: number | null, currency: 'GBP' | 'EUR') =>
            value === null ? null : formatMinor(String(value), currency);
          const gbp = price(product.priceList.gbpMinor, 'GBP');
          const eur = price(product.priceList.eurMinor, 'EUR');
          return (
            <Card
              key={product.id}
              component="article"
              aria-labelledby={`product-${product.id}`}
              sx={{ display: 'flex', flexDirection: 'column' }}
            >
              <CardContent sx={{ flexGrow: 1, pb: 1 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                  <Box>
                    <Typography id={`product-${product.id}`} variant="h6" component="h2">
                      {product.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {product.category ?? 'General'}
                    </Typography>
                  </Box>
                  <AvailabilityChip availability={product.availability} />
                </Stack>
                <Typography sx={{ mt: 1.5, minHeight: 48 }} color="text.secondary">
                  {product.shortDescription}
                </Typography>
                <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
                  <Typography fontWeight={700}>{gbp ?? 'GBP price unavailable'}</Typography>
                  <Typography fontWeight={700}>{eur ?? 'EUR price unavailable'}</Typography>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {gbp === null || eur === null
                    ? 'A missing currency price may be converted during checkout.'
                    : 'Prices exclude VAT.'}
                </Typography>
                <Typography variant="body2" sx={{ mt: 1.5 }}>
                  Available inventory: <strong>{product.availableStock}</strong>
                </Typography>
              </CardContent>
              <CardActions sx={{ px: 2, pb: 2, flexWrap: 'wrap', gap: 1 }}>
                {product.availability === 'in_stock' && (
                  <>
                    <Stack direction="row" alignItems="center" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                      <IconButton
                        aria-label={`Decrease ${product.name} quantity`}
                        onClick={() => setQuantities((current) => ({ ...current, [product.id]: Math.max(1, currentQuantity - 1) }))}
                        size="small"
                      >
                        <Remove fontSize="small" />
                      </IconButton>
                      <Typography aria-label={`${product.name} quantity`} sx={{ minWidth: 24, textAlign: 'center' }}>
                        {currentQuantity}
                      </Typography>
                      <IconButton
                        aria-label={`Increase ${product.name} quantity`}
                        onClick={() => setQuantities((current) => ({ ...current, [product.id]: Math.min(100, currentQuantity + 1) }))}
                        size="small"
                      >
                        <Add fontSize="small" />
                      </IconButton>
                    </Stack>
                    <Button variant="contained" onClick={() => onAdd(product)}>Add to cart</Button>
                  </>
                )}
                {product.availability === 'backorder_available' && (
                  <Button variant="outlined" onClick={() => setBackorderProduct(product)}>
                    Request backorder
                  </Button>
                )}
                {product.availability === 'out_of_stock' && (
                  <Button disabled>Out of stock</Button>
                )}
              </CardActions>
            </Card>
          );
        })}
      </Box>
      <Snackbar open={Boolean(message)} autoHideDuration={3500} onClose={() => setMessage('')} message={message} />
      <BackorderDialog
        key={backorderProduct?.id ?? 'closed'}
        product={backorderProduct}
        onClose={() => setBackorderProduct(null)}
      />
      <Dialog open={Boolean(stockPrompt)} onClose={() => setStockPrompt(null)}>
        <DialogTitle>Adjust to available inventory?</DialogTitle>
        <DialogContent>
          <Typography>
            Only {stockPrompt?.quantity} additional unit(s) of {stockPrompt?.product.name} are
            available. Add that quantity explicitly?
            {stockPrompt?.product.allowSellingWhenOutOfStock
              ? ' Any remaining units can be requested separately after creating an order for available stock.'
              : ''}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStockPrompt(null)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (stockPrompt && add(stockPrompt.product.id, stockPrompt.quantity)) {
                setMessage(`${stockPrompt.quantity} × ${stockPrompt.product.name} added to cart.`);
                setNotice('');
              }
              setStockPrompt(null);
            }}
          >
            Add available quantity
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function AvailabilityChip({ availability }: { availability: ProductResponse['availability'] }) {
  const label =
    availability === 'in_stock'
      ? 'In stock'
      : availability === 'backorder_available'
        ? 'Available on request'
        : 'Out of stock';
  return <Chip size="small" label={label} color={availability === 'in_stock' ? 'success' : availability === 'backorder_available' ? 'warning' : 'default'} />;
}

export function CartPage() {
  const lines = useCartStore((state) => state.lines);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const remove = useCartStore((state) => state.remove);
  const clear = useCartStore((state) => state.clear);
  const productsQuery = useQuery({ queryKey: apiKeys.products, queryFn: ({ signal }) => api.products(signal) });
  const [confirmClear, setConfirmClear] = useState(false);
  const products = new Map((productsQuery.data ?? []).map((product) => [product.id, product]));
  const hasIssues = lines.some((line) => {
    const product = products.get(line.productId);
    return !product || product.availability !== 'in_stock' || line.quantity > product.availableStock;
  });

  return (
    <>
      <PageTitle
        title="Your cart"
        description="Cart quantities are checked against the live catalogue. Final prices, discounts and VAT are calculated by the server at checkout."
        action={lines.length > 0 ? <Button color="error" onClick={() => setConfirmClear(true)}>Clear cart</Button> : undefined}
      />
      {productsQuery.isLoading && <PageLoading />}
      {productsQuery.isError && <ApiAlert error={productsQuery.error} />}
      {lines.length === 0 ? (
        <Paper sx={{ p: { xs: 3, sm: 5 }, textAlign: 'center' }}>
          <ShoppingCartOutlined color="action" sx={{ fontSize: 44, mb: 1 }} />
          <Typography variant="h6">Your cart is empty</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>Explore the catalogue and add something you love.</Typography>
          <Button component={RouterLink} to="/" variant="contained">Browse products</Button>
        </Paper>
      ) : (
        <Stack spacing={2}>
          {lines.map((line) => {
            const product = products.get(line.productId);
            return (
              <Paper key={line.productId} sx={{ p: { xs: 2, sm: 2.5 } }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h6">{product?.name ?? 'Product no longer available'}</Typography>
                    <Typography color="text.secondary">
                      {product?.shortDescription ?? 'Refresh the catalogue or remove this item.'}
                    </Typography>
                    {product && (
                      <Typography variant="body2" sx={{ mt: 1 }}>
                        {product.availability.replaceAll('_', ' ')} · {product.availableStock} currently available
                      </Typography>
                    )}
                    {product && line.quantity > product.availableStock && (
                      <Alert severity="warning" sx={{ mt: 1 }}>
                        Cart quantity ({line.quantity}) exceeds current stock ({product.availableStock}). Update it explicitly before checkout.
                      </Alert>
                    )}
                    {product && product.availability !== 'in_stock' && (
                      <Alert severity="warning" sx={{ mt: 1 }}>
                        This item is not currently eligible for a regular order. Backorder requests are a separate workflow.
                      </Alert>
                    )}
                  </Box>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <IconButton aria-label={`Decrease ${product?.name ?? 'item'} quantity`} onClick={() => line.quantity === 1 ? remove(line.productId) : setQuantity(line.productId, line.quantity - 1)}>
                      <Remove />
                    </IconButton>
                    <TextField
                      label="Quantity"
                      type="number"
                      size="small"
                      value={line.quantity}
                      inputProps={{ min: 1, max: 100, 'aria-label': `${product?.name ?? 'Item'} quantity` }}
                      sx={{ width: 92 }}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (next >= 1 && next <= 100) setQuantity(line.productId, next);
                      }}
                    />
                    <IconButton aria-label={`Increase ${product?.name ?? 'item'} quantity`} onClick={() => setQuantity(line.productId, Math.min(100, line.quantity + 1))}>
                      <Add />
                    </IconButton>
                    <Button color="error" onClick={() => remove(line.productId)}>Remove</Button>
                  </Stack>
                </Stack>
              </Paper>
            );
          })}
          {hasIssues && (
            <Alert severity="warning">
              Review the stock changes above. Nothing has been changed automatically.
            </Alert>
          )}
          <Stack direction="row" justifyContent="space-between" flexWrap="wrap" gap={1}>
            <Button component={RouterLink} to="/" startIcon={<ArrowBack />}>Continue shopping</Button>
            <Button component={RouterLink} to="/checkout" variant="contained" endIcon={<ArrowForward />} disabled={hasIssues || productsQuery.isLoading}>
              Continue to checkout
            </Button>
          </Stack>
        </Stack>
      )}
      <Dialog open={confirmClear} onClose={() => setConfirmClear(false)}>
        <DialogTitle>Clear your cart?</DialogTitle>
        <DialogContent><Typography>This removes all items stored in this browser.</Typography></DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmClear(false)}>Keep cart</Button>
          <Button color="error" onClick={() => { clear(); setConfirmClear(false); }}>Clear cart</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
