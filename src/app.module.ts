import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { EventEmitterModule } from '@nestjs/event-emitter';
import configuration from './config/configuration';
import { PrismaModule } from './database/prisma.module';

import { IdentityModule } from './modules/identity/identity.module';
import { StaffModule } from './modules/staff/staff.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { FoodModule } from './modules/food/food.module';
import { LaundryModule } from './modules/laundry/laundry.module';
import { OrdersModule } from './modules/orders/orders.module';
import { LogisticsModule } from './modules/logistics/logistics.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AppConfigModule } from './modules/app-config/app-config.module';
import { SupportModule } from './modules/support/support.module';
import { AdminModule } from './modules/admin/admin.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { EmailModule } from './shared/email/email.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { SettingsModule } from './modules/settings/settings.module';
import { FaqModule } from './modules/faq/faq.module';
import { PartnerApplicationsModule } from './modules/partner-applications/partner-applications.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { PreOrdersModule } from './modules/preorders/preorders.module';
import { LegalModule } from './modules/legal/legal.module';
import { AuditInterceptor } from './shared/interceptors/audit.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }]),
    EventEmitterModule.forRoot(),
    PrismaModule,
    SettingsModule,

    IdentityModule, // customer-facing app
    StaffModule,    // staff-facing app: vendors, delivery partners, laundry staff, admins
    MarketplaceModule,
    FoodModule,
    LaundryModule,
    OrdersModule,
    LogisticsModule,
    PaymentsModule,
    NotificationsModule,
    SupportModule,
    AppConfigModule,
    AdminModule,
    AddressesModule,
    FaqModule,
    PartnerApplicationsModule,
    PromotionsModule,
    PreOrdersModule,
    LegalModule,
    EmailModule,
    JobsModule,
  ],
  providers: [
    // Without this guard the throttler is configured but never enforced.
    // Sensitive routes (login, OTP, reset) add stricter @Throttle limits.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Records every successful admin change (see audit.interceptor.ts).
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
