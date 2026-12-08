import { Module } from '@nestjs/common';

import { CustomersModule } from '../customers/customers.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { CurrencyConversionService } from './services/currency-conversion.service.js';
import { CouponsService } from './services/coupons.service.js';
import { ExchangeRatesService } from './services/exchange-rates.service.js';
import { PricingService } from './services/pricing.service.js';
import { InventoryService } from './services/inventory.service.js';
import { TransactionRunner } from './services/transaction-runner.service.js';
import { OrderExpirationService } from './services/order-expiration.service.js';
import { PaymentsService } from './payments.service.js';
import { ExpirationWorkerService } from './services/expiration-worker.service.js';
import { RefundsService } from './refunds.service.js';
import { BackordersController } from '../backorders/backorders.controller.js';
import { BackordersService } from '../backorders/backorders.service.js';

@Module({
  imports: [CustomersModule, PrismaModule],
  controllers: [OrdersController, BackordersController],
  providers: [
    OrdersService,
    ExchangeRatesService,
    CurrencyConversionService,
    CouponsService,
    PricingService,
    InventoryService,
    TransactionRunner,
    OrderExpirationService,
    PaymentsService,
    ExpirationWorkerService,
    RefundsService,
    BackordersService,
  ],
  exports: [OrderExpirationService, ExpirationWorkerService],
})
export class OrdersModule {}
